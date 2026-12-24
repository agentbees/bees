// The optional free account: bees login with a short code confirmed in the browser (no token to paste), the token
// saved privately where AgentBees Pro looks for it, and bees still fully usable without signing in.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { clearCredentials, credentialsPath, deviceLogin, hello, loadCredentials, tokenLogin } from "../src/account.ts";
import { makeRepo } from "./helpers.ts";

let server: ReturnType<typeof Bun.serve>;
let api = "";
let polls = 0;
let approveAfter = 2;
let expired = false;
const machines: string[] = [];

// A throwaway credentials file for this test only: never the real ~/.config/bees/credentials.json.
const throwaway = join(mkdtempSync(join(tmpdir(), "bees-account-test-")), "credentials.json");
process.env.BEES_CREDENTIALS = throwaway;

beforeAll(() => {
  if (credentialsPath() !== throwaway || credentialsPath().startsWith(join(homedir(), ".config"))) throw new Error("refusing to touch real credentials");
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (url.pathname === "/v1/auth/device") return json(200, { deviceCode: "dev_x", userCode: "BCDF-2345", verificationUrl: `${api}/app#/device/BCDF-2345`, interval: 1, expiresIn: 600 });
      if (url.pathname === "/v1/auth/device/token") {
        if (expired) return json(410, { error: "expired", message: "The code expired." });
        polls++;
        return polls >= approveAfter ? json(200, { token: "bees_good" }) : json(428, { error: "authorization_pending" });
      }
      if (url.pathname === "/v1/cli/hello") {
        if (req.headers.get("authorization") !== "Bearer bees_good") return json(401, { error: "unauthorized" });
        machines.push(req.headers.get("x-bees-machine-name") ?? "");
        return json(200, { member: "Pat", email: "pat@example.test", org: "Solo", plan: "free", planLabel: "Free · 2 machines", syncEnabled: false });
      }
      return json(404, {});
    },
  });
  api = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));
beforeEach(() => {
  clearCredentials();
  polls = 0;
  approveAfter = 2;
  expired = false;
  machines.length = 0;
});

describe("bees login", () => {
  test("with a code: shows the link and code, waits for the confirm, saves the token privately", async () => {
    const said: string[] = [];
    let opened = "";
    const creds = await deviceLogin(api, (t) => said.push(t), { open: (u) => ((opened = u), true), sleep: async () => {} });
    expect(opened).toBe(`${api}/app#/device/BCDF-2345`);
    expect(said.join("")).toContain("BCDF-2345");
    expect(said.join("")).toContain("no credit card");
    expect(creds).toEqual({ api, token: "bees_good" });
    expect(loadCredentials()).toEqual({ api, token: "bees_good" });
    if (process.platform !== "win32") expect(statSync(credentialsPath()).mode & 0o777).toBe(0o600);
    const me = await hello(creds);
    expect(me).toMatchObject({ member: "Pat", plan: "free" });
    expect(machines).toHaveLength(1);
  });

  test("an expired code says so and saves nothing", async () => {
    expired = true;
    await expect(deviceLogin(api, () => {}, { open: () => false, sleep: async () => {} })).rejects.toThrow("Run: bees login");
    expect(loadCredentials()).toBeNull();
  });

  test("--token: a bad token is refused and not saved; a good one is", async () => {
    await expect(tokenLogin(api, "bees_bad")).rejects.toThrow("no longer valid");
    expect(loadCredentials()).toBeNull();
    await tokenLogin(api, "bees_good");
    expect(loadCredentials()?.token).toBe("bees_good");
  });

  test("whoami and logout from the command line; bees works without signing in", async () => {
    // Not spawnSync: the fake server runs in this process and must keep answering while bees runs.
    const bees = async (...args: string[]) => {
      const child = Bun.spawn([process.execPath, join(import.meta.dir, "..", "src", "bees.ts"), ...args], { cwd: makeRepo({}), env: { ...process.env, BEES_CREDENTIALS: throwaway }, stdout: "pipe", stderr: "pipe" });
      await child.exited;
      return { stdout: await new Response(child.stdout).text() };
    };
    expect((await bees("whoami")).stdout).toContain("Not signed in. bees works locally without an account");
    expect((await bees("login", "--api", api, "--token", "bees_good")).stdout).toContain("Signed in as Pat (Solo), Free · 2 machines.");
    expect((await bees("whoami")).stdout).toContain("Pat <pat@example.test>, Solo · Free · 2 machines");
    expect((await bees("logout")).stdout).toContain("Signed out on this computer");
    expect(loadCredentials()).toBeNull();
    rmSync(credentialsPath(), { force: true });
  });
});

describe("bees login when the service is slow or away", () => {
  test("a server that doesn't answer in time gets a clear message, not 'operation aborted'", async () => {
    const hang = Bun.serve({ port: 0, fetch: () => new Promise<Response>(() => {}) });
    const before = process.env.BEES_HTTP_TIMEOUT_MS;
    process.env.BEES_HTTP_TIMEOUT_MS = "300";
    try {
      await expect(deviceLogin(`http://127.0.0.1:${hang.port}`, () => {}, { open: () => false, sleep: async () => {} })).rejects.toThrow("didn't answer within 0 seconds. Try again in a minute.");
    } finally {
      if (before === undefined) delete process.env.BEES_HTTP_TIMEOUT_MS;
      else process.env.BEES_HTTP_TIMEOUT_MS = before;
      hang.stop(true);
    }
  });

  test("no service at all says so", async () => {
    await expect(deviceLogin("http://127.0.0.1:9", () => {}, { open: () => false, sleep: async () => {} })).rejects.toThrow("Couldn't reach the AgentBees service");
  });
});
