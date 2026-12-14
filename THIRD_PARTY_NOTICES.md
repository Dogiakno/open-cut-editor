# Third-party notices

## FFmpeg

Open Cut ships unmodified static builds of **FFmpeg** and **FFprobe** as separate executables (Tauri sidecars). They are invoked as external processes and are not linked into Open Cut.

- Project: https://ffmpeg.org
- Builds: https://github.com/eugeneware/ffmpeg-static (release `b6.1.1`)
- License: these builds include GPL components (e.g. libx264) and are distributed under the **GNU General Public License v3.0**.
- Source code: https://ffmpeg.org/download.html#get-sources, with build scripts at https://github.com/eugeneware/ffmpeg-static.

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.

## Sound effects

The sound effects in `src-tauri/resources/sfx/` are generated procedurally by `scripts/generate-sfx.mjs`. They are part of this project and covered by its MIT license.

## Icons

UI icons come from [Lucide](https://lucide.dev) (ISC License).
