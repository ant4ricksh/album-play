import { test } from "node:test";
import assert from "node:assert/strict";
import { playerFor, shareFor, isVidaraHost, isManifest, streamOnly } from "../server/src/providers.ts";

test("YouTube watch and short links map to the official embed", () => {
  assert.equal(playerFor("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.src,
    "https://www.youtube.com/embed/dQw4w9WgXcQ");
  assert.equal(playerFor("https://youtu.be/dQw4w9WgXcQ")?.name, "YouTube");
  assert.equal(playerFor("https://www.youtube.com/shorts/dQw4w9WgXcQ")?.id, "dQw4w9WgXcQ");
});

test("Vimeo, Drive and Loom links map to official players", () => {
  assert.equal(playerFor("https://vimeo.com/123456789")?.src, "https://player.vimeo.com/video/123456789");
  assert.equal(playerFor("https://drive.google.com/file/d/abc_DEF-123/view")?.name, "Google Drive");
  assert.equal(playerFor("https://www.loom.com/share/0123456789abcdef0123456789abcdef")?.name, "Loom");
});

test("unknown, credentialed and non-http URLs are never embedded", () => {
  assert.equal(playerFor("https://example.com/video/123"), null);
  assert.equal(playerFor("https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(playerFor("javascript:alert(1)"), null);
  assert.equal(playerFor("not a url"), null);
});

test("StreamFile and Vidara share links resolve, site pages do not", () => {
  assert.deepEqual(shareFor("https://streamfile.net/e/abc123.html"), { name: "StreamFile", id: "abc123" });
  assert.equal(shareFor("https://streamfile.net/login.html"), null);
  assert.deepEqual(shareFor("https://vidara.to/v/xyz789"), { name: "Vidara", id: "xyz789" });
  assert.equal(shareFor("https://vidara.to/signup"), null);
  assert.equal(isVidaraHost("www.viewdara.com"), true);
  assert.equal(isVidaraHost("example.com"), false);
});

test("manifest and stream-only format helpers", () => {
  assert.equal(isManifest("m3u8"), true);
  assert.equal(isManifest("mp4"), false);
  assert.equal(streamOnly("embed"), true);
  assert.equal(streamOnly("share"), true);
  assert.equal(streamOnly("mp4"), false);
});
