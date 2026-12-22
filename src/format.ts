import { openStore } from "./handoff.ts";
import { currentPlan } from "./plan.ts";
import type { ChangeRecord } from "./store.ts";
import { VERSION } from "./cli.ts";

/**
 * The AgentBees handoff format, version 1: what `bees export` prints and what any tool can read or write.
 * The JSON Schema is published as schema/handoff-v1.schema.json (kept equal to HANDOFF_SCHEMA by a test).
 */

export const FORMAT = "agentbees-handoff";
export const FORMAT_VERSION = 1;

const KINDS = ["file_edit", "command", "approval", "stage_move", "question", "answer", "audit", "session_start", "session_end", "prompt", "reply", "decision", "plan", "summary"];

export const HANDOFF_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://agentbees.ai/schema/handoff-v1.schema.json",
  title: "AgentBees handoff",
  description: "One work item's handoff: the brief, the current plan and every change, from any coding tool.",
  type: "object",
  required: ["format", "version", "intent", "records"],
  properties: {
    format: { const: FORMAT },
    version: { const: FORMAT_VERSION },
    generator: { type: "string", description: "The program and version that wrote this file." },
    exportedAt: { type: "string", format: "date-time" },
    intent: { type: "string", description: "The work item's id (AI-DLC intent, Kiro spec, or 'default')." },
    brief: {
      type: ["object", "null"],
      required: ["meta", "body"],
      properties: {
        meta: {
          type: "object",
          required: ["covers_seq", "written_at", "written_by_tool", "source"],
          properties: {
            v: { type: "integer" },
            intent: { type: "string" },
            covers_seq: { type: "integer", description: "The last change number this brief covers." },
            written_at: { type: "string", format: "date-time" },
            written_by_tool: { type: "string" },
            written_by_session: { type: "string" },
            source: { enum: ["agent", "rebuilt"] },
            stage: { type: "string" },
            since_seq: { type: "integer", description: "Rebuilt briefs: the last change an agent's own notes cover." },
          },
        },
        body: { type: "string", description: "Markdown with sections: Plan (rebuilt briefs), Where we are, Decisions, Rejected, Open questions, Next, Files." },
      },
    },
    plan: {
      type: ["object", "null"],
      required: ["tool", "steps"],
      properties: {
        tool: { type: "string" },
        session: { type: "string" },
        ts: { type: "string", format: "date-time" },
        steps: {
          type: "array",
          items: {
            type: "object",
            required: ["text", "status"],
            properties: { id: { type: "string" }, text: { type: "string" }, status: { enum: ["done", "in_progress", "open", "cancelled"] } },
          },
        },
      },
    },
    records: {
      type: "array",
      description: "Every change in order. `prev` chains each record to the one before (sha256 of its line), so gaps and edits show.",
      items: {
        type: "object",
        required: ["v", "seq", "ts", "tool", "session", "machine", "agent", "kind", "summary", "prev"],
        properties: {
          v: { const: 1 },
          seq: { type: "integer", minimum: 1 },
          ts: { type: "string", format: "date-time" },
          tool: { type: "string", description: "claude-code, codex, kiro, cursor, gemini-cli, antigravity, aidlc or bees." },
          session: { type: "string" },
          machine: { type: "string", description: "A random id per machine, never its name." },
          agent: { type: "string", description: "main, or the sub-agent's name." },
          kind: { enum: KINDS },
          branch: { type: "string" },
          stage: { type: "string" },
          unit: { type: "string" },
          summary: { type: "string", maxLength: 200, description: "One line, secrets masked." },
          text: { type: "string", description: "Full text (secrets masked) for prompts, replies, decisions, plans (one [x]/[-]/[ ]/[~] line per step) and summaries." },
          files: {
            type: "array",
            items: {
              type: "object",
              required: ["path"],
              properties: { path: { type: "string" }, before: { type: ["string", "null"] }, after: { type: ["string", "null"], description: "First 8 hex characters of the file's sha256 after the change." } },
            },
          },
          stop: {
            type: "object",
            required: ["reason"],
            properties: {
              reason: { enum: ["usage_limit", "billing", "auth", "server_error", "out_of_tokens", "other"], description: "Why the turn ended early (\"Stopped: …\" audit records)." },
            },
          },
          progress: {
            type: "object",
            required: ["spec", "done", "total"],
            description: "Progress of a Kiro spec or the AI-DLC plan (workflow plan records): counts only.",
            properties: { spec: { type: "string" }, done: { type: "integer", minimum: 0 }, total: { type: "integer", minimum: 0 } },
          },
          prev: { type: "string" },
        },
      },
    },
  },
} as const;

export interface HandoffExport {
  format: typeof FORMAT;
  version: typeof FORMAT_VERSION;
  generator: string;
  exportedAt: string;
  intent: string;
  brief: unknown;
  plan: unknown;
  records: ChangeRecord[];
}

export function exportHandoff(root: string): HandoffExport {
  const { store } = openStore(root);
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    generator: `bees ${VERSION}`,
    exportedAt: new Date().toISOString(),
    intent: store.intent,
    brief: store.brief(),
    plan: currentPlan(store.dir),
    records: store.records(),
  };
}
