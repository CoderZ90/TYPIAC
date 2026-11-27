use std::time::Duration;

/// Approximate analog strength with a variable key-down fraction. Full tilt is
/// a continuous hold. Timing is independent of the phone's message frequency.
#[derive(Default)]
pub struct SteeringPulse {
    direction: i8,
    start: Duration,
}

impl SteeringPulse {
    pub fn active(&mut self, strength: f32, now: Duration) -> bool {
        if !strength.is_finite() || strength.abs() < 0.001 {
            self.direction = 0;
            return false;
        }
        let direction = if strength < 0.0 { -1 } else { 1 };
        if direction != self.direction {
            self.direction = direction;
            self.start = now;
        }
        let phase = now.saturating_sub(self.start).as_secs_f64() % 0.120;
        phase < 0.120 * f64::from(strength.abs().min(1.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn larger_tilt_means_more_key_down_time_in_both_directions() {
        for sign in [-1.0, 1.0] {
            let mut previous = 0;
            for strength in [0.1, 0.25, 0.5, 0.75, 1.0] {
                let mut pulse = SteeringPulse::default();
                let held = (0..1200)
                    .filter(|ms| pulse.active(sign * strength, Duration::from_millis(*ms)))
                    .count();
                assert!(held > previous);
                assert!((held as f32 / 1200.0 - strength).abs() < 0.015);
                previous = held;
            }
        }
    }
    #[test]
    fn neutral_stop_and_direction_changes_are_immediate() {
        let mut pulse = SteeringPulse::default();
        assert!(pulse.active(0.5, Duration::ZERO));
        assert!(!pulse.active(0.5, Duration::from_millis(90)));
        assert!(pulse.active(-0.5, Duration::from_millis(91)));
        assert!(!pulse.active(0.0, Duration::from_millis(92)));
        assert!(!pulse.active(f32::NAN, Duration::from_millis(93)));
        assert!(pulse.active(0.1, Duration::from_millis(94)));
    }
    #[test]
    fn full_strength_never_releases() {
        let mut pulse = SteeringPulse::default();
        for ms in 0..3000 {
            assert!(pulse.active(1.0, Duration::from_millis(ms)));
        }
    }
}
