// Shared client/server allowlist. Never turn an arbitrary page URL or album
// iframe into an embedded frame. Build a known player URL from its public ID.
export type Provider = { name: string; id: string; src: string };
export function playerFor(input: string): Provider | null {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname.replace(/\/$/, "");
  const player = (name: string, id: string, src: string) => ({ name, id, src });

  if (/^(?:customer-[a-z0-9-]+\.|iframe\.|watch\.)?(?:cloudflarestream\.com|videodelivery\.net)$/.test(host)) {
    const id = path.match(/^\/([a-f0-9]{32})(?:\/iframe|\/watch)?$/i)?.[1];
    const domain = host.startsWith("customer-") ? host : "iframe.videodelivery.net";
    if (id) return player("Cloudflare Stream", id, `https://${domain}/${id}${domain === host && host.startsWith("customer-") ? "/iframe" : ""}`);
  }
  if (["youtube.com", "m.youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host)) {
    const id = host === "youtu.be" ? path.slice(1) : path === "/watch" ? url.searchParams.get("v")
      : path.match(/^\/(?:embed|shorts|live)\/([^/]+)$/)?.[1];
    if (id && /^[\w-]{11}$/.test(id)) return player("YouTube", id, `https://www.youtube.com/embed/${id}`);
    const list = url.searchParams.get("list");
    if (list && path === "/playlist" && /^[\w-]{8,100}$/.test(list)) {
      return player("YouTube playlist", list, `https://www.youtube.com/embed/videoseries?list=${list}`);
    }
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = path.match(/^\/(?:video\/)?(\d+)$/)?.[1];
    if (id) return player("Vimeo", id, `https://player.vimeo.com/video/${id}`);
  }
  if (["player.mediadelivery.net", "iframe.mediadelivery.net"].includes(host)) {
    const id = path.match(/^\/(?:play|embed)\/(\d+\/[a-f0-9-]{36})$/i)?.[1];
    if (id) return player("Bunny Stream", id, `https://player.mediadelivery.net/embed/${id}?autoplay=false`);
  }
  if (host === "player.mux.com") {
    const id = path.match(/^\/([\w-]+)$/)?.[1];
    if (id) return player("Mux", id, `https://player.mux.com/${id}`);
  }
  if (host === "fast.wistia.net" || host.endsWith(".wistia.com")) {
    const id = path.match(/^\/(?:medias|embed\/iframe)\/([a-z0-9]+)$/i)?.[1];
    if (id) return player("Wistia", id, `https://fast.wistia.net/embed/iframe/${id}`);
  }
  if (host === "dailymotion.com" || host === "dai.ly") {
    const id = path.match(/^\/(?:(?:embed\/)?video\/)?(x[a-z0-9]+)(?:_.+)?$/i)?.[1];
    if (id) return player("Dailymotion", id, `https://www.dailymotion.com/embed/video/${id}`);
  }
  if (host === "drive.google.com") {
    const id = path.match(/^\/file\/d\/([\w-]+)\/(?:view|preview)$/)?.[1];
    if (id) return player("Google Drive", id, `https://drive.google.com/file/d/${id}/preview`);
  }
  if (host === "loom.com") {
    const id = path.match(/^\/(?:share|embed)\/([a-f0-9]{32})$/i)?.[1];
    if (id) return player("Loom", id, `https://www.loom.com/embed/${id}`);
  }
  return null;
}

export function isVidaraHost(host: string) {
  return ["vidara.to", "vidara.so", "viewdara.com"].includes(host.toLowerCase().replace(/^www\./, ""));
}

// A share URL is a page, never a playable file. Resolve it only when
// selected so albums don't trigger a request to every linked host.
export function shareFor(input: string) {
  let u: URL;
  try { u = new URL(input); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const path = u.pathname.replace(/\/$/, "");
  if (host === "streamfile.net") {
    // Keep the strict bare-code pattern so site navigation isn't treated as video.
    const id = path.match(/^\/(?:embed-|(?:e|v|watch|embed)\/)?([a-z0-9_-]{1,128})(?:\/[^/]+)?\.html$/i)?.[1]
      ?? path.match(/^\/(?:embed-|(?:e|v|watch|embed)\/)([a-z0-9_-]{1,128})$/i)?.[1]
      ?? path.match(/^\/([a-z0-9]{12})$/i)?.[1];
    if (id && /^(?:api|login|registration|register|contact|premium|faq|tos|dmca|make_money|check_files|privacy|upload|search|folder|album|categories|news|help)$/i.test(id)) return null;
    if (id) return { name: "StreamFile", id };
  }
  if (isVidaraHost(u.hostname)) {
    const explicit = path.match(/^\/(?:v|e|watch|embed)\/([a-z0-9_-]{1,128})(?:\.html)?$/i);
    if (explicit?.[1]) return { name: "Vidara", id: explicit[1] };
    const id = path.match(/^\/([a-z0-9_-]{6,32})(?:\.html)?$/i)?.[1];
    if (id && !/^(?:signup|login|premium|register|contact|privacy|copyright|account|dashboard|upload|forgot|terms|videos|folders|albums|search|settings)$/i.test(id)) {
      return { name: "Vidara", id };
    }
  }
  return null;
}

export const isManifest = (format: string) => format === "m3u8" || format === "mpd";
export const streamOnly = (format: string) => format === "share" || format === "embed" || isManifest(format);

