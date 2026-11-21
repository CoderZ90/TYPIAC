# Phone Wheel MVP

A Rust receiver for Windows and a tiny Android browser controller. No Android app or virtual gamepad driver is required. The phone's motion sensors steer; two touch buttons accelerate and brake. Everything runs over your local Wi-Fi.

## Test without a game

1. Connect Android and PC to the same Wi-Fi.
2. Double-click **Test Phone.cmd**. It runs the compiled receiver without sending keyboard input.
3. Open the full `https://...:8443/#...` link printed in the terminal on Android Chrome. The code after `#` pairs your phone and changes when the receiver restarts. Do not share it.
4. The receiver creates a self-signed local certificate. For this local address, select **Advanced → Proceed** if Chrome offers it. No internet service is involved. Browser policies may block certificate exceptions; in that case a trusted certificate is needed before sensors will work. You can replace `certs/cert.pem` and `certs/key.pem` with a trusted certificate/key for your server address.
5. Tap **Connect**, allow motion access if asked, hold the phone sideways with the screen facing you and tilted upright, then tap **Calibrate** and **Drive**.
6. Turn left/right and hold GAS/BRAKE. The phone shows steering and connection round-trip time. The PC prints LEFT/RIGHT/GAS/BRAKE down/up transitions. If direction is opposite to your movement, select **Reverse steering**, then tap Drive again.
7. Verify Stop releases controls. Reconnect after turning Wi-Fi off/on; disconnected clients must connect and arm again.

Calibrate becomes clickable as soon as the phone connects. If it reports missing sensor data, allow **Motion sensors** in Android Chrome's **Settings → Site settings**, reload, and reconnect. If it reports that the phone is too flat, lift the screen upright toward you and calibrate again. Drive remains disabled until calibration has a fresh sensor reading. The controller can use either motion or orientation events, and locks to one source per connection to avoid steering jumps.

If Windows asks about network access, allow the receiver on your **private home network**. Do not expose port 8443 on your router. Guest Wi-Fi/client isolation can block connections. If the printed IP belongs to a VPN or virtual adapter, run `ipconfig` and replace the host in the link with your Wi-Fi adapter's IPv4 address, retaining the port and pairing code.

## Play a game

Close the test receiver, then double-click **Start Driving.cmd**. Connect using its new link and follow the same calibration steps. Focus the game on the PC after tapping Drive.

Default controls: **A / D** steer, **W** accelerates, **S** brakes/reverses. Bind these in the game's keyboard settings. For arrow keys, run:

```powershell
.\target\release\phone-wheel.exe --arrows
```

**Stop** on the phone releases input. **F8** on the PC or **Ctrl+C** in the terminal exits the receiver. Controls target the foreground application, so stop before switching applications.

This MVP uses digital keyboard steering: tilting past the dead zone holds left or right. It does not provide proportional analog wheel input. Compatibility is limited to games that accept Windows simulated scan-code keyboard input. Some games, anti-cheat systems, or elevated games may reject it. It is not a universal racing wheel. Match the game's key bindings first; game-specific validation is still required.

## Build and checks

Requires Rust on Windows. The phone UI uses a small amount of JavaScript because mobile browsers expose motion sensors through JavaScript; the PC receiver and keyboard integration are Rust.

```powershell
cargo build --release --locked
cargo test --locked
cargo clippy --all-targets --locked -- -D warnings
node --check web/controller.js
node tests/controller.cjs
python tests/smoke.py
```

The smoke test launches the release executable in dry-run mode, exercises real TLS/WebSocket connections, and checks authentication, exclusive control, input release after silence, malformed input, and reconnection. It does not inject keys or test physical sensors.

## Small by design

- One paired phone at a time; no account, cloud relay, or polling HTTP requests.
- Up to 60 small control messages per second, with one unacknowledged update at a time to avoid a backlog.
- Keyboard events only when a control changes.
- Server disconnects and releases keys after 300 ms without valid control messages; phone disarms when sensor readings stop, the page hides, or orientation changes.
- Local TLS certificate/key stored in ignored `certs/`; web assets embedded in the executable.

Actual latency, CPU use, Android sensor behavior, and game compatibility need testing on your hardware. The displayed latency measures message round trips, not the full sensor-to-game response.
