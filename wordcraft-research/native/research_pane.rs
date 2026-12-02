//! First-party task pane. Static files come from the installation, RPC from the current user's DSH plugin.
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use wry::{WebViewBuilder, WebViewBuilderExtWindows};
use wry::http::{Request, Response};

const ORIGIN: &str = "https://wordcraftresearch.localhost";
pub const PAGE: &str = "https://wordcraftresearch.localhost/";
const LIMIT: u64 = 16 * 1024 * 1024;
pub static CONNECTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn answer(req: Request<Vec<u8>>) -> Result<(&'static str, Vec<u8>), String> {
    match (req.method().as_str(), req.uri().path()) {
        ("GET", path @ ("/" | "/pane.js")) => {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let file = exe.with_file_name("research-pane").join(if path == "/" { "index.html" } else { "pane.js" });
            let mime = if path == "/" { "text/html; charset=utf-8" } else { "application/javascript" };
            Ok((mime, fs::read(file).map_err(|e| e.to_string())?))
        }
        ("POST", "/api") => {
            if !CONNECTED.load(std::sync::atomic::Ordering::Acquire) {
                return Err("科研连接已由另一个 WordCraft 窗口使用，请在该窗口打开文稿。".into());
            }
            if req.headers().get("origin").and_then(|s| s.to_str().ok()) != Some(ORIGIN) || req.body().len() > 256 * 1024 {
                return Err("无效的科研侧栏请求。".into());
            }
            let dir = std::env::var_os("LOCALAPPDATA").ok_or("缺少用户目录。")?;
            let descriptor = fs::read(std::path::Path::new(&dir).join("WordCraftResearch/bridge.json")).map_err(|_| "请启动 DSH Desktop 并加载科研工作台，然后重试。")?;
            let config: serde_json::Value = serde_json::from_slice(&descriptor).map_err(|_| "DSH 连接尚未就绪。")?;
            let id = config["id"].as_str().filter(|s| s.len() == 36 && s.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')).ok_or("无效的连接身份。")?;
            let mut pipe = OpenOptions::new().read(true).write(true).open(format!(r"\\.\pipe\dsh-wordcraft-{id}")).map_err(|_| "DSH 尚未启动，或科研工作台正在重载。")?;
            let request: serde_json::Value = serde_json::from_slice(req.body()).map_err(|_| "无效请求。")?;
            serde_json::to_writer(&mut pipe, &serde_json::json!({"token":config["token"],"request":request})).map_err(|e| e.to_string())?;
            pipe.write_all(b"\n").map_err(|e| e.to_string())?;
            let mut result = Vec::new();
            pipe.take(LIMIT + 1).read_to_end(&mut result).map_err(|e| e.to_string())?;
            if result.len() as u64 > LIMIT { return Err("DSH 回执过大。".into()); }
            Ok(("application/json", result))
        }
        _ => Err("未知科研侧栏操作。".into())
    }
}
pub fn attach(builder: WebViewBuilder<'_>) -> WebViewBuilder<'_> {
    builder.with_https_scheme(true).with_asynchronous_custom_protocol("wordcraftresearch".into(), |_, req, responder| {
        std::thread::spawn(move || {
            let (status, mime, data) = match answer(req) {
                Ok((mime, data)) => (200, mime, data),
                Err(message) => (503, "application/json", serde_json::json!({"error":message}).to_string().into_bytes()),
            };
            if let Ok(response) = Response::builder().status(status).header("Content-Type", mime)
                .header("Cache-Control", "no-store").header("X-Content-Type-Options","nosniff")
                .header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
                .body(data) { responder.respond(response); }
        });
    })
}
