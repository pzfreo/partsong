//! read_png <models dir> <threads> <page.png>... : each page's MusicXML beside it
//! (<page>.native.musicxml) and how long it took. ONE_BY_ONE=1: no staves read ahead.
use partsong_native_reader::Reader;
use std::fs;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let dir = &args[1];
    let threads: usize = args[2].parse().unwrap();
    let model = |start: &str| {
        let f = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).find(|p| {
            let n = p.file_name().unwrap().to_string_lossy().into_owned();
            n.starts_with(start) && n.ends_with(".onnx")
        });
        fs::read(f.unwrap()).unwrap()
    };
    let t = std::time::Instant::now();
    let mut reader = Reader::new(&model("segnet_308"), &model("encoder_pytorch_model_617"), &model("decoder_pytorch_model_617"), &model("staff_pieces_h1"), &model("staff_relations_pdmx2"), threads).unwrap();
    reader.read_ahead = std::env::var_os("ONE_BY_ONE").is_none();
    println!("models loaded in {:.0} ms", t.elapsed().as_secs_f64() * 1000.0);
    for path in &args[3..] {
        let d = png::Decoder::new(fs::File::open(path).unwrap());
        let mut r = d.read_info().unwrap();
        let mut buf = vec![0; r.output_buffer_size()];
        let info = r.next_frame(&mut buf).unwrap();
        let (w, h) = (info.width as usize, info.height as usize);
        let px = &buf[..info.buffer_size()];
        let rgba: Vec<u8> = match info.color_type {
            png::ColorType::Rgba => px.to_vec(),
            png::ColorType::Rgb => px.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
            png::ColorType::Grayscale => px.iter().flat_map(|&g| [g, g, g, 255]).collect(),
            png::ColorType::GrayscaleAlpha => px.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
            c => panic!("{c:?}"),
        };
        let t = std::time::Instant::now();
        match reader.read_rgba(&rgba, w, h) {
            Ok(read) => {
                let notes = read.musicxml.matches("<note>").count() + read.musicxml.matches("<note ").count();
                println!("{path}: {w}x{h} {:.1} s, {notes} notes, {:?}", t.elapsed().as_secs_f64(), read.times);
                fs::write(format!("{path}.native.musicxml"), read.musicxml).unwrap();
            }
            Err(e) => println!("{path}: {w}x{h} failed after {:.1} s: {e}", t.elapsed().as_secs_f64()),
        }
    }
}
