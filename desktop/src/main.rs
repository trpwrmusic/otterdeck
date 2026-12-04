// Otterdeck as a desktop app (Windows, Linux).
//
// A thin shell around the Otterdeck server: it starts the server if it isn't running (with the
// Node.js and the version the installer put next to this program), shows it in a window of its
// own and keeps an icon in the tray with what Claude is doing. Closing the window only hides it;
// the server and every Claude session keep running. The page needs no bridge into this program:
// everything here talks to the server over HTTP, like the browser window did before.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const WINDOW: &str = "main";

// ---------- where things are ----------

/** Otterdeck's data folder, the same one server/config.ts uses. */
fn data_dir() -> PathBuf {
    if let Ok(d) = std::env::var("OTTER_DATA") {
        return PathBuf::from(d);
    }
    if cfg!(windows) {
        let appdata = std::env::var("APPDATA").unwrap_or_default();
        return Path::new(&appdata).join("Otterdeck");
    }
    let base = std::env::var("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| Path::new(&std::env::var("HOME").unwrap_or_default()).join(".local").join("share"));
    base.join("otterdeck")
}

/** Port of the server: OTTER_PORT, else settings.json, else 4747. */
fn port() -> u16 {
    if let Some(p) = std::env::var("OTTER_PORT").ok().and_then(|p| p.parse().ok()) {
        return p;
    }
    std::fs::read_to_string(data_dir().join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("port").and_then(|p| p.as_u64()))
        .filter(|p| *p > 0 && *p < 65536)
        .map(|p| p as u16)
        .unwrap_or(4747)
}

/**
 * How to start the server: node and the Otterdeck folder.
 * Installed: this program comes with each version (versions/<version>/app), so updates bring it along.
 * Elsewhere (development): OTTER_ROOT names the checkout, node comes from PATH.
 */
fn server_command() -> Option<(PathBuf, PathBuf)> {
    let exe = std::env::current_exe().ok()?;
    // Installed: <base>/versions/<version>/app/otterdeck(.exe); <base> holds node/ and current.
    for base in exe.ancestors().skip(1) {
        let Ok(cur) = std::fs::read_to_string(base.join("current")) else { continue };
        let root = base.join("versions").join(cur.trim());
        let node = if cfg!(windows) { base.join("node").join("node.exe") } else { base.join("node").join("bin").join("node") };
        if root.join("bin").join("otter.mjs").exists() && node.exists() {
            return Some((node, root));
        }
    }
    let root = PathBuf::from(std::env::var("OTTER_ROOT").ok()?);
    Some((PathBuf::from(if cfg!(windows) { "node.exe" } else { "node" }), root))
}

// ---------- the server ----------

fn get(url: &str, timeout_ms: u64) -> Option<serde_json::Value> {
    ureq::get(url)
        .timeout(Duration::from_millis(timeout_ms))
        .call()
        .ok()?
        .into_string()
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
}

fn running(port: u16) -> bool {
    get(&format!("http://127.0.0.1:{port}/api/ping"), 800)
        .map(|v| v.get("app").and_then(|a| a.as_str()) == Some("otterdeck"))
        .unwrap_or(false)
}

/** `otter background`: starts the server detached, so it outlives this window. */
fn start_server() -> Result<(), String> {
    let (node, root) = server_command().ok_or("Otterdeck ist nicht installiert (kein Server neben diesem Programm).")?;
    let mut cmd = Command::new(&node);
    cmd.arg(root.join("bin").join("otter.mjs")).arg("background").current_dir(&root).env("OTTER_NO_WINDOW", "1");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().map(|_| ()).map_err(|e| format!("Node.js startet nicht ({}): {e}", node.display()))
}

/** Waits for the server (starting it if needed), then shows it in the window. */
fn connect(app: AppHandle, port: u16) {
    std::thread::spawn(move || {
        let mut error: Option<String> = None;
        if !running(port) {
            if let Err(e) = start_server() {
                error = Some(e);
            }
        }
        let until = Instant::now() + Duration::from_secs(60);
        while error.is_none() && !running(port) {
            if Instant::now() > until {
                error = Some(format!("Otterdeck antwortet nicht. Details: {}", data_dir().join("server.log").display()));
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        let Some(win) = app.get_webview_window(WINDOW) else { return };
        match error {
            None => {
                // "shell=desktop": the page knows it lives in this app (notifications come from here).
                let url = Url::parse(&format!("http://127.0.0.1:{port}/?shell=desktop")).unwrap();
                let _ = win.navigate(url);
            }
            Some(e) => {
                let js = format!("document.body.innerHTML = {}", serde_json::to_string(&format!("<div style='max-width:420px;line-height:1.5'>{}</div>", e)).unwrap());
                let _ = win.eval(&js);
            }
        }
    });
}

// ---------- window ----------

fn is_local(url: &Url, port: u16) -> bool {
    match url.scheme() {
        "http" => matches!(url.host_str(), Some("127.0.0.1") | Some("localhost")) && url.port() == Some(port),
        "tauri" | "about" | "data" | "blob" => true,
        // The splash page while the server starts.
        "https" | "http+tauri" => url.host_str() == Some("tauri.localhost"),
        _ => false,
    }
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn build_window(app: &AppHandle, port: u16) -> tauri::Result<WebviewWindow> {
    let nav = app.clone();
    let popup = app.clone();
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
        .title("Otterdeck")
        .inner_size(1400.0, 900.0)
        .min_inner_size(420.0, 520.0)
        .center()
        .visible(true)
        // Links to anywhere else open in the default browser, not in this window.
        .on_navigation(move |url| {
            if is_local(url, port) {
                return true;
            }
            let _ = nav.opener().open_url(url.as_str(), None::<&str>);
            false
        })
        .on_new_window(move |url, _features| {
            let _ = popup.opener().open_url(url.as_str(), None::<&str>);
            NewWindowResponse::Deny
        })
        .on_page_load(|_w, p| {
            if p.event() == PageLoadEvent::Finished {
                log(&format!("geladen: {}", p.url()));
            }
        })
        .build()
}

fn log(msg: &str) {
    if cfg!(debug_assertions) {
        eprintln!("[otterdeck] {msg}");
    }
}

// ---------- tray: what Claude is doing ----------

#[derive(Default, Clone, PartialEq)]
struct Pulse {
    waiting: usize,
    working: usize,
    done: usize,
}

fn tooltip(p: &Pulse) -> String {
    let mut parts = vec![];
    if p.waiting > 0 {
        parts.push(format!("{} {}", p.waiting, if p.waiting == 1 { "wartet" } else { "warten" }));
    }
    if p.working > 0 {
        parts.push(format!("{} aktiv", p.working));
    }
    if p.done > 0 {
        parts.push(format!("{} fertig", p.done));
    }
    if parts.is_empty() { "Otterdeck".into() } else { format!("Otterdeck · {}", parts.join(" · ")) }
}

/** Reads the app state every few seconds: tray tooltip, and a notification when Claude starts waiting. */
fn watch(app: AppHandle, port: u16, focused: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let mut last = Pulse::default();
        let mut seen_waiting: std::collections::HashSet<String> = Default::default();
        let mut first = true;
        loop {
            std::thread::sleep(Duration::from_secs(3));
            let Some(state) = get(&format!("http://127.0.0.1:{port}/api/state"), 2000) else { continue };
            let tabs = state.get("tabs").and_then(|t| t.as_array()).cloned().unwrap_or_default();
            let projects = state.get("projects").and_then(|t| t.as_array()).cloned().unwrap_or_default();
            let status = |t: &serde_json::Value| t.get("status").and_then(|s| s.as_str()).unwrap_or("").to_string();
            let mut pulse = Pulse::default();
            let mut now_waiting = std::collections::HashSet::new();
            for t in &tabs {
                match status(t).as_str() {
                    "waiting" => {
                        pulse.waiting += 1;
                        let id = t.get("id").and_then(|i| i.as_str()).unwrap_or("").to_string();
                        if !first && !seen_waiting.contains(&id) && !focused.load(Ordering::Relaxed) {
                            let project = t.get("projectId").and_then(|p| p.as_str()).and_then(|pid| {
                                projects.iter().find(|p| p.get("id").and_then(|i| i.as_str()) == Some(pid))
                            });
                            let name = project.and_then(|p| p.get("displayName")).and_then(|n| n.as_str()).unwrap_or("Claude");
                            let question = t.get("question").and_then(|q| q.as_str()).unwrap_or("Wartet auf dich");
                            let _ = app.notification().builder().title(format!("{name} wartet")).body(question).show();
                        }
                        now_waiting.insert(id);
                    }
                    "working" => pulse.working += 1,
                    "done" if t.get("unseen").and_then(|u| u.as_bool()) == Some(true) => pulse.done += 1,
                    _ => {}
                }
            }
            seen_waiting = now_waiting;
            first = false;
            if pulse != last {
                if let Some(tray) = app.tray_by_id("otterdeck") {
                    let _ = tray.set_tooltip(Some(tooltip(&pulse)));
                }
                last = pulse;
            }
        }
    });
}

fn build_tray(app: &AppHandle, port: u16) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Otterdeck öffnen", true, None::<&str>)?;
    let close = MenuItem::with_id(app, "close", "Fenster beenden (Claude arbeitet weiter)", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", "Otterdeck ganz beenden", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &close, &stop])?;
    TrayIconBuilder::with_id("otterdeck")
        .icon(app.default_window_icon().cloned().expect("icon"))
        .tooltip("Otterdeck")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, e| match e.id().as_ref() {
            "open" => show(app),
            "close" => app.exit(0),
            "stop" => {
                // Ends every session; the server answers first, then quits.
                let _ = ureq::post(&format!("http://127.0.0.1:{port}/api/shutdown"))
                    .set("origin", &format!("http://127.0.0.1:{port}"))
                    .timeout(Duration::from_secs(3))
                    .call();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    let port = port();
    let focused = Arc::new(AtomicBool::new(true));
    let focus_flag = focused.clone();
    tauri::Builder::default()
        // A second start brings the open window forward instead of a second app.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(move |app| {
            let handle = app.handle().clone();
            build_window(&handle, port)?;
            build_tray(&handle, port)?;
            connect(handle.clone(), port);
            watch(handle, port, focused.clone());
            Ok(())
        })
        .on_window_event(move |w, e| match e {
            // Closing hides the window: the app stays in the tray, Claude keeps working.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = w.hide();
            }
            WindowEvent::Focused(f) => focus_flag.store(*f, Ordering::Relaxed),
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("Otterdeck startet nicht");
}
