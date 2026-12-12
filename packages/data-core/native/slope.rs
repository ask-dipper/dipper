const MAX_OBSERVATIONS: usize = 10_000;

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
    if data.is_null() || len > MAX_OBSERVATIONS || period == 0 || period >= len {
        return f64::NAN;
    }
    // SAFETY: slope.py passes its own c_double array and the array's length.
    let values = unsafe { std::slice::from_raw_parts(data, len) };
    median_slope(values, period)
}

// Count falling pairs during a stable merge sort. Taking the left element on
// equality is important: a tie is neither a rise nor a fall.
fn falling_pairs(values: &mut [f64], scratch: &mut [f64]) -> usize {
    let n = values.len();
    if n < 2 {
        return 0;
    }
    let mid = n / 2;
    let (left, right) = values.split_at_mut(mid);
    let mut falls =
        falling_pairs(left, &mut scratch[..mid]) + falling_pairs(right, &mut scratch[mid..]);
    let (mut i, mut j) = (0, 0);
    for slot in scratch.iter_mut() {
        if j == right.len() || (i < left.len() && left[i] <= right[j]) {
            *slot = left[i];
            i += 1;
        } else {
            *slot = right[j];
            j += 1;
            falls += left.len() - i;
        }
    }
    values.copy_from_slice(scratch);
    falls
}

#[repr(C)]
pub struct Kendall {
    score: f64,
    variance: f64,
}

// One season at a time, so Python pools exactly the same variances in the same order.
fn kendall(values: &[f64]) -> Kendall {
    let mut sorted = values.to_vec();
    let falls = falling_pairs(&mut sorted, &mut vec![0.; values.len()]);
    let n = values.len() as f64;
    let mut comparable = n * (n - 1.) / 2.;
    let mut variance = n * (n - 1.) * (2. * n + 5.);
    for group in sorted.chunk_by(|a, b| a == b) {
        let t = group.len() as f64;
        comparable -= t * (t - 1.) / 2.;
        variance -= t * (t - 1.) * (2. * t + 5.);
    }
    // Rises minus falls = all non-tied pairs minus twice the falls.
    Kendall {
        score: comparable - 2. * falls as f64,
        variance: variance / 18.,
    }
}

/// # Safety
/// The caller keeps a contiguous buffer of `len` doubles alive for this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dipper_kendall(data: *const f64, len: usize) -> Kendall {
    if data.is_null() || len > MAX_OBSERVATIONS {
        return Kendall {
            score: f64::NAN,
            variance: f64::NAN,
        };
    }
    // SAFETY: slope.py copies the strided season into an owned array of len doubles.
    let values = unsafe { std::slice::from_raw_parts(data, len) };
    kendall(values)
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

    #[test]
    fn score_matches_all_short_series_of_ties_rises_and_falls() {
        for mut encoded in 0..3usize.pow(7) {
            let mut values = [0.; 7];
            for x in &mut values {
                *x = (encoded % 3) as f64 - 1.;
                encoded /= 3;
            }
            let mut expected = 0.;
            for (i, x) in values.iter().enumerate() {
                for y in &values[i + 1..] {
                    expected += if y > x {
                        1.
                    } else if y < x {
                        -1.
                    } else {
                        0.
                    };
                }
            }
            let mut ties = 0.;
            for value in [-1., 0., 1.] {
                let count = values.iter().filter(|&&x| x == value).count() as f64;
                ties += count * (count - 1.) * (2. * count + 5.);
            }
            let actual = kendall(&values);
            assert_eq!(actual.score, expected);
            assert_eq!(actual.variance, (7. * 6. * 19. - ties) / 18.);
        }
    }

    #[test]
    fn signed_zeros_are_ties_and_descending_counts_fit_at_the_row_limit() {
        let tied = kendall(&[-0., 0., -0., 0.]);
        assert_eq!((tied.score, tied.variance), (0., 0.));
        let descending: Vec<_> = (1..=10_000).rev().map(f64::from).collect();
        let score = kendall(&descending);
        assert_eq!(score.score, -49_995_000.);
        assert_eq!(score.variance, 10_000. * 9_999. * 20_005. / 18.);
    }
}
