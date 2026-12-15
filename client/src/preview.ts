import { isManifest } from "../../server/src/providers.js";
import { api, type ApiResponse } from "./api.js";
import { MediaPipeline, mediaConstructor } from "./media.js";

type Info = ApiResponse<typeof api, "previewInfo">;
type Video = ApiResponse<typeof api, "fetchVideos">["groups"][number]["videos"][number];
const MiB = 1024 * 1024;
const FIRST = 384 * 1024;
const STEP = MiB;
const MIME: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime",
  webm: "video/webm", ogv: "video/ogg", video: "video/mp4",
};
export const playable = (format: string) => Object.hasOwn(MIME, format) || isManifest(format) || format === "embed" || format === "share";

export type PlayerState = {
  phase: "idle" | "loading" | "ready" | "error";
  note: string;
  waiting: boolean;
  holding: boolean;
  playing: boolean;
  muted: boolean;
  ended: boolean;
  interrupted: boolean;
};
export const idle: PlayerState = {
  phase: "idle", note: "", waiting: false, holding: false, playing: false,
  muted: false, ended: false, interrupted: false,
};

// Keep at most one small replay in memory across cards. A switched-away
// player releases its source buffers, object URLs and outstanding work.
let replay: { key: string; blob: Blob } | undefined;
let active: Preview | undefined;

function decode(data: string) {
  const native = (Uint8Array as typeof Uint8Array & { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (native) return native(data);
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

class SourceError extends Error {}

export class Preview {
  private state = idle;
  private controller = new AbortController();
  private media?: MediaPipeline;
  private objectUrl?: string;
  private original?: Blob;
  private position = 0;
  private wantsPlay = true;
  private started = false;
  private recover?: () => void;
  private retryGate?: Promise<void>;
  private adaptive?: import("shaka-player").default.Player;
  private external = false;
  private readonly request: { url: string; sourceUrl: string };

  constructor(private el: HTMLVideoElement, private video: Video, sourceUrl: string,
              private render: (s: PlayerState) => void) {
    active?.stop(true);
    active = this;
    this.request = { url: video.url, sourceUrl };
    const listen = (type: string, fn: () => void) =>
      el.addEventListener(type, fn, { signal: this.controller.signal });
    listen("play", () => {
      this.wantsPlay = true;
      this.started = true;
      this.update({ playing: true, ended: false, holding: false });
    });
    listen("pause", () => {
      if (!el.error && !el.ended && this.state.phase === "ready" && !el.paused) return;
      if (!el.error && this.state.phase === "ready") this.wantsPlay = false;
      this.update({ playing: false, waiting: false });
    });
    listen("waiting", () => { if (!el.paused) this.update({ waiting: true }); });
    listen("playing", () => this.update({ waiting: false, playing: true }));
    listen("canplay", () => this.update({ waiting: false }));
    listen("volumechange", () => this.update({ muted: el.muted }));
    listen("ended", () => this.update({ ended: true, waiting: false, playing: false }));
    listen("error", () => {
      if (!el.error || this.state.phase === "error") return;
      if (this.external) this.externalError();
      else if (this.media) this.fallback();
      else if (this.objectUrl) {
        replay = undefined;
        this.fail("Can’t play here. Use Download or Open original.");
      }
    });
    this.update({ phase: "loading", note: "Loading…" });
    if (video.format === "embed") {
      this.update({ phase: "ready", note: "" });
      return;
    }
    if (isManifest(video.format)) {
      this.external = true;
      void this.playManifest().catch(error => this.externalError(error));
      return;
    }
    void this.load().catch(error => {
      if (active === this) this.fail(error instanceof SourceError ? error.message :
        "Connection interrupted. Try again.");
    });
  }

  private externalError(error?: unknown) {
    if (active !== this) return;
    const code = (error as { code?: unknown } | null)?.code;
    const label = this.video.format === "m3u8" ? "HLS" : this.video.format === "mpd" ? "DASH" : "Video";
    // Report only numerical diagnostics. Player errors may contain signed URLs.
    const reason = typeof code === "number" ? " (player code " + code + ")" :
      this.el.error ? " (browser code " + this.el.error.code + ")" : "";
    this.fail(label + " playback failed" + reason + ". Try Open original.");
  }

  private async playManifest() {
    const hls = this.video.format === "m3u8";
    this.update({ phase: "ready", note: "Connecting…", waiting: true });
    if (hls && this.el.canPlayType("application/vnd.apple.mpegurl")) {
      this.el.src = this.video.url;
    } else {
      const { default: shaka } = await import("shaka-player");
      if (active !== this) return;
      shaka.polyfill.installAll();
      if (!shaka.Player.isBrowserSupported()) throw new Error("Unsupported player");
      const player = new shaka.Player();
      this.adaptive = player;
      player.addEventListener("error", (event) => {
        const detail = (event as unknown as { detail: { severity: number } }).detail;
        if (detail.severity === shaka.util.Error.Severity.CRITICAL) this.externalError(detail);
      });
      await player.attach(this.el);
      if (active !== this) return;
      await player.load(this.video.url, null, hls ? "application/x-mpegURL" : "application/dash+xml");
    }
    if (active !== this) return;
    this.update({ note: "", waiting: false });
    this.play(false);
  }

  private update(patch: Partial<PlayerState>) {
    if (active !== this) return;
    this.state = { ...this.state, ...patch };
    this.render(this.state);
  }

  private release() {
    void this.adaptive?.destroy().catch(() => {});
    this.adaptive = undefined;
    this.media?.close();
    this.media = undefined;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = undefined;
    this.el.pause();
    this.el.removeAttribute("src");
    this.el.load();
  }

  stop(reset = false) {
    if (active !== this) return;
    active = undefined;
    this.controller.abort();
    this.recover?.();
    this.release();
    this.original = undefined;
    if (reset) this.render(idle);
  }

  private fail(note: string) {
    this.update({ ...idle, phase: "error", note });
    this.stop();
  }

  resume() { this.recover?.(); }

  play(manual = true) {
    if (active !== this) return;
    const el = this.el;
    if (this.state.ended) el.currentTime = 0;
    this.started = this.wantsPlay = true;
    this.update({ holding: false, ended: false });
    el.muted = false;
    void el.play().catch(async error => {
      if (active !== this || !this.wantsPlay || this.state.phase !== "ready") return;
      if (!manual && error.name === "NotAllowedError") {
        el.muted = true;
        try { await el.play(); return; } catch { /* Show the tap target. */ }
      }
      this.update({ playing: false, waiting: false });
    });
  }

  private showBlob(blob: Blob) {
    if (active !== this) return;
    if (blob.size <= 32 * MiB) replay = { key: this.video.url, blob };
    this.objectUrl = URL.createObjectURL(blob);
    this.el.src = this.objectUrl;
    this.update({ ...idle, phase: "ready", note: "" });
    if (this.position > 0) this.el.currentTime = this.position;
    if (this.wantsPlay) this.play(false);
  }

  private fallback() {
    // On unsupported codecs, quota errors or MSE decoding failures, finish
    // the existing transfer and hand the browser the original file once.
    this.position = this.el.currentTime;
    this.update({ ...idle, phase: "loading", note: "Loading…" });
    this.release();
    if (this.original) this.showBlob(this.original);
  }

  private async readBlob(url: string, mime: string, size: number | null) {
    const res = await fetch(url, { signal: this.controller.signal });
    if (!res.ok || res.headers.get("content-type")?.startsWith("text/")) throw new Error();
    const file = await res.blob();
    if (!file.size || (size && file.size !== size)) throw new Error();
    return file.slice(0, file.size, mime);
  }

  private async range(start: number, end: number, total: number) {
    const signal = this.controller.signal;
    const request = { ...this.request };
    for (;;) {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 400 * attempt));
        signal.throwIfAborted();
        try {
          if (request.url !== this.request.url) throw new Error("Source changed");
          const result = await api.previewChunk({ ...request, start, end });
          signal.throwIfAborted();
          if (!result.ok) {
            if (/expired|answered 4|inconsistent|invalid|instead of|stopped supporting/i.test(result.error ?? "")) {
              throw new SourceError(result.error ?? "Fetch again.");
            }
            continue;
          }
          const bytes = decode(result.dataBase64);
          if (result.rangeSupported && result.totalSize === total && result.start === start &&
              result.end === end && bytes.length === end - start + 1) return bytes;
          throw new SourceError("File changed. Fetch again.");
        } catch (error) {
          signal.throwIfAborted();
          if (request.url !== this.request.url) throw error;
          if (error instanceof SourceError) throw error;
        }
      }
      this.update({ interrupted: true, note: "Connection interrupted." });
      this.retryGate ??= new Promise<void>(resolve => { this.recover = resolve; });
      await this.retryGate;
      this.retryGate = undefined;
      this.recover = undefined;
      signal.throwIfAborted();
      this.update({ interrupted: false, note: "Reconnecting…" });
    }
  }

  private async load() {
    if (this.video.format !== "share") return this.loadFile();
    const url = this.video.url;
    const failedUrls: string[] = [];
    for (;;) {
      this.update({ note: failedUrls.length ? "Refreshing…" : "Loading…" });
      const result = await api.resolveShare({ url, failedUrls });
      this.controller.signal.throwIfAborted();
      if (!result.video) throw new SourceError(result.error ?? "Can’t play here. Open original.");
      if (failedUrls.includes(result.video.url)) {
        throw new SourceError("Video not found. Open original.");
      }
      this.video = result.video;
      this.request.url = result.video.url;
      this.request.sourceUrl = result.referer;
      if (isManifest(this.video.format)) {
        this.external = true;
        try { await this.playManifest(); } catch (error) { this.externalError(error); }
        return;
      }
      try {
        await this.loadFile();
        return;
      } catch (error) {
        this.controller.signal.throwIfAborted();
        // Only refresh a missing file before playback. Never splice bytes
        // from a different encoding into an existing playback buffer.
        if (this.started || failedUrls.length >= 2 || !(error instanceof SourceError) ||
            !/answered (404|410)\b/.test(error.message)) throw error;
        failedUrls.push(result.video.url);
        this.request.url = "";
        this.recover?.();
        this.update({ ...idle, phase: "loading" });
        this.release();
      }
    }
  }

  private async loadFile() {
    if (replay?.key === this.video.url) return this.showBlob(replay.blob);
    const signal = this.controller.signal;
    const info = await api.previewInfo(this.request);
    signal.throwIfAborted();
    if (info.totalSize && info.totalSize > 96 * MiB && this.video.url.startsWith("https://")) {
      // Native playback can seek over HTTP and does not need a full copy in RAM.
      this.external = true;
      this.el.src = this.video.url;
      this.update({ phase: "ready", note: "" });
      this.play(false);
      return;
    }
    if (!info.ok) throw new SourceError(info.error ?? "Couldn’t load video.");
    const mime = info.contentType?.startsWith("video/") ? info.contentType :
      MIME[this.video.format] ?? "video/mp4";
    if (!info.rangeSupported || !info.totalSize) {
      this.update({ note: "Loading…" });
      if (info.cachedUrl) {
        try { return this.showBlob(await this.readBlob(info.cachedUrl, mime, info.totalSize)); }
        catch { signal.throwIfAborted(); }
      }
      const file = await api.preparePreview(this.request);
      signal.throwIfAborted();
      if (!file.ok || !file.previewUrl) throw new SourceError(file.error ?? "Preview unavailable.");
      return this.showBlob(await this.readBlob(file.previewUrl, mime, file.sizeBytes));
    }
    await this.stream(info, info.totalSize, mime);
  }

  private async stream(info: Info, total: number, mime: string) {
    const signal = this.controller.signal;
    const ctor = mediaConstructor();
    const webm = mime === "video/webm";
    const mp4 = /video\/(mp4|x-m4v|quicktime)/.test(mime);
    if (total > FIRST && ctor && (webm || (mp4 && info.moovPosition !== "unknown"))) {
      try { this.media = new MediaPipeline(this.el, ctor, webm); }
      catch { /* The browser can still play a completed file. */ }
    }
    const parts: BlobPart[] = [];
    const began = performance.now();
    let received = 0;
    // Non-overlapping ranges, including a trailing moov fetched early.
    const tailStart = this.media && info.moovPosition === "end" && info.moovStart &&
      info.moovStart > FIRST && total - info.moovStart <= 4 * MiB ? info.moovStart : total;
    const ranges: { start: number; end: number; index: number }[] = [];
    for (let start = 0; start < tailStart;) {
      const end = Math.min(tailStart, start + (start ? STEP : FIRST)) - 1;
      ranges.push({ start, end, index: ranges.length });
      start = end + 1;
    }
    if (tailStart < total) ranges.splice(1, 0, { start: tailStart, end: total - 1, index: ranges.length });
    const pending = new Map<number, Promise<Uint8Array>>();
    let next = 0;
    for (let i = 0; i < ranges.length; i++) {
      // Only two RPCs ahead, even when an earlier range stalls.
      while (next < ranges.length && pending.size < 2) {
        const item = ranges[next]!;
        const job = this.range(item.start, item.end, total);
        void job.catch(() => {}); // awaited in file order below
        pending.set(next++, job);
      }
      const bytes = await pending.get(i)!;
      signal.throwIfAborted();
      pending.delete(i);
      const start = ranges[i]!.start;
      received += bytes.length;
      parts[ranges[i]!.index] = bytes as BlobPart;
      const last = received === total;
      if (this.media) {
        try { await this.media.push(bytes, start, last); }
        catch {
          signal.throwIfAborted();
          if (this.media) this.fallback();
        }
      }
      signal.throwIfAborted();
      if (last) this.original = new Blob(parts, { type: mime });
      const progress = `${Math.floor(received / total * 100)}% loaded`;
      if (!this.media) {
        if (this.original) this.showBlob(this.original);
        else this.update({ note: `Loading · ${progress}` });
        continue;
      }
      const buffered = this.el.buffered;
      const ahead = buffered.length ? buffered.end(0) - buffered.start(0) : 0;
      const duration = this.media.duration || this.el.duration;
      const rate = received * 1000 / Math.max(1, performance.now() - began);
      // Use actual decodable time, not a byte fraction, to decide when to
      // start. Allow more runway when delivery is slower than the bitrate.
      const target = Number.isFinite(duration) && duration > 0 ?
        Math.min(duration * 0.75, Math.max(1.5, total / rate - duration + 1)) : 2;
      const ready = last || ahead > 0 || this.started;
      const holding = !this.started && !last && ahead < target;
      this.update({
        phase: ready ? "ready" : "loading", holding,
        note: last ? "" : holding ? `Buffering · ${progress}` : progress,
      });
      if (!this.started && !holding && this.wantsPlay) this.play(false);
    }
    if (this.original && total <= 32 * MiB) replay = { key: this.video.url, blob: this.original };
  }
}
