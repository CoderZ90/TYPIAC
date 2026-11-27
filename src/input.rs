pub struct Keyboard {
    held: [bool; 4],
    dry_run: bool,
    arrows: bool,
}

impl Keyboard {
    pub fn new(dry_run: bool, arrows: bool) -> Self {
        Self {
            held: [false; 4],
            dry_run,
            arrows,
        }
    }
    pub fn apply(&mut self, desired: [bool; 4]) -> std::io::Result<()> {
        // Release the previous direction before pressing its opposite.
        for releasing in [true, false] {
            for (i, &down) in desired.iter().enumerate() {
                if down != self.held[i] && releasing != down {
                    if self.dry_run {
                        println!(
                            "{} {}",
                            ["LEFT", "RIGHT", "GAS", "BRAKE"][i],
                            if down { "down" } else { "up" }
                        );
                    } else {
                        send(i, down, self.arrows)?;
                    }
                    self.held[i] = down;
                }
            }
        }
        Ok(())
    }
}

impl Drop for Keyboard {
    fn drop(&mut self) {
        for i in 0..4 {
            if self.held[i] && !self.dry_run {
                let _ = send(i, false, self.arrows);
            }
        }
    }
}

#[cfg(windows)]
fn send(index: usize, down: bool, arrows: bool) -> std::io::Result<()> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    let scan = if arrows {
        [0x4b, 0x4d, 0x48, 0x50][index]
    } else {
        [0x1e, 0x20, 0x11, 0x1f][index]
    };
    let input = INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: 0,
                wScan: scan,
                dwFlags: KEYEVENTF_SCANCODE
                    | if arrows { KEYEVENTF_EXTENDEDKEY } else { 0 }
                    | if down { 0 } else { KEYEVENTF_KEYUP },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    if unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) } != 1 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
#[cfg(not(windows))]
fn send(_: usize, _: bool, _: bool) -> std::io::Result<()> {
    Err(std::io::Error::other("Keyboard mode requires Windows"))
}
#[cfg(windows)]
pub fn emergency_stop() -> bool {
    unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(0x77) < 0 }
}
#[cfg(not(windows))]
pub fn emergency_stop() -> bool {
    false
}
