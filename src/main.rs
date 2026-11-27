mod input;
mod network;
mod steering;

use axum::{
    Router,
    extract::{
        Query, State, WebSocketUpgrade,
        ws::{CloseFrame, Message, WebSocket},
    },
    http::StatusCode,
    response::{Html, IntoResponse},
    routing::get,
};
use axum_server::tls_rustls::RustlsConfig;
use serde::Deserialize;
use std::{
    net::SocketAddr,
    sync::Arc,
    time::{Duration, Instant},
};

#[derive(Clone)]
struct App {
    token: String,
    occupied: Arc<std::sync::atomic::AtomicBool>,
    dry_run: bool,
    arrows: bool,
}
#[derive(Deserialize)]
struct Pair {
    token: String,
}

fn pairing_code(path: &std::path::Path) -> std::io::Result<String> {
    match std::fs::read_to_string(path) {
        Ok(value) => {
            let code = value.trim();
            if code.len() != 8 || !code.bytes().all(|b| b.is_ascii_digit()) {
                return Err(std::io::Error::other(
                    "Invalid saved pairing code. It must contain eight digits.",
                ));
            }
            Ok(code.to_owned())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let code = format!("{:08}", rand::random_range(0..100_000_000_u32));
            std::fs::write(path, &code)?;
            Ok(code)
        }
        Err(error) => Err(error),
    }
}
#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Controls {
    steer: f32,
    gas: bool,
    brake: bool,
    armed: bool,
}

impl Controls {
    fn keys(&self, steering_on: bool) -> [bool; 4] {
        if !self.armed || !self.steer.is_finite() {
            return [false; 4];
        }
        [
            steering_on && self.steer < 0.0,
            steering_on && self.steer > 0.0,
            self.gas && !self.brake,
            self.brake,
        ]
    }
}

async fn upgrade(
    State(app): State<App>,
    Query(pair): Query<Pair>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    if pair.token != app.token {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if app
        .occupied
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::SeqCst,
            std::sync::atomic::Ordering::SeqCst,
        )
        .is_err()
    {
        return StatusCode::CONFLICT.into_response();
    }
    let failed = app.occupied.clone();
    ws.max_message_size(1024)
        .max_frame_size(1024)
        .on_failed_upgrade(move |_| {
            failed.store(false, std::sync::atomic::Ordering::SeqCst);
        })
        .on_upgrade(move |socket| session(socket, app))
        .into_response()
}

async fn connection_status(State(app): State<App>, Query(pair): Query<Pair>) -> impl IntoResponse {
    let (status, message) = if pair.token != app.token {
        (
            StatusCode::UNAUTHORIZED,
            "Pairing code does not match. Enter the eight-digit code shown on your PC.",
        )
    } else if app.occupied.load(std::sync::atomic::Ordering::SeqCst) {
        (
            StatusCode::CONFLICT,
            "Another phone tab is connected. Close that tab and try again.",
        )
    } else {
        (
            StatusCode::OK,
            if app.dry_run {
                "Test mode"
            } else {
                "Driving mode"
            },
        )
    };
    (status, [("cache-control", "no-store")], message)
}

async fn session(mut socket: WebSocket, app: App) {
    let mut guard = SessionGuard {
        occupied: app.occupied.clone(),
        keyboard: input::Keyboard::new(app.dry_run, app.arrows),
    };
    println!(
        "Phone connected. Input follows the foreground window. F8 on the PC stops the server."
    );
    let mut last = Instant::now();
    let started = Instant::now();
    let mut pulse = steering::SteeringPulse::default();
    let mut current = Controls::default();
    let mut interrupted = false;
    let mut tick = tokio::time::interval(Duration::from_millis(8));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let reason = loop {
        tokio::select! {
            message = socket.recv() => {
                match message {
                    Some(Ok(Message::Text(text))) => {
                        let Ok(controls) = serde_json::from_str::<Controls>(&text) else { break "Invalid control message. Reload the phone page."; };
                        if !controls.steer.is_finite() || controls.steer.abs() > 1.0 { break "Invalid steering value."; }
                        // A delayed packet must not resume held keys after a stall.
                        if last.elapsed() > Duration::from_millis(300) { interrupted = true; }
                        last = Instant::now();
                        current = controls;
                        if !current.armed { interrupted = false; }
                        if interrupted { current = Controls::default(); }
                        let active = pulse.active(if current.armed { current.steer } else { 0.0 }, started.elapsed());
                        if let Err(error) = guard.keyboard.apply(current.keys(active)) { eprintln!("Input failed: {error}"); break "Windows rejected keyboard input. Check the PC window for details."; }
                        let reply = if interrupted { "paused" } else { "ok" };
                        if !matches!(tokio::time::timeout(Duration::from_millis(100), socket.send(Message::Text(reply.into()))).await, Ok(Ok(()))) { break "Connection stalled. Reconnect to continue."; }
                    }
                    Some(Ok(Message::Ping(_))) | Some(Ok(Message::Pong(_))) => {},
                    _ => break "Phone connection closed.",
                }
            }
            _ = tick.tick() => {
                if last.elapsed() > Duration::from_secs(10) { break "Connection idle for 10 seconds. Reconnect to continue."; }
                if last.elapsed() > Duration::from_millis(300) && !interrupted {
                    interrupted = true;
                    current = Controls::default();
                    println!("Wi-Fi paused; keys released. Waiting for phone to disarm before resuming.");
                }
                let active = pulse.active(if current.armed { current.steer } else { 0.0 }, started.elapsed());
                if let Err(error) = guard.keyboard.apply(current.keys(active)) { eprintln!("Input failed: {error}"); break "Windows rejected keyboard input. Check the PC window for details."; }
            }
        }
    };
    // Release keys before waiting for any network close handshake.
    drop(guard);
    println!("Phone disconnected; controls released. {reason}");
    let _ = tokio::time::timeout(
        Duration::from_millis(100),
        socket.send(Message::Close(Some(CloseFrame {
            code: 4000,
            reason: reason.into(),
        }))),
    )
    .await;
}

struct SessionGuard {
    occupied: Arc<std::sync::atomic::AtomicBool>,
    keyboard: input::Keyboard,
}
impl Drop for SessionGuard {
    fn drop(&mut self) {
        let _ = self.keyboard.apply([false; 4]);
        self.occupied
            .store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--help") {
        println!(
            "phone-wheel [--dry-run] [--arrows] [--show-link]\nDefault: A/D steering, W gas, S brake. --arrows uses arrow keys.\n--show-link detects current addresses without starting a second server.\nPort: 8443 HTTPS. Ctrl+C or F8 stops the server."
        );
        return Ok(());
    }
    for arg in &args {
        if arg != "--dry-run" && arg != "--arrows" && arg != "--show-link" {
            return Err(format!("Unknown option: {arg}").into());
        }
    }
    let addresses = network::addresses()?;
    std::fs::create_dir_all("certs")?;
    if args.iter().any(|a| a == "--show-link") {
        let token = pairing_code(std::path::Path::new("certs/pairing-code.txt"))?;
        let text = network::connection_text(&addresses, &token);
        std::fs::write("Current Phone Link.txt", &text)?;
        println!("{text}");
        return Ok(());
    }
    if !std::path::Path::new("certs/cert.pem").exists()
        || !std::path::Path::new("certs/key.pem").exists()
    {
        let mut names = vec!["localhost".into(), "127.0.0.1".into()];
        names.extend(addresses.iter().map(ToString::to_string));
        let key = rcgen::generate_simple_self_signed(names)?;
        std::fs::write("certs/key.pem", key.signing_key.serialize_pem())?;
        std::fs::write("certs/cert.pem", key.cert.pem())?;
    }
    let config = RustlsConfig::from_pem_file("certs/cert.pem", "certs/key.pem").await?;
    // Reserve the port before displaying a pairing link. A second instance must
    // never advertise a token that the running receiver cannot accept.
    let address = SocketAddr::from(([0, 0, 0, 0], 8443));
    let listener = match std::net::TcpListener::bind(address) {
        Ok(listener) => listener,
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
            eprintln!(
                "Phone Wheel is already running, or another app is using port 8443.\nOpen Show Phone Link.cmd to detect the current phone address.\nTo restart, press F8, then open Test Phone.cmd again."
            );
            std::process::exit(1);
        }
        Err(error) => return Err(error.into()),
    };
    let server = axum_server::from_tcp_rustls(listener, config)?;
    let token = pairing_code(std::path::Path::new("certs/pairing-code.txt"))?;
    let app = App {
        token: token.clone(),
        occupied: Default::default(),
        dry_run: args.contains(&"--dry-run".into()),
        arrows: args.contains(&"--arrows".into()),
    };
    println!(
        "\nPHONE WHEEL — {}\n",
        if app.dry_run {
            "TEST MODE (no keyboard input)"
        } else {
            "KEYBOARD MODE"
        }
    );
    let text = network::connection_text(&addresses, &token);
    std::fs::write("Current Phone Link.txt", &text)?;
    println!("{text}\nKeep this window open. Ctrl+C or F8 stops the server.\n");
    tokio::spawn(async move {
        let mut previous = addresses;
        let mut timer = tokio::time::interval(Duration::from_secs(3));
        loop {
            timer.tick().await;
            // Enumeration may block briefly; keep it off the steering executor.
            match tokio::task::spawn_blocking(network::addresses).await {
                Ok(Ok(current)) if current != previous => {
                    let text = network::connection_text(&current, &token);
                    println!("Network changed.\n{text}");
                    if let Err(error) = std::fs::write("Current Phone Link.txt", text) {
                        eprintln!("Could not update connection file: {error}");
                    }
                    previous = current;
                }
                Ok(Err(error)) => eprintln!("Network detection failed: {error}"),
                _ => {}
            }
        }
    });
    let router = Router::new()
        .route(
            "/",
            get(|| async {
                (
                    [("cache-control", "no-store")],
                    Html(include_str!("../web/index.html")),
                )
            }),
        )
        .route(
            "/controller.js",
            get(|| async {
                (
                    [
                        ("content-type", "text/javascript; charset=utf-8"),
                        ("cache-control", "no-store"),
                    ],
                    include_str!("../web/controller.js"),
                )
            }),
        )
        .route(
            "/wheel-filter.js",
            get(|| async {
                (
                    [
                        ("content-type", "text/javascript; charset=utf-8"),
                        ("cache-control", "no-store"),
                    ],
                    include_str!("../web/wheel-filter.js"),
                )
            }),
        )
        .route(
            "/style.css",
            get(|| async {
                (
                    [
                        ("content-type", "text/css; charset=utf-8"),
                        ("cache-control", "no-store"),
                    ],
                    include_str!("../web/style.css"),
                )
            }),
        )
        .route("/ws", get(upgrade))
        .route("/connection-status", get(connection_status))
        .with_state(app);
    let handle = axum_server::Handle::new();
    let stop = handle.clone();
    // Shared drop guards release keys when sessions are cancelled on shutdown.
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => break,
                _ = tokio::time::sleep(Duration::from_millis(50)) => { if input::emergency_stop() { break; } }
            }
        }
        stop.shutdown();
    });
    server
        .handle(handle)
        .serve(router.into_make_service())
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn neutral_and_disarmed_release_everything() {
        assert_eq!(Controls::default().keys(true), [false; 4]);
        assert_eq!(
            Controls {
                steer: -1.,
                gas: true,
                brake: true,
                armed: false
            }
            .keys(true),
            [false; 4]
        );
    }
    #[test]
    fn neutral_and_brake_priority() {
        assert_eq!(
            Controls {
                steer: 0.0,
                gas: true,
                brake: true,
                armed: true
            }
            .keys(true),
            [false, false, false, true]
        );
        assert_eq!(
            Controls {
                steer: -0.5,
                gas: true,
                brake: false,
                armed: true
            }
            .keys(true),
            [true, false, true, false]
        );
        assert_eq!(
            Controls {
                steer: 0.5,
                gas: false,
                brake: false,
                armed: true
            }
            .keys(true),
            [false, true, false, false]
        );
    }
    #[test]
    fn invalid_numbers_release() {
        assert_eq!(
            Controls {
                steer: f32::NAN,
                gas: true,
                brake: false,
                armed: true
            }
            .keys(true),
            [false; 4]
        );
    }
}
