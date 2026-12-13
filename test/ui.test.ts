import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { openStore } from "../src/handoff.ts";
import { remember } from "../src/knowledge.ts";
import { captureTranscript } from "../src/transcript.ts";
import { startUi, type UiServer } from "../src/ui.ts";
import { makeRepo } from "./helpers.ts";

let ui: UiServer | undefined;
afterEach(async () => {
  await ui?.close();
  ui = undefined;
});

function repoWithData(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), "{}\n");
  const { store } = openStore(root);
  const add = (tool: string, kind: "prompt" | "file_edit" | "decision", summary: string, text?: string) =>
    store.append({ tool, session: `${tool}-1`, agent: "main", kind, summary, ...(text ? { text } : {}) });
  add("claude-code", "prompt", "Add pagination", "Add cursor pagination to the items API");
  add("claude-code", "file_edit", "Edit src/items.ts");
  add("codex", "file_edit", "apply_patch src/items.test.ts");
  add("kiro", "decision", "Spec updated: tasks.md");
  remember(root, { category: "decision", title: "Cursor pagination, max 100" }, { tool: "claude-code", session: "s", source: "agent" });
  const t = join(root, "t.jsonl");
  writeFileSync(t, `${JSON.stringify({ type: "user", timestamp: "2026-12-12T10:00:00Z", message: { role: "user", content: "hello <script>alert(1)</script>" } })}\n`);
  captureTranscript(root, "claude-code", "c1", t);
  return root;
}

/** GET with full control of headers (fetch would not let us forge Host). */
function get(path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: ui!.port, path, method: "GET", headers: { host: `127.0.0.1:${ui!.port}`, ...headers } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

const auth = () => ({ cookie: `bees_ui=${ui!.token}` });
const json = async (path: string) => JSON.parse((await get(path, auth())).body);

describe("bees ui", () => {
  test("listens on 127.0.0.1 only and prints a link with the token", async () => {
    ui = await startUi(repoWithData());
    expect(ui.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?t=[A-Za-z0-9_-]{32}$/);
  });

  test("refuses requests without the token, with a wrong token, from another Host, or that aren't GET", async () => {
    ui = await startUi(repoWithData());
    expect((await get("/api/overview")).status).toBe(401);
    expect((await get("/api/overview?t=wrong")).status).toBe(401);
    expect((await get("/api/overview", { ...auth(), host: "evil.example:80" })).status).toBe(403);
    const post = await new Promise<number>((resolve) => {
      const req = request({ host: "127.0.0.1", port: ui!.port, path: "/api/overview", method: "POST", headers: auth() }, (res) => resolve(res.statusCode ?? 0));
      req.end();
    });
    expect(post).toBe(405);
  });

  test("the page sets a strict content security policy, an HttpOnly same-site cookie, and no framing", async () => {
    ui = await startUi(repoWithData());
    const page = await get(`/?t=${ui.token}`);
    expect(page.status).toBe(200);
    const csp = String(page.headers["content-security-policy"]);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toMatch(/script-src 'nonce-[^']+'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(String(page.headers["set-cookie"])).toContain("HttpOnly; SameSite=Strict");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.body).toContain("AgentBees · local dashboard");
    expect(page.body).not.toContain("innerHTML");
    // The only outside link: AgentBees plans, opened by the person, in a new tab, without sending this address.
    expect(page.body).toMatch(/<a class="enterprise" href="https:\/\/agentbees\.ai" target="_blank" rel="noopener noreferrer"/);
  });

  test("overview lists work items with per-tool counts, conversations and knowledge", async () => {
    ui = await startUi(repoWithData());
    const o = await json("/api/overview");
    expect(o.items).toHaveLength(1);
    expect(o.items[0].changes).toBe(4);
    expect(o.items[0].tools).toEqual({ "claude-code": 2, codex: 1, kiro: 1 });
    expect(o.sessions).toBe(1);
    expect(o.knowledge).toBe(1);
    expect(o.toolNames["gemini-cli"]).toBe("Gemini CLI");
  });

  test("events: newest first, filtered by tool, kind and words, paged with before", async () => {
    ui = await startUi(repoWithData());
    const id = (await json("/api/overview")).items[0].id;
    const all = await json(`/api/items/${id}/events`);
    expect(all.events.map((e: any) => e.tool)).toEqual(["kiro", "codex", "claude-code", "claude-code"]);
    expect((await json(`/api/items/${id}/events?tool=codex`)).events).toHaveLength(1);
    expect((await json(`/api/items/${id}/events?kind=file_edit`)).total).toBe(2);
    expect((await json(`/api/items/${id}/events?q=cursor+pagination`)).events[0].text).toContain("cursor pagination");
    const first = await json(`/api/items/${id}/events?limit=2`);
    const next = await json(`/api/items/${id}/events?limit=2&before=${first.events.at(-1).seq}`);
    expect(next.events.map((e: any) => e.summary)).toEqual(["Edit src/items.ts", "Add pagination"]);
    expect((await get("/api/items/nope/events", auth())).status).toBe(404);
  });

  test("conversations, knowledge and search come back as data; recorded text is never turned into HTML", async () => {
    ui = await startUi(repoWithData());
    const { sessions } = await json("/api/transcripts");
    const convo = await json(`/api/transcripts/${sessions[0].key}`);
    expect(convo.entries[0].text).toBe("hello <script>alert(1)</script>");
    expect((await get(`/api/transcripts/${sessions[0].key}`, auth())).headers["content-type"]).toContain("application/json");
    expect((await json("/api/knowledge")).entries[0].title).toBe("Cursor pagination, max 100");
    expect((await json("/api/search?q=pagination")).hits.length).toBeGreaterThan(0);
  });

  test("reads only: browsing the whole dashboard writes nothing to .bees", async () => {
    const root = repoWithData();
    const snapshot = () => JSON.stringify(readdirSync(join(root, ".bees"), { recursive: true }).sort());
    const before = snapshot();
    ui = await startUi(root);
    const id = (await json("/api/overview")).items[0].id;
    await json(`/api/items/${id}/events`);
    await json(`/api/items/${id}/brief`);
    await json("/api/knowledge");
    await json("/api/search?q=items");
    expect(snapshot()).toBe(before);
    expect(existsSync(join(root, ".bees", "bees.log"))).toBe(false);
  });
});
