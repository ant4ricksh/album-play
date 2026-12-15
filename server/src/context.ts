// Runtime context for the standalone (Vercel) deployment.
//
// Privacy: there is NO server-side history. Recent fetches live only in
// each visitor's browser (localStorage), so nobody can ever see another
// visitor's links. The server stores nothing about who fetched what.
//
// Preview blobs: whole-file preview fallback cached in memory and served
// back through /api/actions?blob=... by the same function. The primary
// preview path streams byte-range chunks and needs no storage.
import type { ActionContext, BlobStore } from "./sdk.js";

type CachedBlob = {
  key: string;
  data: Buffer;
  contentType: string;
  sizeBytes: number;
  createdAtMs: number;
};
const cache = new Map<string, CachedBlob>();

export function getCachedBlob(key: string): CachedBlob | null {
  return cache.get(key) ?? null;
}

const blobs: BlobStore = {
  async head(key) {
    const hit = cache.get(key);
    return hit ? { key, sizeBytes: hit.sizeBytes, createdAtMs: hit.createdAtMs } : null;
  },
  async getUrl(key) {
    return "/api/actions?blob=" + encodeURIComponent(key);
  },
  async list(prefix = "") {
    return [...cache.values()]
      .filter((b) => b.key.startsWith(prefix))
      .map((b) => ({ key: b.key, sizeBytes: b.sizeBytes, createdAtMs: b.createdAtMs }));
  },
  async delete(key) {
    cache.delete(key);
  },
  async put(key, data, opts) {
    // Keep at most a few whole-file fallbacks in memory.
    while (cache.size >= 3) {
      const oldest = [...cache.values()].sort((a, b) => a.createdAtMs - b.createdAtMs)[0];
      if (!oldest) break;
      cache.delete(oldest.key);
    }
    const buf = Buffer.from(data);
    cache.set(key, {
      key,
      data: buf,
      contentType: opts?.contentType ?? "video/mp4",
      sizeBytes: buf.byteLength,
      createdAtMs: Date.now(),
    });
  },
};

export const ctx: ActionContext = { blobs };
