//! copyist's `layout_json` as a plain WebAssembly export: the PDF's bytes in
//! (from alloc), each page's drawing out as JSON (or the error) in msg.
use std::cell::RefCell;

thread_local! {
    static MSG: RefCell<String> = const { RefCell::new(String::new()) };
}

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// 0: the pages' drawing (a JSON array, one per page) in msg; -1: why not, in msg.
/// Takes the bytes back (no dealloc).
#[no_mangle]
pub unsafe extern "C" fn layout(p: *mut u8, n: usize) -> i32 {
    let bytes = Vec::from_raw_parts(p, n, n);
    let (r, s) = match fm_vector::layout_json(&bytes) {
        Ok(j) => (0, j),
        Err(e) => (-1, e),
    };
    MSG.with(|m| *m.borrow_mut() = s);
    r
}

/// copyist's own reading of the PDF, for a score it reads through: 0 with JSON in msg
/// ({"musicxml", "unread", "parts_left_out", "pages": [[w, h]...] in points, "bars": [{"bar", "page",
/// "system", "frame", "staves": [[staff, y0, y1]...]}], "marks": [{"bar", "staff", "page",
/// "at": [x, y], "pitch", "length"}]}, pages from 0, places in points from the page's top
/// left); -1: refused (why in msg). Takes the bytes back (no dealloc).
#[no_mangle]
pub unsafe extern "C" fn read(p: *mut u8, n: usize) -> i32 {
    let bytes = Vec::from_raw_parts(p, n, n);
    let (r, s) = match fm_vector::read_pdf_review(&bytes) {
        Ok(rv) => (0, review_json(&rv)),
        Err(e) => (-1, e.why),
    };
    MSG.with(|m| *m.borrow_mut() = s);
    r
}

fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

fn review_json(rv: &fm_vector::Review) -> String {
    let f = |v: f64| format!("{v:.2}");
    let pages: Vec<String> = rv.pages.iter().map(|p| format!("[{},{}]", f(p[0]), f(p[1]))).collect();
    let bars: Vec<String> = rv
        .bars
        .iter()
        .map(|b| {
            let st: Vec<String> = b.staves.iter().map(|(n, a, z)| format!("[{},{},{}]", esc(n), f(*a), f(*z))).collect();
            format!(
                "{{\"bar\":{},\"page\":{},\"system\":{},\"frame\":[{}],\"staves\":[{}]}}",
                esc(&b.bar),
                b.page,
                b.system,
                b.frame.iter().map(|&v| f(v)).collect::<Vec<_>>().join(","),
                st.join(",")
            )
        })
        .collect();
    let marks: Vec<String> = rv
        .marks
        .iter()
        .map(|m| {
            format!(
                "{{\"bar\":{},\"staff\":{},\"page\":{},\"at\":[{},{}],\"pitch\":{},\"length\":{}}}",
                esc(&m.bar),
                esc(&m.staff),
                m.page,
                f(m.at[0]),
                f(m.at[1]),
                esc(&m.pitch),
                esc(&m.length)
            )
        })
        .collect();
    // copyist leaves out what it takes for parts bound after the score: a guess that could cut a
    // score short, so Partsong doesn't take that reading
    let parts = rv.reading.notices.iter().any(|n| n.starts_with("left out: the parts bound after the score"));
    format!(
        "{{\"musicxml\":{},\"unread\":{},\"parts_left_out\":{},\"pages\":[{}],\"bars\":[{}],\"marks\":[{}]}}",
        esc(&rv.reading.musicxml),
        rv.reading.unread.len(),
        parts,
        pages.join(","),
        bars.join(","),
        marks.join(",")
    )
}

#[no_mangle]
pub extern "C" fn msg_ptr() -> *const u8 {
    MSG.with(|m| m.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn msg_len() -> usize {
    MSG.with(|m| m.borrow().len())
}
