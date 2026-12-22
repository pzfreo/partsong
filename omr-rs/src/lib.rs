//! Partsong's music reader: homr's pipeline (homr-rs) with Partsong's layout
//! rules (layout.rs), driven from omr-worker.js, which runs the three models
//! with onnxruntime-web. One page at a time:
//!
//!   page_open(rgba, w, h, systems, photo_w) -> number of segnet tiles (takes over rgba)
//!   tile(i)                         -> segnet input for tile i (3x320x320 f32)
//!   page_segment(classes)           -> staffs found (argmax of segnet per tile)
//!   page_layout()                   -> its systems, before reading (JSON in msg)
//!   page_step()                     -> 1: a staff to read (staff_input), 0: done (MusicXML in msg)
//!   staff_result(tokens, attention) -> what the transformer read on that staff
//!
//! Errors return -1 with the message in msg (homr's own messages, e.g. "No
//! staffs found").

pub mod drawn;
pub mod layout;
pub mod staffs;

use homr_rs::braces::MultiStaff;
use homr_rs::musicxml::{generate_xml_with, XmlOptions};
use homr_rs::page::PageMasks;
use homr_rs::relations::RelationModels;
use staffs::analyse_page;
use homr_rs::preprocess::{autocrop, bgr_to_gray, clahe, masks, merge_tiles, postprocess, resize_image, tile_input, tile_origins, Bgr, WIN};
use homr_rs::score::{symbol_center, PageMapping};
use homr_rs::staff::Staff;
use homr_rs::staff_image::{prepare_staff, to_model_input, Regions, StaffMapping};
use homr_rs::tokens::{is_lower, Symbol, Vocab};
use homr_rs::warp::Gray;
use layout::{drop_false_key_changes, layout_systems, parse_staffs_by_layout, Reader, Row, Stop};
use std::cell::RefCell;
use std::collections::HashMap;

type Key = [u64; 5];

fn key(s: &Staff) -> Key {
    [s.min_x.to_bits(), s.min_y.to_bits(), s.max_x.to_bits(), s.max_y.to_bits(), s.grid.len() as u64]
}

/// What a staff's reading depends on beside the staff: the staves that limit
/// its crop, and whether it's read as a grand staff.
type Asked = (Key, Vec<(u64, u64)>, bool);

struct Pending {
    key: Key,
    asked: Asked,
    grand: bool,
    mapping: StaffMapping,
    boxes: [[f64; 4]; 2], // upper, lower: where the staff is on the input image
}

pub struct Page {
    gray: Gray,
    origins: Vec<(i64, i64)>,
    crop: (usize, usize),
    cropped: (usize, usize),
    mapping: Option<PageMapping>,
    /// The staffs of a page beside it, to its right (staffs.rs analyse_page): not read.
    beside: Vec<Staff>,
    multi: Vec<MultiStaff>,
    /// The systems came from a program-made PDF's drawing: kept as they are.
    drawn: bool,
    user_ranges: Vec<(f64, f64)>,
    read: HashMap<Key, Vec<Symbol>>,
    pending: Option<Pending>,
    /// Reading ahead (wanted): the staves a dry run of the layout asked for,
    /// each with its input, and what the transformer read on them, kept until
    /// the layout really asks for that staff in the same way.
    gather: Option<Vec<(Pending, Vec<f32>, (usize, usize))>>,
    wanted: Vec<Pending>,
    ahead: HashMap<Asked, Vec<Symbol>>,
    input: Vec<f32>,
    input_dims: (usize, usize),
    vocab: Vocab,
    /// The input image's size over the photo's (1, or less when the app sent
    /// a smaller copy to save memory): positions are given on the photo.
    shrink: f64,
}

impl Reader for Page {
    /// staff_parsing.parse_staff_image with runner.py's _parse_staff_image_once:
    /// each staff is read once per page, the first time it's asked for.
    fn read(&mut self, staff: &Staff, grand: bool, regions: &Regions) -> Result<Vec<Symbol>, Stop> {
        let k = key(staff);
        if let Some(s) = self.read.get(&k) {
            return Ok(s.clone());
        }
        let asked: Asked = (k, regions.extents.iter().flat_map(|c| [(c.0.to_bits(), c.1.to_bits()), (c.2.to_bits(), c.3.to_bits())]).collect(), grand);
        // read ahead, asked for in the same way: as if read now
        if let Some(s) = self.ahead.remove(&asked) {
            self.read.insert(k, s.clone());
            return Ok(s);
        }
        if self.gather.as_ref().is_some_and(|g| g.iter().any(|w| w.0.asked == asked)) {
            return Ok(vec![]);
        }
        let prepared = prepare_staff(staff, &self.gray, regions)?;
        let (upper, lower) = match staff.halves.as_deref() {
            Some((a, b)) => (a, b),
            None => (staff, staff),
        };
        let bx = |st: &Staff| {
            let (x0, y0) = self.to_input((st.min_x, st.min_y));
            let (x1, y1) = self.to_input((st.max_x, st.max_y));
            [x0, y0, x1, y1]
        };
        let boxes = [bx(upper), bx(lower)];
        let pending = Pending { key: k, asked, grand, mapping: prepared.mapping, boxes };
        let (input, dims) = (to_model_input(&prepared.canvas), (prepared.canvas.h, prepared.canvas.w));
        // a dry run: noted, and the layout goes on as if the staff were empty
        if let Some(g) = &mut self.gather {
            g.push((pending, input, dims));
            return Ok(vec![]);
        }
        self.input = input;
        self.input_dims = dims;
        self.pending = Some(pending);
        Err(Stop::Need)
    }
    fn to_input(&self, p: (f64, f64)) -> (f64, f64) {
        let (x, y) = self.mapping.as_ref().unwrap().apply(p);
        (x / self.shrink, y / self.shrink)
    }
    /// Looked for on the page's picture, past the line that starts the system:
    /// ink all the way down the gap, at a slight lean at most, with paper
    /// either side (a stem, a slur or a word doesn't reach across).
    fn barlines_through(&self, upper: &Staff, lower: &Staff) -> usize {
        // a drawing's grand staffs are its braces: not looked for again
        if self.drawn {
            return usize::MAX;
        }
        let unit = homr_rs::braces::unit_size(upper);
        let line = |s: &Staff, x: f64, n: usize| s.grid.iter().min_by(|p, q| (p.x - x).abs().total_cmp(&(q.x - x).abs())).and_then(|p| p.y.get(n)).copied();
        let grey = |x: f64, y: f64| -> f64 {
            let (x, y) = (x.round(), y.round());
            if x < 0.0 || y < 0.0 || x >= self.gray.w as f64 || y >= self.gray.h as f64 {
                return 255.0;
            }
            self.gray.data[y as usize * self.gray.w + x as usize] as f64
        };
        let (mut found, mut last) = (0, f64::NEG_INFINITY);
        let mut x = upper.min_x.max(lower.min_x) + 4.0 * unit;
        let end = upper.max_x.min(lower.max_x) + unit;
        while x < end {
            x += 1.0;
            if x - last <= 2.0 * unit {
                continue;
            }
            let (Some(top), Some(bottom)) = (line(upper, x, 4), line(lower, x, 0)) else { continue };
            let (top, gap) = (top + 0.5 * unit, bottom - top - unit);
            if gap < unit {
                continue;
            }
            let steps = (gap / 2.0).ceil() as usize;
            let lean = (gap * 0.08).ceil() as i64;
            let through = (-lean..=lean).any(|dx| {
                let dark = (0..=steps)
                    .filter(|&i| {
                        let f = i as f64 / steps as f64;
                        let (x, y) = (x + f * dx as f64, top + f * gap);
                        let ink = grey(x - 1.0, y).min(grey(x, y)).min(grey(x + 1.0, y));
                        ink < 0.88 * (grey(x - 0.6 * unit, y) + grey(x + 0.6 * unit, y)) / 2.0
                    })
                    .count();
                dark as f64 >= 0.93 * (steps + 1) as f64
            });
            if through {
                found += 1;
                last = x;
            }
        }
        found
    }
}

/// runner.py's build_image_position patch: the voice homr's model gave the
/// note, and where its staff is on the photo.
fn note_comments(s: &Symbol) -> Vec<String> {
    let mut out = vec![format!(" homr-voice: {} ", s.position)];
    if !s.extra.is_empty() {
        out.push(format!(" staff-box: {} ", s.extra.join(", ")));
    }
    out
}

impl Page {
    pub fn open(bgr: Bgr, user_ranges: Vec<(f64, f64)>, shrink: f64) -> Page {
        // preprocess(), keeping the cropped size: positions map back through it
        let (cropped, crop) = autocrop(&bgr);
        let gray = clahe(&bgr_to_gray(&resize_image(&cropped)));
        Page::with(gray, (cropped.h, cropped.w), crop, user_ranges, shrink)
    }

    /// A program-made PDF's page (bgr: the page rendered whole), its staffs
    /// from the PDF's drawing (drawn.rs) instead of segnet. Err when the
    /// drawing doesn't lie on the picture or gives no staffs: read it with
    /// segnet then.
    pub fn open_drawn(bgr: Bgr, user_ranges: Vec<(f64, f64)>, shrink: f64, d: &drawn::Drawing) -> Result<Page, String> {
        let k = bgr.w as f64 / d.width; // pixels per point
        let (cropped, crop) = autocrop(&bgr);
        drop(bgr);
        let pre = bgr_to_gray(&resize_image(&cropped));
        let (h, w) = (pre.h, pre.w);
        let (sx, sy) = (w as f64 / cropped.w as f64, h as f64 / cropped.h as f64);
        let to = |x: f64, y: f64| ((x * k - crop.0 as f64) * sx, (y * k - crop.1 as f64) * sy);
        let ink = |x: i64, y: i64| pre.data[y as usize * w + x as usize] < 170;
        if !drawn::on_the_page(d, &ink, h, w, &to) {
            return Err("the drawing isn't on the page".into());
        }
        let classes = drawn::paint(d, &ink, h, w, &to, k * sx);
        let multi = drawn::systems(d, &ink, &to)?;
        let gray = clahe(&pre);
        drop(pre);
        let mut page = Page::with(gray, (cropped.h, cropped.w), crop, user_ranges, shrink);
        let m = postprocess(masks(&classes, h, w), &mut page.gray);
        drop(classes);
        page.mapping = Some(PageMapping { cropped: page.cropped, preprocessed: (h, w), crop: (crop.0 as f64, crop.1 as f64) });
        drop(m);
        page.multi = multi;
        page.drawn = true;
        Ok(page)
    }

    fn with(gray: Gray, cropped: (usize, usize), crop: (usize, usize), user_ranges: Vec<(f64, f64)>, shrink: f64) -> Page {
        let origins = tile_origins(gray.h, gray.w);
        Page {
            cropped,
            crop,
            gray,
            origins,
            mapping: None,
            multi: vec![],
            beside: vec![],
            drawn: false,
            user_ranges,
            read: HashMap::new(),
            pending: None,
            gather: None,
            wanted: vec![],
            ahead: HashMap::new(),
            input: vec![],
            input_dims: (0, 0),
            vocab: Vocab::default(),
            shrink,
        }
    }

    pub fn tiles(&self) -> usize {
        self.origins.len()
    }

    pub fn tile(&self, i: usize) -> Vec<f32> {
        let (y, x) = self.origins[i];
        tile_input(&self.gray, y, x)
    }

    /// The segmentation (each tile's class map) to the page's staffs, grouped
    /// into systems by homr's staff relation models.
    pub fn segment(&mut self, classes: &[Vec<u8>], models: &RelationModels) -> Result<(), String> {
        let (h, w) = (self.gray.h, self.gray.w);
        let merged = merge_tiles(classes, h, w);
        let m = postprocess(masks(&merged, h, w), &mut self.gray);
        self.mapping = Some(PageMapping { cropped: self.cropped, preprocessed: (h, w), crop: (self.crop.0 as f64, self.crop.1 as f64) });
        let pm = PageMasks { h, w, preprocessed: &self.gray.data, notehead: &m.notehead, symbols: &m.symbols, staff: &m.staff, clefs_keys: &m.clefs_keys, stem_rests: &m.stems_rest };
        (self.multi, self.beside) = analyse_page(&pm, models)?;
        Ok(())
    }

    /// Ok(Some(xml)) when done, Ok(None) when a staff needs reading (input()).
    pub fn step(&mut self) -> Result<Option<String>, String> {
        let rows: Vec<Row> = self.multi.iter().map(|m| Row { staffs: m.staffs.iter().cloned().zip(m.grand.iter().copied()).collect() }).collect();
        let ranges = self.user_ranges.clone();
        match parse_staffs_by_layout(rows, &ranges, self) {
            Err(Stop::Need) => Ok(None),
            Err(Stop::Error(e)) => Err(e),
            Ok(voices) => {
                let voices: Vec<Vec<Symbol>> = voices.into_iter().map(drop_false_key_changes).collect();
                let opts = XmlOptions { note_comments: Some(note_comments) };
                generate_xml_with(&voices, "", opts).map(Some)
            }
        }
    }

    /// As JSON: the systems top to bottom, per system its staves (a grand
    /// staff as its two halves), each [x0, y0, x1, y1] on the input image;
    /// and the parts they give, as each part's staves (1, or 2 for a grand staff).
    /// Where another page is beside it, to its right, that one's staves too ("beside").
    pub fn layout(&self) -> String {
        let rows: Vec<Row> = self.multi.iter().map(|m| Row { staffs: m.staffs.iter().cloned().zip(m.grand.iter().copied()).collect() }).collect();
        let (systems, parts) = layout_systems(rows, &self.user_ranges, self);
        let bx = |st: &Staff| {
            let (x0, y0) = self.to_input((st.min_x, st.min_y));
            let (x1, y1) = self.to_input((st.max_x, st.max_y));
            format!("[{},{},{},{}]", x0.round(), y0.round(), x1.round(), y1.round())
        };
        let sys: Vec<String> = systems
            .iter()
            .map(|r| {
                let staves: Vec<String> = r
                    .staffs
                    .iter()
                    .flat_map(|(st, _)| match st.halves.as_deref() {
                        Some((a, b)) => vec![bx(a), bx(b)],
                        None => vec![bx(st)],
                    })
                    .collect();
                format!("[{}]", staves.join(","))
            })
            .collect();
        let parts: Vec<&str> = parts.iter().map(|&g| if g { "2" } else { "1" }).collect();
        let beside: Vec<String> = self.beside.iter().map(bx).collect();
        let beside = if beside.is_empty() { String::new() } else { format!(",\"beside\":[{}]", beside.join(",")) };
        format!("{{\"systems\":[{}],\"parts\":[{}]{}}}", sys.join(","), parts.join(","), beside)
    }

    pub fn input(&self) -> (&[f32], (usize, usize)) {
        (&self.input, self.input_dims)
    }

    /// What the transformer read on the pending staff: per step its six
    /// tokens (rhythm, pitch, lift, position, articulation, slur) and its
    /// attention (the first two values are the symbol's position).
    pub fn staff_result(&mut self, tokens: &[i32], attention: &[f32]) {
        let p = self.pending.take().expect("no staff pending");
        let symbols = self.symbols(&p, tokens, attention);
        self.read.insert(p.key, symbols);
    }

    /// For a host that can read several staves at once (a native app's
    /// threads, or a browser's GPU and processor): the inputs of the staves the layout would ask for next, found
    /// by running it with every unread staff empty. Their readings go to
    /// wanted_results, in the same order. Empty: step() needs nothing more that
    /// can be told ahead. The result is the same as reading one staff at a
    /// time: a reading is used only where step() asks for that staff with the
    /// same neighbours and kind as here (else it asks again, as before).
    pub fn wanted(&mut self) -> Vec<(Vec<f32>, (usize, usize))> {
        self.gather = Some(vec![]);
        let rows: Vec<Row> = self.multi.iter().map(|m| Row { staffs: m.staffs.iter().cloned().zip(m.grand.iter().copied()).collect() }).collect();
        let ranges = self.user_ranges.clone();
        let _ = parse_staffs_by_layout(rows, &ranges, self);
        let (pending, inputs): (Vec<_>, Vec<_>) = self.gather.take().unwrap().into_iter().map(|(p, input, dims)| (p, (input, dims))).unzip();
        self.wanted = pending;
        inputs
    }

    /// What the transformer read on wanted()'s staves: per staff its tokens
    /// and attention, as staff_result takes them.
    pub fn wanted_results(&mut self, results: &[(Vec<i32>, Vec<f32>)]) {
        let wanted = std::mem::take(&mut self.wanted);
        assert_eq!(wanted.len(), results.len(), "a reading for each staff wanted");
        for (p, (tokens, attention)) in wanted.into_iter().zip(results) {
            let symbols = self.symbols(&p, tokens, attention);
            self.ahead.insert(p.asked, symbols);
        }
    }

    fn symbols(&self, p: &Pending, tokens: &[i32], attention: &[f32]) -> Vec<Symbol> {
        let steps = tokens.len() / 6;
        let per = if steps > 0 { attention.len() / steps } else { 0 };
        let mut symbols = Vec::new();
        for i in 0..steps {
            let t = &tokens[i * 6..i * 6 + 6];
            let coords: Vec<f64> = attention[i * per..(i + 1) * per].iter().map(|&v| v as f64).collect();
            if let Some(s) = self.vocab.symbol([t[0] as usize, t[1] as usize, t[2] as usize, t[3] as usize, t[4] as usize, t[5] as usize], Some(coords)) {
                symbols.push(s);
            }
        }
        // predict_best: a single staff keeps the upper voices only
        if !p.grand {
            symbols.retain(|s| !is_lower(&s.position));
        }
        for s in &mut symbols {
            if let Some(c) = symbol_center(s) {
                s.image_coordinates = Some(self.to_input(p.mapping.to_page(c)));
            }
            if s.rhythm.starts_with("note") || s.rhythm.starts_with("rest") {
                let b = p.boxes[is_lower(&s.position) as usize];
                s.extra = b.iter().map(|v| format!("{}", v.round_ties_even() as i64)).collect();
            }
        }
        symbols
    }
}

// ---- WebAssembly interface (no bindings generator: plain exports) ----

thread_local! {
    static PAGE: RefCell<Option<Page>> = const { RefCell::new(None) };
    static MSG: RefCell<String> = const { RefCell::new(String::new()) };
    static BUF: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
    /// Reading ahead: the staves page_wanted found, and what's been read on them.
    static WANTED: RefCell<Vec<(Vec<f32>, (usize, usize))>> = const { RefCell::new(Vec::new()) };
    static READINGS: RefCell<Vec<(Vec<i32>, Vec<f32>)>> = const { RefCell::new(Vec::new()) };
    /// homr's staff relation models (relations_load), kept for every page.
    static RELATIONS: RefCell<Option<RelationModels>> = const { RefCell::new(None) };
}

/// homr's two staff relation models (staff_pieces, staff_relations), each as
/// ONNX bytes from alloc (let go here), once before the first page_segment.
/// 0: loaded; -1: not (why in msg).
#[no_mangle]
pub unsafe extern "C" fn relations_load(pieces: *mut u8, n_pieces: usize, relations: *mut u8, n_relations: usize) -> i32 {
    let pieces = Vec::from_raw_parts(pieces, n_pieces, n_pieces);
    let relations = Vec::from_raw_parts(relations, n_relations, n_relations);
    match RelationModels::from_onnx(&pieces, &relations) {
        Ok(models) => {
            RELATIONS.with(|r| *r.borrow_mut() = Some(models));
            0
        }
        Err(e) => {
            set_msg(e);
            -1
        }
    }
}

fn set_msg(s: String) {
    MSG.with(|m| *m.borrow_mut() = s);
}

// A panic aborts (panic = "abort"), which the browser reports only as
// "unreachable", the same as running out of memory. The hook keeps the panic's
// message and place first, for the worker to read after the trap. Running out
// of memory doesn't come through here, so an empty message still means memory.
static PANIC: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

#[no_mangle]
pub extern "C" fn panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        if let Ok(mut p) = PANIC.try_lock() {
            *p = info.to_string().chars().take(300).collect();
        }
    }));
}

#[no_mangle]
pub extern "C" fn panic_ptr() -> *const u8 {
    PANIC.try_lock().map_or(std::ptr::null(), |p| p.as_ptr())
}

#[no_mangle]
pub extern "C" fn panic_len() -> usize {
    PANIC.try_lock().map_or(0, |p| p.len())
}

/// Once read: an old panic mustn't be taken for a later failure's.
#[no_mangle]
pub extern "C" fn panic_clear() {
    if let Ok(mut p) = PANIC.try_lock() {
        p.clear();
    }
}

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn dealloc(p: *mut u8, n: usize) {
    drop(Vec::from_raw_parts(p, 0, n));
}

#[no_mangle]
pub extern "C" fn msg_ptr() -> *const u8 {
    MSG.with(|m| m.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn msg_len() -> usize {
    MSG.with(|m| m.borrow().len())
}

#[no_mangle]
pub extern "C" fn buf_ptr() -> *const f32 {
    BUF.with(|b| b.borrow().as_ptr())
}

unsafe fn take_page(rgba: *mut u8, w: usize, h: usize, systems: *const f64, n_systems: usize, photo_w: usize) -> (Bgr, Vec<(f64, f64)>, f64) {
    let n = w * h;
    let mut data = Vec::from_raw_parts(rgba, n * 4, n * 4);
    for i in 0..n {
        let (r, g, b) = (data[4 * i], data[4 * i + 1], data[4 * i + 2]);
        data[3 * i..3 * i + 3].copy_from_slice(&[b, g, r]); // cv2.imread: BGR, alpha dropped
    }
    data.truncate(n * 3);
    let shrink = if photo_w > w { w as f64 / photo_w as f64 } else { 1.0 };
    let ranges = if n_systems > 0 { std::slice::from_raw_parts(systems, n_systems * 2).chunks_exact(2).map(|c| (c[0], c[1])).collect() } else { vec![] };
    (Bgr { w, h, data }, ranges, shrink)
}

/// The page as RGBA pixels, from alloc(w * h * 4): the reader takes them over
/// (no dealloc), and turns them into BGR in place, not into a second copy of
/// the photo (36 MB for a phone's 12 MP). photo_w: the photo's width, when the
/// app sent a smaller copy (positions are given on the photo), else w or 0.
/// systems: (top, bottom, top, bottom, ...) as f64s, the user's systems if fixed.
#[no_mangle]
pub unsafe extern "C" fn page_open(rgba: *mut u8, w: usize, h: usize, systems: *const f64, n_systems: usize, photo_w: usize) -> i32 {
    let (bgr, ranges, shrink) = take_page(rgba, w, h, systems, n_systems, photo_w);
    let page = Page::open(bgr, ranges, shrink);
    let n = page.tiles();
    PAGE.with(|p| *p.borrow_mut() = Some(page));
    n as i32
}

/// page_open for a program-made PDF's page, with its drawing (drawn.rs's
/// Drawing::parse, n f64s at drawing): its staffs are found from that, so no
/// tiles, page_segment or segnet. 0: done (page_layout and page_step follow);
/// -1: not usable (why in msg); the pixels are let go, so the worker copies
/// them in again for page_open.
#[no_mangle]
pub unsafe extern "C" fn page_open_drawn(rgba: *mut u8, w: usize, h: usize, systems: *const f64, n_systems: usize, photo_w: usize, drawing: *const f64, n: usize) -> i32 {
    // The pixels are taken first, whatever comes of it: on -1 the worker copies
    // them in again (a drawing that didn't parse would leave these behind).
    let (bgr, ranges, shrink) = take_page(rgba, w, h, systems, n_systems, photo_w);
    let d = match drawn::Drawing::parse(std::slice::from_raw_parts(drawing, n)) {
        Ok(d) => d,
        Err(e) => {
            set_msg(e);
            return -1;
        }
    };
    match Page::open_drawn(bgr, ranges, shrink, &d) {
        Ok(page) => {
            PAGE.with(|p| *p.borrow_mut() = Some(page));
            0
        }
        Err(e) => {
            set_msg(e);
            -1
        }
    }
}

#[no_mangle]
pub extern "C" fn tile(i: usize) -> *const f32 {
    let t = PAGE.with(|p| p.borrow().as_ref().unwrap().tile(i));
    BUF.with(|b| *b.borrow_mut() = t);
    buf_ptr()
}

/// classes: one u8 class map (320x320) per tile, in tile order.
#[no_mangle]
pub unsafe extern "C" fn page_segment(classes: *const u8) -> i32 {
    PAGE.with(|p| {
        let mut p = p.borrow_mut();
        let page = p.as_mut().unwrap();
        let all = std::slice::from_raw_parts(classes, page.tiles() * WIN * WIN);
        let maps: Vec<Vec<u8>> = all.chunks_exact(WIN * WIN).map(|c| c.to_vec()).collect();
        let done = RELATIONS.with(|r| match r.borrow().as_ref() {
            Some(models) => page.segment(&maps, models),
            None => Err("homr's staff relation models aren't loaded".into()),
        });
        match done {
            Ok(()) => 0,
            Err(e) => {
                set_msg(e);
                -1
            }
        }
    })
}

/// Drops the open page, so the next page_open reuses its memory in the same
/// instance (WebAssembly memory never shrinks; with a fresh instance per page,
/// the old one waited for Safari to free it, and the next page's opening went
/// on top of it: about 1 GB for a moment on the iPhone simulator, 0.75 GB with
/// this).
#[no_mangle]
pub extern "C" fn page_close() {
    PAGE.with(|p| *p.borrow_mut() = None);
    BUF.with(|b| *b.borrow_mut() = Vec::new());
}

/// After page_segment: the page's systems (Page::layout) in msg.
#[no_mangle]
pub extern "C" fn page_layout() -> usize {
    let json = PAGE.with(|p| p.borrow().as_ref().unwrap().layout());
    let n = json.len();
    set_msg(json);
    n
}

#[no_mangle]
pub extern "C" fn page_step() -> i32 {
    PAGE.with(|p| {
        let mut p = p.borrow_mut();
        let page = p.as_mut().unwrap();
        match page.step() {
            Ok(Some(xml)) => {
                set_msg(xml);
                0
            }
            Ok(None) => {
                let (data, _) = page.input();
                BUF.with(|b| *b.borrow_mut() = data.to_vec());
                1
            }
            Err(e) => {
                set_msg(e);
                -1
            }
        }
    })
}

/// Page::wanted: how many staves can be read ahead (0: none that can be told).
/// Each one's input comes from wanted_input, its reading goes to wanted_result,
/// in order; with the last one's in, the page has them all.
#[no_mangle]
pub extern "C" fn page_wanted() -> usize {
    let inputs = PAGE.with(|p| p.borrow_mut().as_mut().unwrap().wanted());
    let n = inputs.len();
    READINGS.with(|r| r.borrow_mut().clear());
    WANTED.with(|w| *w.borrow_mut() = inputs);
    n
}

/// Staff i's input, as page_step leaves one (buf_ptr): its number of values.
/// Given once: it isn't kept.
#[no_mangle]
pub extern "C" fn wanted_input(i: usize) -> usize {
    let data = WANTED.with(|w| std::mem::take(&mut w.borrow_mut()[i].0));
    let n = data.len();
    BUF.with(|b| *b.borrow_mut() = data);
    n
}

#[no_mangle]
pub unsafe extern "C" fn wanted_result(tokens: *const i32, n_tokens: usize, attention: *const f32, n_attention: usize) {
    let t = std::slice::from_raw_parts(tokens, n_tokens).to_vec();
    let a = std::slice::from_raw_parts(attention, n_attention).to_vec();
    let all = READINGS.with(|r| {
        let mut r = r.borrow_mut();
        r.push((t, a));
        (r.len() == WANTED.with(|w| w.borrow().len())).then(|| std::mem::take(&mut *r))
    });
    if let Some(readings) = all {
        WANTED.with(|w| w.borrow_mut().clear());
        PAGE.with(|p| p.borrow_mut().as_mut().unwrap().wanted_results(&readings));
    }
}

#[no_mangle]
pub extern "C" fn staff_input_h() -> usize {
    PAGE.with(|p| p.borrow().as_ref().unwrap().input_dims.0)
}

#[no_mangle]
pub extern "C" fn staff_input_w() -> usize {
    PAGE.with(|p| p.borrow().as_ref().unwrap().input_dims.1)
}

#[no_mangle]
pub unsafe extern "C" fn staff_result(tokens: *const i32, n_tokens: usize, attention: *const f32, n_attention: usize) {
    let t = std::slice::from_raw_parts(tokens, n_tokens);
    let a = std::slice::from_raw_parts(attention, n_attention);
    PAGE.with(|p| p.borrow_mut().as_mut().unwrap().staff_result(t, a));
}
