//! Partsong's changes to how homr groups staves and cleans up what it read
//! (formerly omr/runner.py, which patched homr in Pyodide). Each function
//! names the runner.py function it replaces.

use homr_rs::staff::Staff;
use homr_rs::systems::find_periodic_core;
use homr_rs::staff_image::Regions;
use homr_rs::tokens::{remove_duplicated_symbols, Symbol, EMPTY, NONOTE};
use homr_rs::score::{leading_signs, measure_rests_like};
use homr_rs::triplets::restore_unmarked_triplets;

/// _clean_up_voice: homr's clean-up of each voice once it's read.
fn clean_up_voice(symbols: &[Symbol]) -> Vec<Symbol> {
    restore_unmarked_triplets(&remove_duplicated_symbols(symbols))
}

/// The staves of one system, top to bottom, each with whether it is half of a grand staff.
#[derive(Clone)]
pub struct Row {
    pub staffs: Vec<(Staff, bool)>,
}

pub fn sorted_row(mut staffs: Vec<(Staff, bool)>) -> Row {
    staffs.sort_by(|a, b| a.0.min_y.total_cmp(&b.0.min_y));
    Row { staffs }
}

/// _ensure_same_number_of_staffs
pub fn ensure_same_number_of_staffs(rows: Vec<Row>) -> Vec<Row> {
    let lens: std::collections::BTreeSet<usize> = rows.iter().map(|r| r.staffs.len()).collect();
    if lens.len() == 1 && *lens.iter().next().unwrap() > 1 {
        return rows;
    }
    let flat: Vec<(Staff, bool)> = rows.iter().flat_map(|r| r.staffs.clone()).collect();
    let layout: Vec<bool> = flat.iter().map(|s| s.1).collect();
    if let Some((period, front, back)) = find_periodic_core(&layout) {
        let core = &flat[front..flat.len() - back];
        return core
            .chunks(period)
            .map(|c| sorted_row(c.to_vec()))
            .collect();
    }
    let mut out: Vec<Row> = rows
        .into_iter()
        .flat_map(|r| r.staffs.into_iter().map(|s| Row { staffs: vec![s] }))
        .collect();
    out.sort_by(|a, b| {
        a.staffs[0]
            .0
            .min_y
            .total_cmp(&b.staffs[0].0.min_y)
    });
    out
}

/// Reads one staff: its symbols, or why it can't yet (see lib.rs).
pub trait Reader {
    fn read(&mut self, staff: &Staff, grand: bool, regions: &Regions) -> Result<Vec<Symbol>, Stop>;
    fn to_input(&self, p: (f64, f64)) -> (f64, f64);
    /// How many barlines run on from the upper staff through the gap to the lower one.
    fn barlines_through(&self, upper: &Staff, lower: &Staff) -> usize;
}

pub enum Stop {
    /// the transformer hasn't read this staff yet
    Need,
    Error(String),
}

impl From<String> for Stop {
    fn from(e: String) -> Stop {
        Stop::Error(e)
    }
}

fn kinds(r: &Row) -> Vec<bool> {
    r.staffs.iter().map(|s| s.1).collect()
}

/// Every staff's box on the page: (min_x, max_x, min_y, max_y).
fn boxes(rows: &[Row]) -> Vec<(f64, f64, f64, f64)> {
    rows.iter().flat_map(|r| r.staffs.iter().map(|s| (s.0.min_x, s.0.max_x, s.0.min_y, s.0.max_y))).collect()
}

/// The staves that may limit a staff's crop: every staff on the page (homr 1.0's
/// StaffRegions takes only those overlapping it across the page, so a staff in
/// the other column of a two-column page doesn't cut it).
fn regions(boxes: &[(f64, f64, f64, f64)], _staff: &Staff) -> Regions {
    Regions { extents: boxes.iter().map(|b| (b.0, b.1, b.2, b.3)).collect() }
}

fn is_note_or_rest(s: &Symbol) -> bool {
    s.rhythm.starts_with("note") || s.rhythm.starts_with("rest")
}

/// A grand staff homr's staff relation models found where no barline runs
/// through the gap between its two staves: two staves of voices, read apart. A
/// piano's barlines join its staves; a choir's stop at each staff (homr 1.0 took
/// an engraved choir's bracketed tenor and bass for a piano: testdata/duet-then-choir.png).
fn split_unjoined_grand_staffs(rows: Vec<Row>, reader: &dyn Reader) -> Vec<Row> {
    rows.into_iter()
        .map(|row| {
            let mut staffs = Vec::new();
            for (staff, grand) in row.staffs {
                if let Some((upper, lower)) = staff.halves.as_deref() {
                    if reader.barlines_through(upper, lower) == 0 {
                        staffs.push((upper.clone(), false));
                        staffs.push((lower.clone(), false));
                        continue;
                    }
                }
                staffs.push((staff, grand));
            }
            sorted_row(staffs)
        })
        .collect()
}

/// _user_systems: the systems the user marked (Fix systems), as ranges of y
/// on the input image.
/// Every staff homr's page analysis kept is kept (it decides which are pieces):
/// the ranges only group them. (Dropping staves under 0.6 of the usual width,
/// as before homr 1.0, lost a piano found only part way across: Of a Rose
/// p05, read again with systems fixed, 6,4 where it's 6,6 unfixed.)
fn user_systems(rows: Vec<Row>, ranges: &[(f64, f64)], reader: &dyn Reader) -> Vec<Row> {
    let middle = |s: &Staff| reader.to_input(((s.min_x + s.max_x) / 2.0, (s.min_y + s.max_y) / 2.0)).1;
    let mut chosen: Vec<Vec<(Staff, bool)>> = vec![vec![]; ranges.len()];
    let mut rest = Vec::new();
    for row in rows {
        let mut left = Vec::new();
        for st in row.staffs {
            let y = middle(&st.0);
            match ranges.iter().position(|&(top, bottom)| top <= y && y <= bottom) {
                Some(k) => chosen[k].push(st),
                None => left.push(st),
            }
        }
        if !left.is_empty() {
            rest.push(sorted_row(left));
        }
    }
    let mut systems: Vec<Row> = chosen.into_iter().filter(|c| !c.is_empty()).map(sorted_row).collect();
    systems.extend(rest);
    systems.sort_by(|a, b| a.staffs[0].0.min_y.total_cmp(&b.staffs[0].0.min_y));
    systems
}

/// _runs_of_alike_rows
fn runs_of_alike_rows(rows: Vec<Row>) -> Vec<Vec<Row>> {
    let mut runs: Vec<Vec<Row>> = Vec::new();
    for row in rows {
        match runs.last_mut() {
            Some(run) if kinds(&run[0]) == kinds(&row) => run.push(row),
            _ => runs.push(vec![row]),
        }
    }
    runs
}

fn break_apart(row: &Row) -> Vec<Row> {
    row.staffs.iter().map(|s| Row { staffs: vec![s.clone()] }).collect()
}

/// _layout_runs: the page as runs of systems that share a layout.
fn layout_runs(rows: Vec<Row>) -> Vec<Vec<Row>> {
    let flat: Vec<bool> = rows.iter().flat_map(kinds).collect();
    let uniform = {
        let n = rows[0].staffs.len();
        rows.iter().all(|r| r.staffs.len() == n) && n > 1
    };
    let mut core = if uniform { None } else { find_periodic_core(&flat) };
    let grouped = rows.len() > 1 && rows.iter().any(|r| r.staffs.len() > 1);
    if matches!(core, Some((1, _, _))) && grouped {
        core = None;
    }
    if let (Some((_, front, back)), true) = (core, grouped) {
        let cuts = [front, flat.len() - back];
        let mut i = 0;
        for row in &rows {
            let n = row.staffs.len();
            if n > 1 && cuts.iter().any(|&c| i < c && c < i + n) {
                core = None;
                break;
            }
            i += n;
        }
    }
    if core.is_none() && grouped {
        let mut out = Vec::new();
        for piece in runs_of_alike_rows(rows) {
            if piece[0].staffs.len() == 1 {
                out.extend(layout_runs(piece));
            } else {
                out.push(piece);
            }
        }
        return out;
    }
    let (front, back) = match core {
        None => return vec![ensure_same_number_of_staffs(rows)],
        Some((_, f, b)) if f == b && b == 0 => return vec![ensure_same_number_of_staffs(rows)],
        Some((_, f, b)) => (f, b),
    };
    let cuts = [front, flat.len() - back];
    let piece_of = |k: usize| (k >= cuts[0]) as usize + (k >= cuts[1]) as usize;
    let mut pieces: [Vec<Row>; 3] = [vec![], vec![], vec![]];
    let mut i = 0;
    for row in rows {
        let n = row.staffs.len();
        let whole = piece_of(i) == piece_of(i + n - 1);
        for part in if whole { vec![row] } else { break_apart(&row) } {
            let m = part.staffs.len();
            pieces[piece_of(i)].push(part);
            i += m;
        }
    }
    pieces.into_iter().filter(|p| !p.is_empty()).flat_map(layout_runs).collect()
}

/// homr's own parse_staffs (one layout on the page).
fn parse_staffs(rows: Vec<Row>, reader: &mut dyn Reader) -> Result<Vec<Vec<Symbol>>, Stop> {
    let rows = ensure_same_number_of_staffs(rows);
    let reg = boxes(&rows);
    let mut voices = Vec::new();
    for voice in 0..rows[0].staffs.len() {
        let mut out: Vec<Symbol> = Vec::new();
        for row in &rows {
            let (staff, grand) = row.staffs.get(voice).ok_or_else(|| Stop::Error("IndexError: list index out of range".into()))?;
            let result = reader.read(staff, *grand, &regions(&reg, staff))?;
            if result.is_empty() {
                continue;
            }
            out.extend(result);
            out.push(Symbol::new("newline"));
        }
        voices.push(clean_up_voice(&out));
    }
    Ok(voices)
}

/// The page's systems as parse_staffs_by_layout groups them, before any staff
/// is read (nothing in the grouping depends on a reading). For checking the
/// systems before reading the whole score.
/// Also the parts it would give the page, in order: whether each is a grand staff.
pub fn layout_systems(rows: Vec<Row>, user_ranges: &[(f64, f64)], reader: &dyn Reader) -> (Vec<Row>, Vec<bool>) {
    let rows = split_unjoined_grand_staffs(rows, reader);
    let (rows, runs) = if !user_ranges.is_empty() {
        let rows = user_systems(rows, user_ranges, reader);
        let runs = runs_of_alike_rows(rows.clone());
        (rows, runs)
    } else {
        let runs = layout_runs(rows.clone());
        (rows, runs)
    };
    if runs.len() == 1 && user_ranges.is_empty() {
        let rows = ensure_same_number_of_staffs(rows);
        let parts = kinds(&rows[0]);
        return (rows, parts);
    }
    let order = part_order(&runs);
    (runs.into_iter().flatten().collect(), order.into_iter().map(|k| k.0).collect())
}

/// The parts runs of systems give, in order (as parse_staffs_by_layout keys them).
fn part_order(runs: &[Vec<Row>]) -> Vec<(bool, usize)> {
    let mut order: Vec<(bool, usize)> = Vec::new();
    for run in runs {
        let keys = run_keys(&run[0]);
        for (n, key) in keys.iter().enumerate() {
            if !order.contains(key) {
                let later = keys[n + 1..].iter().filter_map(|k| order.iter().position(|o| o == k)).min();
                order.insert(later.unwrap_or(order.len()), *key);
            }
        }
    }
    order
}

/// A system's staves as parts: (grand, which of that kind).
fn run_keys(row: &Row) -> Vec<(bool, usize)> {
    let mut seen: Vec<(bool, usize)> = Vec::new();
    let mut keys = Vec::new();
    for &(_, kind) in &row.staffs {
        let k = match seen.iter_mut().find(|s| s.0 == kind) {
            Some(s) => {
                s.1 += 1;
                s.1
            }
            None => {
                seen.push((kind, 0));
                0
            }
        };
        keys.push((kind, k));
    }
    keys
}

/// _parse_staffs_by_layout: read runs of alike systems, giving a part that's
/// missing from a run empty bars there.
pub fn parse_staffs_by_layout(rows: Vec<Row>, user_ranges: &[(f64, f64)], reader: &mut dyn Reader) -> Result<Vec<Vec<Symbol>>, Stop> {
    let rows = split_unjoined_grand_staffs(rows, reader);
    // The user's systems first: their boundaries hold, and show the page's shape.
    let rows = if user_ranges.is_empty() { rows } else { user_systems(rows, user_ranges, reader) };
    let (rows, runs) = if !user_ranges.is_empty() {
        let runs = runs_of_alike_rows(rows.clone());
        (rows, runs)
    } else {
        let runs = layout_runs(rows.clone());
        (rows, runs)
    };
    if runs.len() == 1 && user_ranges.is_empty() {
        return parse_staffs(rows, reader);
    }
    let all: Vec<Row> = runs.iter().flatten().cloned().collect();
    let reg = boxes(&all);
    let mut order: Vec<(bool, usize)> = Vec::new();
    // Every system's readings first, by part: a part hidden in a system gets
    // homr 1.0's measure rests there, after the clefs of its first reading on the page.
    let mut systems: Vec<Vec<((bool, usize), Vec<Symbol>)>> = Vec::new();
    for run in &runs {
        let keys = run_keys(&run[0]);
        for (n, key) in keys.iter().enumerate() {
            if !order.contains(key) {
                let later = keys[n + 1..].iter().filter_map(|k| order.iter().position(|o| o == k)).min();
                order.insert(later.unwrap_or(order.len()), *key);
            }
        }
        for row in run {
            let mut read = Vec::new();
            for (key, (staff, grand)) in keys.iter().zip(&row.staffs) {
                let symbols = reader.read(staff, *grand, &regions(&reg, staff))?;
                if !symbols.is_empty() {
                    read.push((*key, symbols));
                }
            }
            systems.push(read);
        }
    }
    let clefs = |key: &(bool, usize)| systems.iter().find_map(|r| r.iter().find(|p| p.0 == *key)).map(|p| leading_signs(&p.1, &["clef"])).unwrap_or_default();
    Ok(order
        .iter()
        .map(|key| {
            let clefs = clefs(key);
            let mut part = Vec::new();
            for read in &systems {
                match read.iter().find(|r| r.0 == *key) {
                    Some(r) => part.extend(r.1.iter().cloned()),
                    None => {
                        if let Some(shown) = read.first() {
                            part.extend(measure_rests_like(&shown.1, key.0, &clefs));
                        }
                    }
                }
                part.push(Symbol::new("newline"));
            }
            clean_up_voice(&part)
        })
        .collect())
}

fn same(a: &Symbol, b: &Symbol) -> bool {
    a.key() == b.key()
}

fn no_pitch(s: &str) -> bool {
    s == EMPTY || s == NONOTE
}

/// _apply_key
fn apply_key(symbols: &mut [Symbol], start: usize, end: usize, key: &str) {
    let fifths: i64 = key.split('_').nth(1).and_then(|v| v.parse().ok()).unwrap_or(0);
    let steps: &str = if fifths > 0 { &"FCGDAEB"[..fifths.min(7) as usize] } else { &"BEADGCF"[..(-fifths).min(7) as usize] };
    for s in symbols[start..end].iter_mut() {
        if s.rhythm.starts_with("keySignature") {
            break;
        }
        let first: String = s.pitch.chars().take(1).collect();
        if s.rhythm.starts_with("note") && no_pitch(&s.lift) && steps.contains(first.as_str()) {
            s.lift = if fifths > 0 { "#".into() } else { "b".into() };
        }
    }
}

/// _drop_false_key_changes: a key change partway along a line that the next
/// line takes back was a misread time signature.
pub fn drop_false_key_changes(symbols: Vec<Symbol>) -> Vec<Symbol> {
    let mut rows: Vec<Vec<Symbol>> = Vec::new();
    let mut row = Vec::new();
    for s in symbols {
        let nl = s.rhythm == "newline";
        row.push(s);
        if nl {
            rows.push(std::mem::take(&mut row));
        }
    }
    rows.push(row);
    let header_key = |r: &[Symbol]| -> Option<String> {
        for s in r {
            if is_note_or_rest(s) || s.rhythm.contains("barline") {
                return None;
            }
            if s.rhythm.starts_with("keySignature") {
                return Some(s.rhythm.clone());
            }
        }
        None
    };
    let mut key: Option<String> = None;
    for n in 0..rows.len() {
        if let Some(k) = header_key(&rows[n]) {
            key = Some(k);
        }
        let mut in_header = true;
        let snapshot = rows[n].clone();
        for s in &snapshot {
            if is_note_or_rest(s) || s.rhythm.contains("barline") {
                in_header = false;
            } else if s.rhythm.starts_with("keySignature") && !in_header && Some(&s.rhythm) != key.as_ref() {
                let r = &rows[n];
                let at = r.iter().position(|x| same(x, s)).unwrap();
                let later = r[at + 1..].iter().any(|x| x.rhythm.starts_with("keySignature"));
                let next_back = n + 1 < rows.len() && header_key(&rows[n + 1]) == key;
                if let (Some(k), false, true) = (key.clone(), later, next_back) {
                    let r = &mut rows[n];
                    r.remove(at);
                    let len = r.len();
                    apply_key(r, at, len, &k);
                    continue;
                }
                key = Some(s.rhythm.clone());
            }
        }
    }
    rows.into_iter().flatten().collect()
}

#[cfg(test)]
mod column_tests {
    use super::*;
    use homr_rs::staff::StaffPoint;

    fn staff(x0: f64, x1: f64, top: f64) -> Staff {
        let grid = (0..=((x1 - x0) / 20.0) as usize)
            .map(|i| StaffPoint { x: x0 + 20.0 * i as f64, y: (0..5).map(|l| top + 10.0 * l as f64).collect(), angle: 0.0 })
            .collect();
        Staff::from_grid(grid).unwrap()
    }

    // Two columns: a staff's crop is limited by the staves above and below it
    // in its own column, not by one beside it in the other (homr 1.0 does this).
    #[test]
    fn only_staves_in_the_same_column_limit_a_crop() {
        let (left_top, left_low, right) = (staff(100.0, 700.0, 300.0), staff(100.0, 700.0, 500.0), staff(900.0, 1500.0, 290.0));
        let rows = vec![Row { staffs: vec![(left_top.clone(), false), (left_low, false), (right, false)] }];
        let region = homr_rs::staff_image::staff_region(&left_top, &regions(&boxes(&rows), &left_top));
        assert!(region[1] < 300, "the margin above kept: {region:?}");
        assert!(region[3] <= 500 && region[3] > 340, "cut by the staff below it: {region:?}");
    }
}
