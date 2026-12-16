//! Ses analizi: dalga formu, sessizlik tespiti ve ritim (beat) bulma.
//!
//! Girdi, FFmpeg'in ürettiği mono `f32` PCM örnekleridir (bkz. `lib.rs::analyze_audio`).
//! Tüm fonksiyonlar saf ve deterministiktir; birim testleri sentetik sinyallerle çalışır.

use serde::Serialize;

/// Analiz örnekleme hızı. Ritim ve konuşma için yeterli, belleği düşük tutar.
pub const SAMPLE_RATE: u32 = 11_025;

/// Zarf / dalga formu çözünürlüğü (saniyedeki nokta).
pub const ENVELOPE_RATE: f64 = 50.0;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Span {
    pub start: f64,
    pub end: f64,
}

#[derive(Serialize, Debug, Clone)]
pub struct AudioAnalysis {
    /// Analiz edilen aralığın süresi (sn).
    pub duration: f64,
    /// 0–1 arası tepe değerleri, `ENVELOPE_RATE` nokta/sn.
    pub waveform: Vec<f32>,
    /// Sessiz aralıklar (aralık başına göre saniye).
    pub silences: Vec<Span>,
    /// Ritim vuruşları (aralık başına göre saniye).
    pub beats: Vec<f64>,
    /// Tahmini tempo; ritim bulunamazsa 0.
    pub bpm: f64,
}

/// Ham baytları (little-endian f32) örneklere çevirir.
pub fn bytes_to_samples(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .map(|v| if v.is_finite() { v } else { 0.0 })
        .collect()
}

fn hop() -> usize {
    (SAMPLE_RATE as f64 / ENVELOPE_RATE).round() as usize
}

/// Her pencere için (tepe, RMS).
fn frames(samples: &[f32]) -> Vec<(f32, f32)> {
    samples
        .chunks(hop())
        .map(|w| {
            let mut peak = 0f32;
            let mut sum = 0f64;
            for &s in w {
                peak = peak.max(s.abs());
                sum += (s as f64) * (s as f64);
            }
            (peak, (sum / w.len().max(1) as f64).sqrt() as f32)
        })
        .collect()
}

/// Görselleştirme için normalize tepe zarfı.
pub fn waveform(samples: &[f32]) -> Vec<f32> {
    let f = frames(samples);
    let max = f.iter().map(|p| p.0).fold(0f32, f32::max).max(1e-6);
    f.iter().map(|p| (p.0 / max).min(1.0)).collect()
}

fn to_db(v: f32) -> f32 {
    20.0 * v.max(1e-9).log10()
}

/// Sessiz aralıkları bulur.
///
/// Eşik, kaydın kendi seviyesine göre uyarlanır: `max(threshold_db, en_yüksek_seviye - 30 dB)`.
/// Böylece kısık sesli bir kayıtta da konuşma arası boşluklar yakalanır.
/// `min_silence` saniyeden kısa boşluklar konuşmanın doğal parçası sayılır ve yok sayılır.
pub fn detect_silences(samples: &[f32], threshold_db: f32, min_silence: f64) -> Vec<Span> {
    let f = frames(samples);
    if f.is_empty() {
        return Vec::new();
    }
    let dt = 1.0 / ENVELOPE_RATE;
    let loud = f.iter().map(|p| to_db(p.1)).fold(f32::MIN, f32::max);
    let thr = threshold_db.max(loud - 30.0);
    let total = samples.len() as f64 / SAMPLE_RATE as f64;

    let mut out = Vec::new();
    let mut run_start: Option<usize> = None;
    for (i, p) in f.iter().enumerate() {
        let silent = to_db(p.1) < thr;
        match (silent, run_start) {
            (true, None) => run_start = Some(i),
            (false, Some(s)) => {
                let (a, b) = (s as f64 * dt, i as f64 * dt);
                if b - a >= min_silence {
                    out.push(Span { start: a, end: b });
                }
                run_start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = run_start {
        let a = s as f64 * dt;
        if total - a >= min_silence {
            out.push(Span {
                start: a,
                end: total,
            });
        }
    }
    out
}

/// Başlangıç (onset) gücü: log-enerjideki pozitif artış, yerel ortalama çıkarılmış.
fn onset_envelope(samples: &[f32]) -> Vec<f32> {
    let f = frames(samples);
    let energy: Vec<f32> = f.iter().map(|p| (1.0 + 1000.0 * p.1 * p.1).ln()).collect();
    let mut flux: Vec<f32> = energy.windows(2).map(|w| (w[1] - w[0]).max(0.0)).collect();
    flux.insert(0, 0.0);
    // Yavaş değişen kısmı çıkar (yaklaşık 0.5 sn pencere).
    let half = 12usize;
    let n = flux.len();
    let mut out = vec![0f32; n];
    for i in 0..n {
        let a = i.saturating_sub(half);
        let b = (i + half + 1).min(n);
        let mean = flux[a..b].iter().sum::<f32>() / (b - a) as f32;
        out[i] = (flux[i] - mean).max(0.0);
    }
    out
}

/// Tempo ve vuruş konumlarını bulur (60–180 BPM).
///
/// 1. Onset zarfının otokorelasyonuyla periyot seçilir (yaygın tempolara hafif öncelik).
/// 2. O periyotla en çok onset'e denk gelen faz bulunur.
/// 3. Her vuruş, ±%15 periyotluk pencerede en güçlü onset'e kaydırılır.
pub fn detect_beats(samples: &[f32]) -> (Vec<f64>, f64) {
    let env = onset_envelope(samples);
    let n = env.len();
    let dt = 1.0 / ENVELOPE_RATE;
    if n < (ENVELOPE_RATE * 3.0) as usize {
        return (Vec::new(), 0.0);
    }
    let energy: f32 = env.iter().map(|v| v * v).sum();
    if energy < 1e-6 {
        return (Vec::new(), 0.0);
    }

    let min_lag = (60.0 / 180.0 * ENVELOPE_RATE).floor() as usize; // 180 BPM
    let max_lag = (60.0 / 60.0 * ENVELOPE_RATE).ceil() as usize; // 60 BPM
    let mut best_lag = 0usize;
    let mut best_score = 0f32;
    for lag in min_lag..=max_lag.min(n / 2) {
        let mut s = 0f32;
        for i in lag..n {
            s += env[i] * env[i - lag];
        }
        s /= (n - lag) as f32;
        // ~120 BPM çevresine logaritmik Gauss ağırlığı (oktav hatalarını azaltır).
        let bpm = 60.0 * ENVELOPE_RATE / lag as f64;
        let w = (-0.5 * ((bpm / 120.0).log2() / 0.9).powi(2)).exp() as f32;
        let s = s * (0.5 + w);
        if s > best_score {
            best_score = s;
            best_lag = lag;
        }
    }
    if best_lag == 0 || best_score <= 0.0 {
        return (Vec::new(), 0.0);
    }

    // Kesirli periyot: otokorelasyon tepesine parabol uydur (tam sayı gecikme kaymayı önler).
    let ac = |lag: usize| -> f32 {
        if lag == 0 || lag >= n {
            return 0.0;
        }
        (lag..n).map(|i| env[i] * env[i - lag]).sum::<f32>() / (n - lag) as f32
    };
    let (y0, y1, y2) = (ac(best_lag - 1), ac(best_lag), ac(best_lag + 1));
    let denom = y0 - 2.0 * y1 + y2;
    let delta = if denom.abs() > 1e-9 {
        (0.5 * (y0 - y2) / denom).clamp(-0.5, 0.5)
    } else {
        0.0
    };
    let period = best_lag as f64 + delta as f64;

    // Faz: periyot içindeki en iyi başlangıç.
    let mut best_phase = 0usize;
    let mut best_sum = -1f32;
    for phase in 0..best_lag {
        let mut s = 0f32;
        let mut k = 0f64;
        loop {
            let i = (phase as f64 + k * period).round() as usize;
            if i >= n {
                break;
            }
            s += env[i];
            k += 1.0;
        }
        if s > best_sum {
            best_sum = s;
            best_phase = phase;
        }
    }

    // Vuruş takibi: her vuruş bir öncekinin bir periyot sonrasında, ±%15 pencerede en güçlü onset'e oturur.
    let win = (period * 0.15).round().max(1.0) as isize;
    let mut beats = Vec::new();
    let mut expected = best_phase as f64;
    while (expected.round() as usize) < n {
        let c = expected.round() as isize;
        let a = (c - win).max(0) as usize;
        let b = ((c + win) as usize).min(n - 1);
        let mut j = (c as usize).min(n - 1);
        let mut v = env[j];
        for k in a..=b {
            if env[k] > v * 1.05 {
                v = env[k];
                j = k;
            }
        }
        // Güçlü bir onset yoksa tahmini konumu kullan (zayıf vuruşlarda ızgara korunur).
        let pos = if v > 0.0 { j as f64 } else { expected };
        beats.push(pos * dt);
        expected = pos + period;
    }
    beats.dedup_by(|a, b| (*a - *b).abs() < dt * 0.5);
    let bpm = 60.0 * ENVELOPE_RATE / period;
    (beats, (bpm * 10.0).round() / 10.0)
}

pub fn analyze(samples: &[f32], threshold_db: f32, min_silence: f64) -> AudioAnalysis {
    let (beats, bpm) = detect_beats(samples);
    AudioAnalysis {
        duration: samples.len() as f64 / SAMPLE_RATE as f64,
        waveform: waveform(samples),
        silences: detect_silences(samples, threshold_db, min_silence),
        beats,
        bpm,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(secs: f64, amp: f32) -> Vec<f32> {
        let n = (secs * SAMPLE_RATE as f64) as usize;
        (0..n)
            .map(|i| {
                amp * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / SAMPLE_RATE as f32).sin()
            })
            .collect()
    }

    fn silence(secs: f64) -> Vec<f32> {
        vec![0.0; (secs * SAMPLE_RATE as f64) as usize]
    }

    /// Belirli BPM'de kısa "tık"lardan oluşan ritim izi.
    fn clicks(bpm: f64, secs: f64, offset: f64) -> Vec<f32> {
        let n = (secs * SAMPLE_RATE as f64) as usize;
        let mut v = vec![0f32; n];
        let period = 60.0 / bpm;
        let mut t = offset;
        while t < secs {
            let s = (t * SAMPLE_RATE as f64) as usize;
            for k in 0..400usize {
                if s + k < n {
                    let decay = (-(k as f32) / 80.0).exp();
                    v[s + k] = 0.8
                        * decay
                        * (2.0 * std::f32::consts::PI * 1000.0 * k as f32 / SAMPLE_RATE as f32)
                            .sin();
                }
            }
            t += period;
        }
        v
    }

    #[test]
    fn decodes_le_f32() {
        let bytes = [0.5f32.to_le_bytes(), (-1.0f32).to_le_bytes()].concat();
        assert_eq!(bytes_to_samples(&bytes), vec![0.5, -1.0]);
    }

    #[test]
    fn finds_gaps_between_speech() {
        let mut s = tone(1.0, 0.5);
        s.extend(silence(0.8));
        s.extend(tone(1.0, 0.5));
        s.extend(silence(0.1)); // çok kısa: yok sayılmalı
        s.extend(tone(0.5, 0.5));
        s.extend(silence(0.6)); // sondaki boşluk
        let sil = detect_silences(&s, -45.0, 0.3);
        assert_eq!(sil.len(), 2, "{sil:?}");
        assert!(
            (sil[0].start - 1.0).abs() < 0.05 && (sil[0].end - 1.8).abs() < 0.05,
            "{sil:?}"
        );
        assert!((sil[1].start - 3.4).abs() < 0.05, "{sil:?}");
    }

    #[test]
    fn quiet_recording_uses_relative_threshold() {
        // -40 dBFS civarında kısık konuşma, aralarda dijital sessizlik değil hafif gürültü.
        let mut s = tone(1.0, 0.01);
        s.extend(tone(0.7, 0.0003));
        s.extend(tone(1.0, 0.01));
        let sil = detect_silences(&s, -60.0, 0.3);
        assert_eq!(sil.len(), 1, "{sil:?}");
    }

    #[test]
    fn detects_tempo_and_beats() {
        for bpm in [90.0, 120.0, 128.0] {
            let s = clicks(bpm, 12.0, 0.25);
            let (beats, est) = detect_beats(&s);
            assert!((est - bpm).abs() < 4.0, "bpm {bpm}: got {est}");
            let period = 60.0 / bpm;
            // Vuruşlar gerçek tıklarla hizalı olmalı (±1 pencere).
            for b in beats.iter().take(8) {
                let phase = ((b - 0.25) / period).round();
                let expected = 0.25 + phase * period;
                assert!(
                    (b - expected).abs() < 0.04,
                    "bpm {bpm}: beat {b} vs {expected}"
                );
            }
            assert!(beats.len() as f64 >= 12.0 / period - 2.0);
        }
    }

    #[test]
    fn silence_has_no_beats() {
        let (beats, bpm) = detect_beats(&silence(5.0));
        assert!(beats.is_empty());
        assert_eq!(bpm, 0.0);
    }

    #[test]
    fn waveform_is_normalized() {
        let mut s = tone(0.5, 0.25);
        s.extend(tone(0.5, 0.5));
        let w = waveform(&s);
        assert_eq!(w.len(), 50);
        assert!((w.iter().cloned().fold(0f32, f32::max) - 1.0).abs() < 1e-3);
        assert!((w[5] - 0.5).abs() < 0.05);
    }
}
