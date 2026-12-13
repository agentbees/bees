import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { buildContext, loadConfig, openStore, statusText } from "./handoff.ts";
import { asCategory, CATEGORIES, knowledgeText, remember, rememberFromBrief } from "./knowledge.ts";
import { formatHits, search } from "./search.ts";
import type { BriefSections } from "./store.ts";
import { findSession, formatEntry, listSessions, readEntries } from "./transcript.ts";
import { beesOn } from "./global.ts";

/**
 * Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0), no dependencies.
 * Tools: bees_get_handoff, bees_save_handoff, bees_status, bees_remember, bees_get_knowledge, bees_search,
 * bees_get_transcript.
 */

const SECTION_PROPS = {
  where: { type: "string", description: "Where the work stands now: stage, Unit, what is done." },
  decisions: { type: "string", description: "Decisions made and why, as short bullets." },
  rejected: { type: "string", description: "Options considered and turned down, with the reason." },
  questions: { type: "string", description: "Questions still open, including any waiting for the person." },
  next: { type: "string", description: "The very next step to take." },
  learnings: {
    type: "string",
    description: "Optional: lasting facts worth keeping beyond this work item (conventions, gotchas, how things work), one per line. Saved to the project knowledge.",
  },
};

export const TOOL_DEFS = [
  {
    name: "bees_get_handoff",
    description:
      "Read the AgentBees handoff for the current work item: the latest brief plus every change logged since, including the person's prompts and AI-DLC's decisions in full. Call this before starting work if you were not given the handoff; pass full=true to lift the size limit.",
    inputSchema: {
      type: "object",
      properties: { full: { type: "boolean", description: "Return everything, with no size limit." } },
      additionalProperties: false,
    },
  },
  {
    name: "bees_save_handoff",
    description:
      "Save an updated handoff brief so another session or coding tool can continue without losing context. Call at checkpoints and before stopping.",
    inputSchema: {
      type: "object",
      properties: SECTION_PROPS,
      required: ["where", "next"],
      additionalProperties: false,
    },
  },
  {
    name: "bees_status",
    description: "Show the current work item, AI-DLC stage, changes since the brief and who holds the lock.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "bees_remember",
    description:
      "Keep a lasting fact in the project knowledge, so every later session in any coding tool knows it: a decision and why, an option rejected, how the architecture works, a convention, a gotcha. One fact per call; secrets are masked.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: [...CATEGORIES], description: "What kind of fact this is." },
        title: { type: "string", description: "The fact in one line." },
        text: { type: "string", description: "Optional detail: why, where, how." },
      },
      required: ["category", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "bees_get_knowledge",
    description: "Read the whole project knowledge: decisions, rejected options, architecture, conventions, gotchas and facts kept from every tool's sessions.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "bees_search",
    description:
      "Search everything earlier sessions left, in every coding tool: the project knowledge, each archived conversation (the person's messages, the agent's replies, tool calls) and every work item's change log. Use it before asking the person something an earlier session may already have settled.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to look for." },
        limit: { type: "number", description: "Most results to return (default 20, at most 100)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "bees_get_transcript",
    description:
      "Read an archived conversation from an earlier session (any coding tool), in full, page by page. Without session, reads the latest session from another tool. list=true lists the archived sessions.",
    inputSchema: {
      type: "object",
      properties: {
        session: { type: "string", description: "Session key from the handoff or bees_search (or the start of a session id)." },
        from: { type: "number", description: "First message number to return (default: the last page)." },
        limit: { type: "number", description: "Messages per page (default 60, at most 300)." },
        list: { type: "boolean", description: "List archived sessions instead." },
      },
      additionalProperties: false,
    },
  },
];

interface Request {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

/** plugin: started by the Claude plugin, which loads in every project; the tools then act only where AgentBees is set up. */
export interface McpContext {
  root: string;
  tool: string;
  session: string;
  plugin?: boolean;
  /** The CLI version, reported to the client in serverInfo. */
  version?: string;
}

/** What every tool answers, without writing anything, in a repo the person has not set up for AgentBees. */
export function notSetUpText(root: string): string {
  return (
    `AgentBees is not turned on in this repo (${root}), so there is no handoff to read or save here, and nothing was written. ` +
    "Carry on without it. If the person wants handoffs here, they can run: npx @agentbees-cli/bees init --no-claude --no-mcp"
  );
}

export function handleMessage(message: Request, ctx: McpContext): object | null {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: message.id ?? null, result });
  const fail = (code: number, msg: string) => ({ jsonrpc: "2.0", id: message.id ?? null, error: { code, message: msg } });
  const isNotification = message.id === undefined || message.id === null;

  switch (message.method) {
    case "initialize":
      return reply({
        protocolVersion: (message.params?.protocolVersion as string) ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "bees", version: ctx.version ?? "0.0.0" },
      });
    case "notifications/initialized":
    case "notifications/cancelled":
      return null;
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOL_DEFS });
    case "tools/call": {
      const name = message.params?.name as string;
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return reply({ content: [{ type: "text", text: callTool(name, args, ctx) }] });
      } catch (error) {
        return reply({ content: [{ type: "text", text: `bees error: ${(error as Error).message}` }], isError: true });
      }
    }
    default:
      return isNotification ? null : fail(-32601, `Method not found: ${message.method}`);
  }
}

function callTool(name: string, args: Record<string, unknown>, ctx: McpContext): string {
  if (!TOOL_DEFS.some((t) => t.name === name)) throw new Error(`unknown tool ${name}`);
  // Checked before openStore, which can write (it imports AI-DLC decisions into the store).
  if (ctx.plugin && !beesOn(ctx.root)) return notSetUpText(ctx.root);
  const { store, state } = openStore(ctx.root);
  switch (name) {
    case "bees_get_handoff":
      return buildContext(store, state, {
        tool: ctx.tool,
        session: ctx.session,
        budget: args.full === true ? Number.POSITIVE_INFINITY : loadConfig(ctx.root).contextBudgetChars,
      });
    case "bees_save_handoff": {
      const sections: BriefSections = {};
      for (const key of ["where", "decisions", "rejected", "questions", "next"] as const) {
        if (typeof args[key] === "string" && (args[key] as string).trim()) sections[key] = args[key] as string;
      }
      if (!sections.where || !sections.next) throw new Error("'where' and 'next' are required");
      const brief = store.saveBrief(sections, {
        tool: ctx.tool,
        session: ctx.session,
        source: "agent",
        stage: state.stageSlug,
      });
      const by = { tool: ctx.tool, session: ctx.session };
      let kept = rememberFromBrief(ctx.root, sections, by);
      if (typeof args.learnings === "string") {
        for (const line of args.learnings.split("\n").map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter((l) => l.length > 3)) {
          if (remember(ctx.root, { category: "fact", title: line }, { ...by, source: "agent" })) kept++;
        }
      }
      return `Handoff saved for intent ${store.intent}; it covers ${brief.meta.covers_seq} logged changes.${kept ? ` ${kept} new fact${kept === 1 ? "" : "s"} added to the project knowledge.` : ""}`;
    }
    case "bees_status":
      return statusText(ctx.root);
    case "bees_remember": {
      const title = typeof args.title === "string" ? args.title.trim() : "";
      if (!title) throw new Error("'title' is required");
      const entry = remember(
        ctx.root,
        { category: asCategory(args.category), title, text: typeof args.text === "string" ? args.text : undefined },
        { tool: ctx.tool, session: ctx.session, source: "agent" },
      );
      return entry ? `Kept in the project knowledge as ${entry.category}: ${entry.title}` : "Already in the project knowledge; nothing added.";
    }
    case "bees_get_knowledge":
      return knowledgeText(ctx.root);
    case "bees_search": {
      const query = typeof args.query === "string" ? args.query : "";
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
      return formatHits(query, search(ctx.root, query, limit));
    }
    case "bees_get_transcript":
      return transcriptText(ctx.root, ctx.tool, args);
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

/** A page of one archived conversation, or the list of sessions. */
export function transcriptText(root: string, currentTool: string, args: Record<string, unknown>): string {
  const sessions = listSessions(root).filter((s) => s.entries > 0);
  if (!sessions.length) return "No archived conversations yet. They are saved at the end of each turn in a set-up coding tool.";
  if (args.list === true) {
    return sessions.map((s) => `- session=${s.key} · ${s.tool} · ${s.entries} messages · ${s.first?.slice(0, 16) ?? "?"} → ${s.last?.slice(0, 16) ?? "?"}`).join("\n");
  }
  const session = findSession(root, typeof args.session === "string" ? args.session : undefined, currentTool);
  if (!session) return `No archived session matches "${String(args.session)}". List them with list=true.`;
  const entries = readEntries(root, session.key);
  const limit = Math.min(300, Math.max(1, Number(args.limit) || 60));
  const from = typeof args.from === "number" && args.from >= 1 ? Math.floor(args.from) : Math.max(1, entries.length - limit + 1);
  const page = entries.filter((e) => e.n >= from && e.n < from + limit);
  const header = `Conversation session=${session.key} (${session.tool}), messages ${page[0]?.n ?? from}–${page.at(-1)?.n ?? from} of ${entries.length}.`;
  const nav = [
    from > 1 ? `earlier: from=${Math.max(1, from - limit)}` : "",
    from + limit <= entries.length ? `later: from=${from + limit}` : "",
  ].filter(Boolean).join(" · ");
  return `${header}${nav ? ` (${nav})` : ""}\n\n${page.map(formatEntry).join("\n\n")}`;
}

export async function serve(ctx: McpContext): Promise<void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let message: Request;
    try {
      message = JSON.parse(line) as Request;
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
      continue;
    }
    const response = handleMessage(message, ctx);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}
