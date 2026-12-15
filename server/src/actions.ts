import { isManifest, isVidaraHost, playerFor, shareFor, streamOnly } from "./providers.js";
import { defineAction, z, type ActionsModule } from "./sdk.js";

// Base64 helper for preview chunks (no Buffer dependency).
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

const videoSchema = z.object({
  url: z.string(),
  filename: z.string(),
  format: z.string(),
  kind: z.string(),
  sizeBytes: z.number().nullable(),
});
type Video = z.infer<typeof videoSchema>;

const groupSchema = z.object({
  sourceUrl: z.string(),
  title: z.string(),
  poster: z.string().nullable(),
  videos: z.array(videoSchema),
  error: z.string().nullable(),
});
type Group = z.infer<typeof groupSchema>;

const VIDEO_EXTS = ["mp4", "webm", "mov", "m4v", "mkv", "avi", "ogv", "3gp", "m3u8", "mpd"];
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Raw runtime/network errors (ECONNRESET, fetch hints) never reach the user. */
const CONNECTION_DROPPED =
  "Connection dropped. Try again.";

function extOf(url: string): string | null {
  try {
    const path = new URL(url).pathname.toLowerCase();
    const m = path.match(/\.([a-z0-9]+)$/);
    return m && VIDEO_EXTS.includes(m[1] ?? "") ? (m[1] ?? null) : null;
  } catch {
    return null;
  }
}

function filenameOf(url: string): string {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop() ?? "video";
    return decodeURIComponent(last);
  } catch {
    return "video";
  }
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (h.startsWith("[")) return /^\[(?:::|f[cd]|fe[89ab])/i.test(h);
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a = 0, b = 0] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

function blockedSiteName(host: string): string | null {
  const h = host.toLowerCase();
  if (h.includes("youtube.") || h === "youtu.be") return "YouTube";
  if (h.includes("instagram.")) return "Instagram";
  if (h.includes("facebook.") || h === "fb.watch") return "Facebook";
  if (h.includes("tiktok.")) return "TikTok";
  if (h.includes("terabox") || h.includes("1024tera")) return "TeraBox";
  if (h.includes("photos.google") || h.includes("photos.app.goo")) return "Google Photos";
  if (h.includes("drive.google")) return "Google Drive";
  if (h.includes("netflix.") || h.includes("hotstar") || h.includes("primevideo")) return "That streaming site";
  return null;
}

/** Fetch following redirects manually so private hosts stay blocked at every hop. */
async function safeFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(current);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http/https links work.");
    if (isPrivateHost(u.hostname)) throw new Error("That private/local link can't be fetched.");
    const res = await fetch(current, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,video/*,*/*", ...(init.headers ?? {}) },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      await res.body?.cancel().catch(() => {});
      current = new URL(loc, current).toString();
      continue;
    }
    // Attach final URL for relative resolution.
    Object.defineProperty(res, "finalUrl", { value: current });
    return res;
  }
  throw new Error("Too many redirects.");
}

async function headSize(url: string, sourceUrl?: string): Promise<number | null> {
  try {
    const res = await safeFetch(url, { method: "HEAD", headers: refererHeaders(sourceUrl) }, 2000);
    const len = Number(res.headers.get("content-length"));
    return res.ok && Number.isFinite(len) && len > 0 ? len : null;
  } catch {
    return null;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x2F;/gi, "/").replace(/\\\//g, "/");
}

function embedVideo(url: string): Video | null {
  const player = playerFor(url);
  return player ? { url, filename: `${player.name} · ${player.id}`, format: "embed",
    kind: "official player", sizeBytes: null } : null;
}

function shareVideo(url: string): Video | null {
  const share = shareFor(url);
  if (share?.name === "StreamFile") url = url.split("#")[0] ?? url;
  return share ? { url, filename: `${share.name} · ${share.id}`, format: "share",
    kind: "native preview", sizeBytes: null } : null;
}

function extractVideos(html: string, base: string): { videos: Video[]; title: string; poster: string | null } {
  const found = new Map<string, Video>();
  const isShareLink = (candidate: string) => {
    try { return !!shareFor(new URL(candidate, base).href); }
    catch { return false; }
  };
  const add = (raw: string | undefined, kind: string) => {
    if (!raw) return;
    const cleaned = decodeEntities(raw.trim());
    if (!cleaned || cleaned.startsWith("data:") || cleaned.startsWith("blob:")) return;
    let abs: string;
    try { abs = new URL(cleaned, base).toString(); } catch { return; }
    if (!/^https?:\/\//i.test(abs) || isPrivateHost(new URL(abs).hostname)) return;
    const embed = embedVideo(abs);
    if (embed) { found.set(playerFor(abs)!.src, embed); return; }
    const share = shareVideo(abs);
    if (share) { if (share.url !== base) found.set(share.url, share); return; }
    if (kind === "iframe") return;
    const ext = extOf(abs);
    // Meta/JSON-LD streams may have no extension; keep those, skip extension-less anchors.
    if (!ext && kind === "link") return;
    if (found.has(abs)) return;
    found.set(abs, { url: abs, filename: filenameOf(abs), format: ext ?? "video", kind, sizeBytes: null });
  };

  const attr = (tag: string, name: string) =>
    tag.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i"))?.[1] ??
    tag.match(new RegExp(`${name}\\s*=\\s*'([^']*)'`, "i"))?.[1];

  // Meta tags: og:video*, twitter:player:stream, og:image poster, og:title
  let poster: string | null = null;
  let title = "";
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const prop = (attr(tag, "property") ?? attr(tag, "name") ?? "").toLowerCase();
    const content = attr(tag, "content");
    if (!content) continue;
    if (["og:video", "og:video:url", "og:video:secure_url", "twitter:player:stream"].includes(prop)) add(content, "page video");
    else if (prop === "og:image" && !poster) { try { poster = new URL(decodeEntities(content), base).toString(); } catch { /* ignore */ } }
    else if (prop === "og:title" && !title) title = decodeEntities(content);
  }
  if (!title) title = decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? "");

  // <video src> and <source src>
  for (const m of html.matchAll(/<(?:video|source)\b[^>]*>/gi)) add(attr(m[0], "src"), "page video");
  for (const m of html.matchAll(/<iframe\b[^>]*>/gi)) add(attr(m[0], "src"), "iframe");
  // Anchor links to video files (album / gallery pages)
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) add(attr(m[0], "href"), "link");
  // JSON-LD contentUrl / embedUrl-ish direct files
  for (const m of html.matchAll(/"(?:contentUrl|embedUrl)"\s*:\s*"([^"]+)"/gi)) add(m[1], "page video");
  // Public player configurations can contain relative or JSON-escaped
  // URLs. Treat markup strictly as data, never evaluate page scripts.
  const normalized = html.replace(/\\u002[fF]/g, "/").replace(/\\u0026/g, "&")
    .replace(/\\u003[dD]/g, "=").replace(/\\\//g, "/")
    .replace(/\\u0022/g, '"').replace(/\\"/g, '"');
  for (const m of normalized.matchAll(/(?:^|[,\s{])["']?(?:file|src|hls|dash|manifestUrl|playbackUrl|videoUrl|streamUrl|contentUrl|embedUrl|url)["']?\s*[:=]\s*["']([^"'<>\s]+)["']/gi)) {
    const candidate = m[1];
    if (candidate && (/\.(?:mp4|webm|mov|m4v|m3u8|mpd)(?:[?#]|$)/i.test(candidate) || isShareLink(candidate))) {
      add(candidate, "player source");
    }
  }
  for (const m of normalized.matchAll(/\bdata-(?:src|file|hls|stream|video|url)=["']([^"']+)["']/gi)) {
    if (m[1] && (/\.(?:mp4|webm|mov|m4v|m3u8|mpd)(?:[?#]|$)/i.test(m[1]) || isShareLink(m[1]))) add(m[1], "player source");
  }
  // Any other direct video file URL mentioned in the page (players, JSON blobs)
  for (const m of normalized.matchAll(/https?:\/\/[^\s"'<>\\]+?\.(?:mp4|webm|mov|m4v|mkv|m3u8|mpd)(?=[?#\s"'<>\\),]|$)(?:\?[^\s"'<>\\]*)?/gi)) add(m[0], "page video");

  return { videos: [...found.values()].slice(0, 100), title, poster };
}

// Bound the actual response read, even when a share link returns binary data.
async function readPage(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let remaining = 4_000_000;
  let text = "";
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.byteLength;
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function fetchOne(sourceUrl: string): Promise<Group> {
  let parsed: URL;
  try { parsed = new URL(sourceUrl); } catch {
    return { sourceUrl, title: sourceUrl, poster: null, videos: [], error: "Paste a full https:// link." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { sourceUrl, title: sourceUrl, poster: null, videos: [], error: "Only http/https links work." };
  }
  if (isPrivateHost(parsed.hostname)) {
    return { sourceUrl, title: sourceUrl, poster: null, videos: [], error: "Use a public video URL." };
  }
  if (isVidaraHost(parsed.hostname) && /^\/v\/*$/i.test(parsed.pathname)) {
    return { sourceUrl, title: "Vidara", poster: null, videos: [],
      error: "Paste the full Vidara link." };
  }
  const share = shareVideo(sourceUrl);
  if (share) return { sourceUrl, title: share.filename, poster: null, videos: [share], error: null };
  const embed = embedVideo(sourceUrl);
  if (embed) return { sourceUrl, title: embed.filename, poster: null, videos: [embed], error: null };
  const site = blockedSiteName(parsed.hostname);
  const directExt = extOf(sourceUrl);
  try {
    if (directExt) {
      const size = isManifest(directExt) ? null : await headSize(sourceUrl);
      return {
        sourceUrl, title: filenameOf(sourceUrl), poster: null, error: null,
        videos: [{ url: sourceUrl, filename: filenameOf(sourceUrl), format: directExt, kind: isManifest(directExt) ? "stream" : "direct file", sizeBytes: size }],
      };
    }
    const res = await safeFetch(sourceUrl, { method: "GET" }, 20000);
    const finalUrl = (res as Response & { finalUrl?: string }).finalUrl ?? sourceUrl;
    const contentType = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    const manifest = /mpegurl/i.test(contentType) ? "m3u8" : /dash\+xml/i.test(contentType) ? "mpd" : null;
    if (res.ok && (manifest || contentType.startsWith("video/"))) {
      await res.body?.cancel().catch(() => {});
      const len = Number(res.headers.get("content-length"));
      const formats: Record<string, string> = { "video/quicktime": "mov", "video/ogg": "ogv", "video/x-m4v": "m4v" };
      const format = manifest ?? extOf(finalUrl) ?? formats[contentType] ?? contentType.split("/")[1] ?? "video";
      return {
        sourceUrl, title: filenameOf(finalUrl), poster: null, error: null,
        videos: [{ url: finalUrl, filename: filenameOf(finalUrl), format, kind: manifest ? "stream" : "direct file",
          sizeBytes: Number.isFinite(len) && len > 0 ? len : null }],
      };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { sourceUrl, title: parsed.hostname, poster: null, videos: [], error: site ? `${site} blocks fetching (HTTP ${res.status}).` : `Couldn't fetch that page (HTTP ${res.status}).` };
    }
    const html = await readPage(res);
    const { videos, title, poster } = extractVideos(html, finalUrl);
    if (videos.length === 0) {
      return {
        sourceUrl, title: title || parsed.hostname, poster, videos: [],
        error: site
          ? `No video found on this ${site} page.`
          : "No video found on that page.",
      };
    }
    // Fill in sizes for the first 30 (parallel HEADs, best-effort).
    await Promise.all(videos.filter(v => !streamOnly(v.format)).slice(0, 30).map(async (v) => { v.sizeBytes = await headSize(v.url, finalUrl); }));
    return { sourceUrl, title: title || parsed.hostname, poster, videos, error: null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      sourceUrl, title: parsed.hostname, poster: null, videos: [],
      error: msg.includes("private") || msg === "Only http/https links work."
        ? msg
        : site ? `${site} blocks fetching.` : "Couldn't fetch that link.",
    };
  }
}

const PREVIEW_MIME: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/x-m4v", mov: "video/quicktime",
  webm: "video/webm", ogv: "video/ogg",
};
const PREVIEW_MAX_BYTES = 96 * 1024 * 1024;

async function previewKey(url: string, ext: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `previews/${hex}.${ext}`;
}

type PreviewResult = { ok: boolean; previewUrl: string | null; error: string | null; sizeBytes: number | null };

async function preparePreview(
  blobs: { put: (k: string, d: ArrayBuffer, o?: { contentType?: string }) => Promise<void>;
           getUrl: (k: string) => Promise<string>;
           head: (k: string) => Promise<{ sizeBytes: number } | null>;
           list: (p?: string) => Promise<{ key: string; createdAtMs: number }[]>;
           delete: (k: string) => Promise<void> },
  url: string, sourceUrl: string | undefined,
): Promise<PreviewResult> {
  const fail = (error: string): PreviewResult => ({ ok: false, previewUrl: null, error, sizeBytes: null });
  let parsed: URL;
  try { parsed = new URL(url); } catch { return fail("Link expired. Fetch again."); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fail("Only http/https links can preview.");
  const ext = extOf(url);
  if (ext && !PREVIEW_MIME[ext]) {
    return fail(`.${ext} can't play here. Use Download.`);
  }
  // Serve the preview from this space's own origin: the sandboxed page blocks
  // external media URLs, and many hosts also hotlink-protect the raw file.
  const key = await previewKey(url, ext ?? "mp4");
  try {
    const cached = await blobs.head(key);
    if (cached) return { ok: true, previewUrl: await blobs.getUrl(key), error: null, sizeBytes: cached.sizeBytes };
  } catch { /* cache miss path below */ }
  // Download with automatic retry: a dropped socket (ECONNRESET etc.)
  // resumes from the byte offset already received via Range, with backoff,
  // instead of failing the preview.
  const chunks: Uint8Array[] = [];
  let total = 0;
  let contentType = "";
  let lastStatus = 0;
  let expected: number | null = null;
  let complete = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(Math.min(4000, 500 * 2 ** attempt));
    let res: Response;
    try {
      const headers = refererHeaders(sourceUrl);
      if (total > 0) headers.range = `bytes=${total}-`;
      res = await safeFetch(url, { method: "GET", headers }, 120_000);
    } catch {
      continue; // transient reset/timeout: fresh connection, resume offset
    }
    lastStatus = res.status;
    if (res.status === 429 || res.status >= 500) { await res.body?.cancel().catch(() => {}); continue; }
    if (!res.ok && res.status !== 206) {
      return fail(`Host answered ${res.status} — link may have expired. Fetch again.`);
    }
    if (total > 0 && res.status === 200) {
      // Host ignored Range on resume: restart from scratch with this body.
      chunks.length = 0;
      total = 0;
    }
    contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.startsWith("text/html") || contentType.startsWith("application/json")) {
      await res.body?.cancel().catch(() => {});
      return fail("Returned a page instead of a video. Fetch again.");
    }
    const declared = Number(res.headers.get("content-length"));
    if (res.status === 206) {
      const range = parseRange(res);
      if (!range || range.start !== total || (expected !== null && expected !== range.total)) {
        await res.body?.cancel().catch(() => {});
        return fail("Inconsistent video data. Fetch again.");
      }
      expected = range.total;
    } else {
      expected = declared > 0 ? declared : null;
    }
    if (expected !== null && expected > PREVIEW_MAX_BYTES) {
      await res.body?.cancel().catch(() => {});
      return fail(`${Math.round(expected / 1024 / 1024)} MB — too big to preview. Use Download.`);
    }
    const reader = res.body?.getReader();
    if (!reader) continue;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > PREVIEW_MAX_BYTES) {
          await reader.cancel().catch(() => {});
          return fail("Over 96 MB — too big to preview. Use Download.");
        }
        chunks.push(value);
      }
      if (expected !== null && total !== expected) continue;
      complete = true;
      break;
    } catch {
      continue; // dropped mid-body: resume from `total`
    }
  }
  if (!complete || total === 0) {
    return fail(lastStatus && total === 0
      ? `Couldn't load video (host answered ${lastStatus}). Try again.`
      : `Couldn't load video. ${CONNECTION_DROPPED}`);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  const mime = (ext && PREVIEW_MIME[ext]) || (contentType.startsWith("video/") ? contentType.split(";")[0] ?? "video/mp4" : "video/mp4");
  await blobs.put(key, bytes.buffer as ArrayBuffer, { contentType: mime });
  // Keep preview storage bounded: drop the oldest beyond the newest 40.
  try {
    const all = await blobs.list("previews/");
    if (all.length > 40) {
      const oldest = [...all].sort((a, b) => a.createdAtMs - b.createdAtMs).slice(0, all.length - 40);
      await Promise.all(oldest.filter((b) => b.key !== key).map((b) => blobs.delete(b.key).catch(() => {})));
    }
  } catch { /* pruning is best-effort */ }
  return { ok: true, previewUrl: await blobs.getUrl(key), error: null, sizeBytes: total };
}

// --- Progressive preview streaming -------------------------------------------
// The old preview downloaded the whole file into blob storage before playback
// could start, so a 30 MB video meant ~14 s of spinner (measured) and big
// album files felt laggy. The runtime has no custom HTTP route for a Range
// passthrough, so instead the server fetches byte ranges from the source
// (206 Partial Content upstream) and the client starts playing from the
// first chunk while later chunks stream in behind it.

const CHUNK_MAX_BYTES = 4 * 1024 * 1024;

function refererHeaders(sourceUrl: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { accept: "video/*,*/*", "accept-encoding": "identity" };
  if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) headers.referer = sourceUrl;
  return headers;
}

function parseRange(res: Response) {
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(res.headers.get("content-range")?.trim() ?? "");
  if (!match) return null;
  const start = Number(match[1]), end = Number(match[2]), total = Number(match[3]);
  if (!Number.isSafeInteger(total) || start > end || end >= total) return null;
  return { start, end, total };
}

type RangeResult = {
  status: number;
  rangeSupported: boolean;
  totalSize: number | null;
  contentType: string | null;
  bytes: Uint8Array;
  error: string | null;
};

/**
 * Fetch one byte range from the source, retrying dropped connections
 * server-side (fresh connection, backoff, resume from the offset already
 * received) so a transient socket reset never reaches the user. Never
 * buffers more than asked for.
 */
async function fetchRange(
  url: string, sourceUrl: string | undefined, start: number, end: number, timeoutMs: number,
): Promise<RangeResult> {
  const want = end - start + 1;
  const fail = (error: string, status = 0): RangeResult => ({
    status, rangeSupported: false, totalSize: null, contentType: null, bytes: new Uint8Array(0), error,
  });
  const bytes = new Uint8Array(want);
  let received = 0;
  let totalSize: number | null = null;
  let contentType: string | null = null;
  // A short 206 (e.g. CDN response cap) is progress. Resume resets at
  // the first missing byte. Never accept a truncated final chunk.
  let failures = 0;
  for (let request = 0; request < 32 && failures < 3; request++) {
    if (failures) await sleep(250 * 2 ** (failures - 1));
    const offset = start + received;
    let res: Response;
    try {
      res = await safeFetch(url, {
        method: "GET",
        headers: { ...refererHeaders(sourceUrl), range: `bytes=${offset}-${end}` },
      }, timeoutMs);
    } catch {
      failures++;
      continue;
    }
    const cancel = () => res.body?.cancel().catch(() => {});
    if (res.status === 429 || res.status >= 500) {
      await cancel();
      failures++;
      continue;
    }
    contentType = res.headers.get("content-type")?.toLowerCase().split(";")[0] || null;
    if (res.status !== 200 && res.status !== 206) {
      await cancel();
      return fail(`Host answered ${res.status}. Fetch again.`, res.status);
    }
    if (contentType === "text/html" || contentType === "application/json") {
      await cancel();
      return fail("Returned a page instead of a video. Fetch again.", res.status);
    }
    if (res.status === 200) {
      await cancel();
      const size = Number(res.headers.get("content-length"));
      return { status: 200, rangeSupported: false, totalSize: size > 0 ? size : null,
        contentType, bytes: new Uint8Array(), error: null };
    }
    const range = parseRange(res);
    if (!range || range.start !== offset || range.end > end ||
        (totalSize !== null && range.total !== totalSize)) {
      await cancel();
      return fail("Inconsistent video data. Fetch again.", 206);
    }
    totalSize = range.total;
    const reader = res.body?.getReader();
    if (!reader) { failures++; continue; }
    try {
      while (start + received <= range.end) {
        const { done, value } = await reader.read();
        if (done) break;
        if (start + received + value.length > range.end + 1) {
          return fail("Invalid video data. Fetch again.", 206);
        }
        bytes.set(value, received);
        received += value.length;
      }
    } catch {
      // Resume below with the verified prefix, including after a socket reset.
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (start + received === Math.min(end + 1, totalSize)) {
      return { status: 206, rangeSupported: true, totalSize, contentType,
        bytes: bytes.subarray(0, received), error: null };
    }
    if (start + received <= range.end) failures++;
  }
  return fail(CONNECTION_DROPPED);
}

type TopBox = { type: string; start: number; size: number; headerSize: number };

/** Parse top-level MP4/MOV boxes from a head slice (offsets are absolute). */
function parseTopBoxes(bytes: Uint8Array, baseOffset: number, fileSize: number | null): TopBox[] {
  const boxes: TopBox[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;
  while (off + 8 <= bytes.length && boxes.length < 32) {
    let size = view.getUint32(off);
    const type = String.fromCharCode(bytes[off + 4] ?? 0, bytes[off + 5] ?? 0, bytes[off + 6] ?? 0, bytes[off + 7] ?? 0);
    let headerSize = 8;
    if (size === 1) {
      if (off + 16 > bytes.length) break;
      size = Number(view.getBigUint64(off + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = fileSize !== null ? fileSize - (baseOffset + off) : bytes.length - off;
    }
    if (!/^[\x20-\x7e]{4}$/.test(type) || size < headerSize) break;
    boxes.push({ type, start: baseOffset + off, size, headerSize });
    if (off + size > bytes.length) break; // box extends past this slice
    off += size;
  }
  return boxes;
}

/** Find a plausible moov box inside a tail slice (moov-at-end files). */
function findMoovInTail(bytes: Uint8Array, tailStart: number, totalSize: number): { start: number; size: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let best: { start: number; size: number } | null = null;
  for (let i = 4; i + 4 <= bytes.length; i++) {
    if (bytes[i] !== 0x6d || bytes[i + 1] !== 0x6f || bytes[i + 2] !== 0x6f || bytes[i + 3] !== 0x76) continue; // "moov"
    const boxStart = i - 4;
    let size = view.getUint32(boxStart);
    let headerSize = 8;
    if (size === 1 && boxStart + 16 <= bytes.length) { size = Number(view.getBigUint64(boxStart + 8)); headerSize = 16; }
    if (size < headerSize + 8 || size > 16 * 1024 * 1024) continue;
    const absStart = tailStart + boxStart;
    if (absStart + size > totalSize) continue;
    // Prefer a moov that ends exactly at EOF (the usual layout).
    if (!best || absStart + size === totalSize) best = { start: absStart, size };
    if (absStart + size === totalSize) break;
  }
  return best;
}

type PreviewInfo = {
  ok: boolean; error: string | null; cachedUrl: string | null;
  totalSize: number | null; contentType: string | null; rangeSupported: boolean;
  moovPosition: "front" | "end" | "unknown"; moovStart: number | null;
  moovSize: number | null; mdatStart: number | null;
};

async function previewInfo(
  blobs: { getUrl: (k: string) => Promise<string>; head: (k: string) => Promise<{ sizeBytes: number } | null> },
  url: string, sourceUrl: string | undefined,
): Promise<PreviewInfo> {
  const base: PreviewInfo = {
    ok: false, error: null, cachedUrl: null, totalSize: null, contentType: null,
    rangeSupported: false, moovPosition: "unknown", moovStart: null, moovSize: null, mdatStart: null,
  };
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ...base, error: "Link expired. Fetch again." }; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ...base, error: "Only http/https links can preview." };
  const ext = extOf(url);
  if (ext && !PREVIEW_MIME[ext]) {
    return { ...base, error: `.${ext} can't play here. Use Download.` };
  }
  // Instant replay: a previously cached copy in own-origin storage. Still
  // probe the source layout below so the client can stream fresh if the
  // cached copy turns out unreachable in-page.
  let cachedUrl: string | null = null;
  let cachedSize: number | null = null;
  try {
    const key = await previewKey(url, ext ?? "mp4");
    const cached = await blobs.head(key);
    if (cached) { cachedUrl = await blobs.getUrl(key); cachedSize = cached.sizeBytes; }
  } catch { /* cache miss: stream below */ }

  const head = await fetchRange(url, sourceUrl, 0, 65535, 12_000);
  if (head.error) {
    if (cachedUrl) return { ...base, ok: true, cachedUrl, totalSize: cachedSize };
    return { ...base, error: head.error };
  }
  const totalSize = head.totalSize;
  const info: PreviewInfo = {
    ...base, ok: true, cachedUrl, totalSize: totalSize ?? cachedSize, contentType: head.contentType,
    rangeSupported: head.rangeSupported,
  };
  if (totalSize !== null && totalSize > PREVIEW_MAX_BYTES) {
    return { ...info, ok: false, error: `${Math.round(totalSize / 1024 / 1024)} MB — too big to preview. Use Download.` };
  }
  if (!info.rangeSupported) return info; // client falls back to whole-file load
  if (ext === "mp4" || ext === "m4v" || ext === "mov" || ext === null) {
    const boxes = parseTopBoxes(head.bytes, 0, totalSize);
    const moov = boxes.find((b) => b.type === "moov");
    const mdat = boxes.find((b) => b.type === "mdat");
    if (mdat) info.mdatStart = mdat.start;
    if (moov) {
      info.moovPosition = mdat && moov.start > mdat.start ? "end" : "front"; info.moovStart = moov.start; info.moovSize = moov.size;
    } else if (mdat && totalSize !== null && totalSize > 65536) {
      // Use mdat's length to locate a trailing index even when it is
      // much larger than the tail scan. Only its header is needed here.
      const next = mdat.start + mdat.size;
      if (next + 8 <= totalSize) {
        const index = await fetchRange(url, sourceUrl, next, Math.min(next + 4095, totalSize - 1), 12_000);
        const box = parseTopBoxes(index.bytes, next, totalSize).find(b => b.type === "moov");
        if (box && box.start + box.size <= totalSize) {
          info.moovPosition = "end"; info.moovStart = box.start; info.moovSize = box.size;
          return info;
        }
      }
      const tailLen = Math.min(256 * 1024, totalSize);
      const tail = await fetchRange(url, sourceUrl, totalSize - tailLen, totalSize - 1, 30_000);
      if (!tail.error && tail.bytes.length > 0) {
        const found = findMoovInTail(tail.bytes, totalSize - tail.bytes.length, totalSize);
        if (found) { info.moovPosition = "end"; info.moovStart = found.start; info.moovSize = found.size; }
      }
    }
  }
  return info;
}

// Only follow publicly referenced player pages for the same provider.
// Never guess media endpoints, run scripts, or forward cookies.
async function resolveShare(url: string, failedUrls: string[] = []) {
  const share = shareFor(url);
  if (share?.name === "StreamFile") url = url.split("#")[0] ?? url;
  const fail = (error: string) => ({ video: null, referer: url, error });
  if (!share) return fail("Unsupported video share link.");
  const seen = new Set<string>();
  let current = url;
  try {
    while (!seen.has(current) && seen.size < 2) {
      seen.add(current);
      const headers = refererHeaders(seen.size > 1 ? url : undefined);
      headers.accept = "text/html,application/xhtml+xml,video/*,*/*";
      if (failedUrls.length) headers["cache-control"] = "no-cache";
      const res = await safeFetch(current, { method: "GET", headers }, 12000);
      const page = (res as Response & { finalUrl?: string }).finalUrl ?? current;
      const type = res.headers.get("content-type")?.toLowerCase().split(";")[0] ?? "";
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        if (res.status === 404 || res.status === 410) {
          return fail(share.name + " couldn’t find this video (HTTP " + res.status + ").");
        }
        if (res.status === 401 || res.status === 403) {
          return fail(share.name + " denied access (HTTP " + res.status + ").");
        }
        if (res.status === 429) return fail(share.name + " is limiting requests (HTTP 429). Try later.");
        return fail(share.name + " returned HTTP " + res.status + ". Try again.");
      }
      const format = /mpegurl/.test(type) ? "m3u8" : /dash\+xml/.test(type) ? "mpd"
        : type.startsWith("video/") ? (extOf(page) ?? "video") : null;
      if (format) {
        await res.body?.cancel().catch(() => {});
        return { video: { url: page, format, filename: filenameOf(page), kind: "stream", sizeBytes: null },
          referer: current, error: null };
      }
      const { videos } = extractVideos(await readPage(res), page);
      const native = videos.filter(v => !failedUrls.includes(v.url) &&
        ["mp4", "webm", "m4v", "mov", "ogv", "video", "m3u8", "mpd"].includes(v.format));
      const video = native.find(v => isManifest(v.format)) ?? native.find(v => v.format !== "video") ?? native[0];
      if (video) return { video, referer: page, error: null };
      const next = videos.find(v => {
        const child = shareFor(v.url);
        return child?.name === share.name && child.id === share.id && !seen.has(v.url);
      });
      if (!next) break;
      current = next.url;
    }
  } catch { return fail(`Couldn’t reach ${share.name}. Try again.`); }
  if (failedUrls.length) return fail(share.name + " video file is gone (HTTP 404/410). Try Open original.");
  return fail(`No public video source on ${share.name}.`);
}

export const Actions = {
  resolveShare: defineAction({
    description: "Find a publicly listed native playback source on a StreamFile or Vidara share page.",
    request: z.object({
      url: z.string().trim().min(1).max(4000),
      failedUrls: z.array(z.string().max(4000)).max(2).optional(),
    }),
    response: z.object({ video: videoSchema.nullable(), referer: z.string(), error: z.string().nullable() }),
    async handler(_ctx, args) { return resolveShare(args.url, args.failedUrls); },
  }),

  previewInfo: defineAction({
    description: "Probes one video file for progressive preview: returns a cached own-origin URL if present, else file size, Range support, and MP4 moov/mdat layout so playback can start from the first chunk.",
    request: z.object({ url: z.string().trim().min(1).max(4000), sourceUrl: z.string().trim().max(4000).optional() }),
    response: z.object({
      ok: z.boolean(), error: z.string().nullable(), cachedUrl: z.string().nullable(),
      totalSize: z.number().nullable(), contentType: z.string().nullable(), rangeSupported: z.boolean(),
      moovPosition: z.enum(["front", "end", "unknown"]), moovStart: z.number().nullable(),
      moovSize: z.number().nullable(), mdatStart: z.number().nullable(),
    }),
    async handler(ctx, args) {
      return previewInfo(ctx.blobs, args.url, args.sourceUrl);
    },
  }),

  previewChunk: defineAction({
    description: "Fetches one byte range of a video file from its source (upstream 206 Range request) and returns it base64-encoded, so the client can start playing from early chunks while the rest streams in.",
    request: z.object({
      url: z.string().trim().min(1).max(4000),
      sourceUrl: z.string().trim().max(4000).optional(),
      start: z.number().int().min(0),
      end: z.number().int().min(0),
    }),
    response: z.object({
      ok: z.boolean(), error: z.string().nullable(), dataBase64: z.string(),
      start: z.number(), end: z.number(), totalSize: z.number().nullable(),
      contentType: z.string().nullable(), rangeSupported: z.boolean(),
    }),
    async handler(_ctx, args) {
      const fail = (error: string) => ({
        ok: false, error, dataBase64: "", start: args.start, end: args.start - 1,
        totalSize: null, contentType: null, rangeSupported: false,
      });
      let parsed: URL;
      try { parsed = new URL(args.url); } catch { return fail("Link expired. Fetch again."); }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fail("Only http/https links can preview.");
      if (args.end < args.start || args.end - args.start + 1 > CHUNK_MAX_BYTES) return fail("Invalid preview chunk range.");
      const ext = extOf(args.url);
      if (ext && !PREVIEW_MIME[ext]) return fail(`.${ext} can't play here. Use Download.`);
      const r = await fetchRange(args.url, args.sourceUrl, args.start, args.end, 20_000);
      if (r.error) return fail(r.error);
      if (!r.rangeSupported) return fail("Host stopped supporting ranges.");
      return {
        ok: true, error: null, dataBase64: toBase64(r.bytes),
        start: args.start, end: args.start + r.bytes.length - 1,
        totalSize: r.totalSize, contentType: r.contentType, rangeSupported: r.rangeSupported,
      };
    },
  }),

  preparePreview: defineAction({
    description: "Loads one found video file through this server's own storage so the in-page preview can actually play it (external media URLs are blocked in the sandboxed page), returning an own-origin preview URL or a clear error.",
    request: z.object({ url: z.string().trim().min(1).max(4000), sourceUrl: z.string().trim().max(4000).optional() }),
    response: z.object({
      ok: z.boolean(), previewUrl: z.string().nullable(),
      error: z.string().nullable(), sizeBytes: z.number().nullable(),
    }),
    async handler(ctx, args) {
      return preparePreview(ctx.blobs, args.url, args.sourceUrl);
    },
  }),

  fetchVideos: defineAction({
    description: "Fetches one or more pasted public video/album links server-side and extracts real downloadable video files. History stays in the visitor's browser only.",
    request: z.object({ urlsText: z.string().trim().min(1, "Paste a link first.").max(4000) }),
    response: z.object({ groups: z.array(groupSchema) }),
    async handler(_ctx, args) {
      const urls = [...new Set(args.urlsText.split(/\s+|,(?=https?:\/\/)/i).map((s) => s.trim()).filter(Boolean))].slice(0, 10);
      // Privacy: history is per-browser (localStorage) only. The server
      // never stores or returns anyone's fetch history.
      const groups = await Promise.all(urls.map((url) => fetchOne(url)));
      return { groups };
    },
  }),

  listHistory: defineAction({
    description: "History is per-browser (localStorage) only, so the server always returns an empty list.",
    request: z.object({}),
    response: z.object({
      items: z.array(z.object({
        id: z.number(), sourceUrl: z.string(), title: z.string(),
        videos: z.array(videoSchema), error: z.string().nullable(), createdAt: z.string(),
      })),
    }),
    async handler() {
      // Per-browser history only: the server keeps none.
      return { items: [] };
    },
  }),

  deleteHistory: defineAction({
    description: "Deletes one history entry.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler() {
      return { ok: true };
    },
  }),

  clearHistory: defineAction({
    description: "Clears all saved fetch history.",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler() {
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
