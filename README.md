# AutoCut Free

**100% Free, Local-First AI Auto-Video Editor for Short-Form Creators (Up to 5 Minutes).**

Drop raw talking-head footage and get a publish-ready edited video—with noise cancellation, -14 LUFS voice normalization, smart silence cutting, local WebGPU Whisper word-level animated captions, procedural motion graphics, color grading, cut transitions, royalty-free auto-ducked background music, smart 9:16 face-tracked reframing, and a <1s feedback-driven regeneration loop.

**Zero server costs. Zero uploads. Zero watermarks. Zero API keys.**

---

## Features
- **Audio Polish & Smart Cuts (Off-Thread Web Worker):** 80 Hz high-pass rumble filter, adaptive noise suppression, soft-knee compression, -14 LUFS loudness normalization, and click-free silence cutting.
- **Local WebGPU/WASM Whisper Captions:** Word-level timestamps (`onnx-community/whisper-tiny.en` via `@huggingface/transformers`), OPFS caching, 4 viral presets (**Bold Pop**, **Karaoke Pill**, **Clean Minimal**, **Neon Glow**), and 1-click typo fixing.
- **Feedback-Driven Regeneration Loop (`v1`, `v2`, `v3`...):** Tell the editor what you didn't like in plain English (e.g., *"Too many zooms, calmer music, bigger captions, 9:16 vertical"*) or tap quick-fix chips to regenerate in under 1 second using cached audio & transcripts.
- **Built-In Royalty-Free Audio Library & Auto-Ducker:** 5 procedural music moods (**Warm Lo-Fi**, **Upbeat Pulse**, **Cinematic Pad**, **Tech Explainer**, **Minimal Studio**) + 4 studio SFX (**whoosh**, **pop**, **ding**, **riser**) with automatic voice ducking.
- **Procedural Motion Graphics & Color FX:** Opening Hook Title Cards, Stat/Key-Point Callouts, Retention Progress Bar, 5 color grading looks, and light-leak / flash-fade cut transitions.
- **Smart Face-Tracked 9:16 Reframing:** Automatically tracks the speaker horizontally when reframing 16:9 footage into 9:16 Reels/Shorts/TikToks.
- **Hardware-Accelerated WebCodecs MP4 Export:** Fast 1080p HD / 720p Fast H.264 + AAC export with live FPS & ETA, bounded memory queues, and Before/After Raw comparison toggle.

---

## Run Locally
```bash
npm install
npm run dev
```

## Scripts
- `npm run dev` — Start local Vite dev server (with COOP/COEP headers)
- `npm test` — Run Vitest unit test suite
- `npm run typecheck` — Strict TypeScript check
- `npm run build` — Production build to `dist/`

## Free Static Deployment (\$0/month)
Deploy the static `dist/` folder to **Cloudflare Pages**, **Vercel**, or **Netlify**. Include these response headers so SharedArrayBuffer/WebGPU workers run at peak speed:
```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```
