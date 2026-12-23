const MAX_CUSTOMERS: usize = 200_000;

// Replace each value with its one-based average rank. Pool equal values, including
// -0 and +0, and count their contribution to the Mann-Whitney variance in the same pass.
fn rank(values: &mut [f64]) -> f64 {
    let mut sorted: Vec<_> = values.iter().copied().enumerate().collect();
    sorted.sort_unstable_by(|a, b| a.1.total_cmp(&b.1));

    let mut before = 0;
    let mut ties = 0.;
    for block in sorted.chunk_by(|a, b| a.1 == b.1) {
        let size = block.len() as f64;
        let middle = before as f64 + (size + 1.) / 2.;
        for &(index, _) in block {
            values[index] = middle;
        }
        // At most 200,000 cubed, which fits exactly in a double.
        ties += size * size * size - size;
        before += block.len();
    }
    ties
}

/// # Safety
/// The caller provides exclusive access to a contiguous buffer of `len` writable
/// doubles for this call. No pointer is retained.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dipper_rank(data: *mut f64, len: usize) -> f64 {
    if data.is_null() || len == 0 || len > MAX_CUSTOMERS {
        return f64::NAN;
    }
    // SAFETY: ranks.py owns a fresh contiguous float64 array and supplies its size.
    let values = unsafe { std::slice::from_raw_parts_mut(data, len) };
    if values.iter().any(|v| !v.is_finite()) {
        return f64::NAN;
    }
    rank(values)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn midranks_preserve_order_and_use_each_tie_block_once() {
        let mut values = [9., 0., 9., -1., 9., -0.];
        assert_eq!(rank(&mut values), (27. - 3.) + (8. - 2.));
        assert_eq!(values, [5., 2.5, 5., 1., 5., 2.5]);
    }

    #[test]
    fn ranks_match_direct_pair_counts() {
        for mut code in 0..3u32.pow(7) {
            let values: [f64; 7] = std::array::from_fn(|_| {
                let x = f64::from(code % 3);
                code /= 3;
                x
            });
            let mut actual = values;
            let ties = rank(&mut actual);
            let mut expected_ties = 0.;
            for (i, x) in values.iter().enumerate() {
                let smaller = values.iter().filter(|&y| y < x).count() as f64;
                let equal = values.iter().filter(|&y| y == x).count() as f64;
                assert_eq!(actual[i], smaller + (equal + 1.) / 2.);
                expected_ties += equal * equal - 1.;
            }
            assert_eq!(ties, expected_ties);
        }
    }

    #[test]
    fn tie_correction_fits_at_the_customer_limit() {
        let mut values = vec![4.; 200_000];
        assert_eq!(rank(&mut values), 7_999_999_999_800_000.);
        assert!(values.iter().all(|&x| x == 100_000.5));
    }

    #[test]
    fn invalid_samples_are_rejected_before_overwriting_any_values() {
        for mut values in [vec![], vec![3., f64::INFINITY], vec![1.; MAX_CUSTOMERS + 1]] {
            let before = values.clone();
            // SAFETY: this vector holds exactly the number of doubles supplied.
            let ties = unsafe { dipper_rank(values.as_mut_ptr(), values.len()) };
            assert!(ties.is_nan());
            assert_eq!(values, before);
        }
    }
}
