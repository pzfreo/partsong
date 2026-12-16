//! iPhone and iPad: reading on while the app is out of sight.
//!
//! Two things are asked of the system, from the first page's request to 3 s
//! after the last's answer (lib.rs, KeptGoing): the half-minute any app may
//! have to finish what it was doing (a background task), and, from iOS 26, a
//! "continued processing" task: work the singer began, shown by the system
//! with its progress while it carries on (BGContinuedProcessingTask; its name
//! is permitted in Info.ios.plist, after the app's id). Before iOS 26 the
//! app reads only while it is on the screen, bar that half minute.
//!
//! The task's start and end run on the main queue; its progress is told from the
//! reader's threads.

use block2::RcBlock;
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2::msg_send;
use objc2_foundation::NSString;
use std::ffi::{c_char, c_int, c_void};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

extern "C" {
    fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void;
    static _dispatch_main_q: c_void;
    fn dispatch_async_f(queue: *const c_void, context: *mut c_void, work: extern "C" fn(*mut c_void));
}

/// The task's name: the app's own id, then .read.score (Info.ios.plist permits
/// the id's .read.*, whatever the id: a trial build has another).
fn name() -> Retained<NSString> {
    let id: Option<Retained<NSString>> = unsafe {
        AnyClass::get(c"NSBundle").and_then(|class| {
            let bundle: *mut AnyObject = msg_send![class, mainBundle];
            msg_send![bundle, bundleIdentifier]
        })
    };
    NSString::from_str(&format!("{}.read.score", id.map(|s| s.to_string()).unwrap_or_default()))
}

struct Task(Retained<AnyObject>);
unsafe impl Send for Task {}

/// A read is under way (so a task that starts late knows whether it is still wanted).
static WANTED: AtomicBool = AtomicBool::new(false);
static REGISTERED: AtomicBool = AtomicBool::new(false);
/// A task has been asked for and hasn't ended.
static ASKED: AtomicBool = AtomicBool::new(false);
static TASK: Mutex<Option<Task>> = Mutex::new(None);
/// The half-minute task's number (0: none).
static SHORT: AtomicUsize = AtomicUsize::new(0);
/// Bits of the page being read that are done (work), and when they were last shown.
static BITS: AtomicUsize = AtomicUsize::new(0);
static SHOWN: Mutex<Option<std::time::Instant>> = Mutex::new(None);
/// Finding the systems, not reading the notes.
static FINDING: AtomicBool = AtomicBool::new(false);
/// Some page had music on it; and the read failed, on the page after those done.
static MUSIC: AtomicBool = AtomicBool::new(false);
static FAILED: AtomicBool = AtomicBool::new(false);
/// Pages read (or their systems found), and pages in all.
static PAGES: Mutex<(u64, u64)> = Mutex::new((0, 0));
/// For the reader's log: what the system said to each step.
static SAID: Mutex<Vec<String>> = Mutex::new(Vec::new());
static ALL: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// When the read under way began.
static BEGAN: Mutex<Option<std::time::Instant>> = Mutex::new(None);

fn say(line: String) {
    let secs = BEGAN.lock().unwrap_or_else(|e| e.into_inner()).map_or(0, |t| t.elapsed().as_secs());
    let line = format!("{line} ({secs} s in)");
    eprintln!("away: {line}");
    let mut said = SAID.lock().unwrap_or_else(|e| e.into_inner());
    if said.len() == 12 {
        said.remove(0);
    }
    said.push(line.clone());
    let mut all = ALL.lock().unwrap_or_else(|e| e.into_inner());
    if all.len() == 30 {
        all.remove(0);
    }
    all.push(line);
}

/// Every line since the app began (the last 30), for a test.
pub fn all() -> Vec<String> {
    ALL.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// What has been said since the last asking (the reader's log has it once).
pub fn said() -> Vec<String> {
    std::mem::take(&mut *SAID.lock().unwrap_or_else(|e| e.into_inner()))
}

fn on_main(work: extern "C" fn(*mut c_void)) {
    unsafe { dispatch_async_f(&_dispatch_main_q, std::ptr::null_mut(), work) }
}

pub fn keep(on: bool) {
    on_main(if on { start } else { stop })
}

/// The app is in sight again: the half minute, once used up, is had anew, and
/// so is a task the system ended.
pub fn back() {
    extern "C" fn again(none: *mut c_void) {
        if WANTED.load(Ordering::SeqCst) {
            start(none);
        }
    }
    on_main(again)
}

fn begin_short() {
    if SHORT.load(Ordering::SeqCst) != 0 {
        return;
    }
    unsafe {
        if let Some(class) = AnyClass::get(c"UIApplication") {
            let app: *mut AnyObject = msg_send![class, sharedApplication];
            let ended = RcBlock::new(|| end_short("its time ran out"));
            let n: usize = msg_send![app, beginBackgroundTaskWithName: &*NSString::from_str("Reading music"), expirationHandler: &*ended];
            SHORT.store(n, Ordering::SeqCst);
        }
    }
}

/// The system has the read's task going: it goes on out of sight.
pub fn going() -> bool {
    TASK.lock().unwrap_or_else(|e| e.into_inner()).is_some()
}

/// Pages read of the pages in all: the system shows it, and is slower to stop work that is getting on.
/// step: the one that begins with this.
pub fn progress(done: u64, total: u64, step: Option<&str>) {
    if let Some(step) = step {
        FINDING.store(step == "finding", Ordering::SeqCst);
        BITS.store(0, Ordering::SeqCst);
        MUSIC.store(done > 0, Ordering::SeqCst);
        FAILED.store(false, Ordering::SeqCst);
        *PAGES.lock().unwrap_or_else(|e| e.into_inner()) = (done, total);
    } else {
        // (the page, stopped out of sight, catches up with pages counted here: never back)
        let mut pages = PAGES.lock().unwrap_or_else(|e| e.into_inner());
        *pages = (if pages.1 == total { done.max(pages.0) } else { done }, total);
    }
    show_all();
}

/// One more page read, counted here: the page can't say so while it is out of sight.
/// music: whether it had any.
pub fn page_read(music: bool) {
    MUSIC.fetch_or(music, Ordering::SeqCst);
    {
        let mut pages = PAGES.lock().unwrap_or_else(|e| e.into_inner());
        pages.0 = (pages.0 + 1).min(pages.1);
        BITS.store(0, Ordering::SeqCst);
    }
    show_all();
}

/// The read has failed, and stops at this page.
pub fn failed() {
    FAILED.store(true, Ordering::SeqCst);
    show_all();
}

/// A bit more of the page read (the reader's on_work, from its threads): shown
/// once a second. A page out of sight took over half a minute, and the system
/// ends a task it sees no progress from.
pub fn work() {
    works(1);
}

/// So many bits of it at once.
pub fn works(bits: usize) {
    BITS.fetch_add(bits, Ordering::SeqCst);
    {
        let mut shown = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
        if shown.is_some_and(|t| t.elapsed().as_millis() < 1000) {
            return;
        }
        *shown = Some(std::time::Instant::now());
    }
    if let Some(task) = TASK.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        count(&task.0);
    }
}

fn show_all() {
    if let Some(task) = TASK.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        show(&task.0);
    }
}

/// How far the read has got: finding the systems is the first half and the notes
/// the second, since one task has both when the singer goes straight on, and the
/// system ended one whose progress went back to nothing. In millionths of a page. How many staves a page
/// has isn't known till it is read: its bits (some 37 a staff; finding the
/// systems, some 50 tiles a page) near the page's end without reaching it, and
/// still move on a page of 60 staves.
/// Never quite done: ending the task says that.
fn count(task: &AnyObject) {
    let (done, total) = *PAGES.lock().unwrap_or_else(|e| e.into_inner());
    if total == 0 {
        return;
    }
    let finding = FINDING.load(Ordering::SeqCst);
    let (before, most) = if finding { (0, 25.0) } else { (total, 200.0) };
    let bits = BITS.load(Ordering::SeqCst) as f64;
    let part = 950_000.0 * bits / (bits + most);
    unsafe {
        let progress: *mut AnyObject = msg_send![task, progress];
        if !progress.is_null() {
            let _: () = msg_send![progress, setTotalUnitCount: (total * 2_000_000) as i64];
            let _: () = msg_send![progress, setCompletedUnitCount: ((before + done.min(total)) * 1_000_000 + part as u64).clamp(1, (before + total) * 1_000_000 - 1) as i64];
        }
    }
}

fn show(task: &AnyObject) {
    let (done, total) = *PAGES.lock().unwrap_or_else(|e| e.into_inner());
    if total == 0 {
        return;
    }
    count(task);
    let finding = FINDING.load(Ordering::SeqCst);
    // (once the systems are found the singer has them to check, before the notes are read)
    let (title, line) = match (finding, done >= total) {
        _ if FAILED.load(Ordering::SeqCst) => (format!("Couldn't read page {}", (done + 1).min(total)), "Open Partsong to see why".to_string()),
        (_, true) if !MUSIC.load(Ordering::SeqCst) => ("No music found".to_string(), "Open Partsong to see why".to_string()),
        (true, true) => ("Ready for you to check".to_string(), "Open Partsong to carry on".to_string()),
        (false, true) => ("Your score is ready".to_string(), "Open Partsong to see it".to_string()),
        (true, false) => ("Finding the lines of music".to_string(), format!("Page {} of {total}", done + 1)),
        (false, false) => ("Reading your music".to_string(), format!("Page {} of {total}", done + 1)),
    };
    unsafe {
        let _: () = msg_send![task, updateTitle: &*NSString::from_str(&title), subtitle: &*NSString::from_str(&line)];
    }
}

extern "C" fn start(_: *mut c_void) {
    if !WANTED.swap(true, Ordering::SeqCst) {
        *BEGAN.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
    }
    begin_short();
    unsafe {
        // (linking it from here doesn't reach Xcode's link of the app, so it is opened by name; 1: RTLD_LAZY)
        dlopen(c"/System/Library/Frameworks/BackgroundTasks.framework/BackgroundTasks".as_ptr(), 1);
        let (Some(request), Some(scheduler)) = (AnyClass::get(c"BGContinuedProcessingTaskRequest"), AnyClass::get(c"BGTaskScheduler")) else {
            return say("this iOS has no continued task (before 26): reading only while on the screen".into());
        };
        if ASKED.swap(true, Ordering::SeqCst) {
            return; // (the last read's task is still going: this read has it)
        }
        let scheduler: *mut AnyObject = msg_send![scheduler, sharedScheduler];
        let name = name();
        if !REGISTERED.swap(true, Ordering::SeqCst) {
            // (once only: a second registration of a name ends the app)
            let begun = RcBlock::new(|task: NonNull<AnyObject>| begun(task));
            let ok: Bool = msg_send![scheduler, registerForTaskWithIdentifier: &*name, usingQueue: (&_dispatch_main_q as *const c_void).cast::<AnyObject>(), launchHandler: &*begun];
            if !ok.as_bool() {
                ASKED.store(false, Ordering::SeqCst);
                return say("the task's name was refused (not in the app's permitted names)".into());
            }
        }
        let made: Allocated<AnyObject> = msg_send![request, alloc];
        let made: Option<Retained<AnyObject>> =
            msg_send![made, initWithIdentifier: &*name, title: &*NSString::from_str("Reading your music"), subtitle: &*NSString::from_str("Partsong")];
        let Some(made) = made else {
            ASKED.store(false, Ordering::SeqCst);
            return say("the task's request couldn't be made".into());
        };
        let mut error: *mut AnyObject = std::ptr::null_mut();
        let ok: Bool = msg_send![scheduler, submitTaskRequest: &*made, error: &mut error as *mut *mut AnyObject];
        if ok.as_bool() {
            say("continued task asked for".into());
        } else {
            ASKED.store(false, Ordering::SeqCst);
            let (code, why) = if error.is_null() {
                (0, String::new())
            } else {
                let code: isize = msg_send![error, code];
                let why: Retained<NSString> = msg_send![error, localizedDescription];
                (code, why.to_string())
            };
            say(format!("continued task refused: {code} {why}"));
        }
    }
}

/// The system has started the task.
fn begun(task: NonNull<AnyObject>) {
    let Some(task) = (unsafe { Retained::retain(task.as_ptr()) }) else { return };
    if !WANTED.load(Ordering::SeqCst) {
        // (the read ended before the task began)
        ASKED.store(false, Ordering::SeqCst);
        let _: () = unsafe { msg_send![&*task, setTaskCompletedWithSuccess: true] };
        return say("continued task began after the read had ended".into());
    }
    let ended = RcBlock::new(|| {
        // (the singer stopped it where the system shows it, or the system did: the read
        // itself goes on for as long as the app is let run)
        if let Some(task) = TASK.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _: () = unsafe { msg_send![&*task.0, setTaskCompletedWithSuccess: false] };
        }
        ASKED.store(false, Ordering::SeqCst);
        say("continued task ended by the system or the singer".into());
    });
    let _: () = unsafe { msg_send![&*task, setExpirationHandler: &*ended] };
    show(&task);
    *TASK.lock().unwrap_or_else(|e| e.into_inner()) = Some(Task(task));
    say("continued task began".into());
}

extern "C" fn stop(_: *mut c_void) {
    WANTED.store(false, Ordering::SeqCst);
    if let Some(task) = TASK.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let well = !FAILED.load(Ordering::SeqCst);
        unsafe {
            let progress: *mut AnyObject = msg_send![&*task.0, progress];
            if well && !progress.is_null() {
                let total: i64 = msg_send![progress, totalUnitCount];
                let _: () = msg_send![progress, setCompletedUnitCount: total];
            }
            let _: () = msg_send![&*task.0, setTaskCompletedWithSuccess: well];
        }
        ASKED.store(false, Ordering::SeqCst);
        say(if well { "continued task done" } else { "continued task ended: the read failed" }.into());
    } else if ASKED.swap(false, Ordering::SeqCst) {
        // (asked for and not yet begun: withdrawn, so the next read asks afresh)
        unsafe {
            if let Some(class) = AnyClass::get(c"BGTaskScheduler") {
                let scheduler: *mut AnyObject = msg_send![class, sharedScheduler];
                let _: () = msg_send![scheduler, cancelTaskRequestWithIdentifier: &*name()];
                say("continued task withdrawn: the read ended before it began".into());
            }
        }
    }
    // (PAGES is left: the next step may have set its own already)
    end_short("the read ended");
}

fn end_short(why: &str) {
    let n = SHORT.swap(0, Ordering::SeqCst);
    if n == 0 {
        return;
    }
    if why != "the read ended" {
        say(format!("the half-minute task ended: {why}"));
    }
    unsafe {
        if let Some(class) = AnyClass::get(c"UIApplication") {
            let app: *mut AnyObject = msg_send![class, sharedApplication];
            let _: () = msg_send![app, endBackgroundTask: n];
        }
    }
}
