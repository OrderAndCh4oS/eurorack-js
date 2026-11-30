use crate::{Down, Up, tanh};

struct Recorder {
    record: Up,
    feedback: Up,
    inner_record: Up,
    inner_feedback: Up,
    inner_down: Down,
    down: Down,
}

impl Recorder {
    const EMPTY: Self = Self {
        record: Up::EMPTY, feedback: Up::EMPTY, inner_record: Up::EMPTY,
        inner_feedback: Up::EMPTY, inner_down: Down::EMPTY, down: Down::EMPTY,
    };

    #[inline(always)]
    fn tick(&mut self, input: f64, tail: f64, drive: f64, gain: f64, norm: f64,
            feedback: f64, noise: f64, feedback_norm: f64) -> f64 {
        let nonlinear = |sample: f64, tail: f64| {
            let driven = tanh(sample / 5.0 * gain) / norm * 5.0;
            let record = sample * (1.0 - drive * 0.35) + driven * drive * 0.35;
            let regeneration = tanh(tail / 5.0 * 1.5) / feedback_norm * 5.0;
            (record + regeneration * feedback + noise).clamp(-5.0, 5.0)
        };

        let (even, odd) = self.record.tick(input);
        let (even_tail, odd_tail) = self.feedback.tick(tail);
        let mut record_pair = |sample, tail| {
            let (e, o) = self.inner_record.tick(sample);
            let (e_tail, o_tail) = self.inner_feedback.tick(tail);
            self.inner_down.tick(nonlinear(e, e_tail), nonlinear(o, o_tail))
        };
        let e = record_pair(even, even_tail);
        let o = record_pair(odd, odd_tail);
        self.down.tick(e, o)
    }
}

static mut CHANNELS: [Recorder; 2] = [Recorder::EMPTY, Recorder::EMPTY];

#[no_mangle]
pub extern "C" fn tape_record(channel: u32, input: f64, tail: f64, drive: f64, gain: f64,
        norm: f64, feedback: f64, noise: f64, feedback_norm: f64) -> f64 {
    let channels = unsafe { &mut *core::ptr::addr_of_mut!(CHANNELS) };
    channels[(channel & 1) as usize].tick(input, tail, drive, gain, norm, feedback, noise, feedback_norm)
}

#[no_mangle]
pub extern "C" fn tape_reset(channel: u32) {
    let channels = unsafe { &mut *core::ptr::addr_of_mut!(CHANNELS) };
    channels[(channel & 1) as usize] = Recorder::EMPTY;
}
