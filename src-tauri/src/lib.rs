use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use base64::Engine as _;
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
    pub has_video: bool,
}

fn one() -> f64 {
    1.0
}
fn none_str() -> String {
    "none".into()
}

/// Timeline'daki bir video klibi.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ExportClip {
    pub file_path: String,
    pub source_in: f64,
    pub source_out: f64,
    #[serde(default = "one")]
    pub speed: f64,
    #[serde(default = "one")]
    pub volume: f64,
    #[serde(default = "none_str")]
    pub filter: String,
    #[serde(default)]
    pub brightness: f64,
    #[serde(default = "one")]
    pub contrast: f64,
    #[serde(default = "one")]
    pub saturation: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
}

impl ExportClip {
    fn speed(&self) -> f64 {
        if self.speed.is_finite() && self.speed > 0.0 { self.speed.clamp(0.05, 100.0) } else { 1.0 }
    }
    /// Timeline üzerindeki (hız uygulanmış) süre.
    fn timeline_duration(&self) -> f64 {
        (self.source_out - self.source_in).max(0.0) / self.speed()
    }
}

/// Metin katmanı: arayüzde tuval boyutunda çizilmiş şeffaf PNG.
#[derive(Deserialize, Debug, Clone)]
pub struct ExportText {
    pub png_base64: String,
    pub start: f64,
    pub end: f64,
}

/// A2 ses izi öğesi (ses efekti veya müzik).
#[derive(Deserialize, Debug, Clone)]
pub struct ExportAudio {
    pub file_path: String,
    pub start: f64,
    pub source_in: f64,
    pub duration: f64,
    #[serde(default = "one")]
    pub volume: f64,
}

#[derive(Deserialize, Debug, Clone)]
pub struct ExportRequest {
    pub clips: Vec<ExportClip>,
    #[serde(default)]
    pub texts: Vec<ExportText>,
    #[serde(default)]
    pub audios: Vec<ExportAudio>,
    /// Çıktı tuvali. 0 ise ilk klibin boyutu kullanılır.
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
    /// "fill" (kırparak doldur) veya "fit" (siyah bantla sığdır).
    #[serde(default)]
    pub fit: String,
    pub output_path: String,
}

#[derive(Serialize, Clone)]
struct ExportProgress {
    progress: f64,
    out_time: f64,
}

#[derive(Default)]
struct ExportState(Mutex<Option<CommandChild>>);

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
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file_path])
        .output()
        .await
        .map_err(|e| format!("FFprobe çalıştırma hatası: {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }

    let json: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|e| format!("JSON ayrıştırma hatası: {}", e))?;
    let streams = json["streams"].as_array().ok_or("Medya akışı bulunamadı")?;

    // Kapak resmi (attached_pic) gerçek video değildir (ör. MP3 albüm kapağı).
    let video_stream = streams
        .iter()
        .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1);
    let audio_stream = streams.iter().find(|s| s["codec_type"] == "audio");
    if video_stream.is_none() && audio_stream.is_none() {
        return Err("Dosyada video veya ses akışı yok".into());
    }

    let duration = json["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| {
            video_stream
                .or(audio_stream)
                .and_then(|s| s["duration"].as_str())
                .and_then(|s| s.parse::<f64>().ok())
        })
        .unwrap_or(0.0);

    let (width, height, fps) = match video_stream {
        Some(v) => (
            v["width"].as_u64().unwrap_or(1920) as u32,
            v["height"].as_u64().unwrap_or(1080) as u32,
            // avg_frame_rate değişken kare hızlı (VFR) telefon videolarında daha doğrudur.
            v["avg_frame_rate"]
                .as_str()
                .and_then(parse_rate)
                .or_else(|| v["r_frame_rate"].as_str().and_then(parse_rate))
                .filter(|f| *f < 1000.0)
                .unwrap_or(30.0),
        ),
        None => (0, 0, 0.0),
    };

    Ok(MediaMetadata {
        file_path: file_path.to_string(),
        duration,
        width,
        height,
        fps,
        has_audio: audio_stream.is_some(),
        has_video: video_stream.is_some(),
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

/// `atempo` tek seferde 0.5–100 aralığını kabul eder; daha yavaş hızlar zincirlenir.
fn atempo_chain(speed: f64) -> String {
    if (speed - 1.0).abs() < 1e-6 {
        return String::new();
    }
    let mut parts = Vec::new();
    let mut s = speed;
    while s < 0.5 {
        parts.push("atempo=0.5".to_string());
        s /= 0.5;
    }
    while s > 100.0 {
        parts.push("atempo=100".to_string());
        s /= 100.0;
    }
    parts.push(format!("atempo={:.6}", s));
    format!(",{}", parts.join(","))
}

/// Arayüzdeki filtre (look) kütüphanesinin FFmpeg karşılıkları — src/data/looks.ts ile aynı id'ler.
fn look_filter(id: &str) -> Option<&'static str> {
    Some(match id {
        "vivid" => "eq=saturation=1.5:contrast=1.08",
        "warm" => "colorbalance=rs=0.10:gs=0.03:bs=-0.10:rm=0.06:bm=-0.06,eq=saturation=1.15",
        "cool" => "colorbalance=rs=-0.08:bs=0.12:rm=-0.04:bm=0.06,eq=brightness=0.01",
        "cinematic" => "eq=contrast=1.15:saturation=0.85,colorbalance=rh=0.05:bs=0.06",
        "dramatic" => "eq=contrast=1.35:brightness=-0.04:saturation=1.1",
        "faded" => "eq=contrast=0.8:brightness=0.05:saturation=0.8",
        "vintage" => "curves=preset=vintage,eq=saturation=0.9",
        "dreamy" => "eq=brightness=0.05:saturation=1.2,gblur=sigma=0.8",
        "bw" => "hue=s=0",
        "noir" => "hue=s=0,eq=contrast=1.4",
        "sepia" => "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131",
        _ => return None,
    })
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Fit {
    Fill,
    Fit,
}

struct Canvas {
    width: u32,
    height: u32,
    fps: f64,
    fit: Fit,
}

/// Bir klibin video zinciri: kırp → hız → tuvale yerleştir → görünüm → solma.
fn clip_video_chain(i: usize, clip: &ExportClip, c: &Canvas) -> String {
    let start = clip.source_in.max(0.0);
    let end = clip.source_out.max(start);
    let speed = clip.speed();
    let dur = (end - start) / speed;
    let (w, h, fps) = (c.width, c.height, c.fps);

    let place = match c.fit {
        Fit::Fill => format!("scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"),
        Fit::Fit => format!("scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black"),
    };

    let mut chain = format!(
        "[{i}:v:0]trim=start={start:.6}:end={end:.6},setpts=(PTS-STARTPTS)/{speed:.6},{place},setsar=1,fps={fps:.6}"
    );
    if let Some(look) = look_filter(&clip.filter) {
        chain.push(',');
        chain.push_str(look);
    }
    let b = clip.brightness.clamp(-0.5, 0.5);
    let ct = clip.contrast.clamp(0.5, 1.5);
    let sat = clip.saturation.clamp(0.0, 2.0);
    if b.abs() > 1e-4 || (ct - 1.0).abs() > 1e-4 || (sat - 1.0).abs() > 1e-4 {
        chain.push_str(&format!(",eq=brightness={:.4}:contrast={ct:.4}:saturation={sat:.4}", b * 0.5));
    }
    let fi = clip.fade_in.clamp(0.0, dur);
    let fo = clip.fade_out.clamp(0.0, dur);
    if fi > 0.0 {
        chain.push_str(&format!(",fade=t=in:st=0:d={fi:.4}"));
    }
    if fo > 0.0 {
        chain.push_str(&format!(",fade=t=out:st={:.4}:d={fo:.4}", (dur - fo).max(0.0)));
    }
    chain.push_str(&format!(",format=yuv420p[v{i}];"));
    chain
}

/// Bir klibin ses zinciri. Ses akışı yoksa veya ses kapalıysa `anullsrc` ile sessizlik üretilir.
fn clip_audio_chain(i: usize, clip: &ExportClip, has_audio: bool) -> String {
    let start = clip.source_in.max(0.0);
    let end = clip.source_out.max(start);
    let speed = clip.speed();
    let dur = (end - start) / speed;
    let volume = clip.volume.clamp(0.0, 4.0);
    const FMT: &str = "aformat=sample_fmts=fltp:channel_layouts=stereo";

    if !has_audio || volume <= 0.0 {
        return format!(
            "anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration={dur:.6},asetpts=PTS-STARTPTS,{FMT}[a{i}];"
        );
    }
    let tempo = atempo_chain(speed);
    let vol = if (volume - 1.0).abs() < 1e-6 { String::new() } else { format!(",volume={volume:.4}") };
    let mut fades = String::new();
    let fi = clip.fade_in.clamp(0.0, dur);
    let fo = clip.fade_out.clamp(0.0, dur);
    if fi > 0.0 {
        fades.push_str(&format!(",afade=t=in:st=0:d={fi:.4}"));
    }
    if fo > 0.0 {
        fades.push_str(&format!(",afade=t=out:st={:.4}:d={fo:.4}", (dur - fo).max(0.0)));
    }
    format!(
        "[{i}:a:0]atrim=start={start:.6}:end={end:.6},asetpts=PTS-STARTPTS,aresample=48000,{FMT}{tempo}{vol}{fades}[a{i}];"
    )
}

/// Tüm FFmpeg `filter_complex` grafiğini üretir. Giriş sırası:
/// [klipler] [metin PNG'leri] [A2 ses öğeleri]. Çıkış etiketleri: `[vout]` ve `[aout]`.
fn build_filter_graph(
    clips: &[ExportClip],
    has_audio: &HashMap<String, bool>,
    texts: &[ExportText],
    audios: &[ExportAudio],
    canvas: &Canvas,
) -> String {
    let mut graph = String::new();
    let mut concat_inputs = String::new();

    for (i, clip) in clips.iter().enumerate() {
        graph.push_str(&clip_video_chain(i, clip, canvas));
        graph.push_str(&clip_audio_chain(i, clip, *has_audio.get(&clip.file_path).unwrap_or(&false)));
        concat_inputs.push_str(&format!("[v{i}][a{i}]"));
    }
    graph.push_str(&format!("{concat_inputs}concat=n={}:v=1:a=1[cv][ca]", clips.len()));

    // Metin katmanları: sırayla üst üste bindir.
    let mut vlabel = "cv".to_string();
    for (j, t) in texts.iter().enumerate() {
        let input = clips.len() + j;
        let out = format!("ov{j}");
        graph.push_str(&format!(
            ";[{vlabel}][{input}:v]overlay=0:0:enable='between(t,{:.4},{:.4})'[{out}]",
            t.start.max(0.0),
            t.end.max(t.start)
        ));
        vlabel = out;
    }
    graph.push_str(&format!(";[{vlabel}]format=yuv420p[vout]"));

    // A2 ses izi: gecikmeyle yerleştir ve ana sesle karıştır.
    let first_audio = clips.len() + texts.len();
    let mut mix_inputs = "[ca]".to_string();
    let mut n = 1;
    for (k, a) in audios.iter().enumerate() {
        let vol = a.volume.clamp(0.0, 4.0);
        if vol <= 0.0 || a.duration <= 0.0 {
            continue;
        }
        let ms = (a.start.max(0.0) * 1000.0).round() as u64;
        graph.push_str(&format!(
            ";[{}:a:0]atrim=start={:.6}:duration={:.6},asetpts=PTS-STARTPTS,aresample=48000,\
             aformat=sample_fmts=fltp:channel_layouts=stereo,volume={vol:.4},adelay=delays={ms}:all=1[s{k}]",
            first_audio + k,
            a.source_in.max(0.0),
            a.duration
        ));
        mix_inputs.push_str(&format!("[s{k}]"));
        n += 1;
    }
    if n > 1 {
        graph.push_str(&format!(";{mix_inputs}amix=inputs={n}:duration=first:normalize=0:dropout_transition=0[aout]"));
    } else {
        graph.push_str(";[ca]anull[aout]");
    }
    graph
}

/// `-progress pipe:1` çıktısındaki `out_time_us=` / `out_time_ms=` satırından saniye okur.
fn parse_progress_line(line: &str) -> Option<f64> {
    let line = line.trim();
    let value = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms="))?;
    value.parse::<f64>().ok().map(|us| us / 1_000_000.0)
}

/// Export sırasında oluşturulan geçici dosyaları siler.
struct TempFiles(Vec<PathBuf>);
impl Drop for TempFiles {
    fn drop(&mut self) {
        for p in &self.0 {
            let _ = std::fs::remove_file(p);
        }
    }
}

#[tauri::command]
async fn export_timeline(
    app: tauri::AppHandle,
    state: State<'_, ExportState>,
    cancelled: State<'_, ExportCancelled>,
    request: ExportRequest,
) -> Result<String, String> {
    let ExportRequest { clips, texts, audios, width, height, fit, output_path } = request;
    let clips: Vec<ExportClip> = clips.into_iter().filter(|c| c.source_out - c.source_in > 0.001).collect();
    if clips.is_empty() {
        return Err("Zaman çizelgesinde dışa aktarılacak klip yok.".into());
    }
    if state.0.lock().map_err(|e| e.to_string())?.is_some() {
        return Err("Zaten devam eden bir render işlemi var.".into());
    }

    // Her benzersiz dosyayı bir kez incele (ses akışı var mı, boyut vb.).
    let mut metas: HashMap<String, MediaMetadata> = HashMap::new();
    for clip in &clips {
        if !metas.contains_key(&clip.file_path) {
            let meta = probe(&app, &clip.file_path)
                .await
                .map_err(|e| format!("{} okunamadı: {}", clip.file_path, e))?;
            metas.insert(clip.file_path.clone(), meta);
        }
    }
    let has_audio: HashMap<String, bool> = metas.iter().map(|(k, m)| (k.clone(), m.has_audio)).collect();

    let first = &metas[&clips[0].file_path];
    let canvas = Canvas {
        width: even(if width > 0 { width } else { first.width }),
        height: even(if height > 0 { height } else { first.height }),
        fps: if first.fps > 0.0 { first.fps } else { 30.0 },
        fit: if fit == "fit" { Fit::Fit } else { Fit::Fill },
    };
    let total: f64 = clips.iter().map(|c| c.timeline_duration()).sum();

    // Metin PNG'lerini geçici dosyalara yaz.
    let mut temps = TempFiles(Vec::new());
    let engine = base64::engine::general_purpose::STANDARD;
    let stamp = std::process::id();
    for (j, t) in texts.iter().enumerate() {
        let bytes = engine.decode(t.png_base64.as_bytes()).map_err(|e| format!("Metin görseli çözülemedi: {e}"))?;
        let path = std::env::temp_dir().join(format!("opencut-{stamp}-text-{j}.png"));
        std::fs::write(&path, bytes).map_err(|e| format!("Geçici dosya yazılamadı: {e}"))?;
        temps.0.push(path);
    }
    let audios: Vec<ExportAudio> = audios.into_iter().filter(|a| a.start < total && a.duration > 0.0).collect();

    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"].map(String::from).to_vec();
    for clip in &clips {
        args.extend(["-i".into(), clip.file_path.clone()]);
    }
    for p in &temps.0 {
        args.extend([
            "-loop".into(),
            "1".into(),
            "-framerate".into(),
            format!("{:.6}", canvas.fps),
            "-t".into(),
            format!("{:.4}", total + 0.5),
            "-i".into(),
            p.to_string_lossy().into_owned(),
        ]);
    }
    for a in &audios {
        args.extend(["-i".into(), a.file_path.clone()]);
    }
    args.extend([
        "-filter_complex".into(),
        build_filter_graph(&clips, &has_audio, &texts, &audios, &canvas),
        "-map".into(),
        "[vout]".into(),
        "-map".into(),
        "[aout]".into(),
        "-t".into(),
        format!("{total:.4}"),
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
                for line in String::from_utf8_lossy(&bytes).lines() {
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
                if stderr_log.len() > 16_000 {
                    let cut = stderr_log.len() - 8_000;
                    let cut = (cut..stderr_log.len()).find(|i| stderr_log.is_char_boundary(*i)).unwrap_or(stderr_log.len());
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
    drop(temps);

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

    fn clip(path: &str, a: f64, b: f64) -> ExportClip {
        serde_json::from_value(serde_json::json!({ "file_path": path, "source_in": a, "source_out": b })).unwrap()
    }
    fn canvas() -> Canvas {
        Canvas { width: 1080, height: 1920, fps: 30.0, fit: Fit::Fill }
    }

    #[test]
    fn silent_clip_uses_anullsrc() {
        let clips = vec![clip("a.mp4", 0.0, 2.0), clip("b.mp4", 1.0, 4.0)];
        let ha = HashMap::from([("a.mp4".to_string(), true), ("b.mp4".to_string(), false)]);
        let g = build_filter_graph(&clips, &ha, &[], &[], &canvas());
        assert!(g.contains("[0:a:0]atrim"));
        assert!(!g.contains("[1:a:0]"));
        assert!(g.contains("anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=3.000000"));
        assert!(g.contains("[v0][a0][v1][a1]concat=n=2:v=1:a=1[cv][ca]"));
        assert!(g.ends_with("[ca]anull[aout]"));
    }

    #[test]
    fn fill_crops_and_fit_pads() {
        let c = clip("a.mp4", 0.0, 1.0);
        assert!(clip_video_chain(0, &c, &canvas()).contains("force_original_aspect_ratio=increase,crop=1080:1920"));
        let fit = Canvas { fit: Fit::Fit, ..canvas() };
        assert!(clip_video_chain(0, &c, &fit).contains("pad=1080:1920"));
    }

    #[test]
    fn speed_volume_look_and_fades() {
        let mut c = clip("a.mp4", 0.0, 4.0);
        c.speed = 2.0;
        c.volume = 0.5;
        c.filter = "bw".into();
        c.saturation = 1.2;
        c.fade_in = 0.5;
        c.fade_out = 1.0;
        let v = clip_video_chain(0, &c, &canvas());
        assert!(v.contains("setpts=(PTS-STARTPTS)/2.000000"));
        assert!(v.contains(",hue=s=0,eq=brightness=0.0000:contrast=1.0000:saturation=1.2000"));
        assert!(v.contains("fade=t=in:st=0:d=0.5000"));
        assert!(v.contains("fade=t=out:st=1.0000:d=1.0000")); // 4 sn / 2× = 2 sn
        let a = clip_audio_chain(0, &c, true);
        assert!(a.contains("atempo=2.000000,volume=0.5000,afade=t=in"));
    }

    #[test]
    fn unknown_look_is_ignored() {
        let mut c = clip("a.mp4", 0.0, 1.0);
        c.filter = "INJECTED;[x]".into();
        let v = clip_video_chain(0, &c, &canvas());
        assert!(!v.contains("INJECTED"));
        assert!(v.contains("fps=30.000000,format=yuv420p"));
    }

    #[test]
    fn texts_and_audio_lane() {
        let clips = vec![clip("a.mp4", 0.0, 5.0)];
        let ha = HashMap::from([("a.mp4".to_string(), true)]);
        let texts = vec![ExportText { png_base64: String::new(), start: 1.0, end: 2.5 }];
        let audios = vec![ExportAudio { file_path: "w.wav".into(), start: 1.25, source_in: 0.0, duration: 0.8, volume: 0.7 }];
        let g = build_filter_graph(&clips, &ha, &texts, &audios, &canvas());
        assert!(g.contains("[cv][1:v]overlay=0:0:enable='between(t,1.0000,2.5000)'[ov0]"));
        assert!(g.contains("[ov0]format=yuv420p[vout]"));
        assert!(g.contains("[2:a:0]atrim=start=0.000000:duration=0.800000"));
        assert!(g.contains("adelay=delays=1250:all=1[s0]"));
        assert!(g.contains("[ca][s0]amix=inputs=2:duration=first:normalize=0"));
    }

    #[test]
    fn atempo_chains_slow_speeds() {
        assert_eq!(atempo_chain(1.0), "");
        assert_eq!(atempo_chain(0.25), ",atempo=0.5,atempo=0.500000");
    }

    #[test]
    fn parses_progress() {
        assert_eq!(parse_progress_line("out_time_us=2500000"), Some(2.5));
        assert_eq!(parse_progress_line("out_time_ms=1000000"), Some(1.0));
        assert_eq!(parse_progress_line("out_time_us=N/A"), None);
    }

    #[test]
    fn even_dims() {
        assert_eq!(even(1081), 1080);
        assert_eq!(even(1), 2);
    }
}

