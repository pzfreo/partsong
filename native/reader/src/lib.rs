//! Partsong's reader without a browser: what omr-worker.js does with
//! onnxruntime-web and the WebAssembly reader, in one native process. The page
//! analysis and layout are omr-rs's (the same code as the site's), and all
//! three of homr's models run in homr-rs.
use homr_rs::decoder::Decoder;
use homr_rs::encoder::Encoder;
use homr_rs::preprocess::{Bgr, WIN};
use homr_rs::relations::RelationModels;
use homr_rs::segnet::Segnet;
use partsong_omr::drawn::Drawing;
use partsong_omr::Page;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

/// homr's batch of tiles for segnet (the site's reader: SEGNET_BATCH).
const ELSEWHERE_BATCH: usize = 8;

/// homr's end-of-sequence token (homr/transformer/configs.py).
const EOS_TOKEN: usize = 2;

pub struct Reader {
    segnet: Segnet,
    /// homr's staff relation models, which group the staffs into systems
    relations: RelationModels,
    encoder: Encoder,
    decoder: Decoder,
    pub threads: usize,
    /// Read the staves the layout will ask for several at once (the same result as one at a time).
    pub read_ahead: bool,
    /// The encoder somewhere else (the app: the webview's GPU, with the same
    /// results): a staff's image to its context, or None for the one here.
    pub encode_elsewhere: Option<Box<dyn Fn(&[f32]) -> Option<Vec<f32>> + Send + Sync>>,
    /// The staff finder somewhere else (the app: the webview's GPU): some
    /// tiles' inputs, one after another, and how many, to their class maps;
    /// None for the one here.
    pub segment_elsewhere: Option<Box<dyn Fn(&[f32], usize) -> Option<Vec<u8>> + Send + Sync>>,
    /// segnet over a whole page where something much faster than these threads
    /// has it (an iPhone's Neural Engine): asked for each tile in turn, with how
    /// many there are. None: it hasn't, or it failed, and the page is done here.
    pub segment_page: Option<Box<dyn Fn(&dyn Fn(usize) -> Vec<f32>, usize, &AtomicBool) -> Option<Vec<u8>> + Send + Sync>>,
    /// How many threads read a page's staves, asked for each page (the app:
    /// fewer while the GPU shares the work); None: `threads`.
    pub staff_threads: Option<Box<dyn Fn() -> usize + Send + Sync>>,
    /// Told of each bit of work done here (a tile of the staff finder's; a layer
    /// of the encoder's, about 36 a staff, and the staff itself), from the threads
    /// that do it (the iPhone app: the system stops work that shows no progress).
    pub on_work: Option<Box<dyn Fn() + Send + Sync>>,
}

/// A page to read, as the site's worker gets it.
pub struct PageIn<'a> {
    /// RGBA pixels, w * h * 4.
    pub rgba: &'a [u8],
    pub w: usize,
    pub h: usize,
    /// The systems the user fixed, as (top, bottom) on the photo; empty: the reader's own.
    pub systems: Vec<(f64, f64)>,
    /// The photo's width when rgba is a smaller copy of it, else w or 0.
    pub photo_w: usize,
    /// A program-made PDF's drawing of the page (pdf-drawing.js), if it has one.
    pub drawing: Option<&'a [f64]>,
}

/// The page's segmentation with the width it was made at (the site keeps it
/// from finding the systems to reading the page).
pub struct Classes {
    pub maps: Vec<u8>,
    pub width: usize,
}

/// The share of the page (per cent) segnet took for staff lines and for noteheads.
#[derive(Debug, Clone, Copy)]
pub struct Seen {
    pub staff: f64,
    pub heads: f64,
}

#[derive(Debug)]
pub struct Failed {
    pub msg: String,
    pub seen: Option<Seen>,
    /// Stopped by the app (Stop), not a failure.
    pub stopped: bool,
}

impl Failed {
    fn new(msg: String, seen: Option<Seen>) -> Failed {
        Failed { msg, seen, stopped: false }
    }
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
    /// The staves read ahead, as they were asked for: how many, and how long they took (ms).
    pub batches: Vec<(usize, f64)>,
    /// The threads the staves were read on.
    pub staff_threads: usize,
    /// Staves the layout asked for that couldn't be told ahead.
    pub one_by_one: usize,
}

pub struct Read {
    pub musicxml: String,
    pub times: Times,
}

pub struct Layout {
    /// omr-rs's Page::layout, as JSON.
    pub json: String,
    /// None when the staves came from the PDF's drawing.
    pub classes: Option<Classes>,
    pub times: Times,
}

struct Staff {
    tokens: Vec<i32>,
    attention: Vec<f32>,
    encoder: f64,
    decoder: f64,
}

struct Opened {
    page: Page,
    classes: Option<Classes>,
    seen: Option<Seen>,
    times: Times,
}

fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1000.0
}

fn seen(maps: &[u8]) -> Seen {
    let (mut staff, mut heads) = (0usize, 0usize);
    for &c in maps {
        if c == 4 {
            staff += 1;
        } else if c == 2 {
            heads += 1;
        }
    }
    let n = maps.len().max(1) as f64;
    Seen { staff: 100.0 * staff as f64 / n, heads: 100.0 * heads as f64 / n }
}

fn stopped() -> Failed {
    Failed { msg: "stopped".into(), seen: None, stopped: true }
}

impl Reader {
    /// From the three models' .onnx bytes (segnet, encoder, decoder).
    /// pieces, relations: homr's staff_pieces and staff_relations models.
    pub fn new(segnet: &[u8], encoder: &[u8], decoder: &[u8], pieces: &[u8], relations: &[u8], threads: usize) -> Result<Reader, String> {
        Ok(Reader {
            segnet: Segnet::from_onnx(segnet)?,
            relations: RelationModels::from_onnx(pieces, relations)?,
            encoder: Encoder::from_onnx(encoder)?,
            decoder: Decoder::from_onnx(decoder)?,
            threads: threads.max(1),
            read_ahead: true,
            encode_elsewhere: None,
            segment_elsewhere: None,
            segment_page: None,
            staff_threads: None,
            on_work: None,
        })
    }

    /// The page open in omr-rs with its staves found: from the PDF's drawing
    /// where it fits the page, else by segnet (or `kept`, an earlier layout's
    /// segmentation made at the same width). As omr-worker.js's openPage.
    fn open(&self, p: &PageIn, kept: Option<Classes>, log: &(dyn Fn(String) + Sync), stop: &AtomicBool) -> Result<Opened, Failed> {
        if p.rgba.len() != p.w * p.h * 4 {
            return Err(Failed::new(format!("{} bytes for a page {}x{}", p.rgba.len(), p.w, p.h), None));
        }
        let mut times = Times::default();
        let t = Instant::now();
        // cv2.imread: BGR, alpha dropped
        let bgr = || Bgr { w: p.w, h: p.h, data: p.rgba.chunks_exact(4).flat_map(|px| [px[2], px[1], px[0]]).collect() };
        let shrink = if p.photo_w > p.w { p.w as f64 / p.photo_w as f64 } else { 1.0 };
        if let Some(d) = p.drawing {
            match Drawing::parse(d).and_then(|d| Page::open_drawn(bgr(), p.systems.clone(), shrink, &d)) {
                Ok(page) => {
                    times.open = ms(t);
                    log(format!("Staffs from the PDF's drawing (page {}x{})", p.w, p.h));
                    return Ok(Opened { page, classes: None, seen: None, times });
                }
                Err(e) => log(format!("PDF's drawing not used: {e}")),
            }
        }
        let mut page = Page::open(bgr(), p.systems.clone(), shrink);
        times.open = ms(t);

        let t = Instant::now();
        let n = page.tiles();
        times.tiles = n;
        let width = p.w;
        let maps = match kept {
            Some(k) if k.width == width && k.maps.len() == n * WIN * WIN => k.maps,
            _ => self.segment(&page, n, stop)?,
        };
        times.segnet = ms(t);
        let saw = seen(&maps);
        log(format!("Seen on the page: staff lines {:.1}%, noteheads {:.1}%", saw.staff, saw.heads));
        let tiles: Vec<Vec<u8>> = maps.chunks_exact(WIN * WIN).map(|c| c.to_vec()).collect();
        page.segment(&tiles, &self.relations).map_err(|e| Failed::new(e, Some(saw)))?;
        Ok(Opened { page, classes: Some(Classes { maps, width }), seen: Some(saw), times })
    }

    /// segnet over the page's tiles, on the reader's threads: one class map
    /// (WIN x WIN) per tile, in tile order.
    fn segment(&self, page: &Page, n: usize, stop: &AtomicBool) -> Result<Vec<u8>, Failed> {
        if let Some(whole) = &self.segment_page {
            match whole(&|i| page.tile(i), n, stop) {
                Some(maps) if maps.len() == n * WIN * WIN => return Ok(maps),
                _ if stop.load(Ordering::Relaxed) => return Err(stopped()),
                _ => {}
            }
        }
        // Elsewhere too, where there is one: it takes homr's batch of tiles at
        // a time from the front (the site's reader has the same on a GPU),
        // while threads here take tiles one at a time from the back, till
        // they meet. (A phone: its GPU did 54 tiles in 8 s, its cores in 15.)
        if let Some(elsewhere) = &self.segment_elsewhere {
            let net = &self.segnet;
            let left = std::sync::Mutex::new((0usize, n)); // the tiles not taken yet: from, to
            let here = self.staff_threads.as_ref().map_or(self.threads, |t| t().saturating_sub(1).max(1));
            type Part = Result<Vec<(usize, Vec<u8>)>, Failed>;
            let one = |i: usize| -> Result<(usize, Vec<u8>), Failed> {
                let map = net.classes(&page.tile(i)).map_err(|e| Failed::new(e, None))?;
                if let Some(work) = &self.on_work {
                    work();
                }
                Ok((i, map))
            };
            let parts: Result<Vec<Vec<(usize, Vec<u8>)>>, Failed> = std::thread::scope(|scope| {
                let mut handles = vec![scope.spawn(|| -> Part {
                    let mut mine = Vec::new();
                    let mut there = true;
                    loop {
                        let (first, count) = {
                            let mut l = left.lock().unwrap();
                            let count = if there { ELSEWHERE_BATCH } else { 1 }.min(l.1 - l.0);
                            l.0 += count;
                            (l.0 - count, count)
                        };
                        if count == 0 {
                            return Ok(mine);
                        }
                        if stop.load(Ordering::Relaxed) {
                            return Err(stopped());
                        }
                        let input: Vec<f32> = if there { (first..first + count).flat_map(|i| page.tile(i)).collect() } else { Vec::new() };
                        match there.then(|| elsewhere(&input, count)).flatten() {
                            Some(m) if m.len() == count * WIN * WIN => mine.extend(m.chunks_exact(WIN * WIN).enumerate().map(|(k, c)| (first + k, c.to_vec()))),
                            // (it has stopped answering: these and the rest here)
                            _ => {
                                there = false;
                                for i in first..first + count {
                                    mine.push(one(i)?);
                                }
                            }
                        }
                    }
                })];
                handles.extend((0..here.min(n)).map(|_| {
                    scope.spawn(|| -> Part {
                        let mut mine = Vec::new();
                        loop {
                            let i = {
                                let mut l = left.lock().unwrap();
                                if l.0 >= l.1 {
                                    return Ok(mine);
                                }
                                l.1 -= 1;
                                l.1
                            };
                            if stop.load(Ordering::Relaxed) {
                                return Err(stopped());
                            }
                            mine.push(one(i)?);
                        }
                    })
                }));
                handles.into_iter().map(|h| h.join().map_err(|_| Failed::new("the staff finder panicked".into(), None))?).collect()
            });
            let mut maps = vec![0u8; n * WIN * WIN];
            for (i, m) in parts?.into_iter().flatten() {
                maps[i * WIN * WIN..(i + 1) * WIN * WIN].copy_from_slice(&m);
            }
            return Ok(maps);
        }
        let next = AtomicUsize::new(0);
        let net = &self.segnet;
        let parts: Result<Vec<Vec<(usize, Vec<u8>)>>, Failed> = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..self.threads.min(n.max(1)))
                .map(|_| {
                    scope.spawn(|| {
                        let mut mine = Vec::new();
                        loop {
                            let i = next.fetch_add(1, Ordering::Relaxed);
                            if i >= n {
                                return Ok(mine);
                            }
                            if stop.load(Ordering::Relaxed) {
                                return Err(stopped());
                            }
                            // (a tile's input is made when it's read, not all 54 at once: 1.2 MB each)
                            mine.push((i, net.classes(&page.tile(i)).map_err(|e| Failed::new(e, None))?));
                        }
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().map_err(|_| Failed::new("the staff finder panicked".into(), None))?).collect()
        });
        let mut maps = vec![0u8; n * WIN * WIN];
        for (i, m) in parts?.into_iter().flatten() {
            maps[i * WIN * WIN..(i + 1) * WIN * WIN].copy_from_slice(&m);
        }
        Ok(maps)
    }

    /// The page's systems before any staff is read, and its segmentation to
    /// read it with later (omr-worker.js's layout).
    pub fn layout(&self, p: &PageIn, log: &(dyn Fn(String) + Sync), stop: &AtomicBool) -> Result<Layout, Failed> {
        let mut o = self.open(p, None, log, stop)?;
        let t = Instant::now();
        let json = o.page.layout();
        o.times.layout = ms(t);
        Ok(Layout { json, classes: o.classes, times: o.times })
    }

    /// A page to MusicXML (omr-worker.js's recognise). kept: its segmentation
    /// from an earlier layout.
    pub fn recognise(&self, p: &PageIn, kept: Option<Classes>, log: &(dyn Fn(String) + Sync), stop: &AtomicBool) -> Result<Read, Failed> {
        let Opened { mut page, classes, seen, mut times } = self.open(p, kept, log, stop)?;
        drop(classes);
        let fail = |e: String| Failed::new(e, seen);
        let started = AtomicUsize::new(0);
        let one = |input: &[f32]| {
            if stop.load(Ordering::Relaxed) {
                return Err(stopped());
            }
            let n = started.fetch_add(1, Ordering::Relaxed);
            if n == 0 {
                log("Found the staffs".into());
            }
            log(format!("Running TrOmr inference on staff image {n}"));
            self.staff(input).map_err(fail)
        };
        // The staves the layout will ask for, read several at once; then one at
        // a time for any it couldn't tell ahead (omr-rs: the same result either way).
        let t = Instant::now();
        let threads = self.staff_threads.as_ref().map_or(self.threads, |n| n().max(1));
        times.staff_threads = threads;
        while self.read_ahead {
            let inputs = page.wanted();
            if inputs.is_empty() {
                break;
            }
            let next = AtomicUsize::new(0);
            let one = &one;
            let began = Instant::now();
            let failed = AtomicBool::new(false); // one staff failed: the others aren't started
            let parts: Result<Vec<Vec<(usize, Staff)>>, Failed> = std::thread::scope(|scope| {
                let handles: Vec<_> = (0..threads.min(inputs.len()))
                    .map(|_| {
                        scope.spawn(|| {
                            let mut mine = Vec::new();
                            loop {
                                let i = next.fetch_add(1, Ordering::Relaxed);
                                if i >= inputs.len() || failed.load(Ordering::Relaxed) {
                                    return Ok(mine);
                                }
                                mine.push((i, one(&inputs[i].0).inspect_err(|_| failed.store(true, Ordering::Relaxed))?));
                            }
                        })
                    })
                    .collect();
                handles.into_iter().map(|h| h.join().map_err(|_| Failed::new("the music reader's transformer panicked".into(), None))?).collect()
            });
            let mut results: Vec<(usize, Staff)> = parts?.into_iter().flatten().collect();
            results.sort_by_key(|r| r.0);
            times.batches.push((results.len(), ms(began)));
            times.staves += results.len();
            times.encoder += results.iter().map(|r| r.1.encoder).sum::<f64>();
            times.decoder += results.iter().map(|r| r.1.decoder).sum::<f64>();
            let readings: Vec<(Vec<i32>, Vec<f32>)> = results.into_iter().map(|r| (r.1.tokens, r.1.attention)).collect();
            page.wanted_results(&readings);
        }
        loop {
            match page.step().map_err(fail)? {
                Some(musicxml) => {
                    times.transformer = ms(t); // (with the layout between the staves)
                    return Ok(Read { musicxml, times });
                }
                None => {
                    let r = one(page.input().0)?;
                    times.encoder += r.encoder;
                    times.decoder += r.decoder;
                    times.staves += 1;
                    times.one_by_one += 1;
                    page.staff_result(&r.tokens, &r.attention);
                }
            }
        }
    }

    /// A page as RGBA pixels to MusicXML, with nothing else said about it.
    pub fn read_rgba(&self, rgba: &[u8], w: usize, h: usize) -> Result<Read, String> {
        let page = PageIn { rgba, w, h, systems: Vec::new(), photo_w: 0, drawing: None };
        self.recognise(&page, None, &|_| {}, &AtomicBool::new(false)).map_err(|e| e.msg)
    }

    /// How long the encoder here takes over a staff (a blank one), in ms: for
    /// the app to choose between it and one elsewhere.
    pub fn encoder_ms(&self) -> Result<f64, String> {
        let t = Instant::now();
        self.encoder.encode(&vec![0.0; 256 * 1280])?;
        Ok(ms(t))
    }

    /// One staff's image through the encoder and the decoder.
    fn staff(&self, input: &[f32]) -> Result<Staff, String> {
        let t = Instant::now();
        let context = match self.encode_elsewhere.as_ref().and_then(|e| e(input)) {
            Some(context) => context,
            None => match &self.on_work {
                Some(work) => self.encoder.encode_observed(input, |name, _, _, _| {
                    if name.ends_with("/Add") {
                        work();
                    }
                })?,
                None => self.encoder.encode(input)?,
            },
        };
        let encoder = ms(t);
        let t = Instant::now();
        let mut steps = self.decoder.generate(&context)?;
        let decoder = ms(t);
        if let Some(work) = &self.on_work {
            work();
        }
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
