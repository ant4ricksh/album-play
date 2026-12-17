# Changelog

All notable changes to Album Play are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Auto-fetch on paste/drop: pasting a link (or tapping Paste, or dropping
  one) starts fetching immediately, no button tap needed.
- Drag-and-drop a link onto the composer (with a "Drop it!" highlight),
  a Clear button, a live link count for multi-link pastes, and
  Ctrl/⌘ + Enter to fetch.
- Installable web app manifest, favicon file, and social-share (Open Graph /
  Twitter) meta tags.
- Provider/share-link detection tests, CI (typecheck + test + build), and
  Dependabot updates.
- Contributing guide, issue/PR templates, security policy, and code of conduct.
- robots.txt, sitemap.xml, and a glass-styled 404 page.

## [1.0.0] - 2026-12-15

### Added
- Paste one or many public video/album links; server-side extraction of real
  files from direct links, video tags, `og:video`, JSON-LD, and album pages.
- In-page preview with progressive byte-range streaming, retry/resume, and
  MP4Box/Media Source repackaging; HLS/DASH via native playback or Shaka.
- Official embedded players for YouTube, Vimeo, Bunny Stream, Mux, Wistia,
  Dailymotion, public Google Drive, Loom, and Cloudflare Stream.
- StreamFile/Vidara share resolution with fallback sources on 404/410.
- Download, Copy link, Select all / Download selected for albums.
- Recent fetches stored only in the visitor's browser (localStorage).
- Clean frosted-glass UI on a navy-to-pale-blue gradient, live at
  https://alplay.vercel.app.
