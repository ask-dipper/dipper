// Cube's result format uses four-digit years and milliseconds without a zone.
// Work on DuckDB's integer ticks so dropping sub-milliseconds is exact, even
// just before midnight or before the Unix epoch.
const DAY: i64 = 86_400_000;
const TEMPLATE: &[u8; 23] = b"0000-00-00T00:00:00.000";

fn digits(slice: &mut [u8], mut value: u32) {
    for digit in slice.iter_mut().rev() {
        *digit = b'0' + (value % 10) as u8;
        value /= 10;
    }
}

fn date(epoch_days: i64, out: &mut [u8]) -> Option<()> {
    // Count from January 1 of year 1. A 400-year cycle ends with a leap
    // century. Clamp the last day of a cycle to its last year.
    let days = u32::try_from(epoch_days + 719_162).ok()?;
    if days >= 3_652_059 {
        return None;
    }
    let cycles = days / 146_097;
    let days = days % 146_097;
    let centuries = (days / 36_524).min(3);
    let days = days - centuries * 36_524;
    let fours = days / 1_461;
    let days = days % 1_461;
    let singles = (days / 365).min(3);
    let year = 1 + cycles * 400 + centuries * 100 + fours * 4 + singles;
    let mut ordinal = days - singles * 365;
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let months = [
        31,
        28 + u32::from(leap),
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let mut month = 1;
    for days in months {
        if ordinal < days {
            break;
        }
        ordinal -= days;
        month += 1;
    }
    digits(&mut out[..4], year);
    digits(&mut out[5..7], month);
    digits(&mut out[8..10], ordinal + 1);
    Some(())
}

fn millis(ticks: i64, unit: &str) -> Option<i64> {
    match unit {
        "days" => ticks.checked_mul(DAY),
        "seconds" => ticks.checked_mul(1_000),
        "millis" => Some(ticks),
        "micros" => Some(ticks.div_euclid(1_000)),
        "nanos" => Some(ticks.div_euclid(1_000_000)),
        _ => None,
    }
}

// One flat string per vector avoids thousands of calls across Node-API.
// Use one blank slot for each null. The caller reserves the sentinel.
pub fn format(values: &[i64], unit: &str) -> Option<String> {
    let mut data = Vec::with_capacity(values.len() * TEMPLATE.len());
    for &value in values {
        if value == i64::MIN {
            data.extend_from_slice(&[b' '; TEMPLATE.len()]);
            continue;
        }
        let ms = millis(value, unit)?;
        let mut out = *TEMPLATE;
        date(ms.div_euclid(DAY), &mut out)?;
        let time = ms.rem_euclid(DAY) as u32;
        digits(&mut out[11..13], time / 3_600_000);
        digits(&mut out[14..16], time / 60_000 % 60);
        digits(&mut out[17..19], time / 1_000 % 60);
        digits(&mut out[20..], time % 1_000);
        data.extend_from_slice(&out);
    }
    String::from_utf8(data).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncates_fractional_times_on_both_sides_of_the_epoch() {
        let before = "1969-12-31T23:59:59.999";
        let after = "1970-01-01T00:00:00.001";
        for (unit, scale) in [("micros", 1000), ("nanos", 1_000_000)] {
            let actual = format(&[-1, i64::MIN, 2 * scale - 1], unit).unwrap();
            assert_eq!(actual, format!("{before}{}{after}", " ".repeat(23)));
        }
        assert_eq!(format(&[-1], "millis").unwrap(), before);
        assert_eq!(format(&[1], "seconds").unwrap(), "1970-01-01T00:00:01.000");
    }

    #[test]
    fn respects_leap_centuries_and_declines_dates_outside_four_digit_years() {
        for (day, date) in [
            (-719_162, "0001-01-01"),
            (-25_509, "1900-02-28"),
            (-25_508, "1900-03-01"),
            (11_016, "2000-02-29"),
            (2_932_896, "9999-12-31"),
        ] {
            assert_eq!(
                format(&[day], "days").unwrap(),
                format!("{date}T00:00:00.000")
            );
        }
        for day in [-719_163, 2_932_897, i64::MAX] {
            assert!(format(&[day], "days").is_none());
        }
        assert!(format(&[1, i64::MAX], "micros").is_none());
        assert!(format(&[1], "unknown").is_none());
    }
}
