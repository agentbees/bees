import { spawn } from "node:child_process";
import { chmodSync, existsSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname, platform } from "node:os";
import { dirname, join } from "node:path";
import { ensureDir, machineId, readJson } from "./util.ts";

/**
 * An optional free AgentBees account (no credit card), shared by the free CLI and AgentBees Pro. `bees login` signs
 * this machine in with a short code confirmed in the browser (no token to paste); the token is saved where Pro has
 * always looked for it (~/.config/bees/credentials.json, mode 600). Signed in, bees tells the AgentBees service
 * which machine this is (so the Free plan can count its 2 machines); on Pro and Business, sync uses the same login.
 * bees works fully locally without an account.
 */

export const DEFAULT_API = "https://app.agentbees.ai";

export interface Credentials {
  api: string;
  token: string;
}

export function credentialsPath(): string {
  return process.env.BEES_CREDENTIALS || join(homedir(), ".config", "bees", "credentials.json");
}

export function loadCredentials(): Credentials | null {
  const creds = readJson<Credentials | null>(credentialsPath(), null);
  return creds?.api && creds.token ? creds : null;
}

export function saveCredentials(creds: Credentials): void {
  const path = credentialsPath();
  ensureDir(dirname(path));
  writeFileSync(path, `${JSON.stringify(creds, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function clearCredentials(): boolean {
  const path = credentialsPath();
  if (!existsSync(path)) return false;
  unlinkSync(path);
  return true;
}

export function machineName(): string {
  return (process.env.BEES_MACHINE_NAME || hostname().replace(/\.local$/, "") || machineId()).slice(0, 80);
}

function machineHeaders(): Record<string, string> {
  return { "x-bees-machine": machineId(), "x-bees-machine-name": machineName(), "x-bees-os": platform() };
}

/**
 * How long one request may take. The AgentBees service can take half a minute to answer the first request after a
 * quiet spell (its database wakes up), so this is generous; BEES_HTTP_TIMEOUT_MS overrides it (tests, slow links).
 */
function timeoutMs(): number {
  const set = Number(process.env.BEES_HTTP_TIMEOUT_MS);
  return Number.isFinite(set) && set > 0 ? set : 60_000;
}

async function call(api: string, method: string, path: string, body?: unknown, token?: string): Promise<{ status: number; data: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await fetch(`${api.replace(/\/$/, "")}${path}`, {
      method,
      headers: { "content-type": "application/json", ...machineHeaders(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs()),
    });
  } catch (e) {
    const name = (e as Error).name;
    if (name === "TimeoutError" || name === "AbortError")
      throw new Error(`The AgentBees service (${api}) didn't answer within ${Math.round(timeoutMs() / 1000)} seconds. Try again in a minute.`);
    throw new Error(`Couldn't reach the AgentBees service (${api}): ${(e as Error).message}. Check your internet connection.`);
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

export interface Hello {
  member: string;
  email?: string | null;
  org: string;
  plan: string;
  planLabel?: string;
  syncEnabled: boolean;
}

/** Register this machine with the account (within the plan's machine limit) and say who's signed in. */
export async function hello(creds: Credentials): Promise<Hello> {
  const { status, data } = await call(creds.api, "POST", "/v1/cli/hello", {}, creds.token);
  if (status === 401) throw new Error("This sign-in is no longer valid. Run: bees login");
  if (status !== 200) throw new Error(String(data.message ?? `The AgentBees service answered ${status}.`));
  return data as unknown as Hello;
}

/** Open a URL in the default browser, when there is one. Returns false where it can't (SSH, CI, no display). */
export function openBrowser(url: string): boolean {
  if (process.env.BEES_NO_BROWSER || process.env.CI) return false;
  const [cmd, args] = platform() === "darwin" ? ["open", [url]] : platform() === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args as string[], { detached: true, stdio: "ignore" }).unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Sign this machine in with a short code: start, show the code and link (opening the browser where possible), wait
 * for the person to confirm it in the dashboard, save the token. Gives up when the code expires (10 minutes).
 */
export async function deviceLogin(
  api: string,
  out: (text: string) => void,
  opts: { open?: (url: string) => boolean; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Credentials> {
  const open = opts.open ?? openBrowser;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  // Say something straight away: the first request after a quiet spell can take half a minute.
  const slow = setTimeout(() => out("Connecting to AgentBees (the first request after a quiet spell can take up to a minute)…\n"), 3000);
  let started: Awaited<ReturnType<typeof call>>;
  try {
    started = await call(api, "POST", "/v1/auth/device", { machineName: machineName(), os: platform() });
  } finally {
    clearTimeout(slow);
  }
  if (started.status !== 200) throw new Error(String(started.data.message ?? `The AgentBees service answered ${started.status}.`));
  const { deviceCode, userCode, verificationUrl } = started.data as { deviceCode: string; userCode: string; verificationUrl: string };
  const interval = Math.max(1, Number(started.data.interval) || 3) * 1000;
  const deadline = Date.now() + (Number(started.data.expiresIn) || 600) * 1000;
  const opened = open(verificationUrl);
  out(`${opened ? "Opened your browser. If it didn't open, go to" : "Open this link in a browser:"}\n  ${verificationUrl}\nand check the code is ${userCode}. Sign up free (no credit card) or log in, then click Connect.\nWaiting…\n`);
  while (Date.now() < deadline) {
    await sleep(interval);
    const polled = await call(api, "POST", "/v1/auth/device/token", { deviceCode });
    if (polled.status === 200 && typeof polled.data.token === "string") {
      const creds = { api: api.replace(/\/$/, ""), token: polled.data.token };
      saveCredentials(creds);
      return creds;
    }
    if (polled.status === 410) break;
    if (polled.status !== 428) throw new Error(String(polled.data.message ?? `The AgentBees service answered ${polled.status}.`));
  }
  throw new Error("The code expired before it was confirmed. Run: bees login");
}

/** Sign in with a token someone already has (cloud sessions, scripts): check it, then save it. */
export async function tokenLogin(api: string, token: string): Promise<Credentials> {
  const creds = { api: api.replace(/\/$/, ""), token };
  await hello(creds);
  saveCredentials(creds);
  return creds;
}
