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
}

/// How long each part of a page took, in milliseconds.
#[derive(Debug, Default, Clone)]
pub struct Times {
    pub open: f64,
    pub segnet: f64,
    pub layout: f64,
    pub encoder: f64,
    pub decoder: f64,
    pub tiles: usize,
    pub staves: usize,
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

        loop {
            match page.step()? {
                Some(musicxml) => return Ok(Read { musicxml, layout, times }),
                None => {
                    let t = Instant::now();
                    let context = self.encoder.encode(page.input().0)?;
                    times.encoder += ms(t);
                    let t = Instant::now();
                    let mut steps = self.decoder.generate(&context)?;
                    times.decoder += ms(t);
                    if steps.last().is_some_and(|s| s.tokens[0] == EOS_TOKEN) {
                        steps.pop();
                    }
                    let tokens: Vec<i32> = steps.iter().flat_map(|s| s.tokens.map(|t| t as i32)).collect();
                    let attention: Vec<f32> = steps.iter().flat_map(|s| s.attention).collect();
                    page.staff_result(&tokens, &attention);
                    times.staves += 1;
                }
            }
        }
    }
}
