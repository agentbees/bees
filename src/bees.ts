#!/usr/bin/env bun
// The bees command: load any extensions (BEES_EXTENSIONS, ~/.config/bees/extensions.json), then run the CLI.
// A build that includes extensions (AgentBees Pro) registers them itself and calls main from ./sdk.ts.
import { main } from "./cli.ts";
import { loadExtensions } from "./extensions.ts";

loadExtensions()
  .then(() => main(process.argv.slice(2)))
  .then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`bees: ${(error as Error).message}\n`);
      process.exit(1);
    },
  );
