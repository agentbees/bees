/**
 * The AgentBees local dashboard page (bees ui): one HTML document with inline CSS and JS (allowed by a per-load nonce), no outside
 * requests. Recorded text is always inserted with textContent, never as HTML.
 */
export function uiPage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AgentBees · local dashboard</title>
<link rel="icon" type="image/png" href="${ICON}">
<style nonce="${nonce}">${CSS}</style>
</head>
<body>
<header>
  <div class="brand"><img class="logo" src="${ICON}" alt="AgentBees" width="34" height="30"><div><strong class="word">Agent<span>Bees</span></strong><span id="repo" class="muted"></span></div></div>
  <nav id="tabs">
    <button data-tab="timeline" class="on">Timeline</button>
    <button data-tab="items">Work items</button>
    <button data-tab="conversations">Conversations</button>
    <button data-tab="knowledge">Knowledge</button>
    <button data-tab="search">Search</button>
  </nav>
  <span class="local" title="Reads this repo's .bees folder only. Nothing leaves your machine.">● local only</span>
  <a class="enterprise" href="https://agentbees.ai" target="_blank" rel="noopener noreferrer" title="Several machines, teams, SSO: AgentBees plans">Enterprise ↗</a>
</header>
<main>
  <section id="timeline" class="tab on">
    <div class="bar">
      <select id="item" aria-label="Work item"></select>
      <div id="toolchips" class="chips"></div>
      <select id="kind" aria-label="Event type">
        <option value="">All events</option>
        <option value="prompt">Prompts</option>
        <option value="file_edit">File edits</option>
        <option value="command">Commands</option>
        <option value="decision">Decisions</option>
        <option value="approval">Approvals</option>
        <option value="question">Questions</option>
        <option value="answer">Answers</option>
        <option value="stage_move">Stage moves</option>
        <option value="audit">Notes</option>
        <option value="session_start">Session starts</option>
        <option value="session_end">Session ends</option>
      </select>
      <input id="filter" type="search" placeholder="Filter events…" aria-label="Filter events">
    </div>
    <div id="itemsummary" class="summary"></div>
    <div id="events"></div>
    <button id="more" class="more" hidden>Load older events</button>
  </section>
  <section id="items" class="tab"><div id="itemcards" class="cards"></div></section>
  <section id="conversations" class="tab">
    <div class="split"><aside id="sessions"></aside><div id="messages" class="messages"><p class="empty">Pick a conversation.</p></div></div>
  </section>
  <section id="knowledge" class="tab"><div id="kb"></div></section>
  <section id="search" class="tab">
    <div class="bar"><input id="q" type="search" placeholder="Search knowledge, every conversation and every event…" aria-label="Search"></div>
    <div id="hits"></div>
  </section>
</main>
<script nonce="${nonce}">${JS}</script>
</body>
</html>`;
}

/** The AgentBees bee, 96 px PNG, inlined so the page makes no outside requests. */
const ICON = "data:image/png;base64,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";

const CSS = `
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1d1b;--muted:#6b6b66;--line:#e4e3de;--bees-orange:#f5a000;--accent:#f5a000;--chip:#efeee9;
--claude-code:#d97757;--codex:#10a37f;--gemini-cli:#4285f4;--antigravity:#7b61ff;--kiro:#9046ff;--cursor:#3a3a3a;--aidlc:#ff9900;--bees:#8a8a85}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--panel:#1d1d1b;--ink:#ecebe6;--muted:#9a9993;--line:#2e2e2b;--chip:#262624;--cursor:#cfcfcf}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
header{display:flex;align-items:center;gap:20px;padding:12px 24px;border-bottom:1px solid var(--line);background:var(--panel);position:sticky;top:0;z-index:2;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px}.brand strong{display:block;font-size:17px;letter-spacing:-.01em}.word span{color:var(--bees-orange)}.logo{width:34px;height:auto;display:block}
.muted{color:var(--muted);font-size:12px}#repo{display:block}
nav{display:flex;gap:4px;flex-wrap:wrap}nav button{border:0;background:none;color:var(--muted);padding:7px 12px;border-radius:8px;font:inherit;cursor:pointer}
nav button.on{background:var(--chip);color:var(--ink);font-weight:600}nav button:hover{color:var(--ink)}
.local{margin-left:auto;font-size:12px;color:#2e9d5b}
.enterprise{font-size:13px;font-weight:600;text-decoration:none;color:#1d1d1b;background:var(--bees-orange);padding:7px 14px;border-radius:8px;white-space:nowrap}
.enterprise:hover{filter:brightness(1.08)}.enterprise:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
main{width:100%;padding:20px 32px 60px}.tab{display:none}.tab.on{display:block}
.bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
select,input[type=search]{font:inherit;color:var(--ink);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:7px 10px}
input[type=search]{flex:1;min-width:200px}
.chips{display:flex;gap:6px;flex-wrap:wrap}.chip{border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:999px;padding:4px 10px;font:inherit;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px}
.chip.on{border-color:var(--ink)}.dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none}
.summary{color:var(--muted);font-size:13px;margin:-4px 0 12px}
.day{font-size:12px;font-weight:600;color:var(--muted);margin:18px 0 6px;text-transform:uppercase;letter-spacing:.04em}
.ev{display:grid;grid-template-columns:84px 160px 1fr;gap:10px;padding:8px 12px;background:var(--panel);border:1px solid var(--line);border-radius:10px;margin-bottom:6px;cursor:pointer}
.ev:hover{border-color:var(--muted)}.time{color:var(--muted);font-variant-numeric:tabular-nums}.tool{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden}
.kind{display:inline-block;font-size:11px;padding:1px 7px;border-radius:6px;background:var(--chip);color:var(--muted);margin-right:6px}
.kind.prompt{background:#fff3d6;color:#7a5200}.kind.decision,.kind.approval{background:#e3f4ea;color:#1f6b3f}.kind.file_edit{background:#e8eefc;color:#2851a3}
@media (prefers-color-scheme:dark){.kind.prompt{background:#3a2f12;color:#f3c76a}.kind.decision,.kind.approval{background:#15301f;color:#7fd3a0}.kind.file_edit{background:#172442;color:#8fb0f5}}
.full{grid-column:1/-1;white-space:pre-wrap;word-break:break-word;background:var(--bg);border-radius:8px;padding:10px;margin-top:4px;font-size:13px}
.files{grid-column:1/-1;font-size:12px;color:var(--muted)}
.more[hidden]{display:none}.more{display:block;margin:16px auto;font:inherit;padding:8px 16px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink);cursor:pointer}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:14px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}.card h3{margin:0 0 4px;font-size:15px;word-break:break-all}
.meta{color:var(--muted);font-size:12px;margin-bottom:8px}.bar2{height:6px;background:var(--chip);border-radius:3px;overflow:hidden;margin:8px 0}.bar2>i{display:block;height:100%;background:var(--accent)}
.brief{white-space:pre-wrap;font-size:13px;background:var(--bg);border-radius:8px;padding:10px;max-height:420px;overflow:auto;margin-top:8px}
.split{display:grid;grid-template-columns:320px 1fr;gap:20px}@media (max-width:760px){.split{grid-template-columns:1fr}.ev{grid-template-columns:70px 1fr}.ev .tool{grid-column:2}}
aside .s{padding:10px 12px;border:1px solid var(--line);background:var(--panel);border-radius:10px;margin-bottom:6px;cursor:pointer}aside .s.on{border-color:var(--ink)}
.messages{display:flex;flex-direction:column;gap:8px}.msg{max-width:min(85%,1100px);padding:9px 12px;border-radius:12px;white-space:pre-wrap;word-break:break-word;background:var(--panel);border:1px solid var(--line)}
.msg.r-user{align-self:flex-end;background:#fff3d6;border-color:#f0dca5}@media (prefers-color-scheme:dark){.msg.r-user{background:#3a2f12;border-color:#5a4920}}
.msg.r-tool{font-family:ui-monospace,Menlo,monospace;font-size:12px;color:var(--muted);background:transparent;border-style:dashed}
.msg .who{display:block;font-size:11px;color:var(--muted);margin-bottom:2px;font-family:ui-sans-serif,system-ui,sans-serif}.msg .text{white-space:pre-wrap}
.kbcat{margin-bottom:22px}.kbcat h2{font-size:14px;margin:0 0 8px}.kbi{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:6px}
.kbi b{display:block}.kbi p{margin:4px 0 0;white-space:pre-wrap;color:var(--muted);font-size:13px}
.hit{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:6px}.hit .where{font-size:12px;color:var(--muted)}
.empty{color:var(--muted);text-align:center;padding:40px 0}
`;

const JS = `
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const api = async (path) => { const r = await fetch(path, { credentials: "same-origin" }); if (!r.ok) throw new Error((await r.json()).error || r.status); return r.json(); };
let O = null, item = "", tool = "", oldest = Infinity, loadedAll = false;
const name = (t) => (O && O.toolNames[t]) || t;
const dot = (t) => { const d = el("span", "dot"); d.style.background = "var(--" + t + ", var(--bees))"; return d; };
const when = (iso) => iso ? new Date(iso) : null;
const ago = (iso) => { if (!iso) return ""; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); if (m < 1) return "just now"; if (m < 60) return m + " min ago"; const h = Math.round(m / 60); return h < 48 ? h + " h ago" : Math.round(h / 24) + " days ago"; };
// Drop the token from the address bar (the cookie keeps the session); keep #tab links.
if (location.search.includes("t=")) history.replaceState(null, "", "/" + location.hash);

document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
function show(tab) {
  history.replaceState(null, "", tab === "timeline" ? "/" : "/#" + tab);
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("on", s.id === tab));
  if (tab === "items") renderItems(); if (tab === "conversations") renderSessions(); if (tab === "knowledge") renderKnowledge();
}

async function init() {
  O = await api("/api/overview");
  $("#repo").textContent = O.repo + " · " + O.items.length + " work item" + (O.items.length === 1 ? "" : "s") + " · " + O.sessions + " conversations · " + O.knowledge + " facts";
  const sel = $("#item"); sel.textContent = "";
  if (!O.items.length) { $("#events").replaceChildren(el("p", "empty", "Nothing recorded yet. Open a coding tool in this repo after running bees init.")); return; }
  for (const it of O.items) sel.append(new Option(it.id + " (" + it.changes + ")", it.id));
  item = O.items[0].id; sel.value = item;
  sel.addEventListener("change", () => { item = sel.value; reload(); });
  $("#kind").addEventListener("change", reload);
  let t; $("#filter").addEventListener("input", () => { clearTimeout(t); t = setTimeout(reload, 250); });
  $("#more").addEventListener("click", () => loadEvents(false));
  reload();
}

function renderChips() {
  const it = O.items.find((i) => i.id === item); const box = $("#toolchips"); box.textContent = "";
  const all = el("button", "chip" + (tool ? "" : " on"), "All tools"); all.addEventListener("click", () => { tool = ""; reload(); }); box.append(all);
  for (const [t, n] of Object.entries(it ? it.tools : {}).sort((a, b) => b[1] - a[1])) {
    const c = el("button", "chip" + (tool === t ? " on" : "")); c.append(dot(t), document.createTextNode(name(t) + " " + n));
    c.addEventListener("click", () => { tool = tool === t ? "" : t; reload(); }); box.append(c);
  }
  const s = $("#itemsummary"); s.textContent = "";
  if (it) {
    const bits = [];
    if (it.spec) bits.push("Kiro spec " + it.spec.name + " · " + it.spec.done + " of " + it.spec.total + " tasks" + (it.spec.next ? " · next: " + it.spec.next : ""));
    else if (it.stage) bits.push("Stage: " + it.stage);
    if (it.brief) bits.push("Brief by " + name(it.brief.tool) + " " + ago(it.brief.at));
    if (it.lock) bits.push("Open now in " + name(it.lock.tool));
    s.textContent = bits.join(" · ");
  }
}

function reload() { oldest = Infinity; loadedAll = false; $("#events").textContent = ""; renderChips(); loadEvents(true); }

async function loadEvents(first) {
  const p = new URLSearchParams({ limit: "100" });
  if (tool) p.set("tool", tool); if ($("#kind").value) p.set("kind", $("#kind").value);
  if ($("#filter").value.trim()) p.set("q", $("#filter").value.trim()); if (!first && oldest !== Infinity) p.set("before", String(oldest));
  const data = await api("/api/items/" + encodeURIComponent(item) + "/events?" + p);
  const box = $("#events");
  if (first && !data.events.length) box.append(el("p", "empty", "No events match."));
  let lastDay = box.dataset.day || "";
  for (const e of data.events) {
    const d = when(e.ts); const day = d.toDateString();
    if (day !== lastDay) { box.append(el("div", "day", d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }))); lastDay = day; }
    const row = el("div", "ev");
    row.append(el("span", "time", d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })));
    const t = el("span", "tool"); t.append(dot(e.tool), document.createTextNode(name(e.tool) + (e.remote ? " · other machine" : ""))); row.append(t);
    const main = el("span"); main.append(el("span", "kind " + e.kind, e.kind.replace("_", " ")), document.createTextNode(e.summary)); row.append(main);
    row.addEventListener("click", () => {
      const open = row.querySelector(".full, .files"); if (open) { row.querySelectorAll(".full,.files").forEach((x) => x.remove()); return; }
      if (e.text) row.append(el("div", "full", e.text));
      if (e.files && e.files.length) row.append(el("div", "files", "Files: " + e.files.map((f) => f.path).join(", ")));
      if (!e.text && !(e.files && e.files.length)) row.append(el("div", "full", e.summary));
    });
    box.append(row); oldest = Math.min(oldest, e.seq);
  }
  box.dataset.day = lastDay;
  const shown = box.querySelectorAll(".ev").length; loadedAll = shown >= data.total;
  $("#more").hidden = loadedAll;
}

function renderItems() {
  const box = $("#itemcards"); box.textContent = "";
  if (!O.items.length) { box.append(el("p", "empty", "No work items yet.")); return; }
  for (const it of O.items) {
    const c = el("div", "card"); c.append(el("h3", "", it.id));
    c.append(el("div", "meta", (it.kind === "kiro-spec" ? "Kiro spec" : it.kind === "aidlc" ? "AI-DLC intent" : "Work item") + " · " + it.changes + " events · last " + ago(it.lastAt) + (it.lastTool ? " in " + name(it.lastTool) : "")));
    if (it.spec && it.spec.total) { const b = el("div", "bar2"); const i = el("i"); i.style.width = Math.round((100 * it.spec.done) / it.spec.total) + "%"; b.append(i); c.append(b, el("div", "meta", it.spec.done + " of " + it.spec.total + " tasks" + (it.spec.next ? " · next: " + it.spec.next : ""))); }
    else if (it.stage) c.append(el("div", "meta", "Stage: " + it.stage));
    const chips = el("div", "chips"); for (const [t, n] of Object.entries(it.tools)) { const ch = el("span", "chip"); ch.append(dot(t), document.createTextNode(name(t) + " " + n)); chips.append(ch); } c.append(chips);
    if (it.brief) { const b = el("div", "brief", "Loading brief…"); c.append(b); api("/api/items/" + encodeURIComponent(it.id) + "/brief").then((r) => { b.textContent = r.body || "(empty brief)"; }); }
    else c.append(el("div", "meta", "No brief yet."));
    box.append(c);
  }
}

async function renderSessions() {
  const { sessions } = await api("/api/transcripts"); const box = $("#sessions"); box.textContent = "";
  if (!sessions.length) { box.append(el("p", "empty", O.archive ? "No conversations archived yet." : "The conversation archive is turned off (archiveTranscripts).")); return; }
  for (const s of sessions) {
    const d = el("div", "s"); const top = el("div"); top.append(dot(s.tool), document.createTextNode(" " + name(s.tool))); d.append(top, el("div", "muted", s.entries + " messages · " + ago(s.last)));
    d.addEventListener("click", async () => {
      box.querySelectorAll(".s").forEach((x) => x.classList.remove("on")); d.classList.add("on");
      const r = await api("/api/transcripts/" + encodeURIComponent(s.key)); const m = $("#messages"); m.textContent = "";
      for (const e of r.entries) { const b = el("div", "msg r-" + e.role); b.append(el("span", "who", (e.role === "user" ? "You" : e.role === "tool" ? "Tool" : name(s.tool)) + (e.ts ? " · " + new Date(e.ts).toLocaleString() : "")), el("div", "text", e.text)); m.append(b); }
    });
    box.append(d);
  }
  // Open the newest conversation straight away.
  if (!$("#messages .msg")) box.querySelector(".s").click();
}

async function renderKnowledge() {
  const { entries } = await api("/api/knowledge"); const box = $("#kb"); box.textContent = "";
  if (!entries.length) { box.append(el("p", "empty", "No project knowledge yet. Agents add facts with bees_remember; briefs, AI-DLC and Kiro specs add them too.")); return; }
  const titles = { decision: "Decisions", rejected: "Rejected options", architecture: "Architecture", convention: "Conventions", gotcha: "Gotchas", fact: "Facts", question: "Open questions" };
  for (const [cat, title] of Object.entries(titles)) {
    const items = entries.filter((e) => e.category === cat); if (!items.length) continue;
    const sec = el("div", "kbcat"); sec.append(el("h2", "", title + " (" + items.length + ")"));
    for (const e of items.slice().reverse()) { const k = el("div", "kbi"); k.append(el("b", "", e.title)); if (e.text) k.append(el("p", "", e.text)); k.append(el("span", "muted", name(e.tool) + " · " + e.source + " · " + e.ts.slice(0, 10))); sec.append(k); }
    box.append(sec);
  }
}

let st; $("#q").addEventListener("input", () => { clearTimeout(st); st = setTimeout(async () => {
  const q = $("#q").value.trim(); const box = $("#hits"); box.textContent = ""; if (!q) return;
  const { hits } = await api("/api/search?q=" + encodeURIComponent(q));
  if (!hits.length) { box.append(el("p", "empty", "No matches.")); return; }
  for (const h of hits) { const d = el("div", "hit"); d.append(el("div", "where", h.where + (h.ts ? " · " + new Date(h.ts).toLocaleString() : "")), el("div", "", h.snippet)); box.append(d); }
}, 250); });

/** #items, #conversations, #knowledge or #search=words open that tab directly. */
function openFromLink() {
  const [tab, words] = location.hash.slice(1).split("=");
  if (!["items", "conversations", "knowledge", "search"].includes(tab)) return;
  show(tab);
  if (tab === "search" && words) { $("#q").value = decodeURIComponent(words); $("#q").dispatchEvent(new Event("input")); }
}

init().then(openFromLink).catch((e) => { $("#events").replaceChildren(el("p", "empty", "Could not load: " + e.message)); });
`;
