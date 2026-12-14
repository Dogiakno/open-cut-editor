<p align="center">
  <img src="assets/app-icon.svg" width="112" alt="Open Cut" />
</p>

<h1 align="center">Open Cut</h1>

<p align="center">
  Kısa dikey videolar için ücretsiz, açık kaynak masaüstü video düzenleyici.<br/>
  <em>Free, open-source desktop video editor for short vertical videos.</em>
</p>

<p align="center">
  <a href="https://github.com/Dogiakno/open-cut-editor/releases/latest"><b>⬇ İndir / Download</b></a>
</p>

---

## Özellikler

- **Dikey önce**: 9:16 (Reels / Shorts / TikTok), 16:9, 1:1 ve 4:5 formatları. Her format için *Doldur* (kırp) veya *Sığdır* (siyah bant) seçeneği.
- **Akıcı oynatma**: Önizleme videonun kendi oynatıcısıyla akar ve playhead takılmaz. Klipler arasında kesintisiz geçiş yapılır.
- **Hız**: Klip başına 0.1× – 16×. Ses perdesi korunur. Döngüde izlerken hızı canlı değiştirebilir, **A/B** ile orijinal hızla karşılaştırabilirsin.
- **Filtreler**: 12 hazır görünüm (Canlı, Sıcak, Sinematik, Noir, Vintage…). Parlaklık, kontrast ve doygunluk ayarı. Giriş/çıkış solması.
- **Metin**: 6 stil (Klasik, Kutu, Altyazı, Neon, Başlık, Kontur). Önizlemede sürükleyerek konumlandırılır. Önizlemedeki görüntü çıktıyla piksel piksel aynıdır.
- **Ses efektleri kütüphanesi**: 18 telifsiz efekt (whoosh, riser, impact, pop, ding, deklanşör, kalp atışı…). Kendi müziklerini de ekleyebilirsin. Hepsi ayrı bir ses izinde karıştırılır.
- **Profesyonel kurgu**: Kaynak monitörü, In/Out, J/K/L shuttle, kare kare ilerleme, ripple trim, kes (B), geri al/ileri al.
- **İzleme modu**: Kesilen kısa parçayı tam ekranda, döngüde ve çevresiyle birlikte izleme.
- **Dışa aktarma**: 720p / 1080p / 4K H.264 + AAC MP4. Sessiz kliplere otomatik boş ses eklenir.
- **Otomatik taslak**: Uygulama kapansa bile son düzenleme bir sonraki açılışta geri gelir.

## Kurulum (kullanıcılar için)

[Releases](https://github.com/Dogiakno/open-cut-editor/releases/latest) sayfasından işletim sistemine uygun dosyayı indir:

| Sistem | Dosya |
| --- | --- |
| macOS (Apple Silicon, M1–M4) | `Open.Cut_x.y.z_aarch64.dmg` |
| macOS (Intel) | `Open.Cut_x.y.z_x64.dmg` |
| Windows 10/11 | `Open.Cut_x.y.z_x64-setup.exe` |
| Linux | `.AppImage`, `.deb` veya `.rpm` |

FFmpeg uygulamanın içinde gelir. Ayrıca bir şey kurmana gerek yok.

**macOS ilk açılış:** Uygulama Apple tarafından imzalanmadığı için *“hasarlı”* veya *“doğrulanamadı”* uyarısı çıkabilir. Uygulamayı Applications klasörüne sürükle ve Terminal'de şunu bir kez çalıştır:

```bash
xattr -dr com.apple.quarantine "/Applications/Open Cut.app"
```

**Windows:** SmartScreen uyarısı çıkarsa *Ek bilgi → Yine de çalıştır* seçeneğini kullan.

**Linux (AppImage):** `chmod +x Open.Cut_*.AppImage` komutunu çalıştır, ardından dosyaya çift tıkla.

## Kısayollar

| Tuş | İşlev |
| --- | --- |
| Space | Oynat / durdur |
| J / K / L | Geri / dur / ileri (tekrar bas: 2×, 4×, 8×) |
| ← / → | 1 kare (Shift: 10 kare) |
| ↑ / ↓ | Önceki / sonraki kesme |
| B | Playhead konumunda kes |
| I / O | In / Out işaretle |
| Shift+Space | In → Out aralığını izle |
| / | Seçili klibi izle · Shift+K: çevresiyle izle |
| \ | Hız efektini aç/kapat (A/B) |
| ⌘L / ⌘F / ⌘R | Döngü / izleme modu / hız |
| ⌫ | Seçili öğeyi sil |
| ⌘Z / ⇧⌘Z | Geri al / ileri al |
| ? | Tüm kısayollar |

## Geliştirme

Gereksinimler: [Node.js 20+](https://nodejs.org), [Rust](https://rustup.rs) ve [Tauri ön koşulları](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/Dogiakno/open-cut-editor.git
cd open-cut-editor
npm install
npm start        # statik FFmpeg'i indirir (ilk sefer, ~80 MB) ve uygulamayı açar
```

Diğer komutlar:

```bash
npm run dist     # bu makine için kurulum dosyası üretir (src-tauri/target/release/bundle)
npm run sfx      # ses efektlerini yeniden üretir (deterministik)
cd src-tauri && cargo test
```

### Sürüm yayınlama

`package.json`, `src-tauri/tauri.conf.json` ve `src-tauri/Cargo.toml` içindeki sürümü güncelle, ardından bir etiket gönder:

```bash
git tag v0.2.0 && git push origin v0.2.0
```

GitHub Actions ([release.yml](.github/workflows/release.yml)) dört platform için kurulum dosyalarını derler ve bunları **taslak** bir Release'e ekler. Release'i GitHub'da kontrol edip yayınla.

## Mimari

- **Arayüz**: React 19 + TypeScript + Zustand (`src/`)
- **Masaüstü**: Tauri v2 + Rust (`src-tauri/`)
- **Render**: FFmpeg sidecar, tek bir `filter_complex` grafiği kullanır: klip başına trim → setpts (hız) → scale/crop → görünüm → fade. Ardından concat, metin PNG'leri `overlay` ile eklenir ve ses izi `adelay` + `amix` ile karıştırılır.
- **Önizleme = çıktı**: Metinler aynı canvas fonksiyonuyla çizilir ve export'a PNG olarak gider. Filtrelerin CSS önizlemesi FFmpeg karşılığına yakındır, ancak birebir aynı değildir.

## Teşekkür

- Arayüz yaklaşımı (kart tabanlı varlık kütüphanesi, kolay paketleme ve dağıtım) için [ArtCraft](https://github.com/storytold/artcraft) projesinden ilham alındı.
- Statik FFmpeg derlemeleri: [eugeneware/ffmpeg-static](https://github.com/eugeneware/ffmpeg-static).

## Lisans

Open Cut [MIT](LICENSE) lisansı ile dağıtılır. Uygulamayla birlikte gelen FFmpeg ikilileri **GPL-3.0** lisanslıdır. Ayrıntılar için [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) dosyasına bakın. Ses efektleri bu projede prosedürel olarak üretilmiştir ve MIT lisansıyla serbestçe kullanılabilir.

---

### English (short)

Open Cut is a free, open-source desktop editor for short vertical videos. It supports 9:16, 16:9, 1:1 and 4:5 canvases, per-clip speed with pitch preserved, 12 color looks, fades, draggable text styles and a built-in royalty-free sound-effects library. It exports to MP4 at 720p, 1080p or 4K.

**Install:** download the file for your OS from [Releases](https://github.com/Dogiakno/open-cut-editor/releases/latest). On macOS, run `xattr -dr com.apple.quarantine "/Applications/Open Cut.app"` once, because the app is not notarized.

**Develop:** `npm install && npm start`. **Release:** push a `v*` tag.
