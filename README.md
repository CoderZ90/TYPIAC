# Phone Wheel MVP

A Rust receiver for Windows and a tiny Android browser controller. No Android app or virtual gamepad driver is required. The phone's motion sensors steer; two touch buttons accelerate and brake. Everything runs over your local Wi-Fi.

## Test without a game

1. Connect Android and PC to the same Wi-Fi.
2. Double-click **Test Phone.cmd**. It runs the compiled receiver without sending keyboard input.
3. Open the simple `https://...:8443/` link printed in the terminal on Android Chrome. Enter the eight-digit PC pairing code once; the phone remembers it. The code is saved in `certs/pairing-code.txt` and stays the same across restarts and test/driving modes. Bookmark the link. Do not share your code. If the router changes the PC's Wi-Fi IP, use the new address; a router DHCP reservation can keep the IP fixed.
4. The receiver creates a self-signed local certificate. For this local address, select **Advanced → Proceed** if Chrome offers it. No internet service is involved. Browser policies may block certificate exceptions; in that case a trusted certificate is needed before sensors will work. You can replace `certs/cert.pem` and `certs/key.pem` with a trusted certificate/key for your server address.
5. Tap **Connect**, allow motion access if asked, hold the phone sideways with the screen facing you and tilted upright, then tap **Calibrate** and **Drive**.
6. Turn left/right and hold GAS/BRAKE. The phone shows steering and connection round-trip time. The PC prints LEFT/RIGHT/GAS/BRAKE down/up transitions. If direction is opposite to your movement, select **Reverse steering**, then tap Drive again.
7. Verify Stop releases controls. Brief Wi-Fi delays pause input without dropping the socket. After a lost connection the visible phone page retries automatically, but you must calibrate and tap Drive again.

Calibrate becomes clickable as soon as the phone connects. If it reports missing sensor data, allow **Motion sensors** in Android Chrome's **Settings → Site settings**, reload, and reconnect. If it reports that the phone is too flat, lift the screen upright toward you and calibrate again. Drive remains disabled until calibration has a fresh sensor reading. The controller can use either motion or orientation events, and locks to one source per connection to avoid steering jumps.

## Switching Wi-Fi or using your phone's hotspot

The receiver detects active Windows network adapters directly, prioritizes Wi-Fi, and checks for changes every three seconds. It listens on all local IPv4 interfaces, so changing networks does not require a receiver restart. The console and **Current Phone Link.txt** update when addresses change.

Double-click **Show Phone Link.cmd** at any time to detect and display the current link, even if the receiver is already running in the background. It does not start a second server. On your phone, open that link and reconnect/calibrate. Your pairing code remains the same, although Chrome may ask for it again because a different IP is a different site. A previous IP bookmark cannot redirect once the PC leaves that network. The local certificate warning can also reappear at a new address.

This detects addresses on the PC; it does not scan the network or change firewall settings. If the current link is still unreachable from the phone, check whether Windows Firewall or hotspot isolation blocks inbound connections.

If Windows asks about network access, allow the receiver on your **private home network**. Do not expose port 8443 on your router. Guest Wi-Fi/client isolation can block connections. If the printed IP belongs to a VPN or virtual adapter, run `ipconfig` and replace the host in the link with your Wi-Fi adapter's IPv4 address, retaining port 8443.

## Play a game

Close the test receiver, then double-click **Start Driving.cmd**. Open the same bookmarked link and follow the same calibration steps. Focus the game on the PC after tapping Drive.

Default controls: **A / D** steer, **W** accelerates, **S** brakes/reverses. Bind these in the game's keyboard settings. For arrow keys, run:

```powershell
.\target\release\phone-wheel.exe --arrows
```

**Stop** on the phone releases input. **F8** on the PC or **Ctrl+C** in the terminal exits the receiver. Controls target the foreground application, so stop before switching applications.

Steering strength increases with tilt: a 3° center dead zone and full strength at 45° by default. The cockpit shows measured angle separately from output strength. Open **Connection & steering feel** to adjust full-steering travel (30–90°) and the center dead zone (1–6°); changes pause driving and are remembered on the phone. A larger travel range gives finer control; a smaller dead zone responds to lighter movements. An adaptive angle filter suppresses small tremors while responding more quickly to deliberate turns. A three-sample median rejects isolated spikes; filtering uses elapsed time across sensor rates and handles crossing ±180°. Steering releases when the filtered angle enters the center dead zone; the Stop button releases immediately.

Before calibration, orientation readings take priority when available. Otherwise motion readings are used, subtracting linear acceleration when the browser supplies it. The source stays fixed after calibration to prevent jumps. Calibration uses the median of up to 250 ms of recent readings; if those readings show movement, it asks you to hold still and retry. These improve processing but cannot increase the physical sensor's accuracy or remove the limitations of keyboard steering.

The driver-free receiver approximates variable strength by pulsing left/right keys over 120 ms cycles: 25% means the key is down for approximately a quarter of each cycle, and 100% means a continuous hold. An 8 ms receiver tick updates key state independently of incoming messages. This is not a true analog wheel; smoothness depends on the game's input sampling and keyboard steering behavior. Compatibility is limited to games that accept Windows simulated scan-code keyboard input. Some games, anti-cheat systems, or elevated games may reject it. Match the game's key bindings first; game-specific validation is still required.

## Build and checks

Requires Rust on Windows. The phone UI uses a small amount of JavaScript because mobile browsers expose motion sensors through JavaScript; the PC receiver and keyboard integration are Rust.

```powershell
cargo build --release --locked
cargo test --locked
cargo clippy --all-targets --locked -- -D warnings
node --check web/controller.js
node tests/controller.cjs
node tests/filter.cjs
python tests/smoke.py
```

The smoke test launches the release executable in dry-run mode, exercises real TLS/WebSocket connections, and checks authentication, exclusive control, input release after silence, malformed input, and reconnection. It does not inject keys or test physical sensors.

## Small by design

- One paired phone at a time; no account, cloud relay, or polling HTTP requests.
- Up to 60 small control messages per second, with one unacknowledged update at a time to avoid a backlog.
- Keyboard events only when a control changes.
- Server releases keys after 300 ms without valid control messages, but keeps the socket for up to 10 seconds. A stale armed packet cannot resume input: the phone must disarm first, then the user taps Drive. The phone pauses after a 350 ms acknowledgment delay and waits up to 5 seconds before reconnecting. Visible pages retry failed connections with bounded backoff; reconnection never arms controls automatically. Sensor loss, page hiding, and orientation changes also disarm the controls.
- Local TLS certificate/key stored in ignored `certs/`; web assets embedded in the executable.

Actual latency, CPU use, Android sensor behavior, and game compatibility need testing on your hardware. The displayed latency measures message round trips, not the full sensor-to-game response.

**Disclaimer: Yep AI was used in making of this project. its an experimental project i made for fun :D haha**
