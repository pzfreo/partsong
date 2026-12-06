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

#[no_mangle]
pub extern "C" fn msg_ptr() -> *const u8 {
    MSG.with(|m| m.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn msg_len() -> usize {
    MSG.with(|m| m.borrow().len())
}
