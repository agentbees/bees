import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handleClaudeHook } from "../src/claude.ts";
import { buildContext, DEFAULT_CONFIG, openStore } from "../src/handoff.ts";
import { lastClaudeReply } from "../src/transcript.ts";
import { makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify({ ...DEFAULT_CONFIG, stopBriefThreshold: 0 }));
  return root;
}

const line = (o: unknown) => `${JSON.stringify(o)}\n`;
const user = (text: string) => line({ type: "user", message: { role: "user", content: text } });
const said = (...content: unknown[]) => line({ type: "assistant", message: { role: "assistant", content } });

function transcript(root: string, body: string): string {
  const path = join(root, "t.jsonl");
  writeFileSync(path, body);
  return path;
}

describe("agent replies", () => {
  test("the last reply of the turn is read from a Claude Code transcript", () => {
    const root = beesRepo();
    const path = transcript(
      root,
      user("old question") +
        said({ type: "text", text: "old answer" }) +
        user("fix the bug") +
        said({ type: "text", text: "Let me look." }, { type: "tool_use", name: "Read", input: { file_path: "a.ts" } }) +
        line({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "file text" }] } }) +
        line({ type: "assistant", isSidechain: true, message: { role: "assistant", content: [{ type: "text", text: "sub-agent" }] } }) +
        said({ type: "text", text: "Fixed: the cursor now wraps." }),
    );
    expect(lastClaudeReply(path)).toBe("Fixed: the cursor now wraps.");
    expect(lastClaudeReply(join(root, "missing.jsonl"))).toBeUndefined();
  });

  test("Stop records the reply once, masked, and the handoff shows it as the agent's answer", () => {
    const root = beesRepo();
    const path = transcript(root, user("what is the key?") + said({ type: "text", text: "Use AKIAABCDEFGHIJKLMNOP for now." }));
    handleClaudeHook("UserPromptSubmit", { session_id: "s1", cwd: root, prompt: "what is the key?" });
    handleClaudeHook("Stop", { session_id: "s1", cwd: root, transcript_path: path });
    handleClaudeHook("Stop", { session_id: "s1", cwd: root, transcript_path: path, stop_hook_active: true });
    const { store, state } = openStore(root);
    const replies = store.records().filter((r) => r.kind === "reply");
    expect(replies).toHaveLength(1);
    expect(replies[0]!.text).not.toContain("AKIAABCDEFGHIJKLMNOP");
    expect(buildContext(store, state, { tool: "codex", session: "x", budget: 8000 })).toContain("Claude Code → You");
  });

  test("last_assistant_message from the hook wins, and a turn with no text records nothing", () => {
    const root = beesRepo();
    handleClaudeHook("Stop", { session_id: "s2", cwd: root, last_assistant_message: "Done." });
    handleClaudeHook("Stop", { session_id: "s2", cwd: root, transcript_path: transcript(root, user("hi")) });
    const replies = openStore(root).store.records().filter((r) => r.kind === "reply");
    expect(replies.map((r) => r.text)).toEqual(["Done."]);
  });
});
