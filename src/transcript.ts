import { appendFileSync, closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { mask } from "./mask.ts";
import { ensureDir, now, readJson, slug, writeFileAtomic, writeJsonAtomic } from "./util.ts";

/**
 * Full conversation archive: every session's messages, from every tool, kept in the repo
 * (.bees/transcripts/, git-ignored) so the next tool can read or search all of it.
 *
 * Tools that pass a transcript file to their hooks (Claude Code, Codex and Gemini CLI as
 * transcript_path, Antigravity CLI as transcriptPath, Cursor when it sends one) are read from it:
 * JSONL files incrementally from the last offset, JSON files in full. Kiro passes no transcript, so its
 * conversation is assembled from the hooks: the person's prompts and last_assistant_message at Stop.
 * Text is secret-masked before it is written.
 */

export type Role = "user" | "assistant" | "tool";

export interface Entry {
  /** Position in the session, from 1. */
  n: number;
  ts?: string;
  role: Role;
  text: string;
}

export interface SessionInfo {
  key: string;
  tool: string;
  session: string;
  source?: string;
  /** Bytes of a JSONL source already read. */
  offset?: number;
  entries: number;
  first?: string;
  last?: string;
}

type Raw = Omit<Entry, "n">;

const MAX_MESSAGE = 20_000;
const MAX_TOOL = 1_500;
/** Never read more than this much new transcript in one hook call (keeps hooks fast). */
const MAX_READ = 32 * 1024 * 1024;

export function transcriptsDir(root: string): string {
  return join(root, ".bees", "transcripts");
}

function indexPath(root: string): string {
  return join(transcriptsDir(root), "index.json");
}

export function sessionKey(tool: string, session: string): string {
  return `${slug(tool)}-${slug(session).slice(0, 64) || "unknown"}`;
}

function entriesPath(root: string, key: string): string {
  return join(transcriptsDir(root), `${key}.jsonl`);
}

export function listSessions(root: string): SessionInfo[] {
  const index = readJson<Record<string, SessionInfo>>(indexPath(root), {});
  return Object.values(index).sort((a, b) => (b.last ?? "").localeCompare(a.last ?? ""));
}

function saveInfo(root: string, info: SessionInfo): void {
  const index = readJson<Record<string, SessionInfo>>(indexPath(root), {});
  index[info.key] = info;
  writeJsonAtomic(indexPath(root), index);
}

export function readEntries(root: string, key: string): Entry[] {
  const path = entriesPath(root, key);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Entry);
}

function clean(raw: Raw): Raw | null {
  const text = raw.text.replace(/\r\n/g, "\n").trim();
  if (!text) return null;
  const max = raw.role === "tool" ? MAX_TOOL : MAX_MESSAGE;
  const cut = text.length > max ? `${text.slice(0, max)}\n…(${text.length - max} more characters)` : text;
  return { ...raw, text: mask(cut) };
}

function appendEntries(root: string, info: SessionInfo, raws: Raw[]): SessionInfo {
  const fresh = raws.map(clean).filter((r): r is Raw => r !== null);
  if (!fresh.length) return info;
  ensureDir(transcriptsDir(root));
  let n = info.entries;
  const lines = fresh.map((r) => JSON.stringify({ n: ++n, ...(r.ts ? { ts: r.ts } : {}), role: r.role, text: r.text }));
  appendFileSync(entriesPath(root, info.key), `${lines.join("\n")}\n`);
  return { ...info, entries: n, first: info.first ?? fresh[0]!.ts ?? now(), last: fresh.at(-1)!.ts ?? now() };
}

function infoFor(root: string, tool: string, session: string): SessionInfo {
  const key = sessionKey(tool, session);
  const index = readJson<Record<string, SessionInfo>>(indexPath(root), {});
  return index[key] ?? { key, tool, session, entries: 0 };
}

/** Add messages the hooks saw (tools without a transcript file, e.g. Kiro). */
export function recordMessage(root: string, tool: string, session: string, role: Role, text: string | undefined): void {
  if (!text?.trim()) return;
  const info = infoFor(root, tool, session);
  saveInfo(root, appendEntries(root, info, [{ ts: now(), role, text }]));
}

/** Copy what is new in the tool's transcript file into the archive. Never throws on a bad file. */
export function captureTranscript(root: string, tool: string, session: string, source: string | null | undefined): number {
  if (!source || !existsSync(source)) return 0;
  let info = infoFor(root, tool, session);
  const size = statSync(source).size;
  const isJsonl = /\.jsonl$/i.test(source) ? true : /\.json$/i.test(source) ? false : sniffJsonl(source);
  if (isJsonl) {
    const from = info.source === source && (info.offset ?? 0) <= size ? (info.offset ?? 0) : 0;
    if (from === 0 && info.entries > 0) {
      // A different or truncated source file: start this session's archive again.
      writeFileAtomic(entriesPath(root, info.key), "");
      info = { ...info, entries: 0, first: undefined };
    }
    const length = Math.min(size - from, MAX_READ);
    if (length <= 0) return 0;
    const chunk = readRange(source, from, length);
    const end = chunk.lastIndexOf("\n");
    if (end < 0) return 0; // no complete line yet
    const complete = chunk.slice(0, end + 1);
    const raws = parseLines(tool, complete.split("\n"));
    const before = info.entries;
    info = appendEntries(root, { ...info, source }, raws);
    saveInfo(root, { ...info, source, offset: from + Buffer.byteLength(complete, "utf8") });
    return info.entries - before;
  }
  // Whole-file JSON (Gemini CLI sessions): rebuild this session's archive from it.
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(source, "utf8"));
  } catch {
    return 0;
  }
  const raws = parseDocument(doc);
  writeFileAtomic(entriesPath(root, info.key), "");
  const rebuilt = appendEntries(root, { ...info, entries: 0, first: undefined, source }, raws);
  saveInfo(root, { ...rebuilt, source, offset: size });
  return rebuilt.entries;
}

function readRange(path: string, from: number, length: number): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, from);
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function sniffJsonl(path: string): boolean {
  const head = readRange(path, 0, Math.min(4096, statSync(path).size)).trimStart();
  if (!head.startsWith("{")) return false;
  const firstLine = head.split("\n")[0]!;
  try {
    const first = JSON.parse(firstLine) as Record<string, unknown>;
    // A whole conversation on one line ({"messages": [...]}) is a document, not JSON lines.
    return !Array.isArray(first.messages) && !Array.isArray(first.history);
  } catch {
    return false;
  }
}

// ---------- parsing each tool's format ----------

function parseLines(tool: string, lines: string[]): Raw[] {
  const out: Raw[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let item: Record<string, unknown>;
    try {
      item = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    out.push(...(tool === "claude-code" ? fromClaude(item) : tool === "codex" ? fromCodex(item) : fromGeneric(item)));
  }
  return out;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value);
}

function toolCall(name: string, input: unknown): string {
  const args = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const main = args.command ?? args.file_path ?? args.path ?? args.pattern ?? args.query ?? args.description ?? args.prompt;
  return `→ ${name}${main !== undefined ? ` ${str(main)}` : ` ${str(input)}`}`;
}

/**
 * The agent's last reply in a Claude Code transcript (JSONL): the text blocks of the newest top-level
 * assistant turn, read from the end of the file only. Undefined when there is none or the file is unreadable.
 */
export function lastClaudeReply(path: string): string | undefined {
  let fd: number | undefined;
  try {
    const size = statSync(path).size;
    const start = Math.max(0, size - 512 * 1024);
    const buf = Buffer.alloc(size - start);
    fd = openSync(path, "r");
    readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n").filter((l) => l.trim());
    if (start > 0) lines.shift(); // probably cut mid-line
    const parts: string[] = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      let item: Record<string, unknown>;
      try {
        item = JSON.parse(lines[i]!) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (item.isSidechain === true || item.isMeta === true) continue;
      if (item.type === "user") {
        // A tool result belongs to the same turn; the person's own message ends it.
        const content = (item.message as { content?: unknown } | undefined)?.content;
        const toolResult = Array.isArray(content) && content.some((b) => (b as Record<string, unknown>).type === "tool_result");
        if (toolResult) continue;
        break;
      }
      if (item.type !== "assistant") continue;
      const texts = fromClaude(item).filter((e) => e.role === "assistant").map((e) => e.text.trim()).filter(Boolean);
      if (texts.length) parts.unshift(texts.join("\n\n"));
      if (parts.length >= 1 && texts.length) break; // the newest text of the turn is the reply
    }
    return parts.length ? parts.join("\n\n") : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The agent's last reply in any tool's transcript: the assistant text after the person's newest message.
 * JSON lines are read from the end of the file; a whole-file JSON session (Gemini CLI) is parsed whole.
 * Undefined when there is none or the file is unreadable.
 */
export function lastReply(tool: string, path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (tool === "claude-code") return lastClaudeReply(path);
  return turnReplies(tool, path, true);
}

/**
 * Everything the agent wrote in the current turn (since the person's last message), progress notes between tool
 * calls included. Agents often state a DECISION(id) line in a note partway through, not in the final reply.
 */
export function turnText(tool: string, path: string | null | undefined): string | undefined {
  return path ? turnReplies(tool, path, false) : undefined;
}

function turnReplies(tool: string, path: string, lastStepOnly: boolean): string | undefined {
  try {
    if (!existsSync(path)) return undefined;
    const size = statSync(path).size;
    const isJsonl = /\.jsonl$/i.test(path) ? true : /\.json$/i.test(path) ? false : sniffJsonl(path);
    let raws: Raw[];
    if (isJsonl) {
      const start = Math.max(0, size - 512 * 1024);
      const lines = readRange(path, start, size - start).split("\n");
      if (start > 0) lines.shift(); // probably cut mid-line
      raws = parseLines(tool, lines);
    } else {
      raws = parseDocument(JSON.parse(readFileSync(path, "utf8")));
    }
    const parts: string[] = [];
    for (let i = raws.length - 1; i >= 0; i--) {
      const raw = raws[i]!;
      if (raw.role === "user") break;
      if (raw.role === "assistant" && raw.text.trim()) parts.unshift(raw.text.trim());
      if (lastStepOnly && parts.length && raw.role === "tool") break; // text before the last tool call belongs to earlier steps
    }
    return parts.length ? parts.join("\n\n") : undefined;
  } catch {
    return undefined;
  }
}

/** Claude Code: top-level "user" / "assistant" lines; sub-agent (sidechain) lines and other bookkeeping skipped. */
export function fromClaude(item: Record<string, unknown>): Raw[] {
  if ((item.type !== "user" && item.type !== "assistant") || item.isSidechain === true || item.isMeta === true) return [];
  const message = item.message as { role?: string; content?: unknown } | undefined;
  if (!message) return [];
  const ts = typeof item.timestamp === "string" ? item.timestamp : undefined;
  const content = message.content;
  if (typeof content === "string") {
    // Slash-command plumbing and hook echoes come wrapped in tags; the person's words don't.
    if (/^\s*<(command-|local-command|system-reminder|bash-)/.test(content)) return [];
    return [{ ts, role: item.type === "user" ? "user" : "assistant", text: content }];
  }
  if (!Array.isArray(content)) return [];
  const out: Raw[] = [];
  for (const block of content as Array<Record<string, unknown>>) {
    if (block.type === "text") {
      const text = str(block.text);
      if (item.type === "user" && /^\s*<system-reminder>/.test(text)) continue;
      out.push({ ts, role: item.type === "user" ? "user" : "assistant", text });
    } else if (block.type === "tool_use") out.push({ ts, role: "tool", text: toolCall(str(block.name), block.input) });
    else if (block.type === "tool_result") {
      const c = block.content;
      const text = (Array.isArray(c) ? c.map((p) => str((p as Record<string, unknown>).text)).join("\n") : str(c)).trim();
      if (text) out.push({ ts, role: "tool", text: `← ${text}` });
    }
  }
  return out;
}

/**
 * Codex rollout files: the person's words from event_msg user_message (response_item user messages
 * also carry injected instructions and environment context), the agent's from response_item
 * assistant messages, plus tool calls and their output.
 */
export function fromCodex(item: Record<string, unknown>): Raw[] {
  const ts = typeof item.timestamp === "string" ? item.timestamp : undefined;
  const p = (item.payload ?? {}) as Record<string, unknown>;
  if (item.type === "event_msg" && p.type === "user_message") return [{ ts, role: "user", text: str(p.message) }];
  if (item.type !== "response_item") return [];
  if (p.type === "message" && p.role === "assistant" && Array.isArray(p.content)) {
    const text = (p.content as Array<Record<string, unknown>>).map((c) => str(c.text)).join("\n");
    return [{ ts, role: "assistant", text }];
  }
  if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
    let input: unknown = p.arguments ?? p.input ?? p.action;
    if (typeof input === "string") {
      try {
        input = JSON.parse(input);
      } catch {
        /* keep the string */
      }
    }
    return [{ ts, role: "tool", text: toolCall(str(p.name ?? p.type), input) }];
  }
  if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
    const output = p.output as unknown;
    const text = typeof output === "object" && output ? str((output as Record<string, unknown>).content ?? output) : str(output);
    return [{ ts, role: "tool", text: `← ${text}` }];
  }
  return [];
}

// Antigravity CLI's transcript steps carry a type instead of a role (seen live in agy 1.6):
// USER_INPUT (the prompt), PLANNER_RESPONSE (the agent's text and tool_calls), GENERIC (a tool result).
const USER_ROLES = new Set(["user", "human", "person", "user_input"]);
const AGENT_ROLES = new Set(["assistant", "model", "gemini", "agent", "ai", "bot", "planner_response"]);
const TOOL_RESULT_ROLES = new Set(["generic", "tool", "tool_result", "function"]);

/** Any other tool (Antigravity, Cursor, Gemini lines): find a role and some text, tolerating unknown shapes. */
export function fromGeneric(item: Record<string, unknown>): Raw[] {
  const nested = (item.message ?? item.payload ?? item.data) as Record<string, unknown> | undefined;
  const record = nested && typeof nested === "object" && !Array.isArray(nested) && (nested.role || nested.content || nested.text) ? nested : item;
  const role = str(record.role ?? record.type ?? record.author ?? record.sender ?? item.type ?? item.role).toLowerCase();
  const ts = str(item.timestamp ?? item.ts ?? item.time ?? item.created_at ?? record.timestamp) || undefined;
  const text = textOf(record.content ?? record.text ?? record.message ?? record.parts);
  const out: Raw[] = [];
  if (text) {
    if (USER_ROLES.has(role)) out.push({ ts, role: "user", text });
    else if (AGENT_ROLES.has(role)) out.push({ ts, role: "assistant", text });
    else if (TOOL_RESULT_ROLES.has(role)) out.push({ ts, role: "tool", text: `← ${truncateTool(text)}` });
  }
  const calls = (record.toolCalls ?? record.tool_calls) as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(calls)) {
    for (const call of calls) {
      out.push({ ts, role: "tool", text: toolCall(str(call.name ?? (call.function as Record<string, unknown>)?.name), call.args ?? call.arguments) });
      if (call.result !== undefined) out.push({ ts, role: "tool", text: `← ${textOf(call.result) || str(call.result)}` });
    }
  }
  return out;
}

function truncateTool(text: string): string {
  return text.length > MAX_TOOL ? `${text.slice(0, MAX_TOOL)}…` : text;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join("\n");
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (typeof v.text === "string") return v.text;
    if (v.content !== undefined) return textOf(v.content);
  }
  return "";
}

/** A whole-file JSON transcript: { messages: [...] } (Gemini CLI) or a bare array. */
export function parseDocument(doc: unknown): Raw[] {
  const items = Array.isArray(doc) ? doc : ((doc as Record<string, unknown>)?.messages ?? (doc as Record<string, unknown>)?.history);
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => (item && typeof item === "object" ? fromGeneric(item as Record<string, unknown>) : []));
}

// ---------- reading back ----------

export function formatEntry(entry: Entry): string {
  return `[#${entry.n} ${entry.role}${entry.ts ? ` ${entry.ts.slice(0, 16).replace("T", " ")}` : ""}] ${entry.text}`;
}

export function findSession(root: string, wanted?: string, notTool?: string): SessionInfo | undefined {
  const sessions = listSessions(root).filter((s) => s.entries > 0);
  if (wanted) {
    const w = wanted.toLowerCase();
    return sessions.find((s) => s.key === w || s.session.toLowerCase().startsWith(w) || s.key.includes(w));
  }
  return sessions.find((s) => s.tool !== notTool) ?? sessions[0];
}

/** Archived session files on disk that the index lost track of are ignored; index.json is the source of truth. */
export function archiveSize(root: string): number {
  const dir = transcriptsDir(root);
  if (!existsSync(dir)) return 0;
  return readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
}

// ---------- capture from hooks (all tools) ----------

/** End of a turn or session, or just before the chat is condensed: save what is new. */
const CAPTURE_EVENTS = new Set([
  "claude:Stop",
  "claude:StopFailure",
  "claude:SessionEnd",
  "claude:PreCompact",
  "codex:Stop",
  "codex:PreCompact",
  "gemini:AfterAgent",
  "gemini:SessionEnd",
  "gemini:PreCompress",
  "agy:Stop",
  "kiro:Stop",
  "cursor:stop",
  "cursor:sessionEnd",
  "cursor:preCompact",
]);
const PROMPT_EVENTS = new Set(["UserPromptSubmit", "BeforeAgent", "beforeSubmitPrompt"]);

/**
 * Called by `bees hook` after the tool's own handler. With a transcript file, copy what is new; without
 * one (Kiro), keep the person's prompt and the agent's last reply from the hook payload.
 */
export function captureFromHook(root: string, hookTool: string, tool: string, session: string, event: string, input: Record<string, unknown>): void {
  if (!session) return;
  const source = (input.transcript_path ?? input.transcriptPath) as string | null | undefined;
  if (source) {
    if (CAPTURE_EVENTS.has(`${hookTool}:${event}`)) captureTranscript(root, tool, session, source);
    return;
  }
  if (PROMPT_EVENTS.has(event)) recordMessage(root, tool, session, "user", str(input.prompt ?? input.user_message ?? input.lastUserInput));
  else if (hookTool === "cursor" && event === "afterAgentResponse") recordMessage(root, tool, session, "assistant", str(input.text));
  else if (CAPTURE_EVENTS.has(`${hookTool}:${event}`) && !(hookTool === "cursor" && event === "stop")) {
    recordMessage(root, tool, session, "assistant", str(input.last_assistant_message ?? input.lastAssistantMessage ?? input.prompt_response ?? input.response));
  }
}
