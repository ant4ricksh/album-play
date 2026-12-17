import { playerFor, streamOnly } from "../../server/src/providers.js";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "./shim.js";
import { actionFields } from "./shim.js";
import type { Actions } from "../../server/src/actions.js";
import {
  AlertTriangle, Check, ChevronRight, ClipboardPaste, Copy,
  Download, ExternalLink, Film, History, Home, Loader2, Play,
  RotateCcw, Trash2, Volume2, X,
} from "lucide-react";
import { Preview, idle, playable } from "./preview.js";
import { api, type ApiResponse } from "./api.js";

const FIELDS = actionFields<typeof Actions>();

type Group = ApiResponse<typeof api, "fetchVideos">["groups"][number];
type Video = Group["videos"][number];

const EASE = "ease-[cubic-bezier(0.23,1,0.32,1)]";
const BTN = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full text-sm font-semibold transition-[transform,background-color,border-color,color,opacity] duration-200 ${EASE} active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40`;
const BTN_PRIMARY = `${BTN} bg-[var(--accent)] px-5 text-white shadow-[0_14px_28px_-12px_rgba(5,15,35,0.65)] hover:bg-[#23272f]`;
const BTN_GHOST = `${BTN} vd-glass-soft px-4 text-[var(--text)] hover:bg-[var(--surface-3)]`;
const BTN_QUIET = `${BTN} px-3.5 text-[var(--dim)] hover:bg-white/40 hover:text-[var(--text)]`;

function fmtSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function triggerDownload(video: Video) {
  const a = document.createElement("a");
  a.href = video.url;
  a.download = video.filename;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Raw runtime/network errors never reach the user. */
function plainError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? "");
  if (/econn|socket|verbose|fetch\(\)|network|failed to fetch|load failed|abort|timeout/i.test(msg)) {
    return "connection dropped";
  }
  return msg || "network error";
}

function VideoCard({ video, previewVideo, renditionLabel, sourceUrl, checked, onToggle, showCheckbox, index }: {
  video: Video; previewVideo: Video; renditionLabel: string | null;
  sourceUrl: string; checked: boolean; onToggle: () => void; showCheckbox: boolean; index: number;
}) {
  const embed = video.format === "embed" ? playerFor(video.url) : null;
  const playbackOnly = streamOnly(video.format);
  const [copied, setCopied] = useState(false);
  const [preview, setPreview] = useState(idle);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const player = useRef<Preview | null>(null);
  const { phase, playing, muted, waiting, holding, ended, interrupted, note } = preview;

  useEffect(() => () => player.current?.stop(), []);

  const loadPreview = () => {
    if (videoRef.current) player.current = new Preview(videoRef.current, previewVideo, sourceUrl, setPreview);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(video.url); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = video.url; document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); ta.remove();
    }
    setCopied(true); setTimeout(() => setCopied(false), 1600);
  };
  return (
    <article
      style={{ animationDelay: `${Math.min(index, 8) * 55}ms` }}
      className={`vd-rise vd-glass group min-w-0 rounded-[30px] p-3.5 transition-transform duration-300 ${EASE} sm:hover:-translate-y-0.5`}
    >
      {embed && phase === "ready" && (
        <iframe className="aspect-video min-h-[200px] w-full rounded-[20px] border-0 bg-black"
          src={embed.src} title={video.filename} allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin" />
      )}
      <div className={!embed && phase === "ready" ? "relative overflow-hidden rounded-[20px] bg-black" : "hidden"}>
          <video ref={videoRef} controls playsInline preload="auto"
            aria-label={`Preview ${video.filename}`}
            className="aspect-video w-full bg-black object-contain" />
          {muted && playing && (
            <button type="button" aria-label={`Unmute ${video.filename}`}
              onClick={() => { if (videoRef.current) videoRef.current.muted = false; }}
              className={`absolute right-3 top-3 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-black/70 px-3.5 text-xs font-semibold text-white backdrop-blur transition-[transform,background-color] duration-200 ${EASE} active:scale-[0.97] hover:bg-black/85`}>
              <Volume2 size={14} aria-hidden /> Tap for sound
            </button>
          )}
          {waiting && !interrupted && (
            <div className="pointer-events-none absolute inset-x-0 top-0 bottom-14 flex items-center justify-center" role="status" aria-label="Buffering">
              <span className="inline-flex items-center gap-2 rounded-full bg-black/70 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur">
                <Loader2 size={14} className="animate-spin" aria-hidden /> Buffering…
              </span>
            </div>
          )}
          {!playing && !waiting && (
            <button type="button" onClick={() => player.current?.play()} aria-label={`Play ${video.filename}`}
              className="absolute inset-x-0 top-0 bottom-14 flex flex-col items-center justify-center gap-3">
              <span className={`flex h-16 w-16 items-center justify-center rounded-full bg-white text-black shadow-[0_12px_32px_-8px_rgba(0,0,0,0.8)] transition-transform duration-200 ${EASE} active:scale-[0.95]`}>
                {ended ? <RotateCcw size={26} aria-hidden /> : <Play size={26} className="ml-1" fill="currentColor" aria-hidden />}
              </span>
              {holding && <span className="rounded-full bg-black/70 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur">Play now</span>}
            </button>
          )}
      </div>
      {(!playable(previewVideo.format) || (video.format === "embed" && !embed)) ? (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[20px] bg-[linear-gradient(160deg,#7aa8d4,#cfe4f6_55%,#eef6fd)] px-6 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent-2)]">
            <Film size={22} aria-hidden />
          </span>
          <p className="max-w-[34ch] text-sm font-medium leading-relaxed text-[var(--dim)]">
            .{video.format} can't play here — use Download.
          </p>
        </div>
      ) : phase === "ready" ? null : phase === "loading" ? (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[20px] bg-[linear-gradient(160deg,#7aa8d4,#cfe4f6_55%,#eef6fd)] px-6 text-center" role="status">
          {!interrupted && <Loader2 size={30} className="animate-spin text-[var(--accent-2)]" aria-hidden />}
          <p className="max-w-[40ch] text-sm font-medium leading-relaxed text-[var(--dim)]">{note}</p>
          <button type="button" onClick={() => player.current?.stop(true)}
            className={`${BTN_QUIET} border border-[var(--border-strong)]`}>
            <X size={15} aria-hidden /> Cancel
          </button>
        </div>
      ) : phase === "error" ? (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-3.5 rounded-[20px] bg-[var(--danger-bg)] px-6 text-center">
          <AlertTriangle size={24} className="text-[var(--danger-text)]" aria-hidden />
          <p className="max-w-[42ch] text-sm font-medium leading-relaxed text-[var(--danger-text)]">{note}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => void loadPreview()} aria-label={`Retry preview ${video.filename}`}
              className={BTN_PRIMARY}><RotateCcw size={15} aria-hidden /> Try again</button>
            <a href={playbackOnly ? video.url : sourceUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open original page for ${video.filename}`}
              className={BTN_GHOST}>Open original <ExternalLink size={14} aria-hidden /></a>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => void loadPreview()} aria-label={`Play preview ${video.filename}`}
          className="relative flex aspect-video w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-[20px] bg-[linear-gradient(160deg,#7aa8d4,#cfe4f6_55%,#eef6fd)] px-6 text-center">
          <span aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_90%_at_50%_110%,rgba(74,134,196,0.35),transparent_70%)]" />
          <span className={`relative flex h-16 w-16 items-center justify-center rounded-full border border-white/60 bg-white/30 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_16px_32px_-12px_rgba(5,25,60,0.55)] backdrop-blur-md transition-transform duration-300 ${EASE} group-hover:scale-105 active:scale-[0.95]`}>
            <Play size={26} className="ml-1" fill="currentColor" aria-hidden />
          </span>
          <span className="relative text-sm font-semibold text-white [text-shadow:0_1px_10px_rgba(5,25,60,0.5)]">Play preview</span>
        </button>
      )}
      <div className="min-w-0 px-1.5 pb-1.5 pt-4">
        <p className="break-all text-[15px] font-semibold leading-snug tracking-[-0.01em]">{video.filename}</p>
        <p className="mt-1 text-sm font-medium uppercase tracking-wide text-[var(--dim)]">
          {video.format}{video.sizeBytes ? ` · ${fmtSize(video.sizeBytes)}` : ""}
        </p>
        {renditionLabel && (
          <p className="mt-2.5 rounded-2xl border border-[rgba(37,99,235,0.2)] bg-[var(--accent-soft)] px-3 py-2 text-xs font-medium leading-relaxed text-[var(--accent-2)]">
            {renditionLabel}
          </p>
        )}
        {phase === "ready" && !interrupted && note && (
          <p role="status" className="mt-2.5 text-xs leading-relaxed text-[var(--dim)]">{note}</p>
        )}
        {interrupted && (
          <button type="button" onClick={() => player.current?.resume()} aria-label={`Resume ${video.filename}`}
            className={`${BTN_PRIMARY} mt-3`}>Resume</button>
        )}
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {showCheckbox && (
            <label className={`flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-[background-color,border-color,color] duration-200 ${EASE} ${checked ? "border-[rgba(37,99,235,0.4)] bg-[var(--accent-soft)] text-[var(--accent-2)]" : "border-white/60 bg-white/55 text-[var(--dim)] hover:text-[var(--text)]"}`}>
              <input type="checkbox" checked={checked} onChange={onToggle}
                aria-label={`Select ${video.filename}`} className="h-[18px] w-[18px] accent-[#0a0c10]" />
              Pick
            </label>
          )}
          {playbackOnly ? (
            <a href={video.url} target="_blank" rel="noopener noreferrer"
              className={`${BTN_PRIMARY} min-w-0 flex-1`}>
              Open original <ExternalLink size={15} aria-hidden />
            </a>
          ) : <a href={video.url} download={video.filename} target="_blank" rel="noopener noreferrer"
            aria-label={`Download ${video.filename}`}
            className={`${BTN_PRIMARY} min-w-0 flex-1`}>
            <Download size={16} aria-hidden /> Download
          </a>}
          <button type="button" onClick={copy} aria-label={`Copy direct link for ${video.filename}`}
            className={`${BTN_GHOST} shrink-0 ${copied ? "!border-[rgba(4,120,87,0.45)] !text-[var(--success)]" : ""}`}>
            {copied ? <><Check size={15} aria-hidden /> Copied</> : <><Copy size={15} aria-hidden /> Copy link</>}
          </button>
        </div>
      </div>
    </article>
  );
}

// --- Rendition grouping -------------------------------------------------------
// Albums often list the same video at several qualities (or duplicated across
// hosts). Preview the smallest copy so it streams fast; Download keeps the
// best quality.

function qualityOf(filename: string): string | null {
  const m = filename.toLowerCase().match(/(2160|1440|1080|720|576|480|360|240)p?\b/);
  return m ? `${m[1]}p` : null;
}

function stemOf(filename: string): string {
  return filename
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/(2160|1440|1080|720|576|480|360|240)p?\b/g, "")
    .replace(/\b(uhd|fhd|hd|sd|4k|2k)\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

type CardItem = { key: string; download: Video; preview: Video; label: string | null };

function groupRenditions(videos: Video[]): CardItem[] {
  const groups = new Map<string, Video[]>();
  const order: string[] = [];
  for (const v of videos) {
    const stem = stemOf(v.filename);
    const key = !streamOnly(v.format) && stem.length >= 4 && qualityOf(v.filename) ? `${stem}.${v.format}` : `single:${v.url}`;
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key)?.push(v);
  }
  return order.map((key) => {
    const copies = groups.get(key) ?? [];
    const bySize = [...copies].sort((a, b) =>
      (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) ||
      parseInt(qualityOf(b.filename) ?? "0") - parseInt(qualityOf(a.filename) ?? "0"));
    const download = bySize[0] ?? (copies[0] as Video);
    const preview = bySize.filter(v => v.sizeBytes !== null).at(-1)
      ?? bySize.at(-1)
      ?? download;
    let label: string | null = null;
    if (copies.length > 1 && preview.url !== download.url) {
      const pq = qualityOf(preview.filename);
      const dq = qualityOf(download.filename);
      label = `Preview${pq ? ` ${pq}` : ""}${preview.sizeBytes ? ` · ${fmtSize(preview.sizeBytes)}` : ""} — Download${dq ? ` ${dq}` : ""}${download.sizeBytes ? ` · ${fmtSize(download.sizeBytes)}` : ""}`;
    }
    return { key, download, preview, label };
  });
}

function GroupBlock({ group }: { group: Group }) {
  const cards = groupRenditions(group.videos);
  const files = cards.filter(c => !streamOnly(c.download.format));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(files.map((c) => c.download.url)));
  const [queued, setQueued] = useState("");
  const toggle = (url: string) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(url)) next.delete(url); else next.add(url);
    return next;
  });
  const downloadSelected = () => {
    const picks = files.filter((c) => selected.has(c.download.url)).map((c) => c.download);
    picks.forEach((v, i) => setTimeout(() => triggerDownload(v), i * 900));
    setQueued(`Starting ${picks.length} download${picks.length === 1 ? "" : "s"}…`);
  };
  return (
    <section className="mt-10 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="break-words text-xl font-bold leading-tight tracking-[-0.02em] text-white [text-shadow:0_1px_12px_rgba(5,25,60,0.45)]">{group.title}</h2>
        </div>
        {!group.error && (
          <span className="vd-glass-soft inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold text-[var(--text)]">
            <Film size={14} aria-hidden />
            {cards.length} video{cards.length === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {group.error ? (
        <div className="vd-glass mt-4 rounded-[28px] p-5">
          <p className="flex items-start gap-2.5 text-sm font-medium leading-relaxed text-[var(--danger-text)]">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
            <span>{group.error}</span>
          </p>
          <a href={group.sourceUrl} target="_blank" rel="noopener noreferrer"
            className={`${BTN_GHOST} mt-4`}>
            Open original <ExternalLink size={14} aria-hidden />
          </a>
        </div>
      ) : (
        <>
          {files.length > 1 && (
            <div className="vd-glass mt-4 flex flex-wrap items-center gap-2 rounded-full p-2">
              <button type="button" onClick={() => setSelected(new Set(files.map((c) => c.download.url)))}
                className={BTN_GHOST}>Select all</button>
              <button type="button" onClick={() => setSelected(new Set())}
                className={BTN_QUIET}>Clear</button>
              <button type="button" onClick={downloadSelected} disabled={selected.size === 0}
                className={`${BTN_PRIMARY} ml-auto flex-1 whitespace-nowrap !px-4 text-[13px] sm:flex-none sm:text-sm`}>
                <Download size={16} aria-hidden /> Download selected ({selected.size})
              </button>
            </div>
          )}
          {queued && (
            <p role="status" className="mt-3 flex items-start gap-2 rounded-2xl border border-[rgba(4,120,87,0.3)] bg-white/70 px-3.5 py-2.5 text-[13px] font-medium leading-relaxed text-[var(--success)]">
              <Check size={15} className="mt-0.5 shrink-0" aria-hidden /> {queued}
            </p>
          )}
          <div className="mt-4 grid min-w-0 gap-4 sm:grid-cols-2">
            {cards.map((c, i) => (
              <VideoCard key={c.preview.url} video={c.download} previewVideo={c.preview} renditionLabel={c.label}
                sourceUrl={group.sourceUrl} checked={selected.has(c.download.url)} index={i}
                onToggle={() => toggle(c.download.url)} showCheckbox={files.length > 1 && !streamOnly(c.download.format)} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

// History is per-browser only (localStorage): the server stores none,
// so visitors never see each other's recent fetches.
type HistoryItem = {
  id: number | null; sourceUrl: string; title: string;
  videos: Video[]; error: string | null; createdAt: string;
};
const HISTORY_KEY = "vd-history-v1";
function loadLocalHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as HistoryItem[]) : [];
    return Array.isArray(parsed) ? parsed.filter((i) => i && typeof i.sourceUrl === "string") : [];
  } catch { return []; }
}
function saveLocalHistory(items: HistoryItem[]) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 20))); } catch { /* storage full/blocked */ }
}

export function App() {
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [dragging, setDragging] = useState(false);
  const linkCount = (input.match(/https?:\/\/\S+/g) ?? []).length;
  const [groups, setGroups] = useState<Group[]>([]);
  const history = useQuery({ queryKey: ["history"], queryFn: () => api.listHistory({}) });
  const [localHistory, setLocalHistory] = useState<HistoryItem[]>(loadLocalHistory);
  const historyItems: HistoryItem[] = (() => {
    const server: HistoryItem[] = (history.data?.items ?? []).map((i) => ({ ...i }));
    const seen = new Set(server.map((i) => i.sourceUrl));
    const merged = [...server, ...localHistory.filter((i) => !seen.has(i.sourceUrl))];
    return merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30);
  })();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["history"] });

  const fetchMut = useMutation({
    mutationFn: (urlsText: string) => api.fetchVideos({ urlsText }),
    onSuccess: (data) => {
      setGroups(data.groups);
      const now = new Date().toISOString();
      setLocalHistory((prev) => {
        const fresh: HistoryItem[] = data.groups.map((g) => ({
          id: null, sourceUrl: g.sourceUrl, title: g.title,
          videos: g.videos, error: g.error, createdAt: now,
        }));
        const urls = new Set(fresh.map((f) => f.sourceUrl));
        const next = [...fresh, ...prev.filter((i) => !urls.has(i.sourceUrl))].slice(0, 20);
        saveLocalHistory(next);
        return next;
      });
      invalidate();
    },
    onError: () => {},
  });
  const delMut = useMutation({ mutationFn: (id: number) => api.deleteHistory({ id }), onSuccess: invalidate, onError: () => {} });
  const clearMut = useMutation({ mutationFn: () => api.clearHistory({}), onSuccess: invalidate, onError: () => {} });

  const submit = (text?: string) => {
    const value = (text ?? input).trim();
    if (!value) { setInputError("Paste a link first."); return; }
    if (fetchMut.isPending) return;
    setInputError("");
    fetchMut.mutate(value);
  };
  // Paste/drop a link and it fetches itself — no button tap needed.
  const autoFetch = (incoming: string) => {
    const pasted = incoming.trim();
    if (!pasted || !/https?:\/\//.test(pasted)) return false;
    const combined = input.trim() && !input.includes(pasted)
      ? `${input.trim()}\n${pasted}`
      : pasted;
    setInput(combined);
    submit(combined);
    return true;
  };
  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) { if (!autoFetch(text)) { setInput(text); setInputError(""); } }
      else setInputError("Clipboard is empty.");
    } catch { setInputError("Long-press the box and tap Paste."); }
  };

  return (
    <div className="min-h-screen text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="#050e1f" />
      <div aria-hidden className="vd-gradient pointer-events-none fixed inset-0" />
      <main className="relative mx-auto w-full min-w-0 max-w-4xl px-4 pb-32 sm:px-6">
        {/* Top bar */}
        <header className="flex items-center justify-between gap-3 py-6 text-white">
          <span className="truncate text-xl font-semibold tracking-[-0.01em]">Album Play</span>
          <span role="status" aria-label={fetchMut.isPending ? "Fetching" : "Ready"}
            className={`h-9 w-9 shrink-0 rounded-full border-2 border-white/35 border-t-white/90 ${fetchMut.isPending ? "animate-spin" : ""}`} />
        </header>

        {/* Hero + composer */}
        <section className="pt-2 sm:pt-4">
          <h1 className="sr-only">Download any video</h1>
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const dropped = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
              if (dropped.trim() && !autoFetch(dropped)) { setInput(dropped.trim()); setInputError(""); }
            }}
            className={`vd-glass rounded-[32px] p-4 transition-shadow duration-200 sm:p-5 ${dragging ? "shadow-[0_0_0_4px_rgba(37,99,235,0.45)]" : ""}`}>
            <div className="relative pb-3 pt-1">
              {input && (
                <button type="button" onClick={() => { setInput(""); setInputError(""); }} aria-label="Clear link"
                  className="absolute left-0 top-0 inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold text-[var(--dim)] transition-colors hover:bg-white/50 hover:text-[var(--text)]">
                  <X size={14} aria-hidden /> Clear
                </button>
              )}
              <p className="text-center text-[15px] font-medium text-[var(--dim)]">
                {dragging ? "Drop it!" : linkCount > 1 ? `${linkCount} links` : "Paste link"}
              </p>
              <button type="button" onClick={pasteFromClipboard} aria-label="Paste from clipboard"
                className="absolute right-0 top-0 inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold text-[var(--accent-2)] transition-colors hover:bg-white/50">
                <ClipboardPaste size={14} aria-hidden /> Paste
              </button>
            </div>
            <textarea {...FIELDS.fetchVideos.urlsText} id="links" aria-label="Video or album link" value={input} onChange={(e) => setInput(e.target.value)} rows={2}
              onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submit(); } }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData("text");
                if (pasted && autoFetch(pasted)) e.preventDefault();
              }}
              placeholder={"Video or album link"}
              className={`w-full resize-y rounded-[24px] border border-white/70 bg-white/65 p-4 font-mono text-[15px] leading-relaxed text-[var(--text)] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] outline-none transition-[border-color,box-shadow] duration-200 ${EASE} placeholder:font-sans placeholder:text-[var(--faint)] focus:border-[rgba(37,99,235,0.45)] focus:shadow-[0_0_0_4px_rgba(37,99,235,0.14)]`} />
            {inputError && (
              <p role="alert" className="mt-2.5 flex items-center gap-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--danger-text)]">
                <AlertTriangle size={15} className="shrink-0" aria-hidden /> {inputError}
              </p>
            )}
            <button type="button" onClick={() => submit()} disabled={fetchMut.isPending}
              className={`${BTN_PRIMARY} mt-3 min-h-[54px] w-full text-base font-semibold`}>
              {fetchMut.isPending
                ? <><Loader2 size={18} className="animate-spin" aria-hidden /> Fetching…</>
                : <>Fetch videos</>}
            </button>
            <p className="mt-2.5 text-center text-xs font-medium text-[var(--faint)]">
              Paste or drop a link — it fetches itself · Ctrl/⌘ + Enter also works
            </p>
            {fetchMut.isError && (
              <p role="alert" className="mt-2.5 flex items-center gap-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--danger-text)]">
                <AlertTriangle size={15} className="shrink-0" aria-hidden />
                Fetch failed — {plainError(fetchMut.error)}. Try again.
              </p>
            )}
          </div>

        </section>

        {/* Fetching skeletons */}
        {fetchMut.isPending && (
          <section aria-label="Fetching videos" role="status" className="mt-10">
            <p className="flex items-center gap-2 text-sm font-semibold text-white [text-shadow:0_1px_10px_rgba(5,25,60,0.4)]">
              <Loader2 size={16} className="animate-spin" aria-hidden />
              Fetching…
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2" aria-hidden>
              {[0, 1].map((i) => (
                <div key={i} className="vd-glass overflow-hidden rounded-[28px]">
                  <div className="vd-skeleton aspect-video w-full" />
                  <div className="space-y-2.5 p-4">
                    <div className="vd-skeleton h-4 w-3/4 rounded-md" />
                    <div className="vd-skeleton h-4 w-1/3 rounded-md" />
                    <div className="vd-skeleton h-11 w-full rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <nav aria-label="Quick actions"
          className="vd-glass fixed bottom-safe-offset-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full p-1.5">
          <button type="button" aria-label="New link"
            onClick={() => { window.scrollTo({ top: 0, behavior: "smooth" }); document.getElementById("links")?.focus({ preventScroll: true }); }}
            className={`flex h-11 w-14 items-center justify-center rounded-full text-[var(--dim)] transition-[transform,background-color,color] duration-200 ${EASE} hover:bg-white/60 hover:text-[var(--text)] active:scale-[0.95]`}>
            <Home size={20} aria-hidden />
          </button>
          <button type="button" aria-label="Recent fetches"
            onClick={() => document.getElementById("recent")?.scrollIntoView({ behavior: "smooth" })}
            className={`flex h-11 w-14 items-center justify-center rounded-full text-[var(--dim)] transition-[transform,background-color,color] duration-200 ${EASE} hover:bg-white/60 hover:text-[var(--text)] active:scale-[0.95]`}>
            <History size={20} aria-hidden />
          </button>
          <button type="button" aria-label="Paste from clipboard"
            onClick={() => { window.scrollTo({ top: 0, behavior: "smooth" }); void pasteFromClipboard(); }}
            className={`flex h-11 w-14 items-center justify-center rounded-full text-[var(--dim)] transition-[transform,background-color,color] duration-200 ${EASE} hover:bg-white/60 hover:text-[var(--text)] active:scale-[0.95]`}>
            <ClipboardPaste size={20} aria-hidden />
          </button>
        </nav>

        {groups.map((g, i) => <GroupBlock key={JSON.stringify([g.sourceUrl, i, g.videos.map(v => v.url)])} group={g} />)}

        {historyItems.length > 0 && (
          <section id="recent" className="mt-8 min-w-0 scroll-mt-6">
            <div className="vd-glass rounded-[32px] p-4 sm:p-5">
              <div className="relative pb-3 pt-1">
                <h2 className="text-center text-[15px] font-medium text-[var(--dim)]">Recent</h2>
                <button type="button" onClick={() => { setLocalHistory([]); saveLocalHistory([]); clearMut.mutate(); }}
                  className="absolute right-0 top-0 inline-flex min-h-9 items-center rounded-full px-2.5 text-[13px] font-semibold text-[var(--dim)] transition-colors hover:bg-white/50 hover:text-[var(--text)]">
                  Clear
                </button>
              </div>
              <div className="overflow-hidden rounded-[24px] border border-white/70 bg-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
              {historyItems.map((item, idx) => (
                <div key={item.sourceUrl} className={`min-w-0 p-4 sm:p-5 ${idx > 0 ? "border-t border-[var(--border)]" : ""}`}>
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-all text-[15px] font-semibold leading-snug">{item.title}</p>
                      <p className="mt-1.5 text-xs text-[var(--dim)]">
                        {new Date(item.createdAt).toLocaleString()} · {item.error ? "No videos" : `${item.videos.length} video${item.videos.length === 1 ? "" : "s"}`}
                      </p>
                    </div>
                    <button type="button" onClick={() => {
                        setLocalHistory((prev) => { const next = prev.filter((i) => i.sourceUrl !== item.sourceUrl); saveLocalHistory(next); return next; });
                        if (item.id !== null) delMut.mutate(item.id);
                      }} aria-label={`Delete history ${item.title}`}
                      className={`${BTN_QUIET} shrink-0 !px-2.5 hover:!text-[var(--danger-text)]`}>
                      <Trash2 size={16} aria-hidden />
                    </button>
                  </div>
                  <div className="mt-3.5 flex min-w-0 flex-wrap gap-2">
                    {item.videos.filter(v => !streamOnly(v.format)).slice(0, 6).map((v) => (
                      <a key={v.url} href={v.url} download={v.filename} target="_blank" rel="noopener noreferrer"
                        aria-label={`Re-download ${v.filename}`}
                        className={`${BTN_GHOST} max-w-full !px-3.5 text-[13px]`}>
                        <Download size={14} className="shrink-0" aria-hidden />
                        <span className="min-w-0 truncate">{v.filename}</span>
                      </a>
                    ))}
                    {item.videos.length > 0 && (
                      <button type="button" onClick={() => setGroups([{ sourceUrl: item.sourceUrl, title: item.title, poster: null, videos: item.videos, error: null }])}
                        className={`${BTN_PRIMARY} !px-4 text-[13px]`}>
                        {item.videos.length > 6 ? `Show all ${item.videos.length}` : "Show videos"}
                        <ChevronRight size={15} aria-hidden />
                      </button>
                    )}
                    <button type="button" onClick={() => { setInput(item.sourceUrl); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                      className={`${BTN_QUIET} text-[13px]`}>
                      <RotateCcw size={14} aria-hidden /> Fetch again
                    </button>
                  </div>
                </div>
              ))}
              </div>
            </div>
          </section>
        )}

      </main>
    </div>
  );
}
