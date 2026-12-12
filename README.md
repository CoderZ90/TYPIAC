# Phone Wheel

- **Turn an Android phone into a tilt controller for Windows racing games.**
- Steer by rotating your phone and hold the on-screen **Gas** and **Brake** pedals.
- The controller runs in Android Chrome. A Rust receiver on the PC sends keyboard input to the active game.
- Both devices communicate over your local network.

## How it works

- **Discover the PC address.** The receiver detects active network adapters, prefers Wi-Fi, and prints an HTTPS link for your phone.
- **Pair the phone.** The browser uses the receiver's eight-digit pairing code to open a secure WebSocket. The receiver accepts one controller connection at a time.
- **Read and calibrate tilt.** The browser reads orientation or motion sensors and uses your calibrated grip as the center. Filtering smooths small movements and rejects isolated spikes.
- **Translate tilt into steering.** The phone sends steering strength and pedal state to the receiver. Small turns produce shorter key presses, and full tilt holds the steering key down.
- **Release controls on interruptions.** If control messages stop arriving, the PC releases held keys. A brief stall can recover on the same connection. Tap **Drive** to resume, or recalibrate first after a full reconnect.

## Setup and use

1. **Build the Windows receiver.** Install Rust and run this command from the repository folder in PowerShell.

   ~~~powershell
   cargo build --release --locked
   ~~~

2. **Connect both devices.** Join the same Wi-Fi network, or connect the PC to the phone's hotspot.
3. **Choose a mode.**
   - **Test Phone.cmd** prints input events in the terminal so you can check steering and pedals before opening a game.
   - **Start Driving.cmd** sends keyboard input to the active Windows app.
   - Stop the current receiver before switching modes.
4. **Pair your phone.** Open the HTTPS link shown on the PC in Android Chrome. Enter the eight-digit code under **Connection & steering feel**, then tap **Connect**. Chrome remembers the code for that address.
5. **Calibrate.** Hold the phone sideways and upright with the screen facing you. Keep it still and tap **Calibrate**.
6. **Drive.** Tap **Drive**, focus the game on the PC, and tilt the phone to steer. Hold the on-screen pedals to accelerate or brake.

- *Chrome may show a warning for the receiver's self-signed HTTPS certificate. Verify that the address matches the one displayed by the receiver. Keep port 8443 on your local network.*

## Controls

| Phone control | Default keyboard mapping | Arrow-key mode |
| --- | --- | --- |
| Tilt left / right | A / D | Left / Right |
| Gas | W | Up |
| Brake | S | Down |

- **Arrow-key mode.** Run `.\target\release\phone-wheel.exe --arrows` from PowerShell in place of the driving launcher.
- **Steering feel.** Adjust the steering range, center dead zone, and direction under **Connection & steering feel**. A larger range makes the same tilt produce a gentler turn. Tap **Drive** again after changing settings.
- **Stop.** Tap **Stop** before switching apps. Press **F8** on the PC or **Ctrl+C** in the receiver terminal to exit.
- *Steering is simulated keyboard input. Driving feel and compatibility depend on how the game handles those keys. Match the game's bindings to your selected mode.*

## Troubleshooting

- **Link stopped working after a network change.** Run **Show Phone Link.cmd** to find the current address. Keep the receiver running and reopen the link on your phone.
- **Phone cannot reach the PC.** Check that both devices are on the same network and that the network or Windows Firewall allows local connections to the receiver.
- **Motion readings are missing.** In Chrome on Android, check **Settings → Site settings → Motion sensors**, then reload and reconnect.
- **Active receiver already running.** Press **F8** to stop it before opening another launcher.

## Development

- **Stack.** Rust, Axum, Tokio, and Windows keyboard input on the PC. HTML, CSS, and JavaScript in the browser.
- **Rust checks.** Run `cargo test --locked` and `cargo clippy --all-targets --locked -- -D warnings`.
- **Browser checks.** Run `node tests/controller.cjs` and `node tests/filter.cjs`.
- **Connection smoke test.** Stop the receiver, build the release executable, and run `python tests/smoke.py`.
- *An experimental project I made for fun, with help from AI.*\n