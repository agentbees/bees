# Walkthrough: Claude Code starts it, Codex finishes it

A small store needs discount codes. Claude Code builds two of the three parts and stops. Codex picks up the handoff
from one word, "Continue.", and builds the rest, following rules that were only given to Claude.

Every screen is from one real run on 2026-12-16 with bees 0.1.8. Claude Code was stopped by pressing Esc; it worked for
about a minute, and Codex for 1 min 17 s. Added afterwards: the window frames, background and captions. Names and
paths are replaced, and screens 10 and 17 are cropped.

To try this exact task, use the [demo repository](https://github.com/agentbees/agentbees-demo). In your own repository:

```bash
npm install -g @agentbees-cli/bees
cd your-repo && bees init --codex     # before you open Claude Code or Codex
```

- `--no-mcp` in step 3 is optional. It skips the MCP server, so Claude Code has nothing to approve.
- You can close Claude Code before you switch (with bees 0.1.9 or newer; with 0.1.8, leave it open).

## 1. The store before: no discount codes

![Step 1](assets/walkthrough/01-before.png)

## 2. Install AgentBees

![Step 2](assets/walkthrough/02-install.png)

## 3. Turn it on in your repo: `bees init --codex --no-mcp`

![Step 3](assets/walkthrough/03-bees-init.png)

## 4. Open Claude Code

![Step 4](assets/walkthrough/04-open-claude.png)

## 5. Give Claude the task and my rules

![Step 5](assets/walkthrough/05-give-task.png)

## 6. Claude makes a task list

![Step 6](assets/walkthrough/06-task-list.png)

## 7. Task 1 done

![Step 7](assets/walkthrough/07-task-1-done.png)

## 8. Task 2 done, task 3 started

![Step 8](assets/walkthrough/08-task-2-done.png)

## 9. Claude stops with task 3 unfinished

![Step 9](assets/walkthrough/09-claude-stops.png)

## 10. AgentBees saved the plan and my rules: `bees context`

![Step 10](assets/walkthrough/10-saved-handoff.png)

## 11. Open Codex. First time only: choose **Trust all and continue**

![Step 11](assets/walkthrough/11-codex-trust.png)

## 12. Type one word: `Continue.`

![Step 12](assets/walkthrough/12-continue.png)

## 13. The handoff arrives, and Codex picks up task 3

![Step 13](assets/walkthrough/13-codex-picks-up.png)

## 14. Inside Codex (Ctrl+T): Claude's plan, my task, my rules

![Step 14](assets/walkthrough/14-claudes-task-in-codex.png)

## 15. Codex checks what's already done

![Step 15](assets/walkthrough/15-codex-checks.png)

## 16. Codex builds the missing part

![Step 16](assets/walkthrough/16-codex-builds.png)

## 17. Codex finishes

![Step 17](assets/walkthrough/17-codex-finishes.png)

## 18. Tests pass, work committed

![Step 18](assets/walkthrough/18-tests-commit.png)

## 19. It works: `save10` takes 10% off

![Step 19](assets/walkthrough/19-save10-works.png)

## 20. The rule I gave Claude, followed by Codex

![Step 20](assets/walkthrough/20-wrong-code.png)
