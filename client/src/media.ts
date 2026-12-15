import { createFile, MP4BoxBuffer } from "mp4box";

// Safari on iPhone exposes ManagedMediaSource. It requires remote playback
// to be disabled when using a media-source URL without an AirPlay alternative.
export function mediaConstructor(): typeof MediaSource | undefined {
  const win = window as Window & { ManagedMediaSource?: typeof MediaSource };
  return window.MediaSource ?? win.ManagedMediaSource;
}

function waitFor(target: EventTarget, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", fail);
      target.removeEventListener("error", fail);
      target.removeEventListener(event, done);
    };
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("Media buffer unavailable")); };
    const timer = setTimeout(fail, 8000);
    signal.addEventListener("abort", fail, { once: true });
    target.addEventListener("error", fail, { once: true });
    target.addEventListener(event, done, { once: true });
  });
}

function webmType(head: Uint8Array) {
  const header = new TextDecoder().decode(head.subarray(0, 32768));
  const video = header.includes("V_VP9") ? "vp9" : header.includes("V_VP8") ? "vp8" : null;
  if (!video) throw new Error("Unknown WebM codec");
  const audio = header.includes("A_OPUS") ? ",opus" : header.includes("A_VORBIS") ? ",vorbis" : "";
  return `video/webm; codecs="${video}${audio}"`;
}

// One source per playback. MP4Box remuxes regular MP4 into fMP4 without
// decoding or transcoding. WebM clusters can be appended directly.
export class MediaPipeline {
  private readonly tracks = new Map<number, SourceBuffer>();
  private readonly queue: { id: number; data: ArrayBuffer }[] = [];
  private readonly parser = createFile(true);
  private readonly source: MediaSource;
  private readonly opened: Promise<void>;
  private readonly controller = new AbortController();
  private readonly url: string;
  private failed = false;
  duration = 0;

  constructor(private el: HTMLVideoElement, ctor: typeof MediaSource, private webm: boolean) {
    this.source = new ctor();
    this.opened = waitFor(this.source, "sourceopen", this.controller.signal);
    void this.opened.catch(() => {}); // The first network request may still be pending.
    this.url = URL.createObjectURL(this.source);
    el.disableRemotePlayback = true;
    el.src = this.url;
    this.parser.onError = () => { this.failed = true; };
    this.parser.onReady = (info) => {
      const video = info.videoTracks[0];
      if (!video || info.isFragmented) throw new Error("Unsupported layout");
      this.duration = info.duration / info.timescale;
      if (Number.isFinite(this.duration) && this.duration > 0) this.source.duration = this.duration;
      for (const track of [video, info.audioTracks[0]]) {
        if (!track) continue;
        const mime = `${track === video ? "video" : "audio"}/mp4; codecs="${track.codec}"`;
        this.tracks.set(track.id, this.source.addSourceBuffer(mime));
        this.parser.setSegmentOptions(track.id, null, { nbSamples: 24, rapAlignement: false });
      }
      for (const init of this.parser.initializeSegmentation("per-track")) {
        this.queue.push({ id: init.id, data: init.buffer });
      }
      this.parser.start();
    };
    this.parser.onSegment = (id, _user, data, next) => {
      this.queue.push({ id, data });
      this.parser.releaseUsedSamples(id, next);
    };
  }

  async push(bytes: Uint8Array, start: number, last: boolean) {
    await this.opened;
    const signal = this.controller.signal;
    signal.throwIfAborted();
    if (this.webm) {
      if (!this.tracks.size) this.tracks.set(0, this.source.addSourceBuffer(webmType(bytes)));
      this.queue.push({ id: 0, data: bytes.buffer as ArrayBuffer });
    } else {
      // Preserve the file offsets, including when the index arrives before
      // intervening media bytes. MP4Box can request samples out of order.
      this.parser.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes.buffer, start));
      if (last) this.parser.flush();
    }
    if (this.failed || this.el.error) throw new Error("Cannot stream this container");
    // Apply backpressure instead of queuing the rest of a large video in JS.
    for (const { id, data } of this.queue) {
      const track = this.tracks.get(id);
      if (!track) throw new Error("Missing playback track");
      track.appendBuffer(data);
      await waitFor(track, "updateend", signal);
    }
    this.queue.length = 0;
    if (last) {
      if (!this.el.buffered.length) throw new Error("No playable segments");
      this.source.endOfStream();
      this.parser.stop();
    }
  }

  close() {
    this.controller.abort();
    this.parser.stop();
    URL.revokeObjectURL(this.url);
    this.el.disableRemotePlayback = false;
  }
}

