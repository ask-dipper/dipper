// The formula engine and the decision about which edits need review stay in
// TypeScript. Only coordinates cross this boundary.
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Area {
    sheet: u32,
    first_row: u32,
    last_row: u32,
    first_column: u32,
    last_column: u32,
}

impl Area {
    fn read(areas: &mut std::slice::ChunksExact<'_, u32>) -> Option<Self> {
        let &[sheet, first_row, last_row, first_column, last_column] = areas.next()? else {
            return None;
        };
        (first_row <= last_row && first_column <= last_column).then_some(Self {
            sheet,
            first_row,
            last_row,
            first_column,
            last_column,
        })
    }

    fn overlaps(self, other: Self) -> bool {
        self.sheet == other.sheet
            && self.first_row <= other.last_row
            && self.last_row >= other.first_row
            && self.first_column <= other.last_column
            && self.last_column >= other.first_column
    }
}

type Edges = Vec<(Area, usize)>;

// Index short references by row. Leave whole columns and other tall ranges
// intact, so a single SUM never expands to thousands of cells.
#[derive(Default)]
struct Index {
    rows: HashMap<(u32, u32), Edges>,
    tall: Edges,
}

impl Index {
    fn insert(&mut self, input: Area, index: usize) {
        if input.last_row - input.first_row >= 8 {
            self.tall.push((input, index));
        } else {
            for row in input.first_row..=input.last_row {
                self.rows
                    .entry((input.sheet, row))
                    .or_default()
                    .push((input, index));
            }
        }
    }

    fn visit(&mut self, change: Area, mut mark: impl FnMut(usize)) {
        let mut follow = |edges: &mut Edges| {
            edges.retain(|&(input, index)| {
                if !change.overlaps(input) {
                    return true;
                }
                mark(index);
                false
            });
        };
        if change.first_row == change.last_row {
            if let Some(edges) = self.rows.get_mut(&(change.sheet, change.first_row)) {
                follow(edges);
            }
        } else {
            // A sheet was added, removed or renamed.
            self.rows.values_mut().for_each(&mut follow);
        }
        follow(&mut self.tall);
    }
}

// Five integers describe a rectangle. First come the changed rectangles, then
// each formula's location followed by its inputs. Reject incomplete graphs.
pub fn affected(data: &[u32], counts: &[u32], changes: u32) -> Option<Vec<u8>> {
    let mut areas = data.chunks_exact(5);
    let mut pending = Vec::new();
    for _ in 0..changes {
        pending.push(Area::read(&mut areas)?);
    }
    let mut locations = Vec::with_capacity(counts.len());
    let mut dependents = Index::default();
    for (index, &count) in counts.iter().enumerate() {
        locations.push(Area::read(&mut areas)?);
        for _ in 0..count {
            dependents.insert(Area::read(&mut areas)?, index);
        }
    }
    if !areas.remainder().is_empty() || areas.next().is_some() {
        return None;
    }

    let mut reached = vec![0; locations.len()];
    while let Some(change) = pending.pop() {
        dependents.visit(change, |index| {
            if reached[index] == 0 {
                reached[index] = 1;
                pending.push(locations[index]);
            }
        });
    }
    Some(reached)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Formula {
        location: Area,
        inputs: Vec<Area>,
    }

    fn point(sheet: u32, row: u32, column: u32) -> Area {
        Area {
            sheet,
            first_row: row,
            last_row: row,
            first_column: column,
            last_column: column,
        }
    }

    fn trace(changes: &[Area], cells: &[Formula]) -> Vec<u8> {
        let mut data = Vec::new();
        let mut counts = Vec::new();
        let mut push = |area: &Area| {
            data.extend([
                area.sheet,
                area.first_row,
                area.last_row,
                area.first_column,
                area.last_column,
            ]);
        };
        changes.iter().for_each(&mut push);
        for cell in cells {
            push(&cell.location);
            counts.push(cell.inputs.len() as u32);
            cell.inputs.iter().for_each(&mut push);
        }
        affected(&data, &counts, changes.len() as u32).unwrap()
    }

    #[test]
    fn rejects_truncated_inverted_and_unaccounted_for_references() {
        let cell = [0, 0, 0, 0, 0];
        assert_eq!(affected(&cell, &[1], 0), None);
        assert_eq!(affected(&cell, &[], 0), None);
        assert_eq!(affected(&cell[..4], &[], 1), None);
        assert_eq!(affected(&[0, 2, 1, 0, 1], &[], 1), None);
        assert_eq!(affected(&[1], &[], 0), None);
    }

    #[test]
    fn follows_chains_between_sheets_and_terminates_on_cycles() {
        let a = point(0, 0, 0);
        let b = point(1, 0, 0);
        let c = point(1, 0, 1);
        let d = point(2, 8, 9);
        let e = point(2, 9, 9);
        let cells = [
            Formula {
                location: c,
                inputs: vec![b, d],
            },
            Formula {
                location: d,
                inputs: vec![b, c],
            },
            Formula {
                location: b,
                inputs: vec![a, a],
            },
            Formula {
                location: e,
                inputs: vec![point(3, 0, 0)],
            },
        ];
        assert_eq!(trace(&[a], &cells), [1, 1, 1, 0]);
        assert_eq!(trace(&[d], &cells), [1, 1, 0, 0]);
        assert_eq!(trace(&[], &cells), [0; 4]);
    }

    #[test]
    fn whole_column_matches_across_rows_but_only_on_its_sheet() {
        let input = Area {
            last_row: u32::MAX,
            ..point(0, 0, 4)
        };
        let cells = [Formula {
            location: point(1, 0, 2),
            inputs: vec![input],
        }];
        assert_eq!(trace(&[point(1, 14, 4), point(0, 900, 3)], &cells), [0]);
        assert_eq!(trace(&[point(0, 999, 4)], &cells), [1]);
    }

    #[test]
    fn rectangular_changes_and_references_include_their_edges() {
        let input = Area {
            last_row: 8,
            last_column: 5,
            ..point(4, 2, 3)
        };
        let output = point(2, 123, 5);
        let cells = [
            Formula {
                location: point(5, 0, 0),
                inputs: vec![output],
            },
            Formula {
                location: output,
                inputs: vec![input],
            },
        ];
        for edit in [point(4, 2, 3), point(4, 8, 5), point(4, 4, 4)] {
            assert_eq!(trace(&[edit], &cells), [1, 1]);
        }
        for edit in [point(4, 1, 3), point(4, 8, 6), point(3, 4, 4)] {
            assert_eq!(trace(&[edit], &cells), [0, 0]);
        }
        let sheet = Area {
            last_row: 999,
            last_column: 51,
            ..point(2, 0, 0)
        };
        assert_eq!(trace(&[sheet], &cells), [1, 0]);
        let corner = Area {
            last_row: 2,
            last_column: 3,
            ..point(4, 0, 0)
        };
        assert_eq!(trace(&[corner], &cells), [1, 1]);
    }
}
