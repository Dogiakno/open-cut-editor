//! Tiny loopback HTTP server that streams local media files to the webview.
//!
//! WebKit's custom-scheme path (`asset://`) crashes the whole app on macOS
//! when a `<video>` element cancels a range request while the response is in
//! flight (wry panics, and release builds abort). Video elements cancel range
//! requests constantly while seeking, so media is served over plain HTTP from
//! 127.0.0.1 instead, which WebKit's media stack handles natively.
//!
//! Every URL carries a random per-launch token, the server only listens on the
//! loopback interface, and it never panics: any I/O error just closes the
//! connection.

use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::OnceLock;
use std::time::Duration;

static BASE: OnceLock<String> = OnceLock::new();

/// Base URL (with trailing slash) under which `percent-encoded absolute path`
/// is served, e.g. `http://127.0.0.1:53211/3f9c…/`. `None` if not started.
pub fn base_url() -> Option<String> {
    BASE.get().cloned()
}

pub fn start() -> io::Result<()> {
    if BASE.get().is_some() {
        return Ok(());
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    let token = random_token();
    let _ = BASE.set(format!("http://127.0.0.1:{port}/{token}/"));
    std::thread::Builder::new()
        .name("media-server".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let token = token.clone();
                let _ = std::thread::Builder::new()
                    .name("media-conn".into())
                    .spawn(move || {
                        let _ = handle(stream, &token);
                    });
            }
        })?;
    Ok(())
}

fn random_token() -> String {
    let mut bytes = [0u8; 16];
    let ok = File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .is_ok();
    if !ok {
        // Fallback: hash of time + pid via the std random-seeded hasher.
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        for chunk in bytes.chunks_mut(8) {
            let mut h = RandomState::new().build_hasher();
            h.write_u128(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0),
            );
            h.write_u32(std::process::id());
            let v = h.finish().to_le_bytes();
            chunk.copy_from_slice(&v[..chunk.len()]);
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn mime_for(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "flac" => "audio/flac",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

/// Parses a single `bytes=a-b` / `bytes=a-` / `bytes=-n` range.
fn parse_range(h: &str, len: u64) -> Option<(u64, u64)> {
    let spec = h.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (a, b) = first.split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        if n == 0 {
            return None;
        }
        (len.saturating_sub(n), len.checked_sub(1)?)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() {
            len.checked_sub(1)?
        } else {
            b.parse::<u64>().ok()?.min(len.checked_sub(1)?)
        };
        (start, end)
    };
    if start >= len || end < start {
        return None;
    }
    Some((start, end))
}

fn handle(stream: TcpStream, token: &str) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut out = stream;
    // Keep-alive: serve requests on this connection until the client closes it.
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Ok(());
        }
        let mut parts = line.split_whitespace();
        let method = parts.next().unwrap_or("").to_string();
        let target = parts.next().unwrap_or("").to_string();

        let mut range: Option<String> = None;
        let mut close = false;
        loop {
            let mut h = String::new();
            if reader.read_line(&mut h)? == 0 {
                return Ok(());
            }
            let h = h.trim_end();
            if h.is_empty() {
                break;
            }
            if let Some((k, v)) = h.split_once(':') {
                let k = k.trim().to_ascii_lowercase();
                if k == "range" {
                    range = Some(v.trim().to_string());
                } else if k == "connection" && v.trim().eq_ignore_ascii_case("close") {
                    close = true;
                }
            }
        }

        let path = target
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .strip_prefix('/')
            .and_then(|p| p.strip_prefix(token))
            .and_then(|p| p.strip_prefix('/'))
            .and_then(percent_decode);

        let head = method == "HEAD";
        if method != "GET" && !head {
            simple(&mut out, "405 Method Not Allowed")?;
            if close {
                return Ok(());
            }
            continue;
        }
        let Some(path) = path else {
            simple(&mut out, "404 Not Found")?;
            if close {
                return Ok(());
            }
            continue;
        };
        let Ok(mut file) = File::open(&path) else {
            simple(&mut out, "404 Not Found")?;
            if close {
                return Ok(());
            }
            continue;
        };
        let len = file.metadata()?.len();
        let mime = mime_for(&path);

        let (status, start, end) = match range.as_deref() {
            Some(r) => match parse_range(r, len) {
                Some((s, e)) => ("206 Partial Content", s, e),
                None => {
                    write!(
                        out,
                        "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nAccess-Control-Allow-Origin: *\r\n\r\n"
                    )?;
                    if close {
                        return Ok(());
                    }
                    continue;
                }
            },
            None => ("200 OK", 0, len.saturating_sub(1)),
        };
        let n = if len == 0 { 0 } else { end - start + 1 };
        let mut hdr = format!(
            "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {n}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-cache\r\n"
        );
        if status.starts_with("206") {
            hdr.push_str(&format!("Content-Range: bytes {start}-{end}/{len}\r\n"));
        }
        if close {
            hdr.push_str("Connection: close\r\n");
        }
        hdr.push_str("\r\n");
        out.write_all(hdr.as_bytes())?;
        if !head && n > 0 {
            file.seek(SeekFrom::Start(start))?;
            // A cancelled request just closes the socket: the copy errors out
            // and this connection thread ends quietly.
            io::copy(&mut (&mut file).take(n), &mut out)?;
        }
        out.flush()?;
        if close {
            return Ok(());
        }
    }
}

fn simple(out: &mut TcpStream, status: &str) -> io::Result<()> {
    write!(
        out,
        "HTTP/1.1 {status}\r\nContent-Length: 0\r\nAccess-Control-Allow-Origin: *\r\n\r\n"
    )?;
    out.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=90-500", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=0-1", 0), None);
        assert_eq!(parse_range("bytes=5-2", 100), None);
        assert_eq!(parse_range("garbage", 100), None);
    }

    #[test]
    fn serves_file_with_range() {
        start().unwrap();
        let base = base_url().unwrap();
        let dir = std::env::temp_dir().join("oc media test ü");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.bin");
        std::fs::write(&p, (0u8..=99).collect::<Vec<_>>()).unwrap();
        let enc: String = p
            .to_str()
            .unwrap()
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b'.' | b'-' | b'_' => {
                    (b as char).to_string()
                }
                _ => format!("%{b:02X}"),
            })
            .collect();
        let url = format!("{base}{enc}");
        let rest = url.strip_prefix("http://").unwrap();
        let (host, path) = rest.split_once('/').unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        write!(
            s,
            "GET /{path} HTTP/1.1\r\nHost: x\r\nRange: bytes=10-14\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let mut resp = Vec::new();
        s.read_to_end(&mut resp).unwrap();
        let text = String::from_utf8_lossy(&resp);
        assert!(text.starts_with("HTTP/1.1 206"), "{text}");
        assert!(text.contains("Content-Range: bytes 10-14/100"));
        assert!(resp.ends_with(&[10, 11, 12, 13, 14]));

        // Wrong token → 404.
        let mut s = TcpStream::connect(host).unwrap();
        write!(s, "GET /nope/{enc} HTTP/1.1\r\nConnection: close\r\n\r\n").unwrap();
        let mut resp = String::new();
        s.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 404"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
