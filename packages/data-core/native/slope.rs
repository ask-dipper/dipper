// Sen's slope for the equally spaced observations checked by stats/periods.ts.
// Keep one double per pair (under 400 MB for 10,000 points), no square matrices.
fn median_slope(values: &[f64], period: usize) -> f64 {
    let count = (period..values.len())
        .step_by(period)
        .map(|lag| values.len() - lag)
        .sum();
    let mut slopes = Vec::with_capacity(count);
    for lag in (period..values.len()).step_by(period) {
        let distance = lag as f64;
        slopes.extend(
            values[lag..]
                .iter()
                .zip(values)
                .map(|(b, a)| (b - a) / distance),
        );
    }

    // Selection partitions around the upper middle. For an even number of pairs,
    // the largest element on its left is the other middle value.
    let (left, upper, _) = slopes.select_nth_unstable_by(count / 2, f64::total_cmp);
    if count % 2 == 1 {
        *upper
    } else {
        let lower = left.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        (lower + *upper) / 2.0
    }
}

/// # Safety
/// The caller keeps a contiguous buffer of `len` doubles alive for this call.
/// No pointer is retained. Invalid sizes return NaN for the caller to reject.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dipper_sen_slope(data: *const f64, len: usize, period: usize) -> f64 {
    if data.is_null() || len > 10_000 || period == 0 || period >= len {
        return f64::NAN;
    }
    // SAFETY: slope.py passes its own c_double array and the array's length.
    let values = unsafe { std::slice::from_raw_parts(data, len) };
    median_slope(values, period)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn odd_and_even_medians() {
        assert_eq!(median_slope(&[0., 1., 8.], 1), 4.);
        // Sorted slopes are -3, 0, 1, 3, 3, 3.
        assert_eq!(median_slope(&[0., 3., 6., 3.], 1), 2.);
    }

    #[test]
    fn incomplete_seasons_pool_pairs_at_their_original_distances() {
        assert_eq!(median_slope(&[1., 30., 5., 24., 9.], 2), 2.);
        assert_eq!(median_slope(&[2.; 16], 3), 0.);
    }
}
