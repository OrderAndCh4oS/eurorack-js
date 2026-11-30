// Stereo 4× halfband histories. The host evaluates the original JavaScript
// transfer on each interpolated sample, including bias cancellation near zero.
use crate::{Down, Up};

#[derive(Clone, Copy)]
struct ColorPath {
    up: Up,
    inner_up: Up,
    inner_down: Down,
    down: Down,
}

impl ColorPath {
    const EMPTY: Self = Self {
        up: Up::EMPTY,
        inner_up: Up::EMPTY,
        inner_down: Down::EMPTY,
        down: Down::EMPTY,
    };
}

static mut CHANNELS: [ColorPath; 2] = [ColorPath::EMPTY; 2];
static mut INTERPOLATED: [f64; 4] = [0.0; 4];

#[no_mangle]
pub extern "C" fn warm_frame() -> *const f64 {
    core::ptr::addr_of!(INTERPOLATED).cast()
}

#[no_mangle]
pub extern "C" fn warm_up(channel: u32, input: f64) {
    unsafe {
        let path = &mut (*core::ptr::addr_of_mut!(CHANNELS))[(channel & 1) as usize];
        let (even, odd) = path.up.tick(input);
        let (a, b) = path.inner_up.tick(even);
        let (c, d) = path.inner_up.tick(odd);
        INTERPOLATED = [a, b, c, d];
    }
}

#[no_mangle]
pub extern "C" fn warm_down(channel: u32, a: f64, b: f64, c: f64, d: f64) -> f64 {
    unsafe {
        let path = &mut (*core::ptr::addr_of_mut!(CHANNELS))[(channel & 1) as usize];
        let even = path.inner_down.tick(a, b);
        let odd = path.inner_down.tick(c, d);
        path.down.tick(even, odd)
    }
}

#[no_mangle]
pub extern "C" fn warm_reset() {
    unsafe { CHANNELS = [ColorPath::EMPTY; 2] };
}
