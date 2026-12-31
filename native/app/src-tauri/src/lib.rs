//! The app's native side: the reader (../../reader) behind three commands.
use partsong_native_reader::{Classes, Failed, PageIn, Reader};
use serde::Serialize;
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
#[cfg(target_os = "ios")]
mod away;
#[cfg(target_os = "ios")]
mod coreml;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_fs::FsExt;

static READER: OnceLock<Reader> = OnceLock::new();

/// A bundled model's bytes. One read at a time: on Android a bundled file is
/// an asset in the APK, and two read at once (the reader's models and the
/// page's, as the app opened) came back cut short ("truncated protobuf field").
fn model_bytes(app: &AppHandle, name: &str) -> Result<Vec<u8>, String> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let path = app.path().resolve(format!("models/{name}.onnx"), BaseDirectory::Resource).map_err(|e| e.to_string())?;
    // (the fs plugin: it reads an asset where the path is one)
    app.fs().read(&path).map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(any(target_os = "ios", target_os = "macos"))]
extern "C" {
    // libproc's, which the libc crate has for macOS only
    fn proc_pid_rusage(pid: i32, flavor: i32, buffer: *mut u64) -> i32;
}

/// The memory the system counts against the app, in bytes: on iOS and macOS its
/// footprint (phys_footprint, what iOS's limit is on), on Android its resident memory.
fn footprint() -> u64 {
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    unsafe {
        // rusage_info_v2: a 16-byte uuid, then 64-bit counts, ri_phys_footprint the eighth
        let mut info = [0u64; 64];
        if proc_pid_rusage(libc::getpid(), 2, info.as_mut_ptr()) == 0 {
            return info[9];
        }
    }
    #[cfg(any(target_os = "android", target_os = "linux"))]
    if let Ok(statm) = std::fs::read_to_string("/proc/self/statm") {
        if let Some(pages) = statm.split_whitespace().nth(1).and_then(|v| v.parse::<u64>().ok()) {
            return pages * unsafe { libc::sysconf(libc::_SC_PAGESIZE) } as u64;
        }
    }
    0
}

fn reader(app: &AppHandle) -> Result<&'static Reader, String> {
    // (a reader that failed to load isn't kept: the next read tries again)
    static LOADING: Mutex<()> = Mutex::new(());
    let _loading = LOADING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(reader) = READER.get() {
        #[cfg(target_os = "ios")]
        prepare_coreml(app);
        return Ok(reader);
    }
    let made = (|| {
            let model = |name: &str| model_bytes(app, name);
            // (PARTSONG_THREADS: for trying a phone's count of cores on a computer)
            let threads = std::env::var("PARTSONG_THREADS")
                .ok()
                .and_then(|t| t.parse().ok())
                .unwrap_or_else(|| std::thread::available_parallelism().map_or(4, |n| n.get()));
            let mut reader = Reader::new(&model("segnet")?, &model("encoder")?, &model("decoder")?, &model("pieces")?, &model("relations")?, threads)?;
            let app = app.clone();
            let page = app.clone();
            #[cfg(target_os = "ios")]
            let page_log = app.clone();
            reader.encode_elsewhere = Some(Box::new(move |image| encode_in_page(&app, image)));
            reader.segment_elsewhere = Some(Box::new(move |tiles, count| segment_in_page(&page, tiles, count)));
            // While the page's GPU encodes the staves (one after another): a
            // thread for each fast core and one more, each taking the next
            // staff as it comes free, for the decoders. (A phone with 5 fast
            // cores and 4 slow: staves on the slow cores held the page up.)
            let fast = fast_cores(threads);
            reader.staff_threads = Some(Box::new(move || if GPU.load(Ordering::Relaxed) && !HIDDEN_OFF.load(Ordering::Relaxed) { (fast + 1).min(threads + 1) } else { threads }));
            #[cfg(target_os = "ios")]
            {
                reader.on_work = Some(Box::new(away::work));
                let log = page_log.clone();
                let staff_log = page_log;
                reader.encode_elsewhere = Some(Box::new(move |staff| encode_by_coreml(&staff_log, staff)));
                reader.segment_page = Some(Box::new(move |tile, count, stop| segment_by_coreml(&log, tile, count, stop)));
            }
            Ok::<_, String>(reader)
    })()?;
    #[cfg(target_os = "ios")]
    prepare_coreml(app);
    Ok(READER.get_or_init(|| made))
}

/// iPhone and iPad: the staff finder and the encoder on the Neural Engine
/// (coreml.rs), once the system has each ready (the first time after the app is
/// installed it prepares them: half a minute on an iPhone SE); till then, and
/// if it fails, the processor's.
#[cfg(target_os = "ios")]
static STAFF_FINDER: OnceLock<Mutex<coreml::StaffFinder>> = OnceLock::new();
#[cfg(target_os = "ios")]
static ENCODER: OnceLock<Mutex<coreml::Encoder>> = OnceLock::new();

#[cfg(target_os = "ios")]
fn prepare_coreml(app: &AppHandle) {
    // (asked at every read: one that failed is tried again, three times in all)
    static PREPARING: Mutex<()> = Mutex::new(());
    static TRIES: AtomicU64 = AtomicU64::new(0);
    if STAFF_FINDER.get().is_some() && ENCODER.get().is_some() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let Ok(_preparing) = PREPARING.try_lock() else { return };
        let wanted = (STAFF_FINDER.get().is_none(), ENCODER.get().is_none());
        if wanted == (false, false) || TRIES.fetch_add(1, Ordering::Relaxed) >= 3 {
            return;
        }
        let model = |name: &str| app.path().resolve(format!("models/{name}.mlmodelc"), BaseDirectory::Resource).map_err(|e| e.to_string());
        let on = coreml::CPU_AND_NEURAL_ENGINE;
        // (each is asked once here: the first answer is the slow one, and one that fails isn't used)
        if wanted.0 {
            let t = std::time::Instant::now();
            let finder = model("segnet").and_then(|p| coreml::StaffFinder::load(&p, on)).and_then(|f| f.classes(&vec![200.0; 3 * TILE]).map(|_| f));
            to_log(&app, &format!("The staff finder on the Neural Engine: {} ({} ms)", finder.as_ref().err().map_or("ready", |e| e), t.elapsed().as_millis()));
            if let Ok(f) = finder {
                let _ = STAFF_FINDER.set(Mutex::new(f));
            }
        }
        if wanted.1 {
            let t = std::time::Instant::now();
            let encoder = model("encoder").and_then(|p| coreml::Encoder::load(&p, on)).and_then(|e| e.encode(&vec![0.0; 256 * 1280]).map(|_| e));
            to_log(&app, &format!("The encoder on the Neural Engine: {} ({} ms); the app holds {:.0} MB", encoder.as_ref().err().map_or("ready", |e| e), t.elapsed().as_millis(), footprint() as f64 / 1048576.0));
            if let Ok(e) = encoder {
                let _ = ENCODER.set(Mutex::new(e));
            }
        }
    });
}

#[cfg(target_os = "ios")]
fn encode_by_coreml(app: &AppHandle, staff: &[f32]) -> Option<Vec<f32>> {
    let encoder = ENCODER.get()?.lock().unwrap_or_else(|e| e.into_inner());
    let context = encoder.encode(staff).map_err(|e| to_log(app, &format!("Core ML didn't encode a staff (the processor does): {e}"))).ok()?;
    drop(encoder);
    away::works(36); // (as many as its layers are here)
    Some(context)
}

#[cfg(target_os = "ios")]
fn segment_by_coreml(app: &AppHandle, tile: &dyn Fn(usize) -> Vec<f32>, count: usize, stop: &AtomicBool) -> Option<Vec<u8>> {
    let finder = STAFF_FINDER.get()?;
    let mut maps = Vec::with_capacity(count * TILE);
    for i in 0..count {
        if stop.load(Ordering::Relaxed) {
            return None;
        }
        let tile = tile(i);
        // (a lock a tile: two pages can be asked for at once, as a double page's halves are)
        let map = finder.lock().unwrap_or_else(|e| e.into_inner()).classes(&tile);
        match map {
            Ok(map) => maps.extend(map),
            Err(e) => {
                to_log(app, &format!("Core ML didn't answer (the processor goes on): {e}"));
                return None;
            }
        }
        away::work();
    }
    Some(maps)
}

/// How many of the cores are fast ones: all but the slowest kind, where the
/// system says how fast each can go (Android); else all of them.
fn fast_cores(cores: usize) -> usize {
    let top: Vec<u64> = (0..cores)
        .filter_map(|i| std::fs::read_to_string(format!("/sys/devices/system/cpu/cpu{i}/cpufreq/cpuinfo_max_freq")).ok()?.trim().parse().ok())
        .collect();
    match top.iter().min() {
        Some(slowest) if top.len() == cores && top.iter().any(|f| f > slowest) => top.iter().filter(|f| *f > slowest).count(),
        _ => cores,
    }
}

// ---- reading on while the app is out of sight (Android: android/ReadingService.kt) ----

/// Held while the reader works on a page: Android is asked to keep the app
/// going (a foreground service, with its notice) from the first of these to
/// 10 s after the last, the next page's request following the last's answer.
struct KeptGoing;
static READING: AtomicU64 = AtomicU64::new(0);
static READING_TURN: AtomicU64 = AtomicU64::new(0);
static KEPT: Mutex<bool> = Mutex::new(false);

impl KeptGoing {
    fn new() -> KeptGoing {
        READING.fetch_add(1, Ordering::SeqCst);
        READING_TURN.fetch_add(1, Ordering::SeqCst);
        let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
        if !*kept {
            *kept = keep_reading(true);
            #[cfg(target_os = "android")]
            if *kept {
                keep_page_going();
            }
        }
        KeptGoing
    }
}

impl Drop for KeptGoing {
    fn drop(&mut self) {
        READING.fetch_sub(1, Ordering::SeqCst);
        let turn = READING_TURN.load(Ordering::SeqCst);
        std::thread::spawn(move || {
            // (an iPhone's pages are asked for together: only the first few may come apart)
            std::thread::sleep(std::time::Duration::from_secs(if cfg!(target_os = "ios") { 3 } else { 10 }));
            let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
            if *kept && READING.load(Ordering::SeqCst) == 0 && READING_TURN.load(Ordering::SeqCst) == turn {
                keep_reading(false);
                *kept = false;
            }
        });
    }
}

/// Android's webview freezes a page a minute out of sight, and the read with it: while
/// the service is on, the page is shown to its webview for a moment every 20 s
/// (MainActivity.kt, stir). Only with nothing on its GPU: showing it makes the app's main
/// thread wait for the GPU, a piece of work or several, and Android closes an app whose
/// main thread doesn't answer (likely one read lost: problem log, 31 Dec 2026).
#[cfg(target_os = "android")]
fn keep_page_going() {
    static GOING: AtomicBool = AtomicBool::new(false);
    if GOING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| loop {
        std::thread::sleep(std::time::Duration::from_secs(20));
        {
            let kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
            if !*kept {
                GOING.store(false, Ordering::SeqCst); // (with KEPT held: the next read starts another)
                return;
            }
        }
        if !HIDDEN.load(Ordering::Relaxed) {
            continue;
        }
        // With nothing on the GPU: work given up on is still there for a while. (The rest
        // is waited for without holding up the reading, then asked about again.)
        let _nothing_on_the_gpu = loop {
            let turn = ON_GPU.write().unwrap_or_else(|e| e.into_inner());
            let gave_up = *GAVE_UP_AT.lock().unwrap_or_else(|e| e.into_inner());
            match gave_up.and_then(|t| std::time::Duration::from_secs(15).checked_sub(t.elapsed())) {
                Some(rest) if !rest.is_zero() => {
                    drop(turn);
                    std::thread::sleep(rest);
                }
                _ => break turn,
            }
        };
        show_page_for_a_moment();
    });
}

/// Asks the activity to (MainActivity.kt, stirPage), and waits until it has. Posted to the
/// main thread, not sent through the service: Android closes an app that is slow to take
/// what its service is sent.
#[cfg(target_os = "android")]
fn show_page_for_a_moment() {
    let Some(page) = APP.get().and_then(|app| app.get_webview_window("main")) else { return };
    let (done, shown) = std::sync::mpsc::channel();
    let asked = page.with_webview(move |webview| {
        webview.jni_handle().exec(move |env, activity, _| {
            if let Err(e) = env.call_method(activity, "stirPage", "()V", &[]) {
                eprintln!("stirPage: {e}");
                let _ = env.exception_clear();
            }
            let _ = done.send(());
        });
    });
    if asked.is_ok() && shown.recv_timeout(std::time::Duration::from_secs(5)).is_ok() {
        std::thread::sleep(std::time::Duration::from_millis(400)); // (it's shown for 300)
    }
}
#[cfg(target_os = "android")]
static APP: OnceLock<AppHandle> = OnceLock::new();

/// The page's own hold, for a whole read (native-reader.js, hold).
static HELD: Mutex<Option<KeptGoing>> = Mutex::new(None);

#[tauri::command]
async fn hold_read(on: bool) {
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    if on != held.is_some() {
        *held = on.then(KeptGoing::new);
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn keep_reading(_on: bool) -> bool {
    false
}

/// iPhone and iPad: away.rs.
#[cfg(target_os = "ios")]
fn keep_reading(on: bool) -> bool {
    away::keep(on);
    on
}

/// What the system has said to reading on out of sight (iPhone; a test asks).
#[tauri::command]
fn away_said() -> Vec<String> {
    #[cfg(target_os = "ios")]
    return away::all();
    #[cfg(not(target_os = "ios"))]
    Vec::new()
}

/// Whether the system is letting the read under way go on out of sight
/// (iPhone, from iOS 26; Android's service always does).
#[tauri::command]
fn reads_on() -> bool {
    #[cfg(target_os = "ios")]
    return away::going();
    #[cfg(not(target_os = "ios"))]
    cfg!(target_os = "android")
}

/// Pages read of the pages in all, from the page as each is done (iPhone: the
/// system shows it beside the read that carries on out of sight). step: which
/// step begins ("finding" the systems, "reading" the notes), as it begins.
#[tauri::command]
fn read_progress(done: u64, total: u64, step: Option<String>) {
    #[cfg(target_os = "ios")]
    away::progress(done, total, step.as_deref());
    let _ = (done, total, step);
}

/// Starts or stops the service; whether it was started.
#[cfg(target_os = "android")]
fn keep_reading(on: bool) -> bool {
    use jni::objects::{JObject, JValue};
    let ctx = ndk_context::android_context();
    let Ok(vm) = (unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }) else { return false };
    let Ok(mut env) = vm.attach_current_thread() else { return false };
    let context = unsafe { JObject::from_raw(ctx.context().cast()) }; // (the application's context)
    let done = (|| -> Result<(), jni::errors::Error> {
        let package = env.call_method(&context, "getPackageName", "()Ljava/lang/String;", &[])?.l()?;
        // (by name: the service is the app's own class, which this thread's loader doesn't know)
        let class = env.new_string("app.partsong.ReadingService")?;
        let intent = env.new_object("android/content/Intent", "()V", &[])?;
        env.call_method(&intent, "setClassName", "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&package), JValue::Object(&class)])?;
        if on {
            env.call_method(&context, "startForegroundService", "(Landroid/content/Intent;)Landroid/content/ComponentName;", &[JValue::Object(&intent)])?;
        } else {
            env.call_method(&context, "stopService", "(Landroid/content/Intent;)Z", &[JValue::Object(&intent)])?;
        }
        Ok(())
    })();
    if let Err(e) = &done {
        // (not allowed, or an Android before 8: the read goes on as long as Android lets the app run)
        eprintln!("keep_reading({on}): {e}");
        let _ = env.exception_describe();
        let _ = env.exception_clear();
    }
    on && done.is_ok()
}

/// Whether the singer has allowed the app's notices (Android 13 and later ask;
/// before that they are allowed), asking them first if told to: the service
/// passes that to the activity, which Android's question needs.
#[tauri::command]
fn notices(ask: bool) -> bool {
    if ask {
        service_told("ask", "");
    }
    notices_allowed()
}

/// Whether this is a test, not a singer's phone: a run driven by a script
/// (PARTSONG_DRIVE, the simulator), or an Android emulator.
fn test_run() -> bool {
    static TEST: OnceLock<bool> = OnceLock::new(); // (asked with every line of the reader's log)
    *TEST.get_or_init(is_test_run)
}

fn is_test_run() -> bool {
    if std::env::var_os("PARTSONG_DRIVE").is_some() {
        return true;
    }
    #[cfg(target_os = "android")]
    {
        let prop = |name: &str| {
            std::process::Command::new("getprop").arg(name).output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default()
        };
        if prop("ro.boot.qemu") == "1" || prop("ro.kernel.qemu") == "1" || ["ranchu", "goldfish"].contains(&prop("ro.hardware").as_str()) {
            return true;
        }
    }
    false
}

/// The page's Landscape view, on or off: on Android the app turns the screen
/// (a web view can't, as a browser's page can).
#[tauri::command]
fn sideways(on: bool) {
    service_told(if on { "landscape" } else { "portrait" }, "");
}

/// A score has been read: a notice of it, if the app is out of sight.
#[tauri::command]
fn read_ready(title: String) {
    READ_AHEAD.lock().unwrap_or_else(|e| e.into_inner()).clear();
    if HIDDEN.load(Ordering::Relaxed) {
        service_told("ready", &title);
    }
}

#[cfg(not(target_os = "android"))]
fn notices_allowed() -> bool {
    false
}
#[cfg(not(target_os = "android"))]
fn service_told(_what: &str, _title: &str) {}

#[cfg(target_os = "android")]
fn notices_allowed() -> bool {
    use jni::objects::{JObject, JValue};
    let ctx = ndk_context::android_context();
    let Ok(vm) = (unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }) else { return false };
    let Ok(mut env) = vm.attach_current_thread() else { return false };
    let context = unsafe { JObject::from_raw(ctx.context().cast()) };
    let allowed = (|| -> Result<bool, jni::errors::Error> {
        if env.get_static_field("android/os/Build$VERSION", "SDK_INT", "I")?.i()? < 33 {
            return Ok(true);
        }
        let name = env.new_string("android.permission.POST_NOTIFICATIONS")?;
        Ok(env.call_method(&context, "checkSelfPermission", "(Ljava/lang/String;)I", &[JValue::Object(&name)])?.i()? == 0)
    })();
    if allowed.is_err() {
        let _ = env.exception_clear();
    }
    allowed.unwrap_or(false)
}

#[cfg(target_os = "android")]
fn service_told(what: &str, title: &str) {
    use jni::objects::{JObject, JValue};
    let ctx = ndk_context::android_context();
    let Ok(vm) = (unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }) else { return };
    let Ok(mut env) = vm.attach_current_thread() else { return };
    let context = unsafe { JObject::from_raw(ctx.context().cast()) };
    let done = (|| -> Result<(), jni::errors::Error> {
        let package = env.call_method(&context, "getPackageName", "()Ljava/lang/String;", &[])?.l()?;
        let class = env.new_string("app.partsong.ReadingService")?;
        let intent = env.new_object("android/content/Intent", "()V", &[])?;
        env.call_method(&intent, "setClassName", "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&package), JValue::Object(&class)])?;
        let (action, key, value) = (env.new_string(what)?, env.new_string("title")?, env.new_string(title)?);
        env.call_method(&intent, "setAction", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&action)])?;
        env.call_method(&intent, "putExtra", "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&key), JValue::Object(&value)])?;
        env.call_method(&context, "startService", "(Landroid/content/Intent;)Landroid/content/ComponentName;", &[JValue::Object(&intent)])?;
        Ok(())
    })();
    if let Err(e) = &done {
        eprintln!("service_told({what}): {e}");
        let _ = env.exception_describe();
        let _ = env.exception_clear();
    }
}

// ---- the encoder and the staff finder on the webview's GPU (dist/native-reader.js: onnxruntime on WebGPU, as the site's reader) ----

/// Whether the page has said its GPU encoder, and its staff finder, are ready (reader_gpu).
static GPU: AtomicBool = AtomicBool::new(false);
static GPU_SEGNET: AtomicBool = AtomicBool::new(false);
/// What the page is working on, each with where its answer goes.
static ASKED: Mutex<Vec<(u64, std::sync::mpsc::Sender<Option<Vec<u8>>>)>> = Mutex::new(Vec::new());
static NEXT_ASKED: AtomicU64 = AtomicU64::new(1);
/// A staff's context is 1280 positions of 512 values (homr/transformer/configs.py).
const CONTEXT_VALUES: usize = 1280 * 512;
/// A tile is 320 x 320 (homr-rs: preprocess::WIN).
const TILE: usize = 320 * 320;

/// The page is out of sight (the singer is in another app, or the phone is
/// locked), by its own word (page_hidden); and its GPU has stopped answering
/// there, so the app's own models read till the page is back.
static HIDDEN: AtomicBool = AtomicBool::new(false);
static HIDDEN_OFF: AtomicBool = AtomicBool::new(false);
/// Held to read while the page's GPU has work of the app's, to write while the page is
/// shown to its webview (keep_page_going): new work waits for that.
static ON_GPU: std::sync::RwLock<()> = std::sync::RwLock::new(());
/// When the app last stopped waiting for the GPU's answer.
static GAVE_UP_AT: Mutex<Option<std::time::Instant>> = Mutex::new(None);
/// For the log: what the page's GPU answered while out of sight, and the times it didn't.
static HIDDEN_ANSWERED: AtomicU64 = AtomicU64::new(0);
static HIDDEN_GAVE_UP: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
fn page_hidden(hidden: bool) {
    HIDDEN.store(hidden, Ordering::Relaxed);
    if hidden {
        watch_hidden();
    }
    if !hidden {
        HIDDEN_OFF.store(false, Ordering::Relaxed);
        #[cfg(target_os = "ios")]
        away::back();
    }
}

/// A piece of work's turn on the page's GPU: two there at once keep it busy, one out of
/// sight. All of a page's staves were handed over together, half a minute of work on
/// some phones, and Android's own drawing, for which the app's main thread waits, had to
/// find its place among them as the singer left the app.
struct GpuTurn;
static GPU_TURNS: Mutex<usize> = Mutex::new(0);
static GPU_TURN_OVER: std::sync::Condvar = std::sync::Condvar::new();

impl GpuTurn {
    fn wait() -> GpuTurn {
        let mut taken = GPU_TURNS.lock().unwrap_or_else(|e| e.into_inner());
        while *taken >= if HIDDEN.load(Ordering::Relaxed) { 1 } else { 2 } {
            // (asked again now and then: coming back into sight makes room too)
            taken = GPU_TURN_OVER.wait_timeout(taken, std::time::Duration::from_millis(500)).unwrap_or_else(|e| e.into_inner()).0;
        }
        *taken += 1;
        GpuTurn
    }
}

impl Drop for GpuTurn {
    fn drop(&mut self) {
        *GPU_TURNS.lock().unwrap_or_else(|e| e.into_inner()) -= 1;
        GPU_TURN_OVER.notify_all();
    }
}

/// Values to the page's GPU and its answer's bytes; None when the page fails
/// or doesn't answer (one that has gone, or reloaded, never does), and `ready`
/// is cleared: the app's own model reads on. A page out of sight is given 5 s
/// (a webview may stop its GPU there), and is asked again once it is back.
fn ask_page(app: &AppHandle, ready: &AtomicBool, event: &str, values: impl FnOnce() -> Vec<u8>, count: usize) -> Option<Vec<u8>> {
    use base64::Engine;
    if !ready.load(Ordering::Relaxed) || HIDDEN_OFF.load(Ordering::Relaxed) {
        return None;
    }
    let _turn = GpuTurn::wait();
    let _at_work = ON_GPU.read().unwrap_or_else(|e| e.into_inner());
    if !ready.load(Ordering::Relaxed) || HIDDEN_OFF.load(Ordering::Relaxed) {
        return None; // (stopped answering meanwhile)
    }
    let id = NEXT_ASKED.fetch_add(1, Ordering::Relaxed);
    let (to, from) = std::sync::mpsc::channel();
    ASKED.lock().unwrap().push((id, to));
    let sent = app.emit(event, serde_json::json!({ "id": id, "count": count, "values": base64::engine::general_purpose::STANDARD.encode(values()) }));
    let asked = std::time::Instant::now();
    let mut answer = None; // (Some(None): the page said it failed)
    while sent.is_ok() && answer.is_none() && asked.elapsed().as_secs() < if HIDDEN.load(Ordering::Relaxed) { 5 } else { 30 } {
        answer = from.recv_timeout(std::time::Duration::from_millis(250)).ok();
    }
    ASKED.lock().unwrap().retain(|e| e.0 != id);
    if answer.is_none() {
        *GAVE_UP_AT.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
    }
    let hidden = HIDDEN.load(Ordering::Relaxed);
    match answer {
        Some(Some(bytes)) => {
            if hidden {
                HIDDEN_ANSWERED.fetch_add(1, Ordering::Relaxed);
            }
            Some(bytes)
        }
        None if hidden => {
            HIDDEN_GAVE_UP.fetch_add(1, Ordering::Relaxed);
            HIDDEN_OFF.store(true, Ordering::Relaxed);
            None
        }
        _ => {
            ready.store(false, Ordering::Relaxed);
            None
        }
    }
}

/// A staff's image to its context on the page's GPU.
fn encode_in_page(app: &AppHandle, image: &[f32]) -> Option<Vec<f32>> {
    let bytes = ask_page(app, &GPU, "reader-encode", || image.iter().flat_map(|v| v.to_le_bytes()).collect(), 1)?;
    if bytes.len() == CONTEXT_VALUES * 2 {
        // (a GPU that works in 16-bit numbers; anything past them would be read as wrong music)
        return bytes.chunks_exact(2).map(|v| Some(wide(u16::from_le_bytes([v[0], v[1]]))).filter(|v| v.is_finite())).collect();
    }
    (bytes.len() == CONTEXT_VALUES * 4).then(|| bytes.chunks_exact(4).map(|v| f32::from_le_bytes([v[0], v[1], v[2], v[3]])).collect())
}

fn grey(tiles: &[f32]) -> Vec<u8> {
    tiles.chunks_exact(3 * TILE).flat_map(|t| t[..TILE].iter().map(|v| *v as u8)).collect()
}

/// A 16-bit number as a 32-bit one.
fn wide(half: u16) -> f32 {
    let (sign, power, part) = ((half as u32 >> 15) << 31, half as u32 >> 10 & 31, half as u32 & 1023);
    match power {
        0 => f32::from_bits(sign | (part as f32 * 2f32.powi(-24)).to_bits()),
        31 => f32::from_bits(sign | 0x7f80_0000 | part << 13),
        _ => f32::from_bits(sign | (power + 112) << 23 | part << 13),
    }
}

/// Some tiles (their inputs, one after another) to their class maps on the page's GPU.
/// Sent as a byte a pixel: a tile is grey, 0 to 255, the same in all three
/// colours (homr-rs's tile_input; as they are, eight were 13 MB of text, and the GPU waited for them).
fn segment_in_page(app: &AppHandle, tiles: &[f32], count: usize) -> Option<Vec<u8>> {
    ask_page(app, &GPU_SEGNET, "reader-segment", || grey(tiles), count).filter(|maps| maps.len() == count * TILE)
}

/// How long the app's own encoder takes over a staff on one core (ms), and how
/// many fast cores there are: the page sets its GPU's time against these.
#[tauri::command]
async fn encoder_speed(app: AppHandle) -> Result<(f64, usize), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let reader = reader(&app)?;
        Ok((reader.encoder_ms()?, fast_cores(reader.threads)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What the processor is worth to the app while it is out of sight, for the
/// log: Android's group for the app and the cores it allows, how much
/// processor time the app got, and what a fixed sum takes on one core.
static SEEN_HIDDEN: Mutex<Vec<String>> = Mutex::new(Vec::new());
static ON_SCREEN_SUM: OnceLock<f64> = OnceLock::new();
static WATCHING: AtomicBool = AtomicBool::new(false);

fn fixed_sum_ms() -> f64 {
    (0..3)
        .map(|_| {
            let t = std::time::Instant::now();
            let mut x = 1u64;
            for i in 0..30_000_000u64 {
                x = std::hint::black_box(x.wrapping_mul(6364136223846793005).wrapping_add(i));
            }
            std::hint::black_box(x);
            t.elapsed().as_secs_f64() * 1000.0
        })
        .fold(f64::MAX, f64::min)
}

fn processor_seconds() -> f64 {
    let mut t = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    unsafe { libc::clock_gettime(libc::CLOCK_PROCESS_CPUTIME_ID, &mut t) };
    t.tv_sec as f64 + t.tv_nsec as f64 / 1e9
}

/// From 3 s after the page goes out of sight, every 15 s till it is back:
/// the first look and the last two are kept.
fn watch_hidden() {
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        SEEN_HIDDEN.lock().unwrap_or_else(|e| e.into_inner()).clear();
        let began = std::time::Instant::now();
        let mut wait = 3;
        'watch: loop {
            let (t, used) = (std::time::Instant::now(), processor_seconds());
            for _ in 0..wait * 4 {
                std::thread::sleep(std::time::Duration::from_millis(250));
                if !HIDDEN.load(Ordering::Relaxed) {
                    break 'watch;
                }
            }
            wait = 15;
            let share = (processor_seconds() - used) / t.elapsed().as_secs_f64();
            let line = format!(
                "Out of sight {} s: group {}, cores {}, {} reads going, the app got {:.1} cores' time, a fixed sum {:.0} ms (on screen {:.0})",
                began.elapsed().as_secs(),
                std::fs::read_to_string("/proc/self/cpuset").unwrap_or_default().trim(),
                std::fs::read_to_string("/proc/self/status").ok().and_then(|s| s.lines().find(|l| l.starts_with("Cpus_allowed_list")).map(|l| l[18..].trim().to_string())).unwrap_or_default(),
                READING.load(Ordering::SeqCst),
                share,
                fixed_sum_ms(),
                ON_SCREEN_SUM.get().copied().unwrap_or(0.0)
            );
            eprintln!("{line}");
            let mut seen = SEEN_HIDDEN.lock().unwrap_or_else(|e| e.into_inner());
            if seen.len() == 3 {
                seen.remove(1);
            }
            seen.push(line);
        }
        WATCHING.store(false, Ordering::SeqCst);
    });
}

/// The page's GPU encoder (or its staff finder) is ready, or has stopped being.
#[tauri::command]
fn reader_gpu(ready: bool, segnet: Option<bool>) {
    if segnet == Some(true) { &GPU_SEGNET } else { &GPU }.store(ready, Ordering::Relaxed);
}

/// The page's answer (base64 of its bytes), or none: it failed there.
#[tauri::command]
async fn reader_context(id: u64, context: Option<String>) {
    use base64::Engine;
    let bytes = context.and_then(|c| base64::engine::general_purpose::STANDARD.decode(c).ok());
    if let Some((_, to)) = ASKED.lock().unwrap().iter().find(|e| e.0 == id) {
        let _ = to.send(bytes);
    }
}

/// A piece of a model ("encoder" or "segnet") for the page's GPU, in base64,
/// with the model's size. The model is held from its first piece to its last.
#[tauri::command]
async fn encoder_model(app: AppHandle, name: Option<String>, from: usize, to: usize) -> Result<(usize, String), String> {
    use base64::Engine;
    static HELD: Mutex<Option<(String, Vec<u8>)>> = Mutex::new(None);
    let name = match name.as_deref() {
        Some("segnet") => "segnet",
        _ => "encoder",
    };
    let mut held = HELD.lock().unwrap();
    if held.as_ref().map(|h| h.0.as_str()) != Some(name) {
        *held = Some((name.to_string(), model_bytes(&app, name)?));
    }
    let model = &held.as_ref().unwrap().1;
    let size = model.len();
    let to = to.min(size);
    let piece = base64::engine::general_purpose::STANDARD.encode(&model[from.min(to)..to]);
    if to >= size {
        *held = None;
    }
    Ok((size, piece))
}

// ---- what another app hands over (android/MainActivity.kt, take: a tapped Partsong link, or a PDF shared to the app) ----

/// What's waiting, once: ("link", the link's part after the #), or ("file",
/// its name) with the file itself still to fetch (incoming_file). The activity
/// leaves them in the app's cache.
#[tauri::command]
async fn incoming(app: AppHandle) -> Result<Option<(String, String)>, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("incoming");
    if let Ok(link) = std::fs::read_to_string(dir.join("link")) {
        let _ = std::fs::remove_file(dir.join("link"));
        return Ok(Some(("link".into(), link)));
    }
    if dir.join("file").exists() {
        let name = std::fs::read_to_string(dir.join("name")).unwrap_or_else(|_| "shared.pdf".into());
        return Ok(Some(("file".into(), name)));
    }
    Ok(None)
}

/// Why Android last closed the app, as the activity left it when it opened
/// (MainActivity.kt, lastExit): JSON, or nothing (Android 10 and before, iPhone).
#[tauri::command]
async fn last_exit(app: AppHandle) -> Option<String> {
    std::fs::read_to_string(app.path().app_cache_dir().ok()?.join("last-exit.json")).ok()
}

/// The file that was shared to the app (incoming said there is one): its bytes, once.
#[tauri::command]
async fn incoming_file(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("incoming");
    // (taken by its first asker: the page can ask twice as the app comes into view)
    let taken = dir.join("file.taken");
    std::fs::rename(dir.join("file"), &taken).map_err(|e| e.to_string())?;
    let bytes = std::fs::read(&taken).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&taken);
    let _ = std::fs::remove_file(dir.join("name"));
    Ok(tauri::ipc::Response::new(bytes))
}

/// A link's part after the # (the page takes only a score's, or the team's
/// switch: native-reader.js, takeIncoming), if it's one for the app: a
/// partsong.app link tapped in another app (Universal Links: the entitlement
/// prepare.sh adds), or partsong://open#..., the site's hand-over of a
/// library from Safari (app.js, handOver).
#[cfg_attr(not(any(target_os = "ios", target_os = "macos")), allow(dead_code))]
fn link_fragment(url: &tauri::Url) -> Option<&str> {
    let ours = (url.scheme() == "https" && url.host_str() == Some("partsong.app")) || (url.scheme() == "partsong" && url.host_str() == Some("open"));
    ours.then(|| url.fragment()).flatten()
}

/// iPhone and iPad: what the system hands the app (a PDF opened with Partsong
/// from another app, of which the system has made a copy in the app's own
/// folder; a partsong.app link, or the site's partsong://open#… one), left where
/// Android's activity leaves its own for the page to pick up (incoming).
#[cfg(any(target_os = "ios", target_os = "macos"))]
fn opened(app: &AppHandle, urls: &[tauri::Url]) {
    let Ok(cache) = app.path().app_cache_dir() else { return };
    let dir = cache.join("incoming");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    for url in urls {
        if url.scheme() == "file" {
            let Ok(path) = url.to_file_path() else { continue };
            // (iPhone: only PDFs are handed over, whatever their names; the system's
            // copy, in the app's own Documents/Inbox, isn't needed again)
            let ios = cfg!(target_os = "ios");
            let pdf = ios || path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
            // (as the activity does: the name first, then the file under another
            // name until it's whole, so the page never finds half of one)
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "shared.pdf".into());
            if pdf && std::fs::write(dir.join("name"), name).is_ok() && std::fs::copy(&path, dir.join("file.part")).is_ok() {
                let _ = std::fs::rename(dir.join("file.part"), dir.join("file"));
            }
            if ios {
                let _ = std::fs::remove_file(&path);
            }
        } else if let Some(fragment) = link_fragment(url) {
            let _ = std::fs::write(dir.join("link"), fragment);
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.dispatchEvent(new Event('partsong-incoming'))");
    }
}

// ---- sharing from the app (dist/native-reader.js: navigator.share where the webview has none) ----

/// The phone's share sheet with some text or a file (its bytes in base64).
/// Android: its webview has no navigator.share, and a download goes nowhere.
#[tauri::command]
async fn share(app: AppHandle, title: String, text: Option<String>, file: Option<(String, String, String)>) -> Result<(), String> {
    use base64::Engine;
    let file = match file {
        Some((name, kind, b64)) => {
            // (in the app's cache: what the manifest's FileProvider may hand to other apps)
            let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("shared");
            let _ = std::fs::remove_dir_all(&dir); // the last one shared
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let name: String = name.chars().map(|c| if c == '/' || c == '\\' || c == '\0' { '_' } else { c }).collect();
            let path = dir.join(if name.trim_matches('.').is_empty() { "score".to_string() } else { name });
            let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
            std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
            Some((path, kind))
        }
        None => None,
    };
    share_sheet(&title, text.as_deref(), file.as_ref().map(|(p, k)| (p.as_path(), k.as_str())))
}

#[cfg(not(target_os = "android"))]
fn share_sheet(_title: &str, _text: Option<&str>, _file: Option<(&std::path::Path, &str)>) -> Result<(), String> {
    Err("no share sheet here".into())
}

#[cfg(target_os = "android")]
fn share_sheet(title: &str, text: Option<&str>, file: Option<(&std::path::Path, &str)>) -> Result<(), String> {
    use jni::objects::{JObject, JValue};
    let e = |e: jni::errors::Error| format!("share: {e}");
    let ctx = ndk_context::android_context();
    let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }.map_err(e)?;
    let mut env = vm.attach_current_thread().map_err(e)?;
    let activity = unsafe { JObject::from_raw(ctx.context().cast()) }; // (the application's context)
    let result = (|| -> Result<(), jni::errors::Error> {
        let action = env.new_string("android.intent.action.SEND")?;
        let intent = env.new_object("android/content/Intent", "(Ljava/lang/String;)V", &[JValue::Object(&action)])?;
        let kind = env.new_string(file.map_or("text/plain", |f| if f.1.is_empty() { "application/octet-stream" } else { f.1 }))?;
        env.call_method(&intent, "setType", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&kind)])?;
        let extra = "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/Intent;";
        for (key, value) in [("android.intent.extra.SUBJECT", Some(title)), ("android.intent.extra.TEXT", text)] {
            if let Some(value) = value {
                let (key, value) = (env.new_string(key)?, env.new_string(value)?);
                env.call_method(&intent, "putExtra", extra, &[JValue::Object(&key), JValue::Object(&value)])?;
            }
        }
        if let Some((path, _)) = file {
            // FileProvider is the app's own class: found through the activity's loader, not the thread's.
            let loader = env.call_method(&activity, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
            let name = env.new_string("androidx.core.content.FileProvider")?;
            let provider = env.call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?.l()?;
            let package = env.call_method(&activity, "getPackageName", "()Ljava/lang/String;", &[])?.l()?;
            let package: String = env.get_string((&package).into())?.into();
            let authority = env.new_string(format!("{package}.fileprovider"))?;
            let path = env.new_string(path.to_string_lossy())?;
            let jfile = env.new_object("java/io/File", "(Ljava/lang/String;)V", &[JValue::Object(&path)])?;
            let uri = env
                .call_static_method(
                    jni::objects::JClass::from(provider),
                    "getUriForFile",
                    "(Landroid/content/Context;Ljava/lang/String;Ljava/io/File;)Landroid/net/Uri;",
                    &[JValue::Object(&activity), JValue::Object(&authority), JValue::Object(&jfile)],
                )?
                .l()?;
            let key = env.new_string("android.intent.extra.STREAM")?;
            env.call_method(&intent, "putExtra", "(Ljava/lang/String;Landroid/os/Parcelable;)Landroid/content/Intent;", &[JValue::Object(&key), JValue::Object(&uri)])?;
            env.call_method(&intent, "addFlags", "(I)Landroid/content/Intent;", &[JValue::Int(1)])?; // may read the file
        }
        let heading = env.new_string(title)?;
        let chooser = env
            .call_static_method(
                "android/content/Intent",
                "createChooser",
                "(Landroid/content/Intent;Ljava/lang/CharSequence;)Landroid/content/Intent;",
                &[JValue::Object(&intent), JValue::Object(&heading)],
            )?
            .l()?;
        // (the context here is the application's, not a screen's: the sheet is a task of its own)
        env.call_method(&chooser, "addFlags", "(I)Landroid/content/Intent;", &[JValue::Int(0x1000_0000)])?;
        env.call_method(&activity, "startActivity", "(Landroid/content/Intent;)V", &[JValue::Object(&chooser)])?;
        Ok(())
    })();
    if result.is_err() && env.exception_check().unwrap_or(false) {
        let _ = env.exception_describe();
        let _ = env.exception_clear();
    }
    result.map_err(e)
}

#[derive(Serialize)]
struct PageRead {
    musicxml: String,
    width: usize,
    height: usize,
    seconds: f64,
    decode_ms: f64,
    open_ms: f64,
    segnet_ms: f64,
    layout_ms: f64,
    encoder_ms: f64,
    decoder_ms: f64,
    transformer_ms: f64,
    one_by_one: usize,
    tiles: usize,
    staves: usize,
    threads: usize,
    footprint_mb: f64,
    peak_mb: f64,
}

/// A page's picture as RGBA: a PNG, or a JPEG turned clockwise by `turn`
/// degrees (what its tag asks for: the page says, native-reader.js).
fn rgba(bytes: &[u8], turn: u64) -> Result<(Vec<u8>, usize, usize), String> {
    if !bytes.starts_with(&[0xff, 0xd8]) {
        return png_rgba(bytes);
    }
    use zune_jpeg::zune_core::{colorspace::ColorSpace, options::DecoderOptions};
    let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::RGBA);
    let mut d = zune_jpeg::JpegDecoder::new_with_options(std::io::Cursor::new(bytes), options);
    let px = d.decode().map_err(|e| e.to_string())?;
    let (w, h) = d.dimensions().ok_or("a JPEG with no size")?;
    if turn == 0 {
        return Ok((px, w, h));
    }
    // (x, y) of the turned picture from the stored one
    let (tw, th) = if turn == 180 { (w, h) } else { (h, w) };
    let mut out = vec![0u8; px.len()];
    for y in 0..th {
        for x in 0..tw {
            let (sx, sy) = match turn {
                90 => (y, h - 1 - x),
                180 => (w - 1 - x, h - 1 - y),
                _ => (w - 1 - y, x),
            };
            out[(y * tw + x) * 4..][..4].copy_from_slice(&px[(sy * w + sx) * 4..][..4]);
        }
    }
    Ok((out, tw, th))
}

fn png_rgba(png_bytes: &[u8]) -> Result<(Vec<u8>, usize, usize), String> {
    let mut d = png::Decoder::new(png_bytes);
    d.set_transformations(png::Transformations::normalize_to_color8());
    let mut r = d.read_info().map_err(|e| e.to_string())?;
    let mut buf = vec![0; r.output_buffer_size()];
    let info = r.next_frame(&mut buf).map_err(|e| e.to_string())?;
    let px = &buf[..info.buffer_size()];
    if info.bit_depth != png::BitDepth::Eight {
        return Err(format!("{:?}-bit PNG", info.bit_depth));
    }
    let out = match info.color_type {
        png::ColorType::Rgba => px.to_vec(),
        png::ColorType::Rgb => px.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::Grayscale => px.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::GrayscaleAlpha => px.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        c => return Err(format!("{c:?} PNG")),
    };
    Ok((out, info.width as usize, info.height as usize))
}

/// A page as a PNG (the request's raw body) to MusicXML, with how long it took
/// and the most memory the app held meanwhile.
#[tauri::command]
async fn read_page(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<PageRead, String> {
    // (raw bytes where the webview's messages carry them; on Android they come as a JSON array)
    let png_bytes: Vec<u8> = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        tauri::ipc::InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|_| "read_page takes a PNG's bytes".to_string())?,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let reader = reader(&app)?;
        let t = std::time::Instant::now();
        // the footprint sampled while the page is read (every 20 ms)
        let (peak, done) = (Arc::new(AtomicU64::new(footprint())), Arc::new(AtomicBool::new(false)));
        let watcher = {
            let (peak, done) = (peak.clone(), done.clone());
            std::thread::spawn(move || {
                while !done.load(Ordering::Relaxed) {
                    peak.fetch_max(footprint(), Ordering::Relaxed);
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
            })
        };
        let result = (|| {
            let (px, w, h) = rgba(&png_bytes, 0)?;
            drop(png_bytes);
            let decode_ms = t.elapsed().as_secs_f64() * 1000.0;
            let read = reader.read_rgba(&px, w, h)?;
            Ok::<_, String>((read, w, h, decode_ms))
        })();
        done.store(true, Ordering::Relaxed);
        let _ = watcher.join();
        let (read, width, height, decode_ms) = result?;
        let mb = |b: u64| b as f64 / 1048576.0;
        Ok(PageRead {
            musicxml: read.musicxml,
            width,
            height,
            seconds: t.elapsed().as_secs_f64(),
            decode_ms,
            open_ms: read.times.open,
            segnet_ms: read.times.segnet,
            layout_ms: read.times.layout,
            encoder_ms: read.times.encoder,
            decoder_ms: read.times.decoder,
            transformer_ms: read.times.transformer,
            one_by_one: read.times.one_by_one,
            tiles: read.times.tiles,
            staves: read.times.staves,
            threads: reader.threads,
            footprint_mb: mb(footprint()),
            peak_mb: mb(peak.load(Ordering::Relaxed)),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Loads the models (on the first call), and says how long that took and what the app holds.
#[tauri::command]
async fn load_models(app: AppHandle) -> Result<(f64, f64), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let t = std::time::Instant::now();
        reader(&app)?;
        Ok((t.elapsed().as_secs_f64() * 1000.0, footprint() as f64 / 1048576.0))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- the app's reader: what omr-worker.js is on the site (dist/native-reader.js calls these) ----

/// The last panic's message and place (a panic on one of the reader's threads
/// reaches the command only as "panicked").
static PANIC: Mutex<String> = Mutex::new(String::new());
/// Set by reader_stop for the reads under way; each read holds the flag it began with.
static STOP: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

fn stop_flag() -> Arc<AtomicBool> {
    STOP.lock().unwrap().get_or_insert_with(|| Arc::new(AtomicBool::new(false))).clone()
}

/// A request's parts: a header (JSON), then the page's picture (a PNG), its
/// kept segmentation (deflated) and its drawing (f64s), as the header's
/// lengths say. Raw bytes where the webview sends them (iOS, computers), else
/// base64 in {"b64": ...} (Android).
struct Parts {
    header: serde_json::Value,
    image: Vec<u8>,
    classes: Vec<u8>,
    drawing: Vec<f64>,
}

fn parts(body: &tauri::ipc::InvokeBody) -> Result<Parts, String> {
    use base64::Engine;
    let bad = || "a reader request that doesn't parse".to_string();
    let decoded;
    let bytes: &[u8] = match body {
        tauri::ipc::InvokeBody::Raw(b) => b,
        tauri::ipc::InvokeBody::Json(v) => {
            let text = v.get("b64").and_then(|b| b.as_str()).ok_or_else(bad)?;
            decoded = base64::engine::general_purpose::STANDARD.decode(text).map_err(|_| bad())?;
            &decoded
        }
    };
    let n = u32::from_le_bytes(bytes.get(..4).ok_or_else(bad)?.try_into().unwrap()) as usize;
    let header: serde_json::Value = serde_json::from_slice(bytes.get(4..4 + n).ok_or_else(bad)?).map_err(|_| bad())?;
    let len = |k: &str| header.get(k).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    let (i, c, d) = (len("image"), len("classes"), len("drawing"));
    let rest = bytes.get(4 + n..).ok_or_else(bad)?;
    if rest.len() != i + c + d || d % 8 != 0 {
        return Err(bad());
    }
    Ok(Parts {
        image: rest[..i].to_vec(),
        classes: rest[i..i + c].to_vec(),
        drawing: rest[i + c..].chunks_exact(8).map(|b| f64::from_le_bytes(b.try_into().unwrap())).collect(),
        header,
    })
}

/// The kept segmentation as the site packs it: deflated; the tiles' class
/// maps, then the width they were made at (before that was added: the page's).
fn unpack(packed: &[u8], page_w: usize) -> Option<Classes> {
    use std::io::Read;
    if packed.is_empty() {
        return None;
    }
    let mut maps = Vec::new();
    flate2::read::ZlibDecoder::new(packed).read_to_end(&mut maps).ok()?;
    let tile = 320 * 320;
    let width = match maps.len() % tile {
        4 => {
            let w = u32::from_le_bytes(maps[maps.len() - 4..].try_into().unwrap()) as usize;
            maps.truncate(maps.len() - 4);
            w
        }
        0 => page_w,
        _ => return None,
    };
    Some(Classes { maps, width })
}

fn pack(c: &Classes) -> Vec<u8> {
    use std::io::Write;
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = z.write_all(&c.maps);
    let _ = z.write_all(&(c.width as u32).to_le_bytes());
    z.finish().unwrap_or_default()
}

fn failure(f: Failed) -> serde_json::Value {
    serde_json::json!({ "msg": f.msg, "stopped": f.stopped, "seen": f.seen.map(|s| serde_json::json!({ "staff": s.staff, "heads": s.heads })) })
}

/// Pages handed over together (iPhone: its page is stopped while the app is out
/// of sight, so it gives every page at the start of a read) are read one after
/// another, in the order they came.
static IN_TURN: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());
/// What they were read as, by what was asked, till the whole read is done
/// (read_ready): iOS may close the page meanwhile, and the page that takes its
/// place asks for them again.
static READ_AHEAD: Mutex<Vec<(u64, serde_json::Value)>> = Mutex::new(Vec::new());

/// Pages handed over and not yet asked for, each with its number: the app's page
/// needn't hold on to a picture while it waits its turn.
static HANDED: Mutex<Vec<(u64, Parts)>> = Mutex::new(Vec::new());
/// The read (its score's id) that pages were last handed over for.
static HANDED_FOR: Mutex<String> = Mutex::new(String::new());

/// A page for a read, handed over: its number, to ask for it by. Pages of
/// another read still waiting are dropped. Those of the same read go on: iOS may
/// have closed the page that asked, and this one's takes up what they come to.
#[tauri::command]
async fn reader_hand(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let p = parts(request.body())?;
    let read = p.header.get("read").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut last = HANDED_FOR.lock().unwrap_or_else(|e| e.into_inner());
    if *last != read {
        reader_stop();
        READ_AHEAD.lock().unwrap_or_else(|e| e.into_inner()).clear();
        *last = read;
    }
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    HANDED.lock().unwrap_or_else(|e| e.into_inner()).push((number, p));
    Ok(number)
}

/// What a request asks for: a page handed over before ({"handed": its number}), or the page itself.
fn asked_page(body: &tauri::ipc::InvokeBody) -> Result<Parts, String> {
    if let tauri::ipc::InvokeBody::Json(v) = body {
        if let Some(number) = v.get("handed").and_then(|n| n.as_u64()) {
            let mut handed = HANDED.lock().unwrap_or_else(|e| e.into_inner());
            let at = handed.iter().position(|h| h.0 == number).ok_or("stopped")?;
            return Ok(handed.remove(at).1);
        }
    }
    parts(body)
}

/// The same page asked for in the same way has the same number.
fn asked_for(what: &str, p: &Parts) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (what, &p.image, &p.classes).hash(&mut h);
    p.drawing.iter().for_each(|v| v.to_bits().hash(&mut h));
    for k in ["systems", "turn", "photoWidth"] {
        p.header.get(k).map(|v| v.to_string()).hash(&mut h);
    }
    h.finish()
}

/// One reader request on a thread of its own, its messages sent to the page
/// as they come ("reader-log"); a panic comes back as the site's worker
/// reports one.
async fn reading(
    what: &str, // "layout" or "recognise"
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
    work: impl FnOnce(&Reader, &PageIn, Option<Classes>, &(dyn Fn(String) + Sync), &AtomicBool) -> Result<serde_json::Value, Failed> + Send + 'static,
) -> Result<serde_json::Value, serde_json::Value> {
    let plain = |msg: String| serde_json::json!({ "msg": msg });
    let t = std::time::Instant::now();
    let p = asked_page(request.body()).map_err(plain)?;
    let unpacked = t.elapsed().as_millis();
    // (how long the request was on its way from the page: the phone's one clock on both sides)
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    let on_its_way = p.header.get("sent").and_then(|v| v.as_i64()).map_or(-1, |sent| now - sent - unpacked as i64);
    let stop = stop_flag();
    let ahead = p.header.get("ahead").and_then(|v| v.as_bool()).unwrap_or(false).then(|| asked_for(what, &p));
    // (While it waits its turn as well. On an iPhone for pages handed over together
    // only: one asked for by itself is asked for by a page of the app that is stopped
    // out of sight, and iOS ended a task that stood still meanwhile.)
    let kept_going = (ahead.is_some() || !cfg!(target_os = "ios")).then(KeptGoing::new);
    // (On an iPhone every request: the halves of a photo of two pages are asked for by
    // themselves, and two pages' systems found at once is too much memory for a small one.)
    let _turn = if ahead.is_some() || cfg!(target_os = "ios") { Some(IN_TURN.lock().await) } else { None };
    if let Some(asked) = ahead {
        if stop.load(Ordering::Relaxed) {
            return Err(serde_json::json!({ "msg": "stopped", "stopped": true }));
        }
        let read = READ_AHEAD.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|r| r.0 == asked).map(|r| r.1.clone());
        if let Some(read) = read {
            let _ = app.emit("reader-log", "This page had been read already, for a page of the app that iOS closed");
            #[cfg(target_os = "ios")]
            away::page_read(true);
            return Ok(read);
        }
    }
    let stopping = stop.clone();
    let done = tauri::async_runtime::spawn_blocking(move || {
        let _kept = kept_going;
        if !HIDDEN.load(Ordering::Relaxed) {
            ON_SCREEN_SUM.get_or_init(fixed_sum_ms);
        }
        let reader = reader(&app).map_err(plain)?;
        let turn = p.header.get("turn").and_then(|v| v.as_u64()).unwrap_or(0);
        let (rgba, w, h) = rgba(&p.image, turn).map_err(|e| plain(format!("the page's picture couldn't be opened ({e})")))?;
        drop(p.image);
        let _ = app.emit("reader-log", format!("Request {on_its_way} ms on its way, unpacked in {unpacked} ms, picture opened {} ms after it arrived", t.elapsed().as_millis()));
        let num = |k: &str| p.header.get(k).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let systems: Vec<(f64, f64)> = p.header.get("systems").and_then(|v| v.as_array()).map_or(vec![], |a| {
            a.iter().filter_map(|r| Some((r.get(0)?.as_f64()?, r.get(1)?.as_f64()?))).collect()
        });
        let page = PageIn { rgba: &rgba, w, h, systems, photo_w: num("photoWidth"), drawing: (!p.drawing.is_empty()).then_some(&p.drawing[..]) };
        let kept = unpack(&p.classes, w);
        let log = |msg: String| {
            if test_run() {
                // (with the time, and written here: the page may be stopped out of sight)
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
                to_log(&app, &format!("{:02}:{:02}:{:02} UTC {msg}", now / 3600 % 24, now / 60 % 60, now % 60));
            }
            let _ = app.emit("reader-log", msg);
        };
        PANIC.lock().unwrap().clear();
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(reader, &page, kept, &log, &stop))) {
            Ok(r) => r.map_err(|f| {
                let text = std::mem::take(&mut *PANIC.lock().unwrap());
                if text.is_empty() {
                    failure(f)
                } else {
                    serde_json::json!({ "msg": format!("the music reader failed: {text}"), "panic": true })
                }
            }),
            Err(_) => Err(serde_json::json!({ "msg": format!("the music reader failed: {}", PANIC.lock().unwrap()), "panic": true })),
        }
    })
    .await
    .map_err(|e| plain(e.to_string()))?;
    if let (Some(asked), Ok(read)) = (ahead, &done) {
        let mut kept = READ_AHEAD.lock().unwrap_or_else(|e| e.into_inner());
        if kept.len() == 200 {
            kept.remove(0);
        }
        kept.push((asked, read.clone()));
    }
    if ahead.is_some() && !stopping.load(Ordering::Relaxed) {
        // (a page with no music on it is left out, and the rest read: app.js, NO_MUSIC)
        let no_music = done.as_ref().err().and_then(|e| e.get("msg")?.as_str()).is_some_and(|m| m.starts_with("No ") && m.trim_end().ends_with(" found"));
        if done.is_ok() || no_music {
            #[cfg(target_os = "ios")]
            away::page_read(done.is_ok());
        } else {
            // Any other failure ends the read: the pages after it aren't read for
            // nothing while the app's page, out of sight, can't say so.
            let mut current = STOP.lock().unwrap();
            if current.as_ref().is_some_and(|f| Arc::ptr_eq(f, &stopping)) {
                current.take();
            }
            stopping.store(true, Ordering::Relaxed);
            #[cfg(target_os = "ios")]
            away::failed();
        }
    }
    done
}

/// Loads the models (once). Returns the reader's threads.
#[tauri::command]
async fn reader_init(app: AppHandle) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || reader(&app).map(|r| r.threads)).await.map_err(|e| e.to_string())?
}

/// The page's systems and its segmentation (the worker's "layout").
#[tauri::command]
async fn reader_layout(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<serde_json::Value, serde_json::Value> {
    use base64::Engine;
    reading("layout", app, request, |reader, page, _, log, stop| {
        let t = std::time::Instant::now();
        let l = reader.layout(page, log, stop)?;
        let ms = t.elapsed().as_millis();
        let x = &l.times;
        log(match l.classes {
            Some(_) => format!("Systems in {ms} ms: open {:.0} ms, segnet {:.0} ms over {} tiles on {} threads, layout {:.0} ms", x.open, x.segnet, x.tiles, reader.threads, x.layout),
            None => format!("Systems in {ms} ms: from the PDF's drawing: open {:.0} ms, layout {:.0} ms", x.open, x.layout),
        });
        Ok(serde_json::json!({ "layout": l.json, "classes": l.classes.map(|c| base64::engine::general_purpose::STANDARD.encode(pack(&c))) }))
    })
    .await
}

/// A page to MusicXML (the worker's "recognise").
#[tauri::command]
async fn reader_recognise(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<serde_json::Value, serde_json::Value> {
    reading("recognise", app, request, |reader, page, kept, log, stop| {
        let t = std::time::Instant::now();
        let r = reader.recognise(page, kept, log, stop)?;
        let ms = t.elapsed().as_millis() as u64;
        let x = &r.times;
        log(format!(
            "Page in {ms} ms: open {:.0} ms, segnet {:.0} ms, {} staves in {:.0} ms on {} threads (encoder {:.0} ms + decoder {:.0} ms over the threads, {} one by one)",
            x.open, x.segnet, x.staves, x.transformer, x.staff_threads, x.encoder, x.decoder, x.one_by_one
        ));
        log(format!("Staves asked for as {}", x.batches.iter().map(|b| format!("{} in {:.0} ms", b.0, b.1)).collect::<Vec<_>>().join(", ")));
        log(format!("The app holds {:.0} MB (not the page's own share)", footprint() as f64 / 1048576.0));
        for line in SEEN_HIDDEN.lock().unwrap_or_else(|e| e.into_inner()).iter() {
            log(line.clone());
        }
        #[cfg(target_os = "ios")]
        for line in away::said() {
            log(format!("Out of sight (iOS): {line}"));
        }
        log(format!("{} asked to keep the app going while it reads: {}", if cfg!(target_os = "ios") { "iOS" } else { "Android" }, if *KEPT.lock().unwrap_or_else(|e| e.into_inner()) { "yes" } else { "no" }));
        let (answered, gave_up) = (HIDDEN_ANSWERED.load(Ordering::Relaxed), HIDDEN_GAVE_UP.load(Ordering::Relaxed));
        if answered + gave_up > 0 {
            log(format!("Out of sight so far: the page's GPU answered {answered} times, and {gave_up} times didn't (the processor read on)"));
        }
        Ok(serde_json::json!({ "xml": r.musicxml, "ms": ms }))
    })
    .await
}

/// The worker's terminate(): the reads under way stop at their next staff or tile.
#[tauri::command]
fn reader_stop() {
    HANDED.lock().unwrap_or_else(|e| e.into_inner()).clear();
    if let Some(flag) = STOP.lock().unwrap().take() {
        flag.store(true, Ordering::Relaxed);
    }
}

/// A line for the test log (prototype.log in the app's data folder, and the console): a test run
/// reads it from outside the app. Returns whether this launch is such a run
/// (PARTSONG_AUTORUN set).
#[tauri::command]
fn note(app: AppHandle, line: String) -> bool {
    if !line.is_empty() {
        to_log(&app, &line);
    }
    std::env::var_os("PARTSONG_AUTORUN").is_some()
}

fn to_log(app: &AppHandle, line: &str) {
    println!("partsong-native: {line}");
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("prototype.log")) {
            let _ = writeln!(f, "{line}");
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // A test run isn't a singer: no usage counts from it (the counter's own
        // switch, set before the page's scripts run).
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("counts")
                .js_init_script(format!(
                    "try {{ {} }} catch (e) {{}}",
                    if test_run() { "localStorage.setItem('skipgc', 't')" } else { "localStorage.removeItem('skipgc')" }
                ))
                .build(),
        )
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|_app| {
            #[cfg(target_os = "android")]
            let _ = APP.set(_app.handle().clone());
            // kept for the read that fails: a panic on one of the reader's threads says only "panicked"
            let before = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                if let Ok(mut p) = PANIC.try_lock() {
                    *p = info.to_string().chars().take(300).collect();
                }
                before(info);
            }));
            Ok(())
        })
        // A test run (PARTSONG_DRIVE=<a script's path>, which the iOS simulator can read
        // from the computer; on a phone, from the app's own folder: Documents/drive.js):
        // the script runs in the page once it has loaded.
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                if let Some(js) = std::env::var_os("PARTSONG_DRIVE").and_then(|p| std::fs::read_to_string(std::path::Path::new(&std::env::var_os("HOME").unwrap_or_default()).join(p)).ok()) {
                    let _ = webview.eval(js);
                }
            }
        })
        // The models for the page's GPU, as bytes (model://…/encoder, …/segnet):
        // a worker there fetches them, which the app's messages can't reach.
        .register_asynchronous_uri_scheme_protocol("model", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let name = if request.uri().path().trim_matches('/') == "segnet" { "segnet" } else { "encoder" };
            std::thread::spawn(move || {
                let reply = tauri::http::Response::builder().header("Access-Control-Allow-Origin", "*");
                let reply = match model_bytes(&app, name) {
                    Ok(bytes) => reply.header("Content-Type", "application/octet-stream").body(bytes),
                    Err(e) => reply.status(500).body(e.into_bytes()),
                };
                if let Ok(reply) = reply {
                    responder.respond(reply);
                }
            });
        })
        .invoke_handler(tauri::generate_handler![read_progress, hold_read, reads_on, away_said, read_page, load_models, note, reader_init, reader_hand, reader_layout, reader_recognise, reader_stop, reader_gpu, reader_context, encoder_model, encoder_speed, page_hidden, notices, read_ready, sideways, share, incoming, incoming_file, last_exit])
        .build(tauri::generate_context!())
        .expect("the app failed to start")
        .run(|_app, _event| {
            #[cfg(any(target_os = "ios", target_os = "macos"))]
            if let tauri::RunEvent::Opened { urls } = &_event {
                opened(_app, urls);
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn links_for_the_app() {
        let f = |u: &str| super::link_fragment(&u.parse().unwrap()).map(str::to_owned);
        let s = "s=NC_VGWvlaFcftFS-vkCRHw.SgXYktCAr-_MOTBIDMikEb4xbUGkuVg-JmhRssCHblc";
        assert_eq!(f(&format!("partsong://open#{s}")).as_deref(), Some(s));
        assert_eq!(f(&format!("https://partsong.app/#{s}")).as_deref(), Some(s));
        assert_eq!(f(&format!("https://partsong.app#{s}")).as_deref(), Some(s));
        assert_eq!(f(&format!("https://example.com/#{s}")), None);
        assert_eq!(f(&format!("partsong://other#{s}")), None);
        assert_eq!(f(&format!("http://partsong.app/#{s}")), None);
        assert_eq!(f("partsong://open"), None);
    }

    #[test]
    fn wide() {
        for (half, v) in [(0, 0.0), (0x8000, -0.0), (1, 2f32.powi(-24)), (0x83ff, -1023.0 * 2f32.powi(-24)), (0x0400, 2f32.powi(-14)), (0x3c00, 1.0), (0xc100, -2.5), (0x3555, 0.33325195), (0x7bff, 65504.0), (0x7c00, f32::INFINITY), (0xfc00, f32::NEG_INFINITY)] {
            assert_eq!(super::wide(half).to_bits(), v.to_bits(), "{half:#x}");
        }
        assert!(super::wide(0x7e00).is_nan());
    }

    use super::rgba;

    fn photo(name: &str) -> Option<Vec<u8>> {
        std::fs::read(format!("{}/../../../testdata/{name}", env!("CARGO_MANIFEST_DIR"))).ok()
    }

    /// One photo's pixels under three tags (1, 3 and 6; testdata, not in this
    /// repository: skipped without it): each comes out turned as its tag says.
    #[test]
    fn a_jpeg_is_turned_as_its_tag_says() {
        let (Some(a), Some(b), Some(c)) = (photo("cam_0_exif1.jpg"), photo("cam_0_exif3.jpg"), photo("cam_0_exif6.jpg")) else { return };
        let upright = rgba(&a, 0).unwrap();
        let (w, h) = (upright.1, upright.2);
        let at = |p: &(Vec<u8>, usize, usize), x: usize, y: usize| p.0[(y * p.1 + x) * 4..][..4].to_vec();
        assert_eq!(rgba(&b, 0).unwrap().0, upright.0, "the same stored pixels");
        let half = rgba(&b, 180).unwrap();
        let quarter = rgba(&c, 90).unwrap();
        assert_eq!((half.1, half.2), (w, h));
        assert_eq!((quarter.1, quarter.2), (h, w));
        for (x, y) in [(0, 0), (w - 1, 0), (0, h - 1), (1234, 567), (w - 1, h - 1)] {
            assert_eq!(at(&half, w - 1 - x, h - 1 - y), at(&upright, x, y), "half turn at {x},{y}");
            // a quarter turn clockwise: the left edge goes to the top
            assert_eq!(at(&quarter, h - 1 - y, x), at(&upright, x, y), "quarter turn at {x},{y}");
        }
        // (for comparing a reading with another decoder's: the upright page as a PNG)
        if let Ok(out) = std::env::var("PARTSONG_WRITE_PNG") {
            let mut e = png::Encoder::new(std::io::BufWriter::new(std::fs::File::create(out).unwrap()), quarter.1 as u32, quarter.2 as u32);
            e.set_color(png::ColorType::Rgba);
            e.write_header().unwrap().write_image_data(&quarter.0).unwrap();
        }
    }
}
