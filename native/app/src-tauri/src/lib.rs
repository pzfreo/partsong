//! The app's native side: the reader (../../reader) behind three commands.
use partsong_native_reader::Reader;
use serde::Serialize;
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

static READER: OnceLock<Result<Reader, String>> = OnceLock::new();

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
    READER
        .get_or_init(|| {
            let model = |name: &str| {
                let path = app.path().resolve(format!("models/{name}.onnx"), BaseDirectory::Resource).map_err(|e| e.to_string())?;
                // (the fs plugin: on Android a bundled file is an asset in the APK, not a file)
                app.fs().read(&path).map_err(|e| format!("{}: {e}", path.display()))
            };
            // (PARTSONG_THREADS: for trying a phone's count of cores on a computer)
            let threads = std::env::var("PARTSONG_THREADS")
                .ok()
                .and_then(|t| t.parse().ok())
                .unwrap_or_else(|| std::thread::available_parallelism().map_or(4, |n| n.get()));
            Reader::new(&model("segnet")?, &model("encoder")?, &model("decoder")?, threads)
        })
        .as_ref()
        .map_err(|e| e.clone())
}

#[derive(Serialize)]
struct PageRead {
    musicxml: String,
    layout: String,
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

fn rgba(png_bytes: &[u8]) -> Result<(Vec<u8>, usize, usize), String> {
    let mut r = png::Decoder::new(png_bytes).read_info().map_err(|e| e.to_string())?;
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
            let (px, w, h) = rgba(&png_bytes)?;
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
            layout: read.layout,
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

/// A line for the test log (prototype.log in the app's data folder, and the console): a test run
/// reads it from outside the app. Returns whether this launch is such a run
/// (PARTSONG_AUTORUN set).
#[tauri::command]
fn note(app: AppHandle, line: String) -> bool {
    if !line.is_empty() {
        println!("partsong-native: {line}");
        if let Ok(dir) = app.path().app_data_dir() {
            let _ = std::fs::create_dir_all(&dir);
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("prototype.log")) {
                let _ = writeln!(f, "{line}");
            }
        }
    }
    std::env::var_os("PARTSONG_AUTORUN").is_some()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![read_page, load_models, note])
        .run(tauri::generate_context!())
        .expect("the app failed to start");
}
