//! Partsong's reader natively on one page, its staffs found by segnet and from
//! the PDF's drawing (drawn.rs), each read with homr's models; writes each
//! reading's MusicXML and says how long finding the staffs took.
//!   drawn_check <page.ppm> <drawing.f64 (or -)> <segnet.onnx> <encoder.onnx> <decoder.onnx> <out prefix> <staff_pieces.onnx> <staff_relations.onnx>
use homr_rs::decoder::Decoder;
use homr_rs::encoder::Encoder;
use homr_rs::preprocess::{Bgr, WIN};
use homr_rs::segnet::Segnet;
use partsong_omr::drawn::Drawing;
use partsong_omr::Page;
use std::fs;
use std::time::Instant;

fn read_ppm(path: &str) -> Bgr {
    let b = fs::read(path).unwrap();
    let mut fields = Vec::new();
    let mut i = 0;
    while fields.len() < 4 {
        while b[i].is_ascii_whitespace() {
            i += 1;
        }
        let s = i;
        while !b[i].is_ascii_whitespace() {
            i += 1;
        }
        fields.push(String::from_utf8_lossy(&b[s..i]).to_string());
    }
    i += 1;
    let (w, h): (usize, usize) = (fields[1].parse().unwrap(), fields[2].parse().unwrap());
    let mut data = Vec::with_capacity(w * h * 3);
    for p in b[i..i + w * h * 3].chunks(3) {
        data.extend_from_slice(&[p[2], p[1], p[0]]);
    }
    Bgr { w, h, data }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let encoder = Encoder::from_onnx(&fs::read(&a[4]).unwrap()).unwrap();
    let decoder = Decoder::from_onnx(&fs::read(&a[5]).unwrap()).unwrap();
    let drawing = (a[2] != "-").then(|| {
        let b = fs::read(&a[2]).unwrap();
        let v: Vec<f64> = b.chunks_exact(8).map(|c| f64::from_le_bytes(c.try_into().unwrap())).collect();
        Drawing::parse(&v).unwrap()
    });
    let mut runs: Vec<(&str, Result<Page, String>, u128)> = Vec::new();
    let t = Instant::now();
    if std::env::var_os("DRAWN_ONLY").is_none() {
    let net = Segnet::from_onnx(&fs::read(&a[3]).unwrap()).unwrap();
    let mut page = Page::open(read_ppm(&a[1]), vec![], 1.0);
    let classes: Vec<Vec<u8>> = (0..page.tiles()).map(|i| net.classes(&page.tile(i)).unwrap()).collect();
    assert!(classes.iter().all(|c| c.len() == WIN * WIN));
    let models = homr_rs::relations::RelationModels::from_onnx(&fs::read(&a[7]).unwrap(), &fs::read(&a[8]).unwrap()).unwrap();
    let r = page.segment(&classes, &models).map(|_| page);
    runs.push(("segnet", r, t.elapsed().as_millis()));
    }
    if let Some(d) = &drawing {
        let t = Instant::now();
        let r = Page::open_drawn(read_ppm(&a[1]), vec![], 1.0, d);
        runs.push(("drawn", r, t.elapsed().as_millis()));
    }
    for (name, page, ms) in runs {
        let mut page = match page {
            Ok(p) => p,
            Err(e) => {
                eprintln!("{name}: no staffs ({e}), {ms} ms");
                fs::write(format!("{}.{name}.error", a[6]), e).unwrap();
                continue;
            }
        };
        eprintln!("{name}: staffs found in {ms} ms; systems {}", page.layout());
        let xml = loop {
            match page.step() {
                Ok(Some(xml)) => break Ok(xml),
                Ok(None) => {
                    let (input, _) = page.input();
                    let context = encoder.encode(input).unwrap();
                    let steps = decoder.generate(&context).unwrap();
                    let tokens: Vec<i32> = steps.iter().flat_map(|s| s.tokens.map(|t| t as i32)).collect();
                    let attention: Vec<f32> = steps.iter().flat_map(|s| s.attention).collect();
                    page.staff_result(&tokens, &attention);
                }
                Err(e) => break Err(e),
            }
        };
        match xml {
            Ok(x) => fs::write(format!("{}.{name}.musicxml", a[6]), x).unwrap(),
            Err(e) => {
                eprintln!("{name}: failed: {e}");
                fs::write(format!("{}.{name}.error", a[6]), e).unwrap();
            }
        }
    }
}
