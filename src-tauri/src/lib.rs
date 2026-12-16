mod analysis;
mod media_server;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};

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
    /// Hareket: "none" | "zoomIn" | "zoomOut" | "panLeft" | "panRight" (Ken Burns).
    #[serde(default = "none_str")]
    pub motion: String,
    #[serde(default)]
    pub motion_amount: f64,
    /// Kesme geçişi: "none" | "black" | "flash" | "zoom". Giriş = önceki kesmeden, çıkış = sonraki kesmeye.
    #[serde(default = "none_str")]
    pub trans_in: String,
    #[serde(default)]
    pub trans_in_dur: f64,
    #[serde(default = "none_str")]
    pub trans_out: String,
    #[serde(default)]
    pub trans_out_dur: f64,
    /// Renk sıcaklığı -1 (soğuk) … +1 (sıcak).
    #[serde(default)]
    pub temperature: f64,
    /// Vinyet 0 … 1.
    #[serde(default)]
    pub vignette: f64,
}

impl ExportClip {
    fn speed(&self) -> f64 {
        if self.speed.is_finite() && self.speed > 0.0 {
            self.speed.clamp(0.05, 100.0)
        } else {
            1.0
        }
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
#[derive(Deserialize, Debug, Clone, Default)]
pub struct ExportAudio {
    pub file_path: String,
    pub start: f64,
    pub source_in: f64,
    pub duration: f64,
    #[serde(default = "one")]
    pub volume: f64,
    /// Ana ses (konuşma) varken otomatik kısılsın mı (ducking)?
    #[serde(default)]
    pub duck: bool,
    /// Detaylı ses ayarları (hepsi isteğe bağlı; varsayılan = etkisiz).
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
    #[serde(default)]
    pub pan: f64,
    #[serde(default)]
    pub eq_low: f64,
    #[serde(default)]
    pub eq_mid: f64,
    #[serde(default)]
    pub eq_high: f64,
    #[serde(default)]
    pub denoise: f64,
    #[serde(default)]
    pub pitch: f64,
    #[serde(default)]
    pub compress: bool,
    #[serde(default)]
    pub voice_fx: String,
}

/// Ses öğesi efekt zinciri (`,filtre,filtre…` biçiminde; boşsa etkisiz).
/// Sıra: gürültü azaltma → EQ → ses efekti → perde → kompresör → pan → solmalar.
fn audio_fx_chain(a: &ExportAudio) -> String {
    let mut f = String::new();
    let d = a.denoise.clamp(0.0, 1.0);
    if d > 0.01 {
        f.push_str(&format!(",afftdn=nr={:.1}:nf=-40", 6.0 + d * 24.0));
    }
    let eq = |g: f64| g.clamp(-12.0, 12.0);
    if eq(a.eq_low).abs() > 0.05 {
        f.push_str(&format!(",bass=g={:.2}:f=120", eq(a.eq_low)));
    }
    if eq(a.eq_mid).abs() > 0.05 {
        f.push_str(&format!(",equalizer=f=1200:t=q:w=1:g={:.2}", eq(a.eq_mid)));
    }
    if eq(a.eq_high).abs() > 0.05 {
        f.push_str(&format!(",treble=g={:.2}:f=8000", eq(a.eq_high)));
    }
    let mut semis = a.pitch.clamp(-12.0, 12.0);
    match a.voice_fx.as_str() {
        "radio" => {
            f.push_str(",highpass=f=300,lowpass=f=4000,acompressor=threshold=0.08:ratio=4:makeup=2")
        }
        "phone" => f.push_str(",highpass=f=500,lowpass=f=3000,volume=1.6"),
        "megaphone" => f.push_str(
            ",highpass=f=600,lowpass=f=3200,acrusher=bits=8:mode=log:aa=1:mix=0.35,volume=1.5",
        ),
        "echo" => f.push_str(",aecho=0.8:0.7:260:0.35"),
        "hall" => f.push_str(",aecho=0.8:0.8:60|130|210:0.35|0.25|0.15"),
        "deep" => semis -= 4.0,
        "chipmunk" => semis += 6.0,
        _ => {}
    }
    let semis = semis.clamp(-12.0, 12.0);
    if semis.abs() > 0.01 {
        // Perde kaydırma, süre değişmeden: örnekleme hızını kaydır, atempo ile hızı geri al.
        let k = 2f64.powf(semis / 12.0);
        f.push_str(&format!(
            ",asetrate={:.1},aresample=48000,atempo={:.6}",
            48000.0 * k,
            1.0 / k
        ));
    }
    if a.compress {
        f.push_str(",acompressor=threshold=0.1:ratio=3:attack=10:release=200:makeup=2");
    }
    let pan = a.pan.clamp(-1.0, 1.0);
    if pan.abs() > 0.01 {
        let (l, r) = ((1.0 - pan).min(1.0), (1.0 + pan).min(1.0));
        f.push_str(&format!(",pan=stereo|c0={l:.3}*c0|c1={r:.3}*c1"));
    }
    let dur = a.duration.max(0.0);
    let fi = a.fade_in.clamp(0.0, dur);
    let fo = a.fade_out.clamp(0.0, dur);
    if fi > 0.01 {
        f.push_str(&format!(",afade=t=in:st=0:d={fi:.4}"));
    }
    if fo > 0.01 {
        f.push_str(&format!(
            ",afade=t=out:st={:.4}:d={fo:.4}",
            (dur - fo).max(0.0)
        ));
    }
    f
}

fn half() -> f64 {
    0.5
}

/// V2 video katmanı (video üstüne video). Konum/boyut tuvale oranla verilir.
#[derive(Deserialize, Debug, Clone)]
pub struct ExportOverlay {
    pub file_path: String,
    pub start: f64,
    pub source_in: f64,
    pub duration: f64,
    /// Katman merkezinin tuvaldeki konumu (0–1).
    #[serde(default = "half")]
    pub x: f64,
    #[serde(default = "half")]
    pub y: f64,
    /// Katman genişliği / tuval genişliği.
    #[serde(default = "half")]
    pub scale: f64,
    #[serde(default = "one")]
    pub opacity: f64,
    #[serde(default = "one")]
    pub volume: f64,
}

/// Katman dosyasından FFprobe ile okunan bilgiler.
#[derive(Debug, Clone, Copy)]
struct OverlayInfo {
    aspect: f64,
    has_audio: bool,
}

#[derive(Deserialize, Debug, Clone)]
pub struct ExportRequest {
    pub clips: Vec<ExportClip>,
    #[serde(default)]
    pub texts: Vec<ExportText>,
    #[serde(default)]
    pub overlays: Vec<ExportOverlay>,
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
    /// Sosyal medya ses seviyesine (-14 LUFS) normalize et.
    #[serde(default)]
    pub normalize_audio: bool,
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
        if d > 0.0 && n > 0.0 {
            Some(n / d)
        } else {
            None
        }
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
        Fit::Fit => format!(
            "scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black"
        ),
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
        chain.push_str(&format!(
            ",eq=brightness={:.4}:contrast={ct:.4}:saturation={sat:.4}",
            b * 0.5
        ));
    }
    // Renk sıcaklığı: önizlemedeki "multiply" katmanıyla birebir aynı kanal çarpanları.
    let (rr, gg, bb) = temperature_gains(clip.temperature);
    if (rr - 1.0).abs() > 1e-4 || (gg - 1.0).abs() > 1e-4 || (bb - 1.0).abs() > 1e-4 {
        chain.push_str(&format!(
            ",colorchannelmixer=rr={rr:.4}:gg={gg:.4}:bb={bb:.4}"
        ));
    }
    if let Some(zp) = motion_zoompan(clip, dur, c) {
        chain.push(',');
        chain.push_str(&zp);
    }
    // Vinyet kadraja sabittir (zoom ile büyümez), önizlemedeki gibi.
    let vig = clip.vignette.clamp(0.0, 1.0);
    if vig > 1e-3 {
        chain.push_str(&format!(",vignette=angle={:.4}", 0.2 + vig * 0.9));
    }
    let fi = clip.fade_in.clamp(0.0, dur);
    let fo = clip.fade_out.clamp(0.0, dur);
    if fi > 0.0 {
        chain.push_str(&format!(",fade=t=in:st=0:d={fi:.4}"));
    }
    if fo > 0.0 {
        chain.push_str(&format!(
            ",fade=t=out:st={:.4}:d={fo:.4}",
            (dur - fo).max(0.0)
        ));
    }
    // Kesme geçişleri: siyaha / beyaza (flaş) yarım geçiş, her iki klipte simetrik.
    let half_in = clip.trans_in_dur.clamp(0.0, dur / 2.0);
    let half_out = clip.trans_out_dur.clamp(0.0, dur / 2.0);
    for (kind, half, dir) in [
        (&clip.trans_in, half_in, "in"),
        (&clip.trans_out, half_out, "out"),
    ] {
        let color = match kind.as_str() {
            "black" => "black",
            "flash" => "white",
            _ => continue,
        };
        if half <= 0.0 {
            continue;
        }
        let st = if dir == "in" { 0.0 } else { dur - half };
        chain.push_str(&format!(
            ",fade=t={dir}:st={st:.4}:d={half:.4}:color={color}"
        ));
    }
    chain.push_str(&format!(",format=yuv420p[v{i}];"));
    chain
}

/// Sıcaklık → (R, G, B) kanal çarpanları. Sıcak: mavi azalır; soğuk: kırmızı azalır.
/// `src/lib/visual.ts → temperatureGains` ile aynı formül.
fn temperature_gains(t: f64) -> (f64, f64, f64) {
    let t = t.clamp(-1.0, 1.0);
    if t >= 0.0 {
        (1.0, 1.0 - 0.06 * t, 1.0 - 0.3 * t)
    } else {
        (1.0 + 0.3 * t, 1.0 + 0.06 * t, 1.0)
    }
}

/// Zoom geçişinin tepe büyütmesi (kesme anında).
const ZOOM_PUNCH: f64 = 0.35;

/// Hareket (Ken Burns) + zoom geçişi için `zoompan`. Önizlemedeki `motionAt` ile aynı eğriler:
///  z = hareket_zoom(t) × (1 + 0.35·k²), k = kesmeye yakınlık (0→1).
/// Titremeyi azaltmak için giriş önce 2× ölçeklenir.
fn motion_zoompan(clip: &ExportClip, dur: f64, c: &Canvas) -> Option<String> {
    let a = clip.motion_amount.clamp(0.0, 0.5);
    let d = dur.max(1e-3);
    let (zm, p) = match clip.motion.as_str() {
        "zoomIn" if a > 0.0 => (format!("(1+{a:.4}*T/{d:.6})"), "0.5".to_string()),
        "zoomOut" if a > 0.0 => (format!("(1+{a:.4}*(1-T/{d:.6}))"), "0.5".to_string()),
        "panLeft" if a > 0.0 => (format!("{:.4}", 1.0 + a), format!("(1-T/{d:.6})")),
        "panRight" if a > 0.0 => (format!("{:.4}", 1.0 + a), format!("(T/{d:.6})")),
        _ => ("1".to_string(), "0.5".to_string()),
    };
    let mut z = zm.clone();
    let hi = clip.trans_in_dur.clamp(0.0, d / 2.0);
    let ho = clip.trans_out_dur.clamp(0.0, d / 2.0);
    if clip.trans_in == "zoom" && hi > 0.0 {
        z.push_str(&format!("*(1+{ZOOM_PUNCH}*pow(max(0,1-T/{hi:.6}),2))"));
    }
    if clip.trans_out == "zoom" && ho > 0.0 {
        z.push_str(&format!(
            "*(1+{ZOOM_PUNCH}*pow(max(0,(T-{:.6})/{ho:.6}),2))",
            d - ho
        ));
    }
    if z == "1" {
        return None;
    }
    let (w, h, fps) = (c.width, c.height, c.fps);
    let t = format!("(on/{fps:.6})");
    let z = z.replace('T', &t);
    let p = p.replace('T', &t);
    Some(format!(
        "scale={}:{}:flags=bicubic,zoompan=z='{z}':x='(iw-iw/zoom)*{p}':y='(ih-ih/zoom)/2':d=1:s={w}x{h}:fps={fps:.6}",
        w * 2,
        h * 2
    ))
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
    let vol = if (volume - 1.0).abs() < 1e-6 {
        String::new()
    } else {
        format!(",volume={volume:.4}")
    };
    let mut fades = String::new();
    let fi = clip.fade_in.clamp(0.0, dur);
    let fo = clip.fade_out.clamp(0.0, dur);
    if fi > 0.0 {
        fades.push_str(&format!(",afade=t=in:st=0:d={fi:.4}"));
    }
    if fo > 0.0 {
        fades.push_str(&format!(
            ",afade=t=out:st={:.4}:d={fo:.4}",
            (dur - fo).max(0.0)
        ));
    }
    format!(
        "[{i}:a:0]atrim=start={start:.6}:end={end:.6},asetpts=PTS-STARTPTS,aresample=48000,{FMT}{tempo}{vol}{fades}[a{i}];"
    )
}

/// Bir katmanın piksel kutusu: (genişlik, yükseklik, sol, üst). Önizlemedeki `overlayBox` ile aynı hesap.
fn overlay_rect(o: &ExportOverlay, aspect: f64, c: &Canvas) -> (u32, u32, i64, i64) {
    let aspect = if aspect.is_finite() && aspect > 0.0 {
        aspect
    } else {
        16.0 / 9.0
    };
    let w = even((o.scale.clamp(0.02, 2.0) * c.width as f64).round() as u32);
    let h = even((w as f64 / aspect).round() as u32);
    let left = (o.x * c.width as f64 - w as f64 / 2.0).round() as i64;
    let top = (o.y * c.height as f64 - h as f64 / 2.0).round() as i64;
    (w, h, left, top)
}

/// Gecikmeli ses girişi (A2 öğeleri ve katman sesleri için ortak).
fn delayed_audio(
    input: usize,
    source_in: f64,
    duration: f64,
    start: f64,
    volume: f64,
    fx: &str,
    label: &str,
) -> String {
    let ms = (start.max(0.0) * 1000.0).round() as u64;
    format!(
        ";[{input}:a:0]atrim=start={:.6}:duration={:.6},asetpts=PTS-STARTPTS,aresample=48000,\
         aformat=sample_fmts=fltp:channel_layouts=stereo{fx},volume={volume:.4},adelay=delays={ms}:all=1[{label}]",
        source_in.max(0.0),
        duration
    )
}

/// Tüm FFmpeg `filter_complex` grafiğini üretir. Giriş sırası:
/// [klipler] [metin PNG'leri] [video katmanları] [A2 ses öğeleri]. Çıkış etiketleri: `[vout]` ve `[aout]`.
/// Görüntü katman sırası (alttan üste): ana iz → video katmanları → metinler.
fn build_filter_graph(
    clips: &[ExportClip],
    has_audio: &HashMap<String, bool>,
    texts: &[ExportText],
    overlays: &[(ExportOverlay, OverlayInfo)],
    audios: &[ExportAudio],
    canvas: &Canvas,
    normalize_audio: bool,
) -> String {
    let mut graph = String::new();
    let mut concat_inputs = String::new();

    for (i, clip) in clips.iter().enumerate() {
        graph.push_str(&clip_video_chain(i, clip, canvas));
        graph.push_str(&clip_audio_chain(
            i,
            clip,
            *has_audio.get(&clip.file_path).unwrap_or(&false),
        ));
        concat_inputs.push_str(&format!("[v{i}][a{i}]"));
    }
    graph.push_str(&format!(
        "{concat_inputs}concat=n={}:v=1:a=1[cv][ca]",
        clips.len()
    ));

    let mut vlabel = "cv".to_string();

    // Video katmanları: zamanda kaydırılmış (setpts), ölçeklenmiş, isteğe bağlı yarı saydam.
    let first_overlay = clips.len() + texts.len();
    for (k, (o, info)) in overlays.iter().enumerate() {
        let (w, h, left, top) = overlay_rect(o, info.aspect, canvas);
        let start = o.start.max(0.0);
        let end = start + o.duration.max(0.0);
        let alpha = if o.opacity < 0.999 {
            format!(",colorchannelmixer=aa={:.4}", o.opacity.clamp(0.0, 1.0))
        } else {
            String::new()
        };
        graph.push_str(&format!(
            ";[{input}:v:0]trim=start={:.6}:duration={:.6},setpts=PTS-STARTPTS+{start:.6}/TB,\
             scale={w}:{h},setsar=1,format=yuva420p{alpha}[ol{k}]\
             ;[{vlabel}][ol{k}]overlay=x={left}:y={top}:eof_action=pass:enable='between(t,{start:.4},{end:.4})'[vl{k}]",
            o.source_in.max(0.0),
            o.duration.max(0.0),
            input = first_overlay + k,
        ));
        vlabel = format!("vl{k}");
    }

    // Metin katmanları: sırayla üst üste bindir.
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

    // Katman sesleri ve A2 ses izi: gecikmeyle yerleştir ve ana sesle karıştır.
    // Kısılacak (duck) öğeler ayrı toplanır ve ana sesle yan zincir sıkıştırmaya girer.
    let ducking = audios
        .iter()
        .any(|a| a.duck && a.volume > 0.0 && a.duration > 0.0);
    let mut mix_inputs = if ducking {
        graph.push_str(";[ca]asplit=2[camix][casc]");
        "[camix]".to_string()
    } else {
        "[ca]".to_string()
    };
    let mut duck_inputs = String::new();
    let mut duck_n = 0;
    let mut n = 1;
    for (k, (o, info)) in overlays.iter().enumerate() {
        let vol = o.volume.clamp(0.0, 4.0);
        if !info.has_audio || vol <= 0.0 || o.duration <= 0.0 {
            continue;
        }
        graph.push_str(&delayed_audio(
            first_overlay + k,
            o.source_in,
            o.duration,
            o.start,
            vol,
            "",
            &format!("oa{k}"),
        ));
        mix_inputs.push_str(&format!("[oa{k}]"));
        n += 1;
    }
    let first_audio = first_overlay + overlays.len();
    for (k, a) in audios.iter().enumerate() {
        let vol = a.volume.clamp(0.0, 4.0);
        if vol <= 0.0 || a.duration <= 0.0 {
            continue;
        }
        let fx = audio_fx_chain(a);
        graph.push_str(&delayed_audio(
            first_audio + k,
            a.source_in,
            a.duration,
            a.start,
            vol,
            &fx,
            &format!("s{k}"),
        ));
        if a.duck {
            duck_inputs.push_str(&format!("[s{k}]"));
            duck_n += 1;
        } else {
            mix_inputs.push_str(&format!("[s{k}]"));
            n += 1;
        }
    }
    if duck_n > 0 {
        let src = if duck_n > 1 {
            graph.push_str(&format!(
                ";{duck_inputs}amix=inputs={duck_n}:duration=longest:normalize=0[duckmix]"
            ));
            "[duckmix]".to_string()
        } else {
            duck_inputs.clone()
        };
        graph.push_str(&format!(
            ";{src}[casc]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=400:makeup=1[ducked]"
        ));
        mix_inputs.push_str("[ducked]");
        n += 1;
    }
    let mixed = if normalize_audio { "amixed" } else { "aout" };
    if n > 1 {
        graph.push_str(&format!(
            ";{mix_inputs}amix=inputs={n}:duration=first:normalize=0:dropout_transition=0[{mixed}]"
        ));
    } else {
        graph.push_str(&format!(";{mix_inputs}anull[{mixed}]"));
    }
    if normalize_audio {
        // Instagram/TikTok/YouTube'un hedeflediği seviye: -14 LUFS, tepe -1.5 dBTP.
        graph.push_str(";[amixed]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]");
    }
    graph
}

/// `-progress pipe:1` çıktısındaki `out_time_us=` / `out_time_ms=` satırından saniye okur.
fn parse_progress_line(line: &str) -> Option<f64> {
    let line = line.trim();
    let value = line
        .strip_prefix("out_time_us=")
        .or_else(|| line.strip_prefix("out_time_ms="))?;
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
    let ExportRequest {
        clips,
        texts,
        overlays,
        audios,
        width,
        height,
        fit,
        normalize_audio,
        output_path,
    } = request;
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
    let has_audio: HashMap<String, bool> = metas
        .iter()
        .map(|(k, m)| (k.clone(), m.has_audio))
        .collect();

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
        let bytes = engine
            .decode(t.png_base64.as_bytes())
            .map_err(|e| format!("Metin görseli çözülemedi: {e}"))?;
        let path = std::env::temp_dir().join(format!("opencut-{stamp}-text-{j}.png"));
        std::fs::write(&path, bytes).map_err(|e| format!("Geçici dosya yazılamadı: {e}"))?;
        temps.0.push(path);
    }
    let audios: Vec<ExportAudio> = audios
        .into_iter()
        .filter(|a| a.start < total && a.duration > 0.0)
        .collect();

    // Video katmanları: en-boy oranı ve ses akışı için her dosyayı incele.
    let mut overlay_items: Vec<(ExportOverlay, OverlayInfo)> = Vec::new();
    for o in overlays
        .into_iter()
        .filter(|o| o.start < total && o.duration > 0.001)
    {
        let meta = match metas.get(&o.file_path) {
            Some(m) => m.clone(),
            None => {
                let m = probe(&app, &o.file_path)
                    .await
                    .map_err(|e| format!("{} okunamadı: {}", o.file_path, e))?;
                metas.insert(o.file_path.clone(), m.clone());
                m
            }
        };
        if !meta.has_video {
            continue;
        }
        let aspect = if meta.height > 0 {
            meta.width as f64 / meta.height as f64
        } else {
            16.0 / 9.0
        };
        overlay_items.push((
            o,
            OverlayInfo {
                aspect,
                has_audio: meta.has_audio,
            },
        ));
    }

    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"]
        .map(String::from)
        .to_vec();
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
    for (o, _) in &overlay_items {
        args.extend(["-i".into(), o.file_path.clone()]);
    }
    for a in &audios {
        args.extend(["-i".into(), a.file_path.clone()]);
    }
    args.extend([
        "-filter_complex".into(),
        build_filter_graph(
            &clips,
            &has_audio,
            &texts,
            &overlay_items,
            &audios,
            &canvas,
            normalize_audio,
        ),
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
    let _ = app.emit(
        "export-progress",
        ExportProgress {
            progress: 0.0,
            out_time: 0.0,
        },
    );

    let mut stderr_log = String::new();
    let mut exit_code: Option<i32> = None;
    let mut spawn_error: Option<String> = None;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                for line in String::from_utf8_lossy(&bytes).lines() {
                    if let Some(t) = parse_progress_line(line) {
                        let progress = if total > 0.0 {
                            (t / total).clamp(0.0, 1.0)
                        } else {
                            0.0
                        };
                        let _ = app.emit(
                            "export-progress",
                            ExportProgress {
                                progress,
                                out_time: t,
                            },
                        );
                    } else if line.trim() == "progress=end" {
                        let _ = app.emit(
                            "export-progress",
                            ExportProgress {
                                progress: 1.0,
                                out_time: total,
                            },
                        );
                    }
                }
            }
            CommandEvent::Stderr(bytes) => {
                stderr_log.push_str(&String::from_utf8_lossy(&bytes));
                stderr_log.push('\n');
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
            format!(
                "FFmpeg beklenmedik şekilde sonlandı (çıkış kodu: {:?}).",
                exit_code
            )
        } else {
            log.to_string()
        });
    }
    Ok(output_path)
}

/// Bir dosyanın [start, end) aralığındaki sesini analiz eder: dalga formu, sessizlikler, ritim.
/// Ses akışı yoksa boş sonuç döner.
static PREVIEW_SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// Ses öğesinin efektli halinden kısa bir önizleme (WAV) üretir ve dosya yolunu döndürür.
/// `offset`: öğe başından saniye; en fazla `length` saniye işlenir.
#[tauri::command]
async fn preview_audio(
    app: tauri::AppHandle,
    audio: ExportAudio,
    offset: f64,
    length: f64,
) -> Result<String, String> {
    let offset = offset.clamp(0.0, audio.duration.max(0.0));
    let len = length.clamp(0.5, 30.0).min(audio.duration - offset);
    if len <= 0.05 {
        return Err("Önizlenecek ses yok".into());
    }
    // Solmalar öğeye göredir: önizleme penceresine kaydır.
    let mut a = audio.clone();
    a.source_in += offset;
    a.duration = len;
    a.fade_in = (audio.fade_in - offset).max(0.0);
    let fo_start = audio.duration - audio.fade_out;
    a.fade_out = if offset + len > fo_start {
        (offset + len - fo_start).min(len)
    } else {
        0.0
    };
    let fx = audio_fx_chain(&a);
    let n = PREVIEW_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % 4;
    let out = std::env::temp_dir().join(format!("opencut-preview-{}-{n}.wav", std::process::id()));
    let out_str = out.to_string_lossy().to_string();
    let output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("FFmpeg sidecar bulunamadı: {}", e))?
        .args([
            "-hide_banner".to_string(),
            "-nostdin".into(),
            "-v".into(),
            "error".into(),
            "-y".into(),
            "-ss".into(),
            format!("{:.6}", a.source_in.max(0.0)),
            "-t".into(),
            format!("{len:.6}"),
            "-i".into(),
            a.file_path.clone(),
            "-vn".into(),
            "-af".into(),
            format!(
                "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo{fx},volume={:.4}",
                a.volume.clamp(0.0, 4.0)
            ),
            out_str.clone(),
        ])
        .output()
        .await
        .map_err(|e| format!("FFmpeg çalıştırma hatası: {}", e))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(out_str)
}

#[tauri::command]
async fn analyze_audio(
    app: tauri::AppHandle,
    file_path: String,
    start: f64,
    end: f64,
    threshold_db: Option<f32>,
    min_silence: Option<f64>,
) -> Result<analysis::AudioAnalysis, String> {
    let start = start.max(0.0);
    let dur = (end - start).max(0.0);
    if dur <= 0.0 {
        return Err("Geçersiz aralık".into());
    }
    let output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("FFmpeg sidecar bulunamadı: {}", e))?
        .args([
            "-hide_banner".to_string(),
            "-nostdin".into(),
            "-v".into(),
            "error".into(),
            "-ss".into(),
            format!("{start:.6}"),
            "-t".into(),
            format!("{dur:.6}"),
            "-i".into(),
            file_path.clone(),
            "-vn".into(),
            "-ac".into(),
            "1".into(),
            "-ar".into(),
            analysis::SAMPLE_RATE.to_string(),
            "-f".into(),
            "f32le".into(),
            "pipe:1".into(),
        ])
        .output()
        .await
        .map_err(|e| format!("FFmpeg çalıştırma hatası: {}", e))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        if err.contains("does not contain any stream") || err.contains("matches no streams") {
            return Ok(analysis::analyze(&[], -45.0, 0.35));
        }
        return Err(err.trim().to_string());
    }
    let samples = analysis::bytes_to_samples(&output.stdout);
    Ok(analysis::analyze(
        &samples,
        threshold_db.unwrap_or(-45.0),
        min_silence.unwrap_or(0.35),
    ))
}

/// Altyazı (SRT/VTT) dosyası okur. Yalnızca metin altyazı uzantılarına izin verilir.
#[tauri::command]
fn read_subtitle(path: String) -> Result<String, String> {
    let lower = path.to_lowercase();
    if !(lower.ends_with(".srt") || lower.ends_with(".vtt")) {
        return Err("Yalnızca .srt veya .vtt dosyaları okunabilir".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("Dosya okunamadı: {e}"))?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

/// SRT altyazı dosyası yazar.
#[tauri::command]
fn write_subtitle(path: String, contents: String) -> Result<(), String> {
    if !path.to_lowercase().ends_with(".srt") {
        return Err("Yalnızca .srt dosyası yazılabilir".into());
    }
    std::fs::write(&path, contents).map_err(|e| format!("Dosya yazılamadı: {e}"))
}

#[tauri::command]
fn cancel_export(
    state: State<'_, ExportState>,
    cancelled: State<'_, ExportCancelled>,
) -> Result<(), String> {
    let child = state.0.lock().map_err(|e| e.to_string())?.take();
    match child {
        Some(child) => {
            *cancelled.0.lock().map_err(|e| e.to_string())? = true;
            child
                .kill()
                .map_err(|e| format!("Render durdurulamadı: {}", e))
        }
        None => Err("Devam eden bir render yok.".into()),
    }
}

/// Base URL of the loopback media server (see `media_server`).
#[tauri::command]
fn media_base() -> Option<String> {
    media_server::base_url()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(e) = media_server::start() {
        eprintln!("media server failed to start: {e}");
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(ExportState::default());
            app.manage(ExportCancelled::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            media_base,
            probe_media,
            export_timeline,
            cancel_export,
            analyze_audio,
            read_subtitle,
            write_subtitle,
            preview_audio
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(path: &str, a: f64, b: f64) -> ExportClip {
        serde_json::from_value(
            serde_json::json!({ "file_path": path, "source_in": a, "source_out": b }),
        )
        .unwrap()
    }
    fn canvas() -> Canvas {
        Canvas {
            width: 1080,
            height: 1920,
            fps: 30.0,
            fit: Fit::Fill,
        }
    }

    #[test]
    fn silent_clip_uses_anullsrc() {
        let clips = vec![clip("a.mp4", 0.0, 2.0), clip("b.mp4", 1.0, 4.0)];
        let ha = HashMap::from([("a.mp4".to_string(), true), ("b.mp4".to_string(), false)]);
        let g = build_filter_graph(&clips, &ha, &[], &[], &[], &canvas(), false);
        assert!(g.contains("[0:a:0]atrim"));
        assert!(!g.contains("[1:a:0]"));
        assert!(
            g.contains("anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=3.000000")
        );
        assert!(g.contains("[v0][a0][v1][a1]concat=n=2:v=1:a=1[cv][ca]"));
        assert!(g.ends_with("[ca]anull[aout]"), "{g}");
    }

    #[test]
    fn fill_crops_and_fit_pads() {
        let c = clip("a.mp4", 0.0, 1.0);
        assert!(
            clip_video_chain(0, &c, &canvas())
                .contains("force_original_aspect_ratio=increase,crop=1080:1920")
        );
        let fit = Canvas {
            fit: Fit::Fit,
            ..canvas()
        };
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
        let texts = vec![ExportText {
            png_base64: String::new(),
            start: 1.0,
            end: 2.5,
        }];
        let audios = vec![ExportAudio {
            file_path: "w.wav".into(),
            start: 1.25,
            source_in: 0.0,
            duration: 0.8,
            volume: 0.7,
            duck: false,
            ..Default::default()
        }];
        let g = build_filter_graph(&clips, &ha, &texts, &[], &audios, &canvas(), false);
        assert!(g.contains("[cv][1:v]overlay=0:0:enable='between(t,1.0000,2.5000)'[ov0]"));
        assert!(g.contains("[ov0]format=yuv420p[vout]"));
        assert!(g.contains("[2:a:0]atrim=start=0.000000:duration=0.800000"));
        assert!(g.contains("adelay=delays=1250:all=1[s0]"));
        assert!(g.contains("[ca][s0]amix=inputs=2:duration=first:normalize=0"));
    }

    #[test]
    fn video_overlay_layer() {
        let clips = vec![clip("a.mp4", 0.0, 6.0)];
        let ha = HashMap::from([("a.mp4".to_string(), true)]);
        let texts = vec![ExportText {
            png_base64: String::new(),
            start: 0.0,
            end: 1.0,
        }];
        let o: ExportOverlay = serde_json::from_value(serde_json::json!({
            "file_path": "b.mp4", "start": 2.0, "source_in": 1.0, "duration": 3.0,
            "x": 0.75, "y": 0.25, "scale": 0.5, "opacity": 0.8, "volume": 0.5
        }))
        .unwrap();
        let ov = vec![(
            o,
            OverlayInfo {
                aspect: 16.0 / 9.0,
                has_audio: true,
            },
        )];
        let audios = vec![ExportAudio {
            file_path: "w.wav".into(),
            start: 0.5,
            source_in: 0.0,
            duration: 0.5,
            volume: 1.0,
            duck: false,
            ..Default::default()
        }];
        let g = build_filter_graph(&clips, &ha, &texts, &ov, &audios, &canvas(), false);
        // Giriş sırası: klip(0), metin(1), katman(2), ses(3).
        // 1080×1920 tuvalde genişlik 540, yükseklik 540/(16/9)=304; merkez (810, 480).
        assert!(g.contains("[2:v:0]trim=start=1.000000:duration=3.000000,setpts=PTS-STARTPTS+2.000000/TB,scale=540:304"));
        assert!(g.contains("colorchannelmixer=aa=0.8000[ol0]"));
        assert!(g.contains(
            "[cv][ol0]overlay=x=540:y=328:eof_action=pass:enable='between(t,2.0000,5.0000)'[vl0]"
        ));
        // Metin katmanın üstünde kalır.
        assert!(g.contains("[vl0][1:v]overlay=0:0"));
        assert!(g.contains("[2:a:0]atrim=start=1.000000:duration=3.000000"));
        assert!(g.contains("volume=0.5000,adelay=delays=2000:all=1[oa0]"));
        assert!(g.contains("[3:a:0]atrim"));
        assert!(g.contains("[ca][oa0][s0]amix=inputs=3"));
    }

    #[test]
    fn motion_transitions_and_grade() {
        let mut c = clip("a.mp4", 0.0, 4.0);
        c.motion = "zoomIn".into();
        c.motion_amount = 0.2;
        c.trans_out = "zoom".into();
        c.trans_out_dur = 0.5;
        c.trans_in = "flash".into();
        c.trans_in_dur = 0.3;
        c.temperature = 1.0;
        c.vignette = 0.5;
        let v = clip_video_chain(0, &c, &canvas());
        assert!(
            v.contains(",colorchannelmixer=rr=1.0000:gg=0.9400:bb=0.7000"),
            "{v}"
        );
        assert!(v.contains(",vignette=angle=0.6500"), "{v}");
        assert!(v.contains("scale=2160:3840:flags=bicubic,zoompan=z='(1+0.2000*(on/30.000000)/4.000000)*(1+0.35*pow(max(0,((on/30.000000)-3.500000)/0.500000),2))'"), "{v}");
        assert!(
            v.contains(":x='(iw-iw/zoom)*0.5':y='(ih-ih/zoom)/2':d=1:s=1080x1920:fps=30.000000"),
            "{v}"
        );
        assert!(
            v.contains(",fade=t=in:st=0.0000:d=0.3000:color=white"),
            "{v}"
        );
        // Hareketsiz, geçişsiz klipte zoompan yok.
        assert!(!clip_video_chain(0, &clip("a.mp4", 0.0, 1.0), &canvas()).contains("zoompan"));
        // Geçiş süresi klibin yarısını aşamaz.
        let mut short = clip("a.mp4", 0.0, 0.4);
        short.trans_out = "black".into();
        short.trans_out_dur = 1.0;
        assert!(
            clip_video_chain(0, &short, &canvas())
                .contains("fade=t=out:st=0.2000:d=0.2000:color=black")
        );
    }

    #[test]
    fn ducking_and_loudness() {
        let clips = vec![clip("a.mp4", 0.0, 5.0)];
        let ha = HashMap::from([("a.mp4".to_string(), true)]);
        let music = ExportAudio {
            file_path: "m.mp3".into(),
            start: 0.0,
            source_in: 0.0,
            duration: 5.0,
            volume: 0.6,
            duck: true,
            ..Default::default()
        };
        let sfx = ExportAudio {
            file_path: "w.wav".into(),
            start: 1.0,
            source_in: 0.0,
            duration: 0.5,
            volume: 1.0,
            duck: false,
            ..Default::default()
        };
        let g = build_filter_graph(&clips, &ha, &[], &[], &[music, sfx], &canvas(), true);
        assert!(g.contains(";[ca]asplit=2[camix][casc]"), "{g}");
        assert!(g.contains(";[s0][casc]sidechaincompress="), "{g}");
        assert!(g.contains("[camix][s1][ducked]amix=inputs=3:duration=first:normalize=0:dropout_transition=0[amixed]"), "{g}");
        assert!(
            g.ends_with(";[amixed]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]"),
            "{g}"
        );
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

    #[test]
    fn audio_fx_chain_filters() {
        let a = ExportAudio {
            file_path: "v.wav".into(),
            duration: 4.0,
            volume: 1.0,
            fade_in: 0.5,
            fade_out: 1.0,
            pan: -0.5,
            eq_low: 4.0,
            eq_high: -3.0,
            denoise: 0.5,
            pitch: 2.0,
            compress: true,
            voice_fx: "deep".into(),
            ..Default::default()
        };
        let f = audio_fx_chain(&a);
        assert!(f.contains("afftdn=nr=18.0"), "{f}");
        assert!(
            f.contains("bass=g=4.00") && f.contains("treble=g=-3.00") && !f.contains("equalizer"),
            "{f}"
        );
        // deep = -4, kullanıcı +2 → toplam -2 yarım ton
        assert!(f.contains("asetrate=42763.1"), "{f}");
        assert!(f.contains("pan=stereo|c0=1.000*c0|c1=0.500*c1"), "{f}");
        assert!(
            f.contains("afade=t=in:st=0:d=0.5000") && f.contains("afade=t=out:st=3.0000:d=1.0000"),
            "{f}"
        );
        assert_eq!(
            audio_fx_chain(&ExportAudio {
                duration: 2.0,
                ..Default::default()
            }),
            ""
        );
    }
}
