import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version as string;

test("the JBang launcher downloads the version in package.json", () => {
  const java = readFileSync(join(root, "jbang", "Bees.java"), "utf8");
  expect(java).toContain(`static final String VERSION = "${version}";`);
});

test("the JBang catalog's bees alias points at the launcher", () => {
  const catalog = JSON.parse(readFileSync(join(root, "jbang-catalog.json"), "utf8"));
  const ref = catalog.aliases?.bees?.["script-ref"];
  expect(ref).toBe("jbang/Bees.java");
  expect(existsSync(join(root, ref))).toBe(true);
});
