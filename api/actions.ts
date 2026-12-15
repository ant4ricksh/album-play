// Vercel serverless function: the whole Album Play backend.
//   POST /api/actions        { action, args } -> typed JSON result
//   GET  /api/actions?blob=… whole-file preview fallback (Range supported)
import type { IncomingMessage, ServerResponse } from "node:http";
import { Actions } from "../server/src/actions.js";
import { ctx, getCachedBlob } from "../server/src/context.js";

export const config = { maxDuration: 60 };

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(body));
}

function serveBlob(req: IncomingMessage, res: ServerResponse, key: string) {
  const blob = getCachedBlob(key);
  if (!blob) return sendJson(res, 404, { error: "Preview expired. Fetch again." });
  const total = blob.sizeBytes;
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0;
  let end = total - 1;
  let status = 200;
  if (range) {
    if (range[1]) start = Number(range[1]);
    if (range[2]) end = Math.min(Number(range[2]), total - 1);
    if (!range[1] && range[2]) start = Math.max(0, total - Number(range[2]));
    if (start > end || start >= total) {
      res.writeHead(416, { "Content-Range": `bytes */${total}` });
      return res.end();
    }
    status = 206;
  }
  res.writeHead(status, {
    "Content-Type": blob.contentType,
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
    ...(status === 206 ? { "Content-Range": `bytes ${start}-${end}/${total}` } : {}),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(blob.data.subarray(start, end + 1));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.searchParams.has("blob")) {
      return serveBlob(req, res, url.searchParams.get("blob") ?? "");
    }
    if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
    if (!(req.headers["content-type"] ?? "").includes("application/json")) {
      return sendJson(res, 415, { error: "Expected JSON." });
    }
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 65536) return sendJson(res, 413, { error: "Request too large." });
    }
    const { action, args } = JSON.parse(body) as { action?: string; args?: unknown };
    if (!action || !Object.hasOwn(Actions, action)) {
      return sendJson(res, 404, { error: "Unknown action." });
    }
    const operation = Actions[action as keyof typeof Actions];
    const result = await operation.handler(ctx, operation.request.parse(args) as never);
    return sendJson(res, 200, operation.response.parse(result));
  } catch (error) {
    console.error("action failed", error);
    return sendJson(res, 400, { error: "Request failed. Check the link and try again." });
  }
}
