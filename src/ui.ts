import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, join } from "node:path";
import { findIntent, readState } from "./aidlc.ts";
import { loadConfig, toolName } from "./handoff.ts";
import { readKnowledge } from "./knowledge.ts";
import { listSpecs, readSpec } from "./kiro-spec.ts";
import { search } from "./search.ts";
import { type ChangeRecord, Store } from "./store.ts";
import { listSessions, readEntries } from "./transcript.ts";
import { uiPage } from "./ui-page.ts";

/**
 * `bees ui`: a local, read-only dashboard of what bees recorded in this repository: work items, the event
 * timeline from every coding tool, briefs, archived conversations and project knowledge.
 *
 * Safety: listens on 127.0.0.1 only; every request needs the random token printed at start (kept in a
 * same-site cookie after the first page load); requests whose Host isn't localhost are refused (DNS
 * rebinding); responses forbid framing and outside scripts. It reads .bees/ and never writes or calls out.
 */

export interface UiServer {
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
}

const MAX_LIMIT = 500;

export async function startUi(root: string, opts: { port?: number } = {}): Promise<UiServer> {
  const token = randomBytes(24).toString("base64url");
  const server = createServer((req, res) => {
    try {
      handle(root, token, req, res);
    } catch (error) {
      const message = (error as Error).message;
      send(res, message.startsWith("unknown ") ? 404 : 500, { error: message });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/?t=${token}`,
    port,
    token,
    close: () => closeServer(server),
  };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const isText = typeof body === "string";
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "content-type": isText ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
    ...headers,
  });
  res.end(isText ? body : JSON.stringify(body));
}

function sameToken(given: string | undefined, token: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieToken(req: IncomingMessage): string | undefined {
  const match = (req.headers.cookie ?? "").match(/(?:^|;\s*)bees_ui=([A-Za-z0-9_-]+)/);
  return match?.[1];
}

function handle(root: string, token: string, req: IncomingMessage, res: ServerResponse): void {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  if (host !== "127.0.0.1" && host !== "localhost") return send(res, 403, { error: "bees ui answers only on localhost" });
  if (req.method !== "GET") return send(res, 405, { error: "read-only" });
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const fromQuery = url.searchParams.get("t") ?? undefined;
  if (!sameToken(fromQuery, token) && !sameToken(cookieToken(req), token)) {
    return send(res, 401, url.pathname.startsWith("/api/") ? { error: "missing or wrong token" } : unauthorizedPage());
  }

  if (url.pathname === "/") {
    const nonce = randomBytes(16).toString("base64");
    return send(res, 200, uiPage(nonce), {
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "set-cookie": `bees_ui=${token}; HttpOnly; SameSite=Strict; Path=/`,
    });
  }

  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== "api") return send(res, 404, { error: "not found" });
  const [, what, id, sub] = parts;
  const q = url.searchParams;
  switch (what) {
    case "overview":
      return send(res, 200, overview(root));
    case "items":
      if (id && sub === "events") return send(res, 200, events(root, id, q));
      if (id && sub === "brief") return send(res, 200, brief(root, id));
      return send(res, 404, { error: "not found" });
    case "transcripts":
      return send(res, 200, id ? transcript(root, id, q) : { sessions: listSessions(root).filter((s) => s.entries > 0) });
    case "knowledge":
      return send(res, 200, { entries: readKnowledge(root) });
    case "search":
      return send(res, 200, { query: q.get("q") ?? "", hits: search(root, q.get("q") ?? "", limit(q, 50)) });
    default:
      return send(res, 404, { error: "not found" });
  }
}

function unauthorizedPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>AgentBees</title><body style="font:15px system-ui;padding:40px">
<h1>AgentBees local dashboard</h1><p>Open the address <code>bees ui</code> printed in your terminal (it includes the access token).</p></body>`;
}

function limit(q: URLSearchParams, fallback: number): number {
  return Math.min(MAX_LIMIT, Math.max(1, Number(q.get("limit")) || fallback));
}

function intents(root: string): string[] {
  const dir = join(root, ".bees", "handoffs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

function validIntent(root: string, id: string): Store {
  if (!intents(root).includes(id)) throw new Error(`unknown work item ${id}`);
  return new Store(root, id);
}

/** Work items with their counts, tools, last activity and AI-DLC or Kiro progress. Reads only. */
export function overview(root: string) {
  const active = findIntent(root);
  const activeState = readState(active.statePath);
  const specs = new Map(listSpecs(root).map((s) => [`spec-${s.name}`, s]));
  const items = intents(root).map((id) => {
    const store = new Store(root, id);
    const records = store.recordsSince(0);
    const tools: Record<string, number> = {};
    for (const r of records) tools[r.tool] = (tools[r.tool] ?? 0) + 1;
    const last = records.at(-1);
    const lock = store.lock();
    const b = store.brief();
    const found = specs.get(id);
    const spec = found ? readSpec(root, found) : undefined;
    return {
      id,
      kind: spec ? "kiro-spec" : id === active.id && active.statePath ? "aidlc" : "default",
      changes: records.length,
      tools,
      lastAt: last?.ts,
      lastTool: last?.tool,
      stage: id === active.id ? [activeState.phase, activeState.stage].filter(Boolean).join(" › ") || undefined : store.head().stage,
      spec: spec ? { name: spec.name, phase: spec.phase, done: spec.done, total: spec.total, next: spec.next?.label } : undefined,
      brief: b ? { at: b.meta.written_at, tool: b.meta.written_by_tool, source: b.meta.source, covers: b.meta.covers_seq } : undefined,
      lock: lock && store.isLive(lock) ? { tool: lock.tool, since: lock.since } : undefined,
    };
  });
  items.sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
  const config = loadConfig(root);
  return {
    repo: basename(root),
    root,
    items,
    sessions: listSessions(root).filter((s) => s.entries > 0).length,
    knowledge: readKnowledge(root).length,
    sync: config.sync,
    archive: config.archiveTranscripts,
    toolNames: Object.fromEntries(["claude-code", "codex", "gemini-cli", "antigravity", "kiro", "cursor", "aidlc", "bees"].map((t) => [t, toolName(t)])),
  };
}

/** One work item's events, newest first, filtered by tool, kind and words; paged with `before` (a seq). */
export function events(root: string, id: string, q: URLSearchParams) {
  const store = validIntent(root, id);
  const tool = q.get("tool");
  const kind = q.get("kind");
  const words = (q.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const before = Number(q.get("before")) || Number.POSITIVE_INFINITY;
  const all = [...store.recordsSince(0), ...store.remoteRecords().map((r) => ({ ...r, remote: true }) as ChangeRecord & { remote?: boolean })];
  const matching = all
    .filter((r) => (!tool || r.tool === tool) && (!kind || r.kind === kind))
    .filter((r) => !words.length || words.every((w) => `${r.summary}\n${r.text ?? ""}`.toLowerCase().includes(w)))
    .sort((a, b) => b.ts.localeCompare(a.ts) || b.seq - a.seq);
  const page = matching.filter((r) => r.seq < before || (r as { remote?: boolean }).remote).slice(0, limit(q, 100));
  return { total: matching.length, events: page };
}

export function brief(root: string, id: string) {
  const b = validIntent(root, id).brief();
  return b ? { meta: b.meta, body: b.body } : { meta: null, body: "" };
}

export function transcript(root: string, key: string, q: URLSearchParams) {
  const session = listSessions(root).find((s) => s.key === key);
  if (!session) throw new Error(`unknown conversation ${key}`);
  const entries = readEntries(root, key);
  const from = Math.max(1, Number(q.get("from")) || 1);
  return { session, total: entries.length, entries: entries.filter((e) => e.n >= from).slice(0, limit(q, MAX_LIMIT)) };
}
