use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct MediaMetadata {
    pub file_path: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ExportClip {
    pub file_path: String,
    pub source_in: f64,
    pub source_out: f64,
}

#[derive(Serialize, Clone)]
struct ExportProgress {
    /// 0.0 – 1.0
    progress: f64,
    /// Şu ana kadar işlenen çıktı süresi (saniye).
    out_time: f64,
}

/// Çalışan render işlemi (iptal için).
#[derive(Default)]
struct ExportState(Mutex<Option<CommandChild>>);

/// Kullanıcı iptal ettiğinde `Terminated` olayından önce işaretlenir.
#[derive(Default)]
struct ExportCancelled(Mutex<bool>);

fn parse_rate(rate: &str) -> Option<f64> {
    if let Some((num, den)) = rate.split_once('/') {
        let n: f64 = num.parse().ok()?;
        let d: f64 = den.parse().ok()?;
        if d > 0.0 && n > 0.0 { Some(n / d) } else { None }
    } else {
        rate.parse().ok().filter(|v: &f64| *v > 0.0)
    }
}

async fn probe(app: &tauri::AppHandle, file_path: &str) -> Result<MediaMetadata, String> {
    let output = app
        .shell()
        .sidecar("ffprobe")
        .map_err(|e| format!("FFprobe sidecar bulunamadı: {}", e))?
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            file_path,
        ])
        .output()
        .await
        .map_err(|e| format!("FFprobe çalıştırma hatası: {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }

    let json: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("JSON ayrıştırma hatası: {}", e))?;

    let streams = json["streams"].as_array().ok_or("Medya akışı bulunamadı")?;

    let video_stream = streams
        .iter()
        .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1)
        .ok_or("Geçerli bir video akışı yok")?;

    let has_audio = streams.iter().any(|s| s["codec_type"] == "audio");

    let duration = json["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| video_stream["duration"].as_str().and_then(|s| s.parse::<f64>().ok()))
        .unwrap_or(0.0);

    let width = video_stream["width"].as_u64().unwrap_or(1920) as u32;
    let height = video_stream["height"].as_u64().unwrap_or(1080) as u32;

    // avg_frame_rate değişken kare hızlı (VFR) telefon videolarında daha doğrudur.
    let fps = video_stream["avg_frame_rate"]
        .as_str()
        .and_then(parse_rate)
        .or_else(|| video_stream["r_frame_rate"].as_str().and_then(parse_rate))
        .filter(|f| *f < 1000.0)
        .unwrap_or(30.0);

    Ok(MediaMetadata {
        file_path: file_path.to_string(),
        duration,
        width,
        height,
        fps,
        has_audio,
    })
}

#[tauri::command]
async fn probe_media(app: tauri::AppHandle, file_path: String) -> Result<MediaMetadata, String> {
    probe(&app, &file_path).await
}

/// libx264 + yuv420p çift sayılı boyut ister.
fn even(v: u32) -> u32 {
    (v.max(2)) & !1
}

/// Zaman çizelgesindeki klipler için FFmpeg `filter_complex` grafiğini üretir.
/// Ses akışı olmayan klipler için `anullsrc` ile klip süresinde sessiz ses üretilir;
/// farklı çözünürlük/kare hızındaki klipler ilk klibin formatına normalize edilir.
fn build_filter_graph(
    clips: &[ExportClip],
    metas: &HashMap<String, MediaMetadata>,
    width: u32,
    height: u32,
    fps: f64,
) -> String {
    let mut graph = String::new();
    let mut concat_inputs = String::new();

    for (i, clip) in clips.iter().enumerate() {
        let start = clip.source_in.max(0.0);
        let end = clip.source_out.max(start);
        let dur = end - start;
        let has_audio = metas.get(&clip.file_path).map(|m| m.has_audio).unwrap_or(false);

        graph.push_str(&format!(
            "[{i}:v:0]trim=start={start:.6}:end={end:.6},setpts=PTS-STARTPTS,\
             scale={width}:{height}:force_original_aspect_ratio=decrease,\
             pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,\
             fps={fps:.6},format=yuv420p[v{i}];"
        ));

        if has_audio {
            graph.push_str(&format!(
                "[{i}:a:0]atrim=start={start:.6}:end={end:.6},asetpts=PTS-STARTPTS,\
                 aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}];"
            ));
        } else {
            graph.push_str(&format!(
                "anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration={dur:.6},\
                 asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}];"
            ));
        }

        concat_inputs.push_str(&format!("[v{i}][a{i}]"));
    }

    graph.push_str(&format!(
        "{concat_inputs}concat=n={}:v=1:a=1[outv][outa]",
        clips.len()
    ));
    graph
}

/// `-progress pipe:1` çıktısındaki `out_time_us=` / `out_time_ms=` satırından saniye okur.
fn parse_progress_line(line: &str) -> Option<f64> {
    let line = line.trim();
    let value = line
        .strip_prefix("out_time_us=")
        .or_else(|| line.strip_prefix("out_time_ms="))?; // her ikisi de mikrosaniye
    value.parse::<f64>().ok().map(|us| us / 1_000_000.0)
}

#[tauri::command]
async fn export_timeline(
    app: tauri::AppHandle,
    state: State<'_, ExportState>,
    cancelled: State<'_, ExportCancelled>,
    clips: Vec<ExportClip>,
    output_path: String,
) -> Result<String, String> {
    let clips: Vec<ExportClip> = clips
        .into_iter()
        .filter(|c| c.source_out - c.source_in > 0.001)
        .collect();
    if clips.is_empty() {
        return Err("Zaman çizelgesinde dışa aktarılacak klip yok.".into());
    }
    if state.0.lock().map_err(|e| e.to_string())?.is_some() {
        return Err("Zaten devam eden bir render işlemi var.".into());
    }

    // Her benzersiz dosyayı bir kez incele (ses akışı var mı, çözünürlük vb.).
    let mut metas: HashMap<String, MediaMetadata> = HashMap::new();
    for clip in &clips {
        if !metas.contains_key(&clip.file_path) {
            let meta = probe(&app, &clip.file_path)
                .await
                .map_err(|e| format!("{} okunamadı: {}", clip.file_path, e))?;
            metas.insert(clip.file_path.clone(), meta);
        }
    }

    let first = &metas[&clips[0].file_path];
    let (width, height, fps) = (even(first.width), even(first.height), first.fps);
    let total: f64 = clips.iter().map(|c| c.source_out - c.source_in).sum();

    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-loglevel".into(),
        "error".into(),
        "-y".into(),
    ];
    for clip in &clips {
        args.push("-i".into());
        args.push(clip.file_path.clone());
    }
    args.extend([
        "-filter_complex".into(),
        build_filter_graph(&clips, &metas, width, height, fps),
        "-map".into(),
        "[outv]".into(),
        "-map".into(),
        "[outa]".into(),
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "fast".into(),
        "-crf".into(),
        "20".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "192k".into(),
        "-movflags".into(),
        "+faststart".into(),
        "-progress".into(),
        "pipe:1".into(),
        "-nostats".into(),
        output_path.clone(),
    ]);

    let (mut rx, child) = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("FFmpeg sidecar bulunamadı: {}", e))?
        .args(args)
        .spawn()
        .map_err(|e| format!("FFmpeg başlatılamadı: {}", e))?;

    *state.0.lock().map_err(|e| e.to_string())? = Some(child);
    *cancelled.0.lock().map_err(|e| e.to_string())? = false;

    let _ = app.emit("export-progress", ExportProgress { progress: 0.0, out_time: 0.0 });

    let mut stderr_log = String::new();
    let mut exit_code: Option<i32> = None;
    let mut spawn_error: Option<String> = None;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                for line in text.lines() {
                    if let Some(t) = parse_progress_line(line) {
                        let progress = if total > 0.0 { (t / total).clamp(0.0, 1.0) } else { 0.0 };
                        let _ = app.emit("export-progress", ExportProgress { progress, out_time: t });
                    } else if line.trim() == "progress=end" {
                        let _ = app.emit("export-progress", ExportProgress { progress: 1.0, out_time: total });
                    }
                }
            }
            CommandEvent::Stderr(bytes) => {
                stderr_log.push_str(&String::from_utf8_lossy(&bytes));
                stderr_log.push('\n');
                // Yalnızca son kısmı tut.
                if stderr_log.len() > 16_000 {
                    let cut = stderr_log.len() - 8_000;
                    let cut = (cut..stderr_log.len())
                        .find(|i| stderr_log.is_char_boundary(*i))
                        .unwrap_or(stderr_log.len());
                    stderr_log.drain(..cut);
                }
            }
            CommandEvent::Error(e) => spawn_error = Some(e),
            CommandEvent::Terminated(payload) => {
                exit_code = payload.code;
                break;
            }
            _ => {}
        }
    }

    state.0.lock().map_err(|e| e.to_string())?.take();
    let was_cancelled = std::mem::take(&mut *cancelled.0.lock().map_err(|e| e.to_string())?);

    if was_cancelled {
        let _ = std::fs::remove_file(&output_path);
        return Err("Render kullanıcı tarafından iptal edildi.".into());
    }
    if let Some(e) = spawn_error {
        return Err(format!("FFmpeg hatası: {}", e));
    }
    if exit_code != Some(0) {
        let log = stderr_log.trim();
        return Err(if log.is_empty() {
            format!("FFmpeg beklenmedik şekilde sonlandı (çıkış kodu: {:?}).", exit_code)
        } else {
            log.to_string()
        });
    }

    Ok(output_path)
}

#[tauri::command]
fn cancel_export(state: State<'_, ExportState>, cancelled: State<'_, ExportCancelled>) -> Result<(), String> {
    let child = state.0.lock().map_err(|e| e.to_string())?.take();
    match child {
        Some(child) => {
            *cancelled.0.lock().map_err(|e| e.to_string())? = true;
            child.kill().map_err(|e| format!("Render durdurulamadı: {}", e))
        }
        None => Err("Devam eden bir render yok.".into()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(ExportState::default());
            app.manage(ExportCancelled::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![probe_media, export_timeline, cancel_export])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(path: &str, has_audio: bool) -> MediaMetadata {
        MediaMetadata {
            file_path: path.into(),
            duration: 10.0,
            width: 1920,
            height: 1080,
            fps: 30.0,
            has_audio,
        }
    }

    #[test]
    fn silent_clip_uses_anullsrc() {
        let clips = vec![
            ExportClip { file_path: "a.mp4".into(), source_in: 0.0, source_out: 2.0 },
            ExportClip { file_path: "b.mp4".into(), source_in: 1.0, source_out: 4.0 },
        ];
        let mut metas = HashMap::new();
        metas.insert("a.mp4".into(), meta("a.mp4", true));
        metas.insert("b.mp4".into(), meta("b.mp4", false));
        let g = build_filter_graph(&clips, &metas, 1920, 1080, 30.0);
        assert!(g.contains("[0:a:0]atrim"));
        assert!(!g.contains("[1:a:0]"));
        assert!(g.contains("anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=3.000000"));
        assert!(g.ends_with("[v0][a0][v1][a1]concat=n=2:v=1:a=1[outv][outa]"));
    }

    #[test]
    fn parses_progress() {
        assert_eq!(parse_progress_line("out_time_us=2500000"), Some(2.5));
        assert_eq!(parse_progress_line("out_time_ms=1000000"), Some(1.0));
        assert_eq!(parse_progress_line("out_time_us=N/A"), None);
        assert_eq!(parse_progress_line("frame=10"), None);
    }

    #[test]
    fn even_dims() {
        assert_eq!(even(1081), 1080);
        assert_eq!(even(1), 2);
    }
}
