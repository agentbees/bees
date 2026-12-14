# Extensions

bees has a small extension API, so add-ons can build on the core without changing it. AgentBees Pro (sync across
machines and teammates, the team board, overlap warnings) is one; you can write your own.

## What an extension can do

An extension is a plain object (`BeesExtension` in [src/extensions.ts](../src/extensions.ts)):

| Field | Called when | Use it to |
| --- | --- | --- |
| `commands` | `bees <name> …` | Add commands; their `help` lines join `bees --help` |
| `beforeHook(ctx)` | Before the core handles a hook event | Prepare (for example, download work from elsewhere at session start). `ctx.phase` says what the event means across tools: `start`, `prompt`, `change`, `turn-end`, `session-end`, `other` |
| `afterHook(ctx)` | After the core handled it and wrote its output | Follow up (for example, upload changes) |
| `toolNote(ctx)` | After the agent changed files | Return a note for the agent, or `null`. Claude Code, Codex, Cursor and Gemini CLI add it to the agent's context; Antigravity appends it to the tool output; Kiro delivers it with the next prompt |
| `handoffSection(root)` | When the session-start handoff is built | Add a section (markdown starting with `## `) |
| `statusLines(root)`, `doctorLines(root)` | `bees status`, `bees config`, `bees doctor` | Add lines (`doctorLines`: start each with `ok  `, `FAIL` or `info`) |
| `includesCommercialLicense` | (a flag, not a call) | Set `true` if this build comes with a commercial license for bees (AgentBees Pro does): `bees init` and `bees doctor` then skip their commercial-use notice |

Every call is guarded: an extension that throws is ignored, and hook calls are cut off after a few seconds, so an
extension can never break a coding tool. `api` must be the `EXTENSION_API` major it was written for; an extension
for another major is skipped and named by `bees doctor`.

## A minimal extension

```js
// hello.mjs
export default {
  name: "hello",
  api: 1,
  commands: {
    hello: {
      help: "  bees hello                            Say hello",
      run: (args, ctx) => { ctx.out(`hello from ${ctx.root()}\n`); return 0; },
    },
  },
  handoffSection: () => "\n## Team reminder\n\nRun the linter before committing.\n",
};
```

## Loading it

- **From a file:** list absolute paths in `BEES_EXTENSIONS` (separated by `:`, or `;` on Windows), or in
  `~/.config/bees/extensions.json` as `{"extensions": ["/abs/path/hello.mjs"]}`. Every `bees` run and hook loads
  them.
- **In your own build:** depend on `@agentbees-cli/bees`, import from `@agentbees-cli/bees/sdk`, register your
  extension and run the CLI:

  ```ts
  import { loadExtensions, main, registerExtension } from "@agentbees-cli/bees/sdk";
  import mine from "./mine.ts";

  registerExtension(mine);
  await loadExtensions();
  process.exit(await main(process.argv.slice(2)));
  ```

The SDK ([src/sdk.ts](../src/sdk.ts)) also exposes the store, settings, git helpers and launch helpers an
extension needs. Everything it exports is a public, versioned surface: changes that would break extensions bump
`EXTENSION_API`.
