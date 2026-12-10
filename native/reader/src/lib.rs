//! Partsong's reader without a browser: what omr-worker.js does with
//! onnxruntime-web and the WebAssembly reader, in one native process. The page
//! analysis and layout are omr-rs's (the same code as the site's), and all
//! three of homr's models run in homr-rs.
use homr_rs::decoder::Decoder;
use homr_rs::encoder::Encoder;
use homr_rs::preprocess::Bgr;
use homr_rs::segnet::Segnet;
use partsong_omr::Page;
use std::time::Instant;

/// homr's end-of-sequence token (homr/transformer/configs.py).
const EOS_TOKEN: usize = 2;

pub struct Reader {
    segnet: Segnet,
    encoder: Encoder,
    decoder: Decoder,
    pub threads: usize,
    /// Read the staves the layout will ask for several at once (the same result as one at a time).
    pub read_ahead: bool,
}

/// How long each part of a page took, in milliseconds.
#[derive(Debug, Default, Clone)]
pub struct Times {
    pub open: f64,
    pub segnet: f64,
    pub layout: f64,
    pub encoder: f64,
    pub decoder: f64,
    /// The staves' reading as the clock saw it (encoder and decoder are summed over threads).
    pub transformer: f64,
    pub tiles: usize,
    pub staves: usize,
    /// Staves the layout asked for that couldn't be told ahead.
    pub one_by_one: usize,
}

struct Staff {
    tokens: Vec<i32>,
    attention: Vec<f32>,
    encoder: f64,
    decoder: f64,
}

pub struct Read {
    pub musicxml: String,
    pub layout: String,
    pub times: Times,
}

fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1000.0
}

impl Reader {
    /// From the three models' .onnx bytes (segnet, encoder, decoder).
    pub fn new(segnet: &[u8], encoder: &[u8], decoder: &[u8], threads: usize) -> Result<Reader, String> {
        Ok(Reader {
            segnet: Segnet::from_onnx(segnet)?,
            encoder: Encoder::from_onnx(encoder)?,
            decoder: Decoder::from_onnx(decoder)?,
            threads: threads.max(1),
            read_ahead: true,
        })
    }

    /// A page as RGBA pixels (a photo, or a PDF's page rendered) to MusicXML.
    pub fn read_rgba(&self, rgba: &[u8], w: usize, h: usize) -> Result<Read, String> {
        if rgba.len() != w * h * 4 {
            return Err(format!("{} bytes for {w}x{h}", rgba.len()));
        }
        let mut times = Times::default();
        let t = Instant::now();
        // cv2.imread: BGR, alpha dropped
        let data = rgba.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect();
        let mut page = Page::open(Bgr { w, h, data }, Vec::new(), 1.0);
        times.open = ms(t);

        let t = Instant::now();
        let n = page.tiles();
        times.tiles = n;
        let tiles: Vec<Vec<f32>> = (0..n).map(|i| page.tile(i)).collect();
        let per = n.div_ceil(self.threads).max(1);
        let net = &self.segnet;
        let classes: Result<Vec<Vec<u8>>, String> = std::thread::scope(|scope| {
            let handles: Vec<_> = tiles
                .chunks(per)
                .map(|chunk| scope.spawn(move || chunk.iter().map(|t| net.classes(t)).collect::<Result<Vec<_>, _>>()))
                .collect();
            let mut all = Vec::with_capacity(n);
            for h in handles {
                all.extend(h.join().map_err(|_| "segnet panicked".to_string())??);
            }
            Ok(all)
        });
        drop(tiles);
        let classes = classes?;
        times.segnet = ms(t);

        let t = Instant::now();
        page.segment(&classes)?;
        drop(classes);
        let layout = page.layout();
        times.layout = ms(t);
        let t_staves = Instant::now();

        // The staves the layout will ask for, read several at once; then one at
        // a time for any it couldn't tell ahead (omr-rs: the same result either way).
        while self.read_ahead {
            let inputs = page.wanted();
            if inputs.is_empty() {
                break;
            }
            let per = inputs.len().div_ceil(self.threads).max(1);
            let results: Result<Vec<Staff>, String> = std::thread::scope(|scope| {
                let handles: Vec<_> = inputs
                    .chunks(per)
                    .map(|chunk| scope.spawn(move || chunk.iter().map(|(input, _)| self.staff(input)).collect::<Result<Vec<_>, _>>()))
                    .collect();
                let mut all = Vec::with_capacity(inputs.len());
                for h in handles {
                    all.extend(h.join().map_err(|_| "the transformer panicked".to_string())??);
                }
                Ok(all)
            });
            let results = results?;
            times.staves += results.len();
            times.encoder += results.iter().map(|r| r.encoder).sum::<f64>();
            times.decoder += results.iter().map(|r| r.decoder).sum::<f64>();
            let readings: Vec<(Vec<i32>, Vec<f32>)> = results.into_iter().map(|r| (r.tokens, r.attention)).collect();
            page.wanted_results(&readings);
        }
        times.transformer = ms(t_staves);
        loop {
            match page.step()? {
                Some(musicxml) => return Ok(Read { musicxml, layout, times }),
                None => {
                    let r = self.staff(page.input().0)?;
                    times.encoder += r.encoder;
                    times.decoder += r.decoder;
                    times.staves += 1;
                    times.one_by_one += 1;
                    page.staff_result(&r.tokens, &r.attention);
                }
            }
        }
    }

    /// One staff's image through the encoder and the decoder.
    fn staff(&self, input: &[f32]) -> Result<Staff, String> {
        let t = Instant::now();
        let context = self.encoder.encode(input)?;
        let encoder = ms(t);
        let t = Instant::now();
        let mut steps = self.decoder.generate(&context)?;
        let decoder = ms(t);
        if steps.last().is_some_and(|s| s.tokens[0] == EOS_TOKEN) {
            steps.pop();
        }
        Ok(Staff {
            tokens: steps.iter().flat_map(|s| s.tokens.map(|t| t as i32)).collect(),
            attention: steps.iter().flat_map(|s| s.attention).collect(),
            encoder,
            decoder,
        })
    }
}
