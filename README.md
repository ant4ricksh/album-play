# Album Play

**Paste a public video or album link. Preview it right in the page. Download the files you want.**

Album Play is a clean, glassy little web app for grabbing videos from public links — a direct MP4, a page with a video on it, a whole album page full of clips, or a share link from a supported host. No sign-up, no clutter: one paste box, one button, your videos.

**▶ Live: [alplay.vercel.app](https://alplay.vercel.app)**

[![CI](https://github.com/ant4ricksh/album-play/actions/workflows/ci.yml/badge.svg)](https://github.com/ant4ricksh/album-play/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

![Album Play — clean glass UI](docs/screenshot.png)

## ✨ Features

- **Paste anything public** — one link, or several links at once (separated by spaces or commas).
- **Album pages** — paste a page that lists many videos and Album Play extracts every real file it can find, with checkboxes, **Select all**, and **Download selected**.
- **In-page preview that actually plays** — progressive byte-range streaming starts playback from the first chunk while the rest loads in the background, with automatic retry/resume if the connection drops mid-stream. MP4s are repackaged in the browser (MP4Box + Media Source Extensions) so even files with their index at the end start fast.
- **Download + Copy link** on every direct file, with format and file size shown up front.
- **Recent fetches** — your last links are remembered **in your browser only** (localStorage), so you can re-download later. The server keeps no history at all: nobody can ever see another visitor's links.
- **Clean glass UI** — navy-to-pale-blue gradient, frosted-glass cards, black pill buttons, minimal text, and a floating glass action bar. Works great on phones.
- **Honest errors** — if a link is private, expired, or blocked, you get a short plain message and an **Open original** button. Never a fake download button.

## 🔗 Supported sources

| Link type | What happens |
| --- | --- |
| Direct files — MP4, M4V, MOV, WebM, MKV, AVI, OGV, 3GP | Detected instantly; preview (where the browser can play the format) + Download |
| Public pages / albums | Server-side extraction from `<video>`/`<source>` tags, `og:video`, JSON-LD, and file links on the page |
| HLS (`.m3u8`) and MPEG-DASH (`.mpd`) | Native HLS where supported, otherwise Shaka Player |
| StreamFile (`streamfile.net`) and Vidara (`vidara.to`, `vidara.so`, `viewdara.com`) | Share links resolve to their public file/manifest; if a file 404/410s before playback, the share is re-resolved and up to two fallback sources are tried |
| Cloudflare Stream | Public manifests play natively; customer watch/iframe links use the official player |
| YouTube, Vimeo, Bunny Stream, Mux, Wistia, Dailymotion, public Google Drive files, Loom | Recognized links open the provider's official embedded player |

Only direct files get Download buttons. Hosted players and streams get **Open original**.

## 🚀 How to use

1. Open the site.
2. Paste a public video or album link (or a few links at once).
3. Hit **Fetch videos**.
4. Tap **Play preview** to watch in the page, **Download** to save a file, or **Copy link** to grab the direct URL.
5. For albums, tick the ones you want — or **Select all** — then **Download selected**.

Your recent fetches stay under **Recent** on the same device/browser. **Clear** wipes them.

## 🧠 How it works

```
Browser (React + Tailwind, frosted-glass UI)
   │  POST /api/actions  { action, args }
   ▼
Vercel serverless function (api/actions.ts)
   ├─ fetchVideos    fetch the page/file server-side (no CORS limits),
   │                 extract real video files, probe sizes
   ├─ previewInfo    probe size, Range support, MP4 moov/mdat layout
   ├─ previewChunk   stream one byte range at a time (retry/resume)
   ├─ preparePreview whole-file fallback, served from this origin
   └─ resolveShare   re-resolve StreamFile/Vidara shares on failure
```

- **Extraction** reads static HTML only — no remote scripts are executed, no sign-ins, no access-control bypass. Private/local addresses are blocked at every redirect hop.
- **Preview streaming** fetches upstream byte ranges and hands them to the browser in ~1 MiB chunks; the client buffers ahead and resumes from the exact byte offset after a dropped connection instead of restarting.
- **Providers** (`server/src/providers.ts`) recognize public share/embed URL patterns and map them to official players or public manifests.
- **History** is localStorage-only by design (see Privacy below).

## 🔒 Privacy

- Recent fetches are stored **only in your browser** (localStorage). The server has no history database and returns an empty history list to everyone.
- The server only fetches the public links you paste, to extract and preview them. Whole-file previews are cached in function memory briefly and never written to disk.
- Don't paste private tokens or confidential links — anyone with a public link can fetch it, and the server will too.

## ⚠️ Honest limits

- **Private, login-walled, paywalled, region-locked, or DRM-protected content won't work.** Album Play does not sign in anywhere or circumvent access controls. Some hosts (parts of YouTube/Instagram/TeraBox/Google Photos, for example) block server-side fetching or embedding — those links get a clear error + **Open original**.
- **Preview cap:** in-page preview loads at most 96 MiB; bigger files still download fine.
- **Formats:** MKV/AVI and friends can't play in most browsers — Download still works.
- **Cross-origin downloads:** some browsers open the file in a player instead of saving it; use the player's ⋯/share menu → Save.
- **Vercel Hobby limits:** the API function has a 60s max duration, so a very slow host can time out a fetch or a whole-file preview. Chunked preview streaming is unaffected in normal use, since each chunk is its own short request.
- A slow source can still buffer. Seeking into parts of a file that haven't streamed in yet may take a moment.

Only download media you have permission to access and save.

## 🛠️ Tech stack

- **Frontend:** React 19, TypeScript, Tailwind CSS 4, TanStack Query, Lucide icons
- **Playback:** MP4Box (MSE repackaging), Shaka Player (DASH/HLS), native `<video>`
- **Backend:** one Vercel serverless function (Node 22), zod-validated typed actions shared with the client
- **Build:** esbuild + Tailwind CLI → static `public/`; Vercel compiles `api/actions.ts`

## 💻 Local development

Requires Node.js 22.5+.

```sh
npm install
npm run dev        # builds the client, serves site + API on http://127.0.0.1:41783
npm run typecheck  # TypeScript check
npm run build      # production client build into public/
```

## ☁️ Deploying

The repo is Vercel-ready (`vercel.json` included): import it in Vercel, or

```sh
npx vercel --prod
```

No environment variables or secrets are needed.

## 📁 Project layout

```
api/actions.ts        Vercel function: action dispatch + preview blob serving
client/src/App.tsx    glass UI (paste box, result cards, Recent, pill bar)
client/src/preview.ts progressive preview player (buffering, retry, cleanup)
client/src/media.ts   MP4Box/MSE media pipeline
server/src/actions.ts extraction, probing, chunk streaming, share resolution
server/src/providers.ts supported share/embed URL patterns
scripts/build.mjs     client build (esbuild + Tailwind)
scripts/dev.mjs       local dev server (same API handler as production)
docs/screenshot.png   the UI screenshot above (also served at /screenshot.png)
```

## 📄 License

MIT — see [LICENSE](LICENSE).
