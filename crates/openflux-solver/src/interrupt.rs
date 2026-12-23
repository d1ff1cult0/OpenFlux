//! Work that its caller can stop.
//!
//! A study can take minutes, and what waits for it may change its mind: Ctrl-C
//! in Python, for example. [`interruptible`] runs any work of this crate and
//! asks its caller now and then whether to go on. Without it nothing here has
//! an effect.
//!
//! Every power flow and every step of a batch is a point where work can stop.
//! It stops by unwinding, so that no result type needs a case for it; a program
//! compiled with `panic = "abort"` cannot use this.

use std::cell::RefCell;
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// How often the caller is asked.
pub(crate) const INTERVAL: Duration = Duration::from_millis(50);

/// The payload of the unwinding.
struct Interrupted;

struct Watch {
    /// Shared by all threads of the work.
    stop: Arc<AtomicBool>,
    /// Only on the thread of the caller: when it was last asked, and how.
    ask: Option<(Instant, Rc<dyn Fn() -> bool>)>,
}

thread_local! {
    static WATCH: RefCell<Option<Watch>> = const { RefCell::new(None) };
}

/// Puts the watch of this thread back when it is dropped, also in unwinding.
struct Restore(Option<Watch>);

impl Drop for Restore {
    fn drop(&mut self) {
        WATCH.set(self.0.take());
    }
}

/// Runs `work` and calls `stop` about every 50 ms on this thread. `None` if
/// that returned true: the work was given up, and its results are gone.
pub fn interruptible<T>(stop: impl Fn() -> bool + 'static, work: impl FnOnce() -> T) -> Option<T> {
    let watch = Watch {
        stop: Arc::default(),
        ask: Some((Instant::now(), Rc::new(stop))),
    };
    let _restore = Restore(WATCH.replace(Some(watch)));
    match catch_unwind(AssertUnwindSafe(work)) {
        Ok(result) => Some(result),
        Err(payload) if payload.is::<Interrupted>() => None,
        Err(payload) => resume_unwind(payload),
    }
}

/// Unwinds if the work that this thread takes part in must stop.
pub(crate) fn checkpoint() {
    // The caller's function runs without a borrow, as it may start work itself.
    let due = WATCH.with_borrow_mut(|watch| {
        let watch = watch.as_mut()?;
        if watch.stop.load(Ordering::Relaxed) {
            return Some(None);
        }
        let (last, ask) = watch.ask.as_mut()?;
        if last.elapsed() < INTERVAL {
            return None;
        }
        *last = Instant::now();
        Some(Some((ask.clone(), watch.stop.clone())))
    });
    let Some(question) = due else { return };
    if let Some((ask, stop)) = question {
        if !ask() {
            return;
        }
        stop.store(true, Ordering::Relaxed);
    }
    resume_unwind(Box::new(Interrupted));
}

/// What a thread that helps this one needs to stop with it: call it there.
pub(crate) fn join_in() -> impl Fn() + Sync {
    let stop = WATCH.with_borrow(|watch| watch.as_ref().map(|w| w.stop.clone()));
    move || {
        WATCH.set(stop.clone().map(|stop| Watch { stop, ask: None }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::batch::run;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn work_goes_on_until_the_caller_stops_it() {
        assert_eq!(interruptible(|| false, || 7), Some(7));
        for threads in [1, 3] {
            let done = AtomicUsize::new(0);
            let started = Instant::now();
            // The tasks contain a batch of their own, which stops as well.
            let result = interruptible(
                move || started.elapsed() > Duration::from_millis(120),
                || {
                    let inner = |_: &mut (), _| {
                        run(
                            1_000_000,
                            1,
                            || (),
                            |_, _| std::thread::sleep(Duration::from_millis(1)),
                            |_, _| {},
                        );
                        done.fetch_add(1, Ordering::Relaxed);
                    };
                    run(100, threads, || (), inner, |_, _| {});
                },
            );
            assert_eq!((result, done.load(Ordering::Relaxed)), (None, 0));
            assert!(started.elapsed() < Duration::from_secs(5));
        }
        // Nothing is left behind on this thread.
        checkpoint();
        assert!(WATCH.with_borrow(|w| w.is_none()));
    }

    #[test]
    fn threads_that_wait_to_hand_in_a_result_stop_too() {
        // Results come faster than the caller takes them, so the channel is full when it stops.
        let sink = |_, ()| std::thread::sleep(Duration::from_millis(10));
        let started = Instant::now();
        let stop = move || started.elapsed() > Duration::from_millis(60);
        let work = || run(1_000_000, 4, || (), |_, _| (), sink);
        assert_eq!(interruptible(stop, work), None);
    }

    #[test]
    fn a_panic_of_the_work_stays_a_panic() {
        let caught = catch_unwind(|| interruptible(|| false, || resume_unwind(Box::new("own"))));
        assert_eq!(*caught.unwrap_err().downcast::<&str>().unwrap(), "own");
    }
}
