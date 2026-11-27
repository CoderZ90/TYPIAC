# Phone Wheel

Turn your Android phone into a tilt controller for Windows racing games. Steer with your phone's motion sensors and hold the on-screen pedals to accelerate or brake. The Rust receiver runs over your local Wi-Fi.

## Quick start

- **Build.** Install Rust on Windows and run `cargo build --release --locked` from the project folder.
- **Start the receiver.** Open **Test Phone.cmd** to see input in the terminal, or **Start Driving.cmd** to send keys to the game. Close the current receiver before switching modes.
- **Pair your phone.** Connect both devices to the same Wi-Fi, or connect your PC to your phone's hotspot. Open the HTTPS link shown on the PC in Android Chrome. Enter the eight-digit pairing code under **Connection & steering feel**, then tap **Connect**. The phone remembers the code for that address.
- **Calibrate and drive.** Hold your phone sideways and upright with the screen facing you. Hold it still, tap **Calibrate**, then tap **Drive** and focus the game on your PC.

*Chrome may warn about the receiver's self-signed certificate. Check that the address matches the one shown on your PC. Keep port 8443 on your local network.*

## Controls

| Phone control | Default PC keys | Arrow-key mode |
| --- | --- | --- |
| Tilt left / right | A / D | ← / → |
| Gas | W | ↑ |
| Brake / reverse | S | ↓ |

- **Arrow-key mode.** Run `.\target\release\phone-wheel.exe --arrows` instead of the driving launcher.
- **Steering feel.** Adjust the steering range, center dead zone, or direction in **Connection & steering feel**. A larger range gives finer control. Changes pause driving until you tap **Drive** again.
- **Stop.** Tap **Stop** to release controls. Press **F8** on the PC or **Ctrl+C** in the terminal to exit the receiver. Stop before switching apps because keys go to the active window.

## Connection help

- **Link changed.** Open **Show Phone Link.cmd** to find the current address after switching networks. Enter the same pairing code if Chrome asks again.
- **Motion readings missing.** Allow **Motion sensors** in Chrome under **Settings → Site settings**, then reload the page and recalibrate.
- **Wi-Fi stalls.** Brief stalls release held keys. Tap **Drive** when the connection recovers. After a full reconnect, calibrate again before driving.

*Compatibility depends on how the game handles simulated keyboard input. Steering strength varies the time each key is held, so it feels different from an analog wheel.*

## Development

- **Rust checks.** Run `cargo test --locked` and `cargo clippy --all-targets --locked -- -D warnings`.
- **Browser checks.** Run `node tests/controller.cjs` and `node tests/filter.cjs`.
- **Connection smoke test.** Stop the running receiver, build the release executable, and run `python tests/smoke.py`.

*This is an experimental project I made for fun, with help from AI.*
