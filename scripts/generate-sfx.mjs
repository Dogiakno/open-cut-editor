#!/usr/bin/env node
/**
 * Ses efekti kütüphanesini prosedürel olarak üretir (tamamen özgün, telifsiz — CC0).
 * Çıktı: src-tauri/resources/sfx/*.wav  +  src/data/sfx-manifest.json
 *
 *   node scripts/generate-sfx.mjs
 *
 * Aynı tohumla (seed) her zaman aynı dosyaları üretir.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'src-tauri', 'resources', 'sfx');
const MANIFEST = join(ROOT, 'src', 'data', 'sfx-manifest.json');
const SR = 44100;

/* ---------------------------- yardımcılar ---------------------------- */

let seed = 1337;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const noise = () => rand() * 2 - 1;
const buf = (sec) => new Float32Array(Math.round(sec * SR));
const TAU = Math.PI * 2;

/** Tek kutuplu alçak geçiren filtre (cutoff zamanla değişebilir). */
function lowpass(x, cutoffAt) {
  const y = new Float32Array(x.length);
  let prev = 0;
  for (let i = 0; i < x.length; i++) {
    const fc = cutoffAt(i / SR);
    const a = 1 - Math.exp((-TAU * fc) / SR);
    prev += a * (x[i] - prev);
    y[i] = prev;
  }
  return y;
}
const highpass = (x, fc) => {
  const lp = lowpass(x, () => fc);
  return x.map((v, i) => v - lp[i]);
};

/** Frekansı zamanla değişen osilatör. */
function osc(sec, freqAt, shape = 'sine') {
  const b = buf(sec);
  let ph = 0;
  for (let i = 0; i < b.length; i++) {
    ph += freqAt(i / SR) / SR;
    const p = ph % 1;
    b[i] =
      shape === 'sine' ? Math.sin(TAU * p) : shape === 'square' ? (p < 0.5 ? 1 : -1) : shape === 'saw' ? 2 * p - 1 : 4 * Math.abs(p - 0.5) - 1;
  }
  return b;
}
const env = (b, fn) => b.map((v, i) => v * fn(i / SR, b.length / SR));
const expDecay = (k) => (t) => Math.exp(-t * k);
const adsr = (a, r) => (t, d) => Math.min(1, t / a) * Math.min(1, Math.max(0, (d - t) / r));
const mix = (...xs) => {
  const n = Math.max(...xs.map((x) => x.length));
  const o = new Float32Array(n);
  for (const x of xs) for (let i = 0; i < x.length; i++) o[i] += x[i];
  return o;
};
const at = (x, sec, total) => {
  const o = buf(total);
  const off = Math.round(sec * SR);
  for (let i = 0; i < x.length && off + i < o.length; i++) o[off + i] = x[i];
  return o;
};
const gain = (x, g) => x.map((v) => v * g);
const softClip = (x, drive = 1) => x.map((v) => Math.tanh(v * drive));
const normalize = (x, peak = 0.89) => {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  return m > 0 ? x.map((v) => (v / m) * peak) : x;
};
const fadeEdges = (x, ms = 4) => {
  const n = Math.round((ms / 1000) * SR);
  for (let i = 0; i < n && i < x.length; i++) {
    x[i] *= i / n;
    x[x.length - 1 - i] *= i / n;
  }
  return x;
};
const noiseBuf = (sec) => buf(sec).map(noise);

/* ------------------------------ efektler ------------------------------ */

const SFX = [
  {
    id: 'whoosh', name: 'Whoosh', category: 'Geçiş',
    make: () => {
      const d = 0.8;
      const n = lowpass(noiseBuf(d), (t) => 300 + 4000 * Math.sin((Math.PI * t) / d));
      return env(n, (t) => Math.sin((Math.PI * t) / d) ** 2);
    },
  },
  {
    id: 'swipe', name: 'Hızlı Kaydırma', category: 'Geçiş',
    make: () => {
      const d = 0.35;
      return env(highpass(lowpass(noiseBuf(d), (t) => 1500 + 9000 * (t / d)), 800), adsr(0.05, 0.2));
    },
  },
  {
    id: 'riser', name: 'Yükselen Gerilim', category: 'Geçiş',
    make: () => {
      const d = 2;
      const tone = osc(d, (t) => 180 * Math.pow(6, t / d), 'saw');
      const n = lowpass(noiseBuf(d), (t) => 500 + 7000 * (t / d));
      return env(mix(gain(lowpass(tone, () => 3000), 0.5), gain(n, 0.6)), (t) => Math.pow(t / d, 2) * Math.min(1, (d - t) / 0.03));
    },
  },
  {
    id: 'impact', name: 'Darbe (Boom)', category: 'Vurgu',
    make: () => {
      const d = 1.6;
      const sub = env(osc(d, (t) => 40 + 70 * Math.exp(-t * 8)), expDecay(3));
      const crack = env(lowpass(noiseBuf(d), () => 2500), expDecay(14));
      return softClip(mix(gain(sub, 1.2), gain(crack, 0.7)), 1.6);
    },
  },
  {
    id: 'bass-drop', name: 'Bas Düşüşü', category: 'Vurgu',
    make: () => {
      const d = 1.8;
      return softClip(env(osc(d, (t) => 130 * Math.pow(0.25, t / d)), adsr(0.01, 0.6)), 2.2);
    },
  },
  {
    id: 'pop', name: 'Pop', category: 'Arayüz',
    make: () => env(osc(0.14, (t) => 900 * Math.exp(-t * 25) + 180), expDecay(30)),
  },
  {
    id: 'click', name: 'Tık', category: 'Arayüz',
    make: () => mix(env(highpass(noiseBuf(0.03), 2000), expDecay(250)), gain(env(osc(0.03, () => 2400), expDecay(200)), 0.5)),
  },
  {
    id: 'ding', name: 'Zil (Ding)', category: 'Arayüz',
    make: () => {
      const d = 1.8;
      const f = 1046.5;
      return mix(
        env(osc(d, () => f), expDecay(2.5)),
        gain(env(osc(d, () => f * 2.76), expDecay(5)), 0.4),
        gain(env(osc(d, () => f * 5.4), expDecay(9)), 0.2),
      );
    },
  },
  {
    id: 'notification', name: 'Bildirim', category: 'Arayüz',
    make: () => {
      const d = 0.5;
      const a = env(osc(0.18, () => 988, 'tri'), adsr(0.005, 0.12));
      const b = env(osc(0.3, () => 1318.5, 'tri'), adsr(0.005, 0.25));
      return mix(at(a, 0, d), at(b, 0.13, d));
    },
  },
  {
    id: 'success', name: 'Başarı', category: 'Arayüz',
    make: () => {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      const d = 0.9;
      return mix(...notes.map((f, i) => at(env(osc(0.45, () => f, 'tri'), adsr(0.005, 0.35)), i * 0.09, d)));
    },
  },
  {
    id: 'error', name: 'Hata (Bzzt)', category: 'Arayüz',
    make: () => {
      const d = 0.45;
      return env(lowpass(osc(d, () => 140, 'square'), () => 1800), (t) => (0.6 + 0.4 * Math.sin(TAU * 18 * t)) * adsr(0.01, 0.08)(t, d));
    },
  },
  {
    id: 'shutter', name: 'Kamera Deklanşörü', category: 'Gerçekçi',
    make: () => {
      const c = () => env(lowpass(highpass(noiseBuf(0.05), 900), () => 6000), expDecay(90));
      return mix(at(c(), 0, 0.2), at(gain(c(), 0.7), 0.075, 0.2));
    },
  },
  {
    id: 'typing', name: 'Klavye Yazma', category: 'Gerçekçi',
    make: () => {
      const d = 1.6;
      const parts = [];
      for (let t = 0.02; t < d - 0.1; t += 0.07 + rand() * 0.11) {
        parts.push(at(gain(env(highpass(noiseBuf(0.03), 1500 + rand() * 1500), expDecay(180)), 0.6 + rand() * 0.4), t, d));
      }
      return mix(...parts);
    },
  },
  {
    id: 'heartbeat', name: 'Kalp Atışı', category: 'Gerçekçi',
    make: () => {
      const d = 1.7;
      const thump = (g) => gain(env(lowpass(osc(0.25, (t) => 60 + 30 * Math.exp(-t * 20)), () => 200), expDecay(14)), g);
      return mix(at(thump(1), 0.02, d), at(thump(0.7), 0.3, d), at(thump(1), 0.9, d), at(thump(0.7), 1.18, d));
    },
  },
  {
    id: 'laser', name: 'Lazer', category: 'Eğlence',
    make: () => env(lowpass(osc(0.32, (t) => 2200 * Math.exp(-t * 9) + 150, 'square'), () => 5000), adsr(0.002, 0.1)),
  },
  {
    id: 'glitch', name: 'Glitch', category: 'Eğlence',
    make: () => {
      const d = 0.6;
      const b = buf(d);
      let i = 0;
      while (i < b.length) {
        const len = Math.round((0.01 + rand() * 0.05) * SR);
        const f = 80 + rand() * 1800;
        const on = rand() > 0.25;
        for (let j = 0; j < len && i < b.length; j++, i++) {
          const v = Math.sin((TAU * f * j) / SR) > 0 ? 1 : -1;
          b[i] = on ? Math.round(v * 4 + noise()) / 5 : 0;
        }
      }
      return lowpass(b, () => 7000);
    },
  },
  {
    id: 'boing', name: 'Boing', category: 'Eğlence',
    make: () => {
      const d = 0.7;
      return env(osc(d, (t) => 220 + 160 * Math.sin(TAU * 9 * t) * Math.exp(-t * 4) + 60 * t), adsr(0.005, 0.25));
    },
  },
  {
    id: 'magic', name: 'Sihir Parıltısı', category: 'Eğlence',
    make: () => {
      const d = 1.4;
      const parts = [];
      for (let k = 0; k < 14; k++) {
        const f = 1500 + rand() * 3500;
        parts.push(at(gain(env(osc(0.35, () => f), expDecay(10)), 0.3 + rand() * 0.4), k * 0.07, d));
      }
      return mix(...parts);
    },
  },
];

/* ------------------------------ WAV yazımı ------------------------------ */

function toWav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(dirname(MANIFEST), { recursive: true });
const manifest = [];
for (const s of SFX) {
  const samples = fadeEdges(normalize(Float32Array.from(s.make())));
  writeFileSync(join(OUT_DIR, `${s.id}.wav`), toWav(samples));
  manifest.push({ id: s.id, name: s.name, category: s.category, duration: +(samples.length / SR).toFixed(3), file: `${s.id}.wav` });
}
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`${manifest.length} ses efekti üretildi → ${OUT_DIR}`);
