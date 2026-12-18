//! A program-made PDF's page from its drawing (copyist's layout, packed by the
//! app: see `Drawing::parse`), not segnet: the staves where the PDF draws
//! them, grouped into the PDF's systems, and a class map painted from its
//! glyphs and lines for homr's grand-staff rule (multi_staffs) and the rest of
//! the page's reading. Tried on the corpus's program-made PDFs (homr-rs
//! paint_page, Dec 2026): as segnet or better (Mysteries' twelve staves found
//! where segnet found ten), in milliseconds instead of segnet's seconds.

use homr_rs::braces::{merge_staffs, MultiStaff};
use homr_rs::staff::{Staff, StaffPoint};

// homr's classes
const BG: u8 = 0;
const STEM_REST: u8 = 1;
const HEAD: u8 = 2;
const CLEF_KEY: u8 = 3;
const STAFF: u8 = 4;
const SYMBOL: u8 = 5;

// glyph kinds, as the app packs them
const K_HEAD: f64 = 1.0;
const K_REST: f64 = 2.0;
const K_CLEF: f64 = 3.0;
const K_ACCIDENTAL: f64 = 4.0;

pub struct Stave {
    pub lines: [f64; 5],
    pub left: f64,
    pub right: f64,
    pub system: usize,
}

pub struct Glyph {
    pub kind: f64,
    pub code: u32,
    pub x0: f64,
    pub x1: f64,
    pub y: f64,
    pub size: f64,
}

/// One page's drawing, in the PDF page's points (y down).
pub struct Drawing {
    pub width: f64,
    pub staves: Vec<Stave>,
    pub glyphs: Vec<Glyph>,
    pub vlines: Vec<[f64; 4]>, // x, y0, y1, line width
}

impl Drawing {
    /// [width, staves, glyphs, vlines], then per stave its 5 lines, left,
    /// right and system; per glyph kind, code, x0, x1, y, size; per upright
    /// line x, y0, y1, width.
    pub fn parse(v: &[f64]) -> Result<Drawing, String> {
        let bad = || "bad drawing".to_string();
        let head = v.get(0..4).ok_or_else(bad)?;
        let (ns, ng, nv) = (head[1] as usize, head[2] as usize, head[3] as usize);
        // (checked: the counts come from JS, and wrapping sums would pass)
        let size = 8usize
            .checked_mul(ns)
            .zip(6usize.checked_mul(ng))
            .zip(4usize.checked_mul(nv))
            .and_then(|((a, b), c)| a.checked_add(b)?.checked_add(c)?.checked_add(4));
        if size != Some(v.len()) {
            return Err(bad());
        }
        let mut at = 4;
        let staves = (0..ns)
            .map(|_| {
                let s = &v[at..at + 8];
                at += 8;
                Stave { lines: [s[0], s[1], s[2], s[3], s[4]], left: s[5], right: s[6], system: s[7] as usize }
            })
            .collect();
        let glyphs = (0..ng)
            .map(|_| {
                let g = &v[at..at + 6];
                at += 6;
                Glyph { kind: g[0], code: g[1] as u32, x0: g[2], x1: g[3], y: g[4], size: g[5] }
            })
            .collect();
        let vlines = (0..nv)
            .map(|_| {
                let l = &v[at..at + 4];
                at += 4;
                [l[0], l[1], l[2], l[3]]
            })
            .collect();
        Ok(Drawing { width: head[0], staves, glyphs, vlines })
    }
}

/// The class map painted from the drawing, as segnet draws its classes: the
/// lines a band, heads solid ovals, the rest only where inked. `to` maps page
/// points to the preprocessed page's pixels; `scale`: pixels per point.
pub fn paint(d: &Drawing, ink: &dyn Fn(i64, i64) -> bool, h: usize, w: usize, to: &dyn Fn(f64, f64) -> (f64, f64), scale: f64) -> Vec<u8> {
    let mut map = vec![BG; h * w];
    let fill = |map: &mut Vec<u8>, x0: f64, y0: f64, x1: f64, y1: f64, class: u8| {
        let (a, b) = to(x0, y0);
        let (c, e) = to(x1, y1);
        for y in (b.floor() as i64).max(0)..=(e.ceil() as i64).min(h as i64 - 1) {
            for x in (a.floor() as i64).max(0)..=(c.ceil() as i64).min(w as i64 - 1) {
                let at = y as usize * w + x as usize;
                // a clef or key leaves the lines through it whole: homr follows
                // a staff's lines through its clef to the system's left end
                if ink(x, y) && !(class == CLEF_KEY && map[at] == STAFF) {
                    map[at] = class;
                }
            }
        }
    };
    let solid = |map: &mut Vec<u8>, x0: f64, y0: f64, x1: f64, y1: f64, class: u8, oval: bool| {
        let (a, b) = to(x0, y0);
        let (c, e) = to(x1, y1);
        let (cx, cy, rx, ry) = ((a + c) / 2.0, (b + e) / 2.0, (c - a) / 2.0, (e - b) / 2.0);
        for y in (b.floor() as i64).max(0)..=(e.ceil() as i64).min(h as i64 - 1) {
            for x in (a.floor() as i64).max(0)..=(c.ceil() as i64).min(w as i64 - 1) {
                let (u, v) = ((x as f64 - cx) / rx.max(0.5), (y as f64 - cy) / ry.max(0.5));
                if !oval || u * u + v * v <= 1.0 {
                    map[y as usize * w + x as usize] = class;
                }
            }
        }
    };
    // the staff space at a height: the nearest staff's
    let sp_at = |y: f64| {
        d.staves
            .iter()
            .min_by(|a, b| (a.lines[2] - y).abs().total_cmp(&(b.lines[2] - y).abs()))
            .map_or(6.0, |s| (s.lines[4] - s.lines[0]) / 4.0)
    };
    let near_staff = |y0: f64, y1: f64| {
        d.staves.iter().any(|s| {
            let sp = (s.lines[4] - s.lines[0]) / 4.0;
            y1 > s.lines[0] - 6.0 * sp && y0 < s.lines[4] + 6.0 * sp
        })
    };
    let px = 1.0 / scale; // a pixel, in points
    // the staff lines first (what is drawn over them takes their pixels, as with segnet)
    for s in &d.staves {
        for &y in &s.lines {
            solid(&mut map, s.left, y - 1.5 * px, s.right, y + 1.5 * px, STAFF, false);
        }
    }
    // clefs, and the key's accidentals; rests
    let heads: Vec<&Glyph> = d.glyphs.iter().filter(|g| g.kind == K_HEAD).collect();
    for g in &d.glyphs {
        let sp = sp_at(g.y);
        if g.kind == K_CLEF {
            let (up, down) = if g.x1 - g.x0 > 2.4 * sp { (4.6, 2.8) } else { (2.2, 2.2) };
            fill(&mut map, g.x0, g.y - up * sp, g.x1, g.y + down * sp, CLEF_KEY);
        } else if g.kind == K_ACCIDENTAL {
            // a key's: not a note's, which stands just before its notehead at its
            // height, nor a courtesy one after a note in the bar
            let note_after = heads.iter().any(|h| h.x0 > g.x1 - 0.2 * sp && h.x0 < g.x1 + 2.0 * sp && (h.y - g.y).abs() < 0.8 * sp);
            let note_before = heads.iter().any(|h| h.x1 < g.x0 && h.x1 > g.x0 - 12.0 * sp && (h.y - g.y).abs() < 8.0 * sp);
            if !note_after && !note_before {
                fill(&mut map, g.x0, g.y - 2.0 * sp, g.x1, g.y + 1.2 * sp, CLEF_KEY);
            }
        } else if g.kind == K_REST {
            fill(&mut map, g.x0, g.y - 2.2 * sp, g.x1, g.y + 2.2 * sp, STEM_REST);
        }
    }
    // where a clef's or key's stroke crosses a line it takes the line's pixels,
    // as segnet has it: one shape for homr to anchor the staff on
    let snapshot = map.clone();
    for y in 6..h.saturating_sub(6) {
        for x in 0..w {
            let at = y * w + x;
            if snapshot[at] == STAFF && (1..=6).any(|k| snapshot[at - k * w] == CLEF_KEY) && (1..=6).any(|k| snapshot[at + k * w] == CLEF_KEY) {
                map[at] = CLEF_KEY;
            }
        }
    }
    // upright lines: what joins staves (drawn through more than one, or at a
    // staff's left end) is a symbol, as segnet has it; a barline within a
    // staff, and a stem, a stem
    for &[x, y0, y1, lw] in &d.vlines {
        if !near_staff(y0, y1) {
            continue;
        }
        let sp = sp_at((y0 + y1) / 2.0);
        let at_start = d.staves.iter().any(|s| x < s.left + 0.6 * sp && y1 > s.lines[0] && y0 < s.lines[4]);
        let class = if y1 - y0 > 6.0 * sp || at_start { SYMBOL } else { STEM_REST };
        fill(&mut map, x - lw / 2.0 - px, y0, x + lw / 2.0 + px, y1, class);
    }
    // braces and brackets (not a bracket's curled ends, E003-E006: homr trims
    // a joining symbol to its widest rows)
    for g in &d.glyphs {
        if matches!(g.code, 0xE000..=0xE002) {
            let sp = sp_at(g.y);
            let lo = if g.code == 0xE000 { g.y - g.size } else { g.y - 2.0 * sp };
            fill(&mut map, g.x0, lo, g.x1, g.y + 2.0 * sp, SYMBOL);
        }
    }
    // noteheads, over all else
    for h0 in &heads {
        let sp = sp_at(h0.y);
        solid(&mut map, h0.x0, h0.y - 0.55 * sp, h0.x1, h0.y + 0.55 * sp, HEAD, true);
    }
    map
}

/// Whether the drawing lies on the page's picture: most of its staff lines'
/// pixels inked. (A page turned, or drawn otherwise than copyist reads it,
/// goes to segnet instead.)
pub fn on_the_page(d: &Drawing, ink: &dyn Fn(i64, i64) -> bool, h: usize, w: usize, to: &dyn Fn(f64, f64) -> (f64, f64)) -> bool {
    let (mut all, mut inked) = (0usize, 0usize);
    for s in &d.staves {
        for &y in &s.lines {
            let (x0, py) = to(s.left, y);
            let (x1, _) = to(s.right, y);
            let mut x = x0;
            while x < x1 {
                let (xi, yi) = (x.round() as i64, py.round() as i64);
                if xi >= 0 && yi >= 1 && (xi as usize) < w && (yi as usize) + 1 < h {
                    all += 1;
                    inked += (ink(xi, yi - 1) || ink(xi, yi) || ink(xi, yi + 1)) as usize;
                }
                x += 4.0;
            }
        }
    }
    all > 0 && inked as f64 >= 0.8 * all as f64
}

/// The page's staffs as the PDF draws them, in the PDF's systems. Which two
/// make a grand staff is decided here, not by homr's rule (multi_staffs),
/// which takes any tall mark at the left for a brace: a choir's bracket made
/// Soprano/Alto and Tenor/Bass one piano part, and the organ two ('Tis God
/// that girds my armour on, Sibelius). Staves under a bracket (a thick line or
/// filled shape just left of them) are parts of their own; two staves outside
/// one with ink between them just left of their start (a brace, which these
/// PDFs draw as a shape copyist doesn't give) are a grand staff. Tried on
/// the corpus PDFs and the hymn: every system and grand staff as printed.
pub fn systems(d: &Drawing, ink: &dyn Fn(i64, i64) -> bool, to: &dyn Fn(f64, f64) -> (f64, f64)) -> Result<Vec<MultiStaff>, String> {
    let mut order: Vec<usize> = (0..d.staves.len()).collect();
    order.sort_by(|&a, &b| (d.staves[a].system, d.staves[a].lines[0]).partial_cmp(&(d.staves[b].system, d.staves[b].lines[0])).unwrap());
    let staff = |s: &Stave| -> Result<Staff, String> {
        let (x0, _) = to(s.left, s.lines[0]);
        let (x1, _) = to(s.right, s.lines[0]);
        let ys: Vec<f64> = s.lines.iter().map(|&y| to(0.0, y).1).collect();
        let mut grid = Vec::new();
        let mut x = x0.ceil();
        while x <= x1 {
            grid.push(StaffPoint { x, y: ys.clone(), angle: 0.0 });
            x += 10.0;
        }
        Staff::from_grid(grid)
    };
    let sp = |s: &Stave| (s.lines[4] - s.lines[0]) / 4.0;
    let bracketed = |a: &Stave, b: &Stave| {
        let u = sp(a);
        // (any straight line: a brace is a curve; the system's own line, at
        // the staves' start, isn't before it)
        d.vlines.iter().any(|&[x, y0, y1, _]| x < a.left.min(b.left) - 1.5 && x > a.left.min(b.left) - 3.0 * u && y0 <= a.lines[0] + u && y1 >= b.lines[4] - u)
    };
    let braced = |a: &Stave, b: &Stave| {
        let u = sp(a);
        let left = a.left.min(b.left);
        let y = (a.lines[4] + b.lines[0]) / 2.0;
        let (px0, py) = to(left - 3.0 * u, y);
        let (px1, _) = to(left - 1.0, y);
        (px0.round() as i64..=px1.round() as i64).any(|x| (-2..=2).any(|dy| x >= 0 && py as i64 + dy >= 0 && ink(x, py.round() as i64 + dy)))
    };
    let mut out: Vec<MultiStaff> = Vec::new();
    let mut i = 0;
    while i < order.len() {
        let s = &d.staves[order[i]];
        if out.is_empty() || i == 0 || d.staves[order[i - 1]].system != s.system {
            out.push(MultiStaff { staffs: vec![], grand: vec![], certain: false });
        }
        let next = order.get(i + 1).map(|&k| &d.staves[k]).filter(|n| n.system == s.system);
        let m = out.last_mut().unwrap();
        match next {
            Some(n) if !bracketed(s, n) && braced(s, n) => {
                m.staffs.push(merge_staffs(&staff(s)?, &staff(n)?)?);
                m.grand.push(true);
                i += 2;
            }
            _ => {
                m.staffs.push(staff(s)?);
                m.grand.push(false);
                i += 1;
            }
        }
    }
    if out.is_empty() {
        return Err("No staffs found".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::Drawing;

    #[test]
    fn a_drawing_whose_counts_dont_fit_is_refused() {
        // one stave, no glyphs, no lines: 4 + 8 numbers
        let mut v = vec![600.0, 1.0, 0.0, 0.0];
        v.extend([10.0, 12.0, 14.0, 16.0, 18.0, 50.0, 550.0, 0.0]);
        assert_eq!(Drawing::parse(&v).unwrap().staves.len(), 1);
        // a count so large its numbers' total wraps round: refused, not a panic
        let mut w = v.clone();
        w[1] = (usize::MAX / 8 + 2) as f64;
        assert!(Drawing::parse(&w).is_err());
        assert!(Drawing::parse(&v[..6]).is_err());
        assert!(Drawing::parse(&[]).is_err());
    }
}
