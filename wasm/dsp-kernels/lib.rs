#![no_std]

mod tape;
mod warm;

use core::arch::wasm32::unreachable;
use core::panic::PanicInfo;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! { unreachable() }

// JS initializes these once per private, single-threaded WebAssembly instance.
// No processing function calls JS or retains an externally supplied pointer.
static mut HALF_TAPS: [f64; 12] = [0.0; 12];
static mut TANH_GRID: [f64; 1281] = [0.0; 1281];

#[no_mangle]
pub extern "C" fn half_taps_ptr() -> *mut f64 { core::ptr::addr_of_mut!(HALF_TAPS).cast() }

#[no_mangle]
pub extern "C" fn tanh_grid_ptr() -> *mut f64 { core::ptr::addr_of_mut!(TANH_GRID).cast() }

#[derive(Clone, Copy)]
struct Up {
    samples: [f64; 64],
    cursor: usize,
}

#[derive(Clone, Copy)]
struct Down {
    even: [f64; 32],
    odd: [f64; 64],
    cursor: usize,
}

#[inline(always)]
fn odd_branch(history: &[f64; 64], cursor: usize) -> f64 {
    let taps = unsafe { &*core::ptr::addr_of!(HALF_TAPS) };
    let mut result = 0.0;
    for k in 0..12 {
        result += taps[k] * (history[cursor - k] + history[cursor - 23 + k]);
    }
    result
}

impl Up {
    const EMPTY: Self = Self { samples: [0.0; 64], cursor: 0 };

    #[inline(always)]
    fn tick(&mut self, sample: f64) -> (f64, f64) {
        let i = self.cursor & 31;
        self.samples[i] = sample;
        self.samples[i + 32] = sample;
        self.cursor = (i + 1) & 31;
        (self.samples[i + 20], 2.0 * odd_branch(&self.samples, i + 32))
    }
}

impl Down {
    const EMPTY: Self = Self { even: [0.0; 32], odd: [0.0; 64], cursor: 0 };

    #[inline(always)]
    fn tick(&mut self, even: f64, odd: f64) -> f64 {
        let i = self.cursor & 31;
        self.even[i] = even;
        let result = 0.5 * self.even[(i + 20) & 31] + odd_branch(&self.odd, i + 31);
        self.odd[i] = odd;
        self.odd[i + 32] = odd;
        self.cursor = (i + 1) & 31;
        result
    }
}

// tanh(a + d) = (tanh(a) + tanh(d)) / (1 + tanh(a) * tanh(d)).
// Nearest-grid selection bounds |d| by 1/128. The first omitted Taylor
// term, (62/2835) d^9, is below 2.4e-21 throughout that interval.
#[inline(always)]
fn tanh(x: f64) -> f64 {
    let a = x.abs();
    if a >= 20.0 { return 1.0_f64.copysign(x); }
    let index = (a * 64.0 + 0.5) as usize;
    let d = a - index as f64 / 64.0;
    let square = d * d;
    let residual = d * (1.0 + square * (-1.0/3.0 + square * (2.0/15.0 - square * (17.0/315.0))));
    let grid = unsafe { &*core::ptr::addr_of!(TANH_GRID) };
    let center = grid[index];
    ((center + residual) / (1.0 + center * residual)).copysign(x)
}
