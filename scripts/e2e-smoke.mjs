// Live-browser E2E smoke test of the real Lazarus Studio. Zero dependencies beyond what the repo already has: Node's http,
// child_process, fs and the built-in WebSocket, plus Edge or Chrome speaking the DevTools Protocol (CDP).
//
//   npm run test:e2e                       boots the Studio on an ephemeral port, drives it in headless Edge/Chrome
//   E2E_BROWSER="C:\path\to\chrome.exe" npm run test:e2e
//   npm run test:e2e -- --require-browser  exit 1 (instead of skipping) when no browser is installed
//   npm run test:e2e -- --headed           show the window while it runs
//
// Any console.error, uncaught exception, failed own-origin request or failed check makes the run exit 1.
// With no browser binary it prints a clear message and exits 0 (CI machines without a browser).
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
/** The number of Kiro specs on disk: the header badge and the Kiro DNA map must show it, so a new spec never breaks this script. */
export function countSpecs(dir = nodePath.join(root, ".kiro", "specs")) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
}
const SPEC_COUNT = countSpecs();
const VIEWPORTS = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
];

// ---------------------------------------------------------------------------------------------------------------------
// Browser discovery
// ---------------------------------------------------------------------------------------------------------------------
/** Path of an installed Edge or Chrome, or undefined. `E2E_BROWSER` wins. */
export function findBrowser(env = process.env, platform = process.platform, exists = fs.existsSync) {
  if (env.E2E_BROWSER) return exists(env.E2E_BROWSER) ? env.E2E_BROWSER : undefined;
  const candidates = [];
  if (platform === "win32") {
    for (const base of [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA]) {
      if (!base) continue;
      candidates.push(nodePath.join(base, "Microsoft", "Edge", "Application", "msedge.exe"), nodePath.join(base, "Google", "Chrome", "Application", "chrome.exe"));
    }
  } else if (platform === "darwin") {
    candidates.push("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium");
  } else {
    for (const dir of (env.PATH ?? "").split(nodePath.delimiter)) {
      for (const name of ["microsoft-edge", "microsoft-edge-stable", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"]) if (dir) candidates.push(nodePath.join(dir, name));
    }
  }
  return candidates.find((c) => exists(c));
}

// ---------------------------------------------------------------------------------------------------------------------
// A small CDP client
// ---------------------------------------------------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error(`cannot connect to ${wsUrl}`)), { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
      else p.resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) ?? []) fn(msg.params ?? {});
    }
  });
  ws.addEventListener("close", () => {
    for (const p of pending.values()) p.reject(new Error("the browser connection closed"));
    pending.clear();
  });
  return {
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, method });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, fn) {
      listeners.set(method, [...(listeners.get(method) ?? []), fn]);
    },
    close() {
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    },
  };
}

async function waitForFile(file, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const text = fs.readFileSync(file, "utf8");
      if (text.split("\n").length >= 2) return text;
    } catch {
      /* not written yet */
    }
    await sleep(100);
  }
  throw new Error(`the browser did not start (no ${nodePath.basename(file)} within ${timeoutMs / 1000} s)`);
}

function killTree(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

async function launchBrowser(exe, profileDir) {
  const flags = [
    args.has("--headed") ? "" : "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--mute-audio",
    "--hide-scrollbars",
    ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
    "about:blank",
  ].filter(Boolean);
  const child = spawn(exe, flags, { stdio: "ignore", detached: process.platform !== "win32", windowsHide: true });
  child.on("error", () => undefined);
  const active = await waitForFile(nodePath.join(profileDir, "DevToolsActivePort"), 20_000);
  const port = Number(active.split("\n")[0]);
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = list.find((t) => t.type === "page");
  if (!page) throw new Error("the browser has no page target");
  return { child, cdp: await connect(page.webSocketDebuggerUrl) };
}

// ---------------------------------------------------------------------------------------------------------------------
// The Studio, in this process, on an ephemeral port
// ---------------------------------------------------------------------------------------------------------------------
async function startStudio() {
  const { register } = await import("tsx/esm/api");
  register();
  const { createWebServer } = await import(pathToFileURL(nodePath.join(root, "src", "web", "server.ts")).href);
  const server = createWebServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
      try {
        const { closeSharedTsVerifier } = await import(pathToFileURL(nodePath.join(root, "src", "crew", "ts-verifier.ts")).href);
        await closeSharedTsVerifier();
      } catch {
        /* nothing to close */
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// In-page helpers (plain strings evaluated in the Studio page)
// ---------------------------------------------------------------------------------------------------------------------
/** Layout facts: horizontal overflow, header badges and open drawers. */
const LAYOUT = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight, de = document.documentElement;
  const label = (n) => n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") + (typeof n.className === "string" && n.className ? "." + n.className.trim().split(/\\s+/).join(".") : "");
  const clipped = (n) => {
    for (let p = n.parentElement; p && p !== document.body && p !== de; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o !== "visible") { const r = p.getBoundingClientRect(); if (r.right <= vw + 1 && r.left >= -1) return true; }
    }
    return false;
  };
  const offenders = [];
  for (const n of document.body.querySelectorAll("*")) {
    if (n.closest("[hidden]") || n.closest("svg") && n.tagName.toLowerCase() !== "svg") continue;
    const cs = getComputedStyle(n);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.position === "fixed") continue;
    const r = n.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 1 && !clipped(n)) offenders.push(label(n) + " right=" + Math.round(r.right));
  }
  const badge = (id) => { const n = document.getElementById(id); if (!n) return null; const r = n.getBoundingClientRect(); return { text: n.textContent.trim(), visible: r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= vw + 1 && getComputedStyle(n).visibility !== "hidden" }; };
  const openDrawers = [...document.querySelectorAll(".dna-drawer")].filter((d) => !d.hidden).map((d) => d.id);
  const openScrims = [...document.querySelectorAll(".dna-scrim")].filter((d) => !d.hidden).map((d) => d.id);
  const drawerBox = openDrawers.map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { id, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
  return { vw, vh, scrollWidth: de.scrollWidth, bodyScrollWidth: document.body.scrollWidth, offenders: offenders.slice(0, 6), badges: { specs: badge("badgeSpecs"), tests: badge("badgeTests") }, openDrawers, openScrims, drawerBox };
})()`;

// ---------------------------------------------------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------------------------------------------------
async function main() {
  const exe = findBrowser();
  if (!exe) {
    const msg = process.env.E2E_BROWSER ? `E2E_BROWSER is set to "${process.env.E2E_BROWSER}", which does not exist.` : "no Edge or Chrome found (set E2E_BROWSER to a browser executable).";
    console.log(`e2e-smoke: SKIPPED: ${msg}`);
    return args.has("--require-browser") ? 1 : 0;
  }
  const started = Date.now();
  const profileDir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "lazarus-e2e-"));
  let studio;
  let browser;
  const failures = [];
  const browserErrors = [];
  let checks = 0;
  try {
    console.log(`e2e-smoke: browser ${exe}`);
    studio = await startStudio();
    console.log(`e2e-smoke: Studio on ${studio.url}`);
    browser = await launchBrowser(exe, profileDir);
    const { cdp } = browser;
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await cdp.send(`${domain}.enable`);
    const origin = new URL(studio.url).origin;
    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") browserErrors.push(`console.error: ${(p.args ?? []).map((a) => a.value ?? a.description ?? a.type).join(" ")}`);
    });
    cdp.on("Runtime.exceptionThrown", (p) => browserErrors.push(`uncaught exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? "unknown"}`));
    cdp.on("Log.entryAdded", (p) => {
      if (p.entry?.level === "error") browserErrors.push(`log error (${p.entry.source}): ${p.entry.text} ${p.entry.url ?? ""}`);
    });
    const requests = new Map();
    cdp.on("Network.requestWillBeSent", (p) => requests.set(p.requestId, p.request.url));
    cdp.on("Network.loadingFailed", (p) => {
      const url = requests.get(p.requestId) ?? "";
      if (url.startsWith(origin) && !p.canceled && p.errorText !== "net::ERR_ABORTED") browserErrors.push(`request failed: ${url} (${p.errorText})`);
    });

    const evaluate = async (expression) => {
      const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`in page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    };
    const waitFor = async (expression, what, timeoutMs = 30_000) => {
      const end = Date.now() + timeoutMs;
      let last;
      while (Date.now() < end) {
        try {
          last = await evaluate(expression);
          if (last) return last;
        } catch (err) {
          last = String(err.message);
        }
        await sleep(120);
      }
      throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s waiting for ${what}${typeof last === "string" ? ` (${last})` : ""}`);
    };
    const key = async (name, code, vk, modifiers = 0) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    };
    const check = (cond, message) => {
      checks++;
      if (!cond) throw new Error(message);
    };
    const step = async (name, fn) => {
      const t0 = Date.now();
      const errorsBefore = browserErrors.length;
      try {
        await fn();
        const newErrors = browserErrors.slice(errorsBefore);
        if (newErrors.length) throw new Error(`browser errors: ${newErrors.join(" | ")}`);
        console.log(`  ok    ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
      } catch (err) {
        failures.push(`${name}: ${err.message}`);
        console.log(`  FAIL  ${name}: ${err.message}`);
      }
    };
    const load = async (viewport) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
      await cdp.send("Page.navigate", { url: studio.url + "/" });
      await waitFor(`document.readyState === "complete" && !!document.getElementById("runBtn") && !!window.LazarusDrawers`, "the Studio page to load", 20_000);
      await evaluate(`window.__e2e = { results: [], starts: 0 }; document.addEventListener("lazarus:result", (e) => window.__e2e.results.push({ name: e.detail && e.detail.name, success: !!(e.detail && e.detail.success), detail: e.detail })); document.addEventListener("lazarus:run-start", () => window.__e2e.starts++); true`);
    };

    // ---- 1. Initial render at both viewports ----
    for (const vp of VIEWPORTS) {
      await step(`initial render ${vp.width}x${vp.height}: no overflow, badges visible, no open drawer`, async () => {
        await load(vp);
        for (const tab of ["single", "graph", "redteam"]) {
          await evaluate(`document.querySelector('[data-studio-tab="${tab}"]').click(); true`);
          await sleep(150);
          const l = await evaluate(LAYOUT);
          check(l.scrollWidth <= l.vw, `${tab}: page scrollWidth ${l.scrollWidth} > viewport ${l.vw}`);
          check(l.offenders.length === 0, `${tab}: elements past the right edge: ${l.offenders.join(", ")}`);
          check(l.openDrawers.length === 0 && l.openScrims.length === 0, `${tab}: a drawer or scrim is open at load`);
          check(l.badges.specs?.visible && l.badges.tests?.visible, `${tab}: header badges not visible (${JSON.stringify(l.badges)})`);
        }
        await evaluate(`document.querySelector('[data-studio-tab="single"]').click(); true`);
        const l = await evaluate(LAYOUT);
        check(/^\d+ Kiro Specs$/.test(l.badges.specs.text) && /^[\d,]+ Verified Tests$/.test(l.badges.tests.text), `unexpected badge text ${JSON.stringify(l.badges)}`);
        check((await evaluate(`document.querySelectorAll("[data-studio-tab]").length`)) === 3, "the Studio must have exactly 3 tabs");
      });
    }

    // ---- 1b. Keyboard focus ring ----
    await step("keyboard: the first header controls show a visible focus ring", async () => {
      await load(VIEWPORTS[1]);
      const seen = [];
      for (let i = 0; i < 6; i++) {
        await key("Tab", "Tab", 9);
        seen.push(await evaluate(`(() => { const a = document.activeElement; if (!a || a === document.body) return null; const cs = getComputedStyle(a); return { id: a.id || a.tagName, style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }; })()`));
      }
      check(seen.every((s) => s !== null), `Tab did not reach controls: ${JSON.stringify(seen)}`);
      const bare = seen.filter((s) => s.style === "none" || s.width < 1);
      check(bare.length === 0, `controls without a focus ring: ${JSON.stringify(bare)}`);
    });
    // ---- 2. Drawers: click, Escape, one at a time, focus return, no overflow at either viewport ----
    for (const vp of VIEWPORTS) {
      await step(`drawers ${vp.width}x${vp.height}: open by click, one at a time, Escape closes and restores focus`, async () => {
        await load(vp);
        for (const [btn, drawer] of [["sarifBtn", "sarifDrawer"], ["verifyBtn", "verifyDrawer"], ["dnaBtn", "dnaDrawer"]]) {
          await evaluate(`document.getElementById("${btn}").focus(); document.getElementById("${btn}").click(); true`);
          await waitFor(`!document.getElementById("${drawer}").hidden`, `${drawer} to open`, 5_000);
          await sleep(450); // the drawer slides in over 0.22 s; measure it at rest
          const l = await evaluate(LAYOUT);
          check(l.openDrawers.join() === drawer && l.openScrims.length === 1, `${drawer}: open drawers ${l.openDrawers}, scrims ${l.openScrims}`);
          check(l.scrollWidth <= l.vw, `${drawer}: page scrollWidth ${l.scrollWidth} > viewport ${l.vw}`);
          const box = l.drawerBox[0];
          check(box.left >= 0 && box.right <= l.vw + 1 && box.top >= 0 && box.bottom <= l.vh + 1, `${drawer} does not fit the viewport: ${JSON.stringify(box)}`);
          check((await evaluate(`document.getElementById("${btn}").getAttribute("aria-expanded")`)) === "true", `${btn}: aria-expanded not true`);
          check((await evaluate(`document.getElementById("${drawer}").contains(document.activeElement)`)) === true, `${drawer}: focus did not move into the drawer`);
          await key("Escape", "Escape", 27);
          await waitFor(`document.getElementById("${drawer}").hidden`, `${drawer} to close on Escape`, 5_000);
          check((await evaluate(`document.activeElement && document.activeElement.id`)) === btn, `${drawer}: focus did not return to #${btn}`);
          const after = await evaluate(LAYOUT);
          check(after.openDrawers.length === 0 && after.openScrims.length === 0, `${drawer}: something is still open after Escape`);
        }
        // Mutual exclusion: opening the next drawer closes the one that is open.
        await evaluate(`document.getElementById("verifyBtn").click(); true`);
        await waitFor(`!document.getElementById("verifyDrawer").hidden`, "Verify Bundle to open", 5_000);
        await evaluate(`document.getElementById("sarifBtn").click(); true`);
        await waitFor(`!document.getElementById("sarifDrawer").hidden`, "SARIF Audit to open", 5_000);
        let l = await evaluate(LAYOUT);
        check(l.openDrawers.join() === "sarifDrawer" && l.openScrims.join() === "sarifScrim", `drawers stacked: ${l.openDrawers}, scrims ${l.openScrims}`);
        await evaluate(`document.getElementById("dnaBtn").click(); true`);
        await waitFor(`!document.getElementById("dnaDrawer").hidden`, "Kiro DNA to open", 5_000);
        l = await evaluate(LAYOUT);
        check(l.openDrawers.join() === "dnaDrawer" && l.openScrims.join() === "dnaScrim", `drawers stacked: ${l.openDrawers}, scrims ${l.openScrims}`);
        // Tab never leaves an open drawer.
        for (let i = 0; i < 40; i++) await key("Tab", "Tab", 9);
        check((await evaluate(`document.getElementById("dnaDrawer").contains(document.activeElement)`)) === true, "Tab moved focus out of the open drawer");
        for (let i = 0; i < 6; i++) await key("Tab", "Tab", 9, 8);
        check((await evaluate(`document.getElementById("dnaDrawer").contains(document.activeElement)`)) === true, "Shift+Tab moved focus out of the open drawer");
        await key("Escape", "Escape", 27);
        await waitFor(`document.getElementById("dnaDrawer").hidden`, "Kiro DNA to close on Escape", 5_000);
        // The scrim and the Close buttons still work.
        await evaluate(`document.getElementById("verifyBtn").click(); true`);
        await evaluate(`document.getElementById("verifyClose").click(); true`);
        check((await evaluate(`document.getElementById("verifyDrawer").hidden`)) === true, "Verify Bundle Close button did not close it");
        await evaluate(`document.getElementById("sarifBtn").click(); true`);
        await evaluate(`document.getElementById("sarifScrim").click(); true`);
        check((await evaluate(`document.getElementById("sarifDrawer").hidden`)) === true, "the SARIF scrim did not close it");
      });
    }

    // ---- 3. Tab 1: the five-step Flagship Tour (boss resurrection, rollback pill, branches, gauntlet 12/12, Ed25519) and auto-docks ----
    await step("Tab 1: the Flagship Tour runs five live steps on legacyFrankensteinEngine and docks the banner", async () => {
      await load(VIEWPORTS[0]);
      check((await evaluate(`document.getElementById("tourBtn").textContent`)) === "\u25b6 Flagship Tour", "the tour button is not named Flagship Tour");
      await evaluate(`document.getElementById("tourBtn").click(); true`);
      await waitFor(`!document.getElementById("tourHud").hidden`, "the tour banner", 10_000);
      await waitFor(`/Tour complete/.test(document.getElementById("tourPillText").textContent) || /Tour stopped/.test(document.getElementById("tourPillText").textContent)`, "the tour to finish", 300_000);
      const state = await evaluate(`({ text: document.getElementById("tourPillText").textContent, docked: document.getElementById("tourHud").classList.contains("docked"), body: document.body.classList.contains("tour-docked"), results: window.__e2e.results.map((r) => ({ name: r.name, success: r.success, attempts: r.detail && r.detail.attempts })), gauntlet: (document.querySelector("#gauntletResults .g-lazarus") || {}).textContent || "", chip: document.getElementById("covChip").textContent, ttOn: (document.querySelector("#ttPills .tt-pill.on") || {}).textContent || "", tourStep: document.getElementById("tourStep").textContent })`);
      check(/Tour complete/.test(state.text), `the tour did not complete: ${state.text}`);
      check(state.docked && state.body, "the tour banner did not dock into the corner pill");
      await evaluate(`document.getElementById("tourResume").click(); true`);
      await waitFor(`!document.getElementById("tourHud").classList.contains("docked")`, "the full banner after Resume Tour", 5_000);
      const fit = await evaluate(`(() => { const h = document.getElementById("tourHud").getBoundingClientRect(); const bs = Array.from(document.querySelectorAll("#tourActions button")).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent, l: Math.round(r.left), r: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; }); return { hudL: Math.round(h.left), hudR: Math.round(h.right), hudT: Math.round(h.top), hudB: Math.round(h.bottom), w: Math.round(h.width), vw: window.innerWidth, bs }; })()`);
      check(fit.bs.length === 4 && fit.w <= Math.min(560, fit.vw - 32) && fit.hudR <= fit.vw && fit.hudL >= 0, `the tour banner size: ${JSON.stringify(fit)}`);
      check(fit.bs.every((b) => b.l >= fit.hudL && b.r <= fit.hudR && b.top >= fit.hudT && b.bottom <= fit.hudB), `a tour action is clipped outside the banner: ${JSON.stringify(fit)}`);
      const boss = state.results.find((r) => r.name === "legacyFrankensteinEngine");
      check(boss && boss.success && boss.attempts >= 2, `no self-healed legacyFrankensteinEngine result (${JSON.stringify(state.results)})`);
      check(/^Branches Proven: (\d+)\/\1 \(100%\)$/.test(state.chip), `Branches Proven chip: ${state.chip}`);
      check(/Rollback/.test(state.ttOn), `the Time-Travel Stepper is not on the Rollback stage: ${state.ttOn}`);
      check(state.gauntlet === "Lazarus: 12/12 Exact Parity", `gauntlet: ${state.gauntlet}`);
      check(/step 5 of 5/.test(state.tourStep), `tour step label: ${state.tourStep}`);
      // V25: the 5-node tour rail and the 4-agent pipeline graphic follow the real run.
      const v25 = await evaluate(`({ rail: Array.from(document.querySelectorAll("#v25TourRail .v25-rail-node")).map((n) => n.getAttribute("data-state")), pipe: ["archaeologist", "architect", "necromancer", "exorcist"].map((a) => document.getElementById("v25Node-" + a).getAttribute("data-state")), flows: [0, 1, 2].map((i) => document.getElementById("v25Flow-" + i).getAttribute("data-flow")) })`);
      check(v25.rail.join() === "completed,completed,completed,completed,active", `the tour rail after step 5: ${v25.rail.join()}`);
      check(v25.pipe.join() === "verified,verified,healed,verified", `the pipeline stage rings after the self-healed boss run: ${v25.pipe.join()}`);
      check(v25.flows.join() === "on,on,on", `the pipeline flow lines: ${v25.flows.join()}`);
      // Resume Tour brings the full banner back, with Open Benchmark Arena next to Open Tab 2 and Open Tab 3.
      await evaluate(`document.getElementById("tourResume").click(); true`);
      const actions = await evaluate(`Array.from(document.querySelectorAll("#tourActions button")).map((b) => b.textContent)`);
      check(actions.length === 4 && /^Open Tab 2/.test(actions[0]) && /^Open Tab 3/.test(actions[1]) && actions[2] === "Open Benchmark Arena" && actions[3] === "Close", `tour actions: ${JSON.stringify(actions)}`);
      const full = await evaluate(`(() => { const t = document.getElementById("tourText"); return { shown: getComputedStyle(t).display !== "none", text: t.textContent.length, docked: document.getElementById("tourHud").classList.contains("docked") }; })()`);
      check(full.shown && full.text > 40 && !full.docked, `the resumed banner does not show the full narration: ${JSON.stringify(full)}`);
    });
    await step("Tab 1: Open Benchmark Arena from the tour opens the drawer", async () => {
      await evaluate(`Array.from(document.querySelectorAll("#tourActions button")).find((b) => b.textContent === "Open Benchmark Arena").click(); true`);
      await waitFor(`!document.getElementById("arenaDrawer").hidden`, "the Benchmark Arena drawer", 5_000);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("arenaDrawer").hidden`, "the arena drawer to close", 5_000);
      await evaluate(`document.getElementById("tourPillClose").click(); true`);
    });
    await step("Tab 1: stringHash32 resurrected, mutation audit and NaN probe run (the state the next steps inspect)", async () => {
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
      const audit = await evaluate(`window.LazarusMutation.run().then((a) => a && a.totalMutants)`);
      check(typeof audit === "number" && audit > 0, `the mutation audit did not finish: ${audit}`);
      const probe = await evaluate(`window.LazarusProbe.run("NaN").then((p) => p && p.exactParity)`);
      check(probe === true, `the NaN probe did not hold exact parity: ${probe}`);
    });    await step("Tab 1: Causal Strip, Perf Parity chip, tsc --strict, Mutant Autopsy render", async () => {
      const strip = await evaluate(`({ hidden: document.getElementById("causalStrip").hidden, nodes: document.querySelectorAll("#causalStrip .causal-node").length })`);
      check(!strip.hidden && strip.nodes >= 3, `Causal Strip not rendered (${JSON.stringify(strip)})`);
      await waitFor(`!document.getElementById("perfBadge").hidden && /^Perf: /.test(document.getElementById("perfBadge").textContent)`, "the Perf Parity chip", 30_000);
      check((await evaluate(`document.getElementById("tscBadge").textContent`)) === "tsc --strict: 0 errors", "tsc --strict: 0 errors not shown");
      const score = await evaluate(`document.getElementById("mutScore").textContent`);
      check(/\d+\s*\/\s*\d+/.test(score) || /killed/i.test(score), `no mutation score: ${score}`);
      await evaluate(`document.getElementById("mutScore").click(); true`);
      await waitFor(`!document.getElementById("mutAutopsy").hidden`, "the Mutant Autopsy panel", 10_000);
      // Escape collapses the expanded popover and puts focus on it.
      check((await evaluate(`document.getElementById("mutScore").getAttribute("aria-expanded")`)) === "true", "Mutant Autopsy toggle is not expanded");
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("mutScore").getAttribute("aria-expanded") !== "true"`, "Escape to collapse the Mutant Autopsy", 5_000);
      check((await evaluate(`document.activeElement && document.activeElement.id`)) === "mutScore", "focus did not move to the collapsed Mutant Autopsy toggle");
    });
    await step("Tab 1: Compare vs. Naive AI shows the trap card with a busy state while it runs", async () => {
      await waitFor(`!document.getElementById("naiveBtn").hidden`, "the Compare vs. Naive AI button", 10_000);
      const busy = await evaluate(`(() => { const b = document.getElementById("naiveBtn"); b.click(); return { busy: b.getAttribute("aria-busy"), disabled: b.disabled }; })()`);
      check(busy.busy === "true" && busy.disabled === true, `no busy state right after the click: ${JSON.stringify(busy)}`);
      await waitFor(`!document.getElementById("trapCard").hidden && document.getElementById("trapCard").textContent.length > 20`, "the trap card", 40_000);
      check((await evaluate(`document.getElementById("naiveBtn").getAttribute("aria-busy")`)) === null, "aria-busy is still set after the comparison");
      check(/Compare vs\. Naive AI/.test(await evaluate(`document.getElementById("naiveBtn").textContent`)), "the button text did not come back");
    });
    await step("Tab 1: 3-Way Judge Probe runs with Legacy, Naive AI and Lazarus sides", async () => {
      const busy = await evaluate(`(() => { const b = document.getElementById("probeBtn"); b.click(); return { busy: b.getAttribute("aria-busy"), disabled: b.disabled }; })()`);
      check(busy.busy === "true" && busy.disabled === true, `RUN PROBE has no busy state: ${JSON.stringify(busy)}`);
      await waitFor(`document.getElementById("probeBtn").getAttribute("aria-busy") === null && !document.getElementById("probeBtn").disabled`, "the probe to finish", 30_000);
      const sides = await evaluate(`({ legacy: document.getElementById("probeLegacyVal").textContent, modern: document.getElementById("probeModernVal").textContent, naiveShown: !document.getElementById("probeNaiveSide").hidden })`);
      check(sides.legacy !== "" && sides.modern !== "", `probe sides empty: ${JSON.stringify(sides)}`);
      check(sides.naiveShown, "the Naive AI side of the 3-way probe is not shown");
    });
    await step("Tab 1: Ed25519 certificate verifies, a 1-byte tamper is caught offline or by the API, Restore recovers", async () => {
      await waitFor(`document.getElementById("certSigBadge") && /VERIFIED/.test(document.getElementById("certSigBadge").textContent)`, "the Ed25519 badge to verify", 30_000);
      const pill = await evaluate(`({ hidden: document.getElementById("certOfflinePill").hidden, text: document.getElementById("certOfflinePill").textContent })`);
      console.log(`        Ed25519 path: ${pill.hidden ? "Studio API fallback (this browser has no WebCrypto Ed25519)" : pill.text}`);
      const busy = await evaluate(`(() => { const b = document.getElementById("certTamperBtn"); b.click(); return { busy: b.getAttribute("aria-busy"), disabled: b.disabled }; })()`);
      check(busy.disabled === true, "Simulate 1-Byte Tamper stayed enabled while it ran");
      await waitFor(`/TAMPER DETECTED/.test(document.getElementById("certSigBadge").textContent)`, "TAMPER DETECTED", 20_000);
      check((await evaluate(`document.getElementById("certTamperBtn").getAttribute("aria-busy")`)) === null, "aria-busy is still set after the tamper check");
      check((await evaluate(`document.getElementById("certRestoreBtn").hidden`)) === false, "Restore Verified is not shown");
      await evaluate(`document.getElementById("certRestoreBtn").click(); true`);
      await waitFor(`/VERIFIED/.test(document.getElementById("certSigBadge").textContent) && !/TAMPER/.test(document.getElementById("certSigBadge").textContent)`, "Restore Verified to re-verify", 20_000);
    });
    await step("Tab 1: SARIF Audit runs on the editor code and shows 7 rule chips, with a busy button", async () => {
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
      const busy = await evaluate(`(() => { const b = document.getElementById("sarifRun"); b.click(); return { busy: b.getAttribute("aria-busy"), disabled: b.disabled, text: b.textContent }; })()`);
      check(busy.busy === "true" && busy.disabled === true && busy.text === "Run SARIF Audit", `Run SARIF Audit busy state: ${JSON.stringify(busy)}`);
      await waitFor(`document.getElementById("sarifChips").children.length === 7 && document.getElementById("sarifRun").getAttribute("aria-busy") === null`, "7 rule chips", 20_000);
      check((await evaluate(`document.getElementById("sarifDownload").disabled`)) === false, "Download .sarif is still disabled after an audit");
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
    });

    // ---- 4. Async presets ----
    for (const [preset, what] of [["legacyReadConfigCb", "error-first callback"], ["legacyPromiseChain", "Promise chain"]]) {
      await step(`Tab 1: ${preset} (${what}) resurrects to async/await with tsc --strict: 0 errors`, async () => {
        await load(VIEWPORTS[1]);
        await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "${preset}"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
        await waitFor(`window.__e2e.results.some((r) => r.name === "${preset}")`, `the ${preset} result`, 90_000);
        const out = await evaluate(`({ ok: window.__e2e.results.find((r) => r.name === "${preset}").success, code: document.getElementById("modernOut").textContent, tsc: document.getElementById("tscBadge").textContent, note: document.getElementById("asyncNote").hidden ? "" : document.getElementById("asyncNote").textContent })`);
        check(out.ok, `${preset}: parity was not proven`);
        check(/async/.test(out.code) && /await/.test(out.code), `${preset}: the resurrected code is not async/await`);
        check(out.tsc === "tsc --strict: 0 errors", `${preset}: ${out.tsc}`);
        check(out.note !== "", `${preset}: no async note shown`);
      });
    }

    // ---- 4b. V18: legacyLeakyMutator, the 5-Pill Proof Strip, SARIF LAZ008, the offline report and the PR Preview drawer ----
    await step("Tab 1: legacyLeakyMutator repairs the leaked global (let total), proves parity + purity, tsc --strict: 0 errors", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "legacyLeakyMutator"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "legacyLeakyMutator")`, "the legacyLeakyMutator result", 90_000);
      const out = await evaluate(`({ ok: window.__e2e.results.find((r) => r.name === "legacyLeakyMutator").success, code: document.getElementById("modernOut").textContent, tsc: document.getElementById("tscBadge").textContent })`);
      check(out.ok, "legacyLeakyMutator: parity was not proven");
      check(/let total = 0;/.test(out.code), "the leaked accumulator was not declared with let");
      check(!/^\s*total = 0;/m.test(out.code), "the resurrected code still assigns an undeclared total");
      check(out.tsc === "tsc --strict: 0 errors", `legacyLeakyMutator: ${out.tsc}`);
      const rb = await evaluate(`Array.from(document.querySelectorAll("#xrayChips button")).map((b) => b.textContent).join("|")`);
      check(/global-leak-fix/.test(rb), `Rule Blame X-Ray has no global-leak-fix chip: ${rb}`);
    });
    await step("Tab 1: the 5-Pill Proof Strip shows the five pillars and each pill opens its detail", async () => {
      const strip = await evaluate(`({ hidden: document.getElementById("proofStrip").hidden, ids: Array.from(document.querySelectorAll("#proofStrip .proof-pill")).map((b) => b.id) })`);
      check(!strip.hidden, "the proof strip is hidden after a resurrection");
      check(strip.ids.join() === "pillParity,pillPurity,pillMutants,pillEd,pillPerf", `pills: ${strip.ids}`);
      const text = (id) => evaluate(`document.getElementById("${id}").lastElementChild.textContent`);
      const tone = (id) => evaluate(`document.getElementById("${id}").dataset.tone`);
      check(/^PROVEN/.test(await text("pillParity")) && (await tone("pillParity")) === "ok", "parity pill is not proven");
      check(/^Fixed 1 leak$/.test(await text("pillPurity")) && (await tone("pillPurity")) === "ok", `purity pill: ${await text("pillPurity")}`);
      // Purity pill reveals the purityProof, and Escape collapses it.
      await evaluate(`document.getElementById("pillPurity").click(); true`);
      const detail = await evaluate(`({ hidden: document.getElementById("purityDetail").hidden, text: document.getElementById("purityDetail").textContent })`);
      check(!detail.hidden && /total/.test(detail.text) && /Input mutation parity/.test(detail.text) && /Object\.prototype/.test(detail.text), `purity detail: ${detail.text}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("purityDetail").hidden`, "Escape to collapse the purity detail", 5_000);
      // Parity pill focuses the Causal Strip.
      await evaluate(`document.getElementById("pillParity").click(); true`);
      check((await evaluate(`document.activeElement && document.activeElement.id`)) === "causalStrip", "the parity pill did not focus the Causal Strip");
      // Mutants pill: run the audit, then the pill reports it and opens the Mutant Autopsy.
      await evaluate(`document.getElementById("mutBtn").click(); true`);
      await waitFor(`/\\d+\\/\\d+ killed/.test(document.getElementById("pillMutants").lastElementChild.textContent)`, "the Mutants Killed pill", 60_000);
      await evaluate(`document.getElementById("pillMutants").click(); true`);
      await waitFor(`!document.getElementById("mutAutopsy").hidden`, "the Mutant Autopsy via the pill", 10_000);
      // Ed25519 pill: offline or API verification, and it focuses Simulate 1-Byte Tamper.
      await waitFor(`/^Verified/.test(document.getElementById("pillEd").lastElementChild.textContent)`, "the Ed25519 pill", 30_000);
      await evaluate(`document.getElementById("pillEd").click(); true`);
      check((await evaluate(`document.activeElement && document.activeElement.id`)) === "certTamperBtn", "the Ed25519 pill did not focus Simulate 1-Byte Tamper");
      // Perf Parity pill: a live ratio (this sync specimen) or an honest note.
      await waitFor(`!/measuring/.test(document.getElementById("pillPerf").lastElementChild.textContent) && document.getElementById("pillPerf").lastElementChild.textContent !== "-"`, "the Perf Parity pill", 30_000);
      const perf = await text("pillPerf");
      check(/\d+\.\d+x (faster|parity|slower)|skipped|unavailable|not/.test(perf), `perf pill: ${perf}`);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `overflow with the strip: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
    });
    await step("Tab 1: Compare vs. Naive AI shows a valid naive rewrite (no ReferenceError)", async () => {
      await waitFor(`!document.getElementById("naiveBtn").hidden`, "the Compare vs. Naive AI button", 10_000);
      await evaluate(`document.getElementById("naiveBtn").click(); true`);
      await waitFor(`!document.getElementById("trapCard").hidden && document.getElementById("trapCard").textContent.length > 20`, "the trap card", 40_000);
      const trap = await evaluate(`document.getElementById("trapCard").textContent`);
      check(trap.length > 20 && !/ReferenceError|not defined/.test(trap), `the trap card is empty or shows a ReferenceError: ${trap.slice(0, 200)}`);
    });
    await step("SARIF Audit reports the leak as LAZ008 (8 rule chips) for the leaky specimen", async () => {
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
      await evaluate(`document.getElementById("sarifRun").click(); true`);
      await waitFor(`document.getElementById("sarifChips").children.length === 8 && document.getElementById("sarifRun").getAttribute("aria-busy") === null`, "8 rule chips (LAZ001-LAZ008)", 20_000);
      const text = await evaluate(`document.getElementById("sarifChips").textContent + "|" + document.getElementById("sarifList").textContent`);
      check(/LAZ008/.test(text) && /UndeclaredGlobalLeak|Undeclared global/.test(text), `no LAZ008 in the drawer: ${text.slice(0, 200)}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
    });
    await step("SARIF Audit shows the Legacy Debt Scorecard and Simulate GitHub CI Gate: FAIL exit 1 before, PASS exit 0 with Ed25519 Verified after", async () => {
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
      check((await evaluate(`document.getElementById("debtCard").hidden || document.getElementById("debtCard").hidden === false`)) === true, "the debt card is missing");
      await evaluate(`document.getElementById("sarifRun").click(); true`);
      await waitFor(`!document.getElementById("debtCard").hidden && document.getElementById("sarifRun").getAttribute("aria-busy") === null`, "the Debt Scorecard", 20_000);
      const card = await evaluate(`({ score: document.getElementById("debtScoreVal").textContent, grade: document.getElementById("debtGrade").textContent, hint: document.getElementById("debtHint").textContent, rows: Array.from(document.querySelectorAll("#debtBars .debt-row")).map((r) => r.firstChild.textContent).join("|"), ciHidden: document.getElementById("ciLog").hidden, expanded: document.getElementById("ciToggle").getAttribute("aria-expanded"), label: document.getElementById("ciToggle").textContent })`);
      check(/^\d+\/100$/.test(card.score) && Number(card.score.split("/")[0]) < 100, `debt score: ${card.score}`);
      check(/^Grade [A-F]$/.test(card.grade), `grade: ${card.grade}`);
      check(/higher = healthier/.test(card.hint), `hint: ${card.hint}`);
      check(card.rows === "Bitwise/Numeric|Async/Callbacks|Security/Scope|Module Cycles", `categories: ${card.rows}`);
      check(card.label === "Simulate GitHub CI Gate" && card.ciHidden === true && card.expanded === "false", `the CI gate is not collapsed: ${JSON.stringify(card)}`);
      await evaluate(`document.getElementById("ciToggle").click(); true`);
      await waitFor(`!document.getElementById("ciLog").hidden`, "the CI gate log", 5_000);
      const ci = await evaluate(`({ heads: Array.from(document.querySelectorAll("#ciLog .ci-run h4")).map((h) => h.textContent), classes: Array.from(document.querySelectorAll("#ciLog .ci-run")).map((r) => r.className).join("|"), pre: document.querySelector("#ciLog .ci-run pre").textContent, expanded: document.getElementById("ciToggle").getAttribute("aria-expanded") })`);
      check(/^Pre-Resurrection \u00b7 FAIL \u00b7 exit 1 \u00b7 \d+ High Findings?$/.test(ci.heads[0]), `pre-resurrection gate: ${ci.heads[0]}`);
      check(ci.heads[1] === "Post-Resurrection \u00b7 PASS \u00b7 exit 0 \u00b7 0 High Findings \u00b7 Ed25519 Verified", `post-resurrection gate: ${ci.heads[1]}`);
      check(ci.classes === "ci-run FAIL|ci-run PASS" && ci.expanded === "true", `gate classes: ${ci.classes}`);
      check(/LAZ008 UndeclaredGlobalLeak/.test(ci.pre) && /##\[error\]Process completed with exit code 1\./.test(ci.pre) && /::warning file=specimen\.js/.test(ci.pre), `the pre-resurrection log is not a GitHub Actions log: ${ci.pre.slice(0, 300)}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
    });    await step("PR Preview: the report is in the bundle, and the drawer opens, stays single-active and closes on Escape", async () => {
      await evaluate(`document.getElementById("exportBtn").click(); true`);
      await waitFor(`document.getElementById("bundlePanel") && document.getElementById("bundlePanel").style.display === "block"`, "the PR bundle panel", 60_000);
      const bundle = await evaluate(`window.LazarusBundle.build().then((b) => ({ report: b.reportHtml || "", files: Object.keys(b.files), signed: !!b.signature }))`);
      check(/<h1>Resurrection Report: legacyLeakyMutator/.test(bundle.report), "the export has no RESURRECTION_REPORT.html for legacyLeakyMutator");
      check(!/<script|https?:\/\//i.test(bundle.report), "the offline report loads or contains a script or URL");
      check(/5-Pillar Proof Scorecard/.test(bundle.report) && /Purity \/ no global leaks/.test(bundle.report) && /PROVEN/.test(bundle.report), "the report lacks the scorecard");
      check(bundle.signed, "the export is not signed");
      const btn = await evaluate(`(() => { const b = document.getElementById("prPreviewBtn"); const r = b.getBoundingClientRect(); const z = document.getElementById("downloadZipBtn").getBoundingClientRect(); return { visible: r.width > 0, sameRow: Math.abs(r.top - z.top) < 40, after: r.left >= z.right - 1 }; })()`);
      check(btn.visible && btn.sameRow, `PR Preview is not beside the .zip button: ${JSON.stringify(btn)}`);
      await evaluate(`document.getElementById("prPreviewBtn").focus(); document.getElementById("prPreviewBtn").click(); true`);
      await waitFor(`!document.getElementById("prDrawer").hidden`, "the PR Preview drawer", 5_000);
      await waitFor(`document.querySelectorAll("#prBody .pr-card").length >= 4`, "the PR preview cards", 60_000);
      await sleep(450);
      const pr = await evaluate(`({ text: document.getElementById("prBody").textContent, dl: !document.getElementById("prDownloadReport").disabled })`);
      for (const s of ["Resurrect legacyLeakyMutator", "RESURRECTION_REPORT.html", "lazarus-audit.yml", "lazarus-parity.yml", "resurrected.ts", "certificate.json", "git apply --check", "git diff", "tsc --strict: 0 errors"]) check(pr.text.includes(s), `PR Preview lacks "${s}"`);
      check(pr.dl, "Download Offline Report (.html) is disabled");
      let l = await evaluate(LAYOUT);
      check(l.openDrawers.join() === "prDrawer" && l.openScrims.join() === "prScrim", `PR drawer stacking: ${l.openDrawers} / ${l.openScrims}`);
      check(l.scrollWidth <= l.vw, `PR Preview overflows: ${l.scrollWidth}/${l.vw}`);
      const box = l.drawerBox[0];
      check(box.left >= 0 && box.right <= l.vw + 1 && box.bottom <= l.vh + 1, `PR drawer does not fit: ${JSON.stringify(box)}`);
      // Single-active: the next drawer closes it; opening it again closes that one.
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "SARIF Audit to open over PR Preview", 5_000);
      l = await evaluate(LAYOUT);
      check(l.openDrawers.join() === "sarifDrawer" && l.openScrims.join() === "sarifScrim", `drawers stacked after SARIF: ${l.openDrawers}`);
      await evaluate(`document.getElementById("prPreviewBtn").click(); true`);
      await waitFor(`!document.getElementById("prDrawer").hidden && document.getElementById("sarifDrawer").hidden`, "PR Preview to replace SARIF Audit", 5_000);
      // Tab stays inside, Escape closes and returns focus to PR Preview.
      for (let i = 0; i < 30; i++) await key("Tab", "Tab", 9);
      check((await evaluate(`document.getElementById("prDrawer").contains(document.activeElement)`)) === true, "Tab left the PR Preview drawer");
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("prDrawer").hidden`, "PR Preview to close on Escape", 5_000);
      check((await evaluate(`document.activeElement && document.activeElement.id`)) === "prPreviewBtn", "focus did not return to PR Preview");
      l = await evaluate(LAYOUT);
      check(l.openDrawers.length === 0 && l.openScrims.length === 0, "a drawer is still open after Escape");
    });
    // ---- 4c. V19: legacyUnsafeMerge, the 12-Case Edge Gauntlet and Re-Verify New Seed ----
    await step("Tab 1: legacyUnsafeMerge is guarded by proto-pollution-guard, proves parity, tsc --strict: 0 errors and shows Proto-Pollution Blocked", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "legacyUnsafeMerge"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "legacyUnsafeMerge")`, "the legacyUnsafeMerge result", 90_000);
      await waitFor(`document.getElementById("tscBadge").textContent === "tsc --strict: 0 errors"`, "tsc --strict: 0 errors", 60_000);
      const out = await evaluate(`({ ok: window.__e2e.results.find((r) => r.name === "legacyUnsafeMerge").success, code: document.getElementById("modernOut").textContent, tsc: document.getElementById("tscBadge").textContent })`);
      check(out.ok, "legacyUnsafeMerge: parity was not proven");
      check(/Object\.prototype\.hasOwnProperty\.call\(source, key\)/.test(out.code) && /"__proto__"/.test(out.code) && /"constructor"/.test(out.code) && /"prototype"/.test(out.code), "the copy loop is not guarded");
      check(out.tsc === "tsc --strict: 0 errors", `legacyUnsafeMerge: ${out.tsc}`);
      const rb = await evaluate(`Array.from(document.querySelectorAll("#xrayChips button")).map((b) => b.textContent).join("|")`);
      check(/proto-pollution-guard/.test(rb), `Rule Blame X-Ray has no proto-pollution-guard chip: ${rb}`);
      const pill = await evaluate(`({ text: document.getElementById("pillPurity").lastElementChild.textContent, tone: document.getElementById("pillPurity").dataset.tone })`);
      check(pill.text === "Proto-Pollution Blocked" && pill.tone === "ok", `purity pill: ${JSON.stringify(pill)}`);
      await evaluate(`document.getElementById("pillPurity").click(); true`);
      await waitFor(`!document.getElementById("purityDetail").hidden`, "the purity details", 5_000);
      const detail = await evaluate(`document.getElementById("purityDetail").textContent`);
      check(/Proto-Pollution Blocked/.test(detail) && /polluted/.test(detail), `the purity details do not show the blocked exploit: ${detail.slice(0, 300)}`);
    });
    await step("Tab 1: the Seed chip shows the proof seed of the run", async () => {
      const seed = await evaluate(`({ hidden: document.getElementById("seedBar").hidden, chip: document.getElementById("seedChip").textContent, button: document.getElementById("reseedBtn").textContent, note: document.getElementById("seedNote").textContent })`);
      check(seed.hidden === false, "the seed chip is hidden after a resurrection");
      check(/^Seed: \d+$/.test(seed.chip), `seed chip: ${seed.chip}`);
      check(seed.button === "Re-Verify New Seed", `button: ${seed.button}`);
      check(/Parity held over \d+ runs/.test(seed.note), `seed note: ${seed.note}`);
    });
    await step("Tab 1: Run 12-Case Edge Gauntlet renders a 3-column scorecard with Lazarus 12/12 Exact Parity", async () => {
      const labels = await evaluate(`document.getElementById("gauntletBtn").textContent`);
      check(labels === "Run 12-Case Edge Gauntlet", `gauntlet button: ${labels}`);
      const busy = await evaluate(`(() => { const b = document.getElementById("gauntletBtn"); b.click(); return { busy: b.getAttribute("aria-busy"), disabled: b.disabled }; })()`);
      check(busy.busy === "true" && busy.disabled === true, `the gauntlet button has no busy state: ${JSON.stringify(busy)}`);
      await waitFor(`!document.getElementById("gauntletResults").hidden && document.querySelectorAll("#gauntletResults tbody tr").length > 0 && !document.getElementById("gauntletBtn").disabled`, "the gauntlet scorecard", 40_000);
      const card = await evaluate(`({ score: document.querySelector("#gauntletResults .g-lazarus").textContent, naive: document.querySelector("#gauntletResults .g-naive").textContent, heads: Array.from(document.querySelectorAll("#gauntletResults th")).map((h) => h.textContent), rows: document.querySelectorAll("#gauntletResults tbody tr").length, bad: document.querySelectorAll("#gauntletResults td.g-bad").length, overflow: document.documentElement.scrollWidth > window.innerWidth })`);
      check(card.score === "Lazarus: 12/12 Exact Parity", `gauntlet score: ${card.score}`);
      check(/^Naive AI: \d+\/12$/.test(card.naive), `naive score: ${card.naive}`);
      check(card.heads.join("|") === "Edge input|Legacy|Naive AI|Lazarus Proven", `columns: ${card.heads}`);
      check(card.rows === 12, `gauntlet rows: ${card.rows}`);
      check(card.bad === 0, `${card.bad} red cells for a specimen whose naive rewrite is its own source`);
      check(card.overflow === false, "the gauntlet scorecard overflows the page");
    });
    await step("Tab 1: the Edge Gauntlet highlights every trap where Naive AI diverges and Lazarus holds exact parity", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "bitwise"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.length > 0`, "the bitwise result", 90_000);
      await evaluate(`document.getElementById("gauntletBtn").click(); true`);
      await waitFor(`!document.getElementById("gauntletResults").hidden && document.querySelectorAll("#gauntletResults tbody tr").length > 0`, "the gauntlet scorecard", 40_000);
      const card = await evaluate(`({ score: document.querySelector("#gauntletResults .g-lazarus").textContent, naive: document.querySelector("#gauntletResults .g-naive").textContent, traps: document.querySelectorAll("#gauntletResults tr.g-trap").length, tags: document.querySelectorAll("#gauntletResults .g-tag").length, line: document.querySelector("#gauntletResults .gauntlet-traps").textContent })`);
      check(/^Lazarus: (\d+)\/\1 Exact Parity$/.test(card.score), `gauntlet score: ${card.score}`);
      const m = /^Naive AI: (\d+)\/(\d+)$/.exec(card.naive);
      check(m !== null && Number(m[1]) < Number(m[2]), `the naive rewrite did not fall into a trap: ${card.naive}`);
      check(card.traps > 0 && card.traps === card.tags, `trap rows ${card.traps} / tags ${card.tags}`);
      check(/Naive AI diverges from Legacy on \d+ traps? where Lazarus holds exact parity/.test(card.line), `trap line: ${card.line}`);
    });
    await step("Tab 1: Re-Verify New Seed re-runs the verification with a fresh integer seed and parity holds", async () => {
      await evaluate(`window.__e2e.seed = Number(document.getElementById("seedValue").textContent); window.__e2e.before = window.__e2e.results.length; document.getElementById("reseedBtn").click(); true`);
      await waitFor(`window.__e2e.results.length > window.__e2e.before`, "the re-verification result", 90_000);
      await waitFor(`!document.getElementById("reseedBtn").disabled`, "the Re-Verify button to re-enable", 30_000);
      const out = await evaluate(`({ before: window.__e2e.seed, now: Number(document.getElementById("seedValue").textContent), ok: window.__e2e.results[window.__e2e.results.length - 1].success, note: document.getElementById("seedNote").textContent, override: window.lazarusSeedOverride === undefined })`);
      check(Number.isInteger(out.now) && out.now >= 0 && out.now !== out.before, `the seed did not change: ${out.before} -> ${out.now}`);
      check(out.ok, "parity did not hold on the new seed");
      check(/Parity held over \d+ runs/.test(out.note), `seed note: ${out.note}`);
      check(out.override, "the seed override was not cleared");
    });    await step("Kiro DNA: the Ecosystem Architecture Map shows the live counts from disk", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.getElementById("dnaBtn").click(); true`);
      await waitFor(`/^\\d+ Specs$/.test(document.getElementById("dmSpecs").textContent)`, "the map to load the specs count", 20_000);
      const m = await evaluate(`({ specs: document.getElementById("dmSpecs").textContent, agents: document.getElementById("dmAgents").textContent, hooks: document.getElementById("dmHooks").textContent, steering: document.getElementById("dmSteering").textContent, power: document.getElementById("dmPower").textContent, nodes: document.querySelectorAll("#dnaMap .dm-node").length, badge: document.getElementById("badgeSpecs").textContent })`);
      check(m.nodes === 7, `the map has ${m.nodes} nodes`);
      check(m.specs === `${SPEC_COUNT} Specs` && m.badge === `${SPEC_COUNT} Kiro Specs`, `specs: ${m.specs} / ${m.badge} (expected ${SPEC_COUNT} from .kiro/specs)`);
      check(m.agents === "4 Crew Agents" && m.hooks === "4 Hooks" && m.steering === "3 Steering Docs", `counts: ${m.agents}, ${m.hooks}, ${m.steering}`);
      check(/power-lazarus\/ \u00b7 v/.test(m.power), `power node: ${m.power}`);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw, "the DNA drawer overflows");
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("dnaDrawer").hidden`, "Kiro DNA to close", 5_000);
    });

    // ---- 5. Tab 2: circular ledger ----
    await step("Tab 2: legacy-circular-ledger resolves its cycle (amber edges, Cycle Resolved)", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.querySelector('[data-studio-tab="graph"]').click(); true`);
      await waitFor(`!document.getElementById("pane-graph").hidden`, "Tab 2", 5_000);
      await evaluate(`(() => { const s = document.getElementById("graphPreset"); s.value = "circular"; s.dispatchEvent(new Event("change")); return true; })()`);
      await sleep(200);
      await evaluate(`document.getElementById("graphRunBtn").click(); true`);
      await waitFor(`/Cycle Resolved/.test(document.getElementById("graphCyclePill").textContent) && !document.getElementById("graphCyclePill").hidden`, "Cycle Resolved", 90_000);
      const g = await evaluate(`({ edges: document.querySelectorAll("#graphSvg .edge.cycle").length, stroke: (() => { const e = document.querySelector("#graphSvg .edge.cycle"); return e ? getComputedStyle(e).stroke : ""; })(), verdict: document.getElementById("graphVerdict").textContent })`);
      check(g.edges >= 1, "no amber cycle edge in the graph");
      check(/245,\s*158,\s*11|f59e0b/i.test(g.stroke), `cycle edge is not amber (${g.stroke})`);
      check(/PARITY PROVEN/.test(g.verdict), `whole-graph parity not proven: ${g.verdict}`);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `Tab 2 overflow after the run: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
    });

    // ---- 5b. V19 Graveyard: a Famous npm Classic chip, the Tab 2 Module Inspector and the Public API Contract badge ----
    await step("Tab 1: the Famous npm Classics chip strip imports left-pad@1.3.0 and resurrects it with 100% parity, tsc --strict: 0 errors and the 5-pillar proof", async () => {
      await load(VIEWPORTS[1]);
      const strip = await evaluate(`({ title: document.querySelector("#classicChips .gy-classics-title").textContent, chips: Array.from(document.querySelectorAll("#classicChips .gy-classic")).map((b) => b.dataset.spec + "=" + b.textContent).join("|") })`);
      check(strip.title === "Famous npm Classics", `strip title: ${strip.title}`);
      check(strip.chips === "left-pad@1.3.0=left-pad|is-number@3.0.0=is-number|ms@0.7.1=ms|decamelize@1.2.0=decamelize|pad-left@2.1.0=pad-left", `chips: ${strip.chips}`);
      await evaluate(`document.querySelector('#classicChips [data-spec="left-pad@1.3.0"]').click(); true`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "leftPad")`, "the left-pad result", 90_000);
      await waitFor(`document.getElementById("tscBadge").textContent === "tsc --strict: 0 errors"`, "tsc --strict: 0 errors", 60_000);
      const out = await evaluate(`({ ok: window.__e2e.results.find((r) => r.name === "leftPad").success, parity: document.getElementById("parityBadge").textContent, pill: document.getElementById("npmPill").textContent, spec: document.getElementById("npmSpec").value, cert: document.getElementById("certCard").textContent, code: document.getElementById("legacyCode").value.slice(0, 40) })`);
      check(out.ok, "left-pad: parity was not proven");
      check(/100% PARITY PROVEN/.test(out.parity), `parity badge: ${out.parity}`);
      check(out.spec === "left-pad@1.3.0" && /left-pad@1\.3\.0/.test(out.pill) && /CURATED SNAPSHOT/.test(out.pill) && /WTFPL license/.test(out.pill), `provenance badge: ${out.pill}`);
      check(/Legacy traps: /.test(out.pill), "the provenance badge lists no legacy trap");
      check(/left-pad/.test(out.cert) && /lazarus-curated/.test(out.cert), `the certificate does not name the package: ${out.cert.slice(0, 200)}`);
      const pills = await evaluate(`({ parity: document.getElementById("pillParity").lastElementChild.textContent, purity: document.getElementById("pillPurity").dataset.tone })`);
      check(/^PROVEN/.test(pills.parity) && pills.purity === "ok", `5-pillar strip: ${JSON.stringify(pills)}`);
      await waitFor(`/Verified/.test(document.getElementById("pillEd").lastElementChild.textContent)`, "the Ed25519 pill to verify", 30_000);
    });
    await step("Tab 2: legacy-circular-ledger shows 'Public API Contract: 0 Breaking Changes' next to Cycle Resolved", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.querySelector('[data-studio-tab="graph"]').click(); true`);
      await waitFor(`!document.getElementById("pane-graph").hidden`, "Tab 2", 5_000);
      await evaluate(`(() => { const s = document.getElementById("graphPreset"); s.value = "circular"; s.dispatchEvent(new Event("change")); return true; })()`);
      await sleep(200);
      const nodes = await evaluate(`Array.from(document.querySelectorAll("#graphSvg .node")).map((g) => g.getAttribute("role") + ":" + g.getAttribute("tabindex") + ":" + g.getAttribute("aria-pressed")).join("|")`);
      check(nodes === "button:0:false|button:0:false|button:0:false", `graph nodes are not keyboard buttons: ${nodes}`);
      await evaluate(`document.getElementById("graphRunBtn").click(); true`);
      await waitFor(`!document.getElementById("graphApiPill").hidden && !document.getElementById("graphCyclePill").hidden && /Cycle Resolved/.test(document.getElementById("graphCyclePill").textContent)`, "the contract badge", 90_000);
      const badge = await evaluate(`({ api: document.getElementById("graphApiPill").textContent, cycle: document.getElementById("graphCyclePill").textContent, sameRow: document.getElementById("graphApiPill").parentElement === document.getElementById("graphCyclePill").parentElement })`);
      check(badge.api === "Public API Contract: 0 Breaking Changes (6/6 Exports Preserved)", `contract badge: ${badge.api}`);
      check(badge.cycle === "Cycle Resolved (ESM Live Bindings)" && badge.sameRow, `cycle pill: ${badge.cycle}`);
    });
    await step("Tab 2: clicking the tax.cjs node opens the Module Inspector with its role, exports, tsc badge and side-by-side diff, and it follows the next node", async () => {
      const pick = (file) => `Array.from(document.querySelectorAll("#graphSvg .node")).find((g) => g.querySelector(".file").textContent.indexOf("${file}") === 0)`;
      check((await evaluate(`document.getElementById("moduleInspector").hidden`)) === true, "the inspector is open before any node is selected");
      await evaluate(`${pick("tax.cjs")}.dispatchEvent(new MouseEvent("click", { bubbles: true })); true`);
      await waitFor(`!document.getElementById("moduleInspector").hidden && document.getElementById("miFile").textContent === "tax.cjs"`, "the inspector for tax.cjs", 5_000);
      const tax = await evaluate(`({ roles: document.getElementById("miRoles").textContent, tsc: document.getElementById("miTsc").textContent, api: document.getElementById("miApi").textContent, right: document.getElementById("miRightTitle").textContent, rows: document.querySelectorAll("#miDiff .mi-row").length, del: document.querySelectorAll("#miDiff .mi-cell.del").length, add: document.querySelectorAll("#miDiff .mi-cell.add").length, left: document.querySelector("#miDiff .mi-row .mi-cell").textContent, selected: document.querySelectorAll("#graphSvg .node.selected").length, pressed: ${pick("tax.cjs")}.getAttribute("aria-pressed"), rect: getComputedStyle(${pick("tax.cjs")}.querySelector("rect")).strokeWidth })`);
      check(tax.roles === "Cycle Member", `tax.cjs role: ${tax.roles}`);
      check(tax.tsc === "tsc --strict: 0 errors", `tax.cjs tsc badge: ${tax.tsc}`);
      check(/preserved/.test(tax.api) && /taxOf\(1\) \u2713/.test(tax.api) && /settle\(2\) \u2713/.test(tax.api), `tax.cjs API: ${tax.api}`);
      check(/tax\.ts/.test(tax.right), `right column title: ${tax.right}`);
      check(tax.rows > 3 && tax.del > 0 && tax.add > 0, `no side-by-side diff: ${JSON.stringify(tax)}`);
      check(tax.selected === 1 && tax.pressed === "true" && parseFloat(tax.rect) >= 3, `selection ring: ${JSON.stringify(tax)}`);
      const taxDiff = await evaluate(`document.getElementById("miDiff").textContent`);
      check(/taxOf/.test(taxDiff), "the diff of tax.cjs does not show its code");
      // Keyboard: Space on the discount.cjs node selects it, and the inspector follows.
      await evaluate(`${pick("discount.cjs")}.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })); true`);
      await waitFor(`document.getElementById("miFile").textContent === "discount.cjs"`, "the inspector to follow to discount.cjs", 5_000);
      const discount = await evaluate(`({ roles: document.getElementById("miRoles").textContent, diff: document.getElementById("miDiff").textContent, selected: Array.from(document.querySelectorAll("#graphSvg .node.selected")).map((g) => g.querySelector(".file").textContent).join() })`);
      check(discount.roles === "Cycle Member" && /discountOf/.test(discount.diff), `discount.cjs inspector: ${discount.roles}`);
      check(/^discount\.cjs/.test(discount.selected), `selected node: ${discount.selected}`);
      check(discount.diff !== taxDiff, "the diff did not change when another node was selected");
      await evaluate(`${pick("index.cjs")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); true`);
      await waitFor(`document.getElementById("miFile").textContent === "index.cjs"`, "the inspector to follow to index.cjs", 5_000);
      check((await evaluate(`document.getElementById("miRoles").textContent`)) === "Entry", "index.cjs is not the Entry");
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `Tab 2 overflow with the inspector open: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
    });
    await step("Tab 2: editing a file clears the inspector and the contract badge", async () => {
      await evaluate(`(() => { const e = document.getElementById("graphEditor"); e.value = e.value + "\\n"; e.dispatchEvent(new Event("input")); return true; })()`);
      await waitFor(`document.getElementById("graphApiPill").hidden && document.getElementById("graphApiPill").textContent === ""`, "the contract badge to clear", 5_000);
    });
    // ---- 4d. V21: the Frankenstein Boss Fight, every single-file pillar in one click ----
    await step("Tab 1: legacyFrankensteinEngine fires rollback, security guards, Branches Proven, Types Inferred and Proto-Pollution Blocked in one click", async () => {
      await load(VIEWPORTS[1]);
      const labels = await evaluate(`Array.from(document.querySelectorAll("#presetSelect option")).map((o) => o.textContent).filter((t) => /Frankenstein Boss Fight/.test(t))`);
      check(labels.length === 1 && /^Preset 16: Frankenstein Boss Fight/.test(labels[0]), `the selector label: ${JSON.stringify(labels)}`);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "legacyFrankensteinEngine"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "legacyFrankensteinEngine")`, "the legacyFrankensteinEngine result", 120_000);
      await waitFor(`document.getElementById("tscBadge").textContent === "tsc --strict: 0 errors"`, "tsc --strict: 0 errors", 60_000);
      const out = await evaluate(`(() => { const r = window.__e2e.results.find((x) => x.name === "legacyFrankensteinEngine").detail; const rect = (id) => document.getElementById(id).getBoundingClientRect(); const t = rect("typesBadge"), c = rect("tscBadge"); return { ok: r.success, attempts: r.attempts, types: document.getElementById("typesBadge").textContent, typesHidden: document.getElementById("typesBadge").hidden, beside: Math.abs(t.top - c.top) < 24 && Math.abs(t.right - c.left) < 40, chip: document.getElementById("covChip").textContent, chipHidden: document.getElementById("covChipRow").hidden, pill: document.getElementById("pillPurity").lastElementChild.textContent, code: document.getElementById("modernOut").textContent }; })()`);
      check(out.ok && out.attempts === 2, `legacyFrankensteinEngine: parity ${out.ok}, attempts ${out.attempts}`);
      check(/^Types Inferred: \d+ strict \(0 any\)$/.test(out.types) && !out.typesHidden, `Types Inferred badge: ${out.types}`);
      check(out.beside, "the Types Inferred badge is not right beside tsc --strict");
      check(/^Branches Proven: (\d+)\/\1 \(100%\)$/.test(out.chip) && !out.chipHidden, `Branches Proven chip: ${out.chip}`);
      check(/let ledgerTotal = 0;/.test(out.code) && /"__proto__"/.test(out.code) && /\| 0/.test(out.code) && !/Math\.trunc/.test(out.code), "the resurrected code does not carry global-leak-fix, proto-pollution-guard and the kept | 0");
      const rb = await evaluate(`Array.from(document.querySelectorAll("#xrayChips button")).map((b) => b.textContent).join("|")`);
      check(/global-leak-fix/.test(rb) && /proto-pollution-guard/.test(rb) && /bitor0-trunc/.test(rb), `Rule Blame X-Ray chips: ${rb}`);
      check(out.pill === "Fixed 1 leak", `purity pill: ${out.pill}`);
      await evaluate(`document.getElementById("pillPurity").click(); true`);
      await waitFor(`!document.getElementById("purityDetail").hidden`, "the purity details", 5_000);
      const detail = await evaluate(`document.getElementById("purityDetail").textContent`);
      check(/Proto-Pollution Blocked/.test(detail) && /polluted/.test(detail), `the purity details do not show Proto-Pollution Blocked: ${detail.slice(0, 300)}`);
      check(/Branches Proven: (\d+)\/\1 \(100%\)/.test(detail), `the purity details have no Branches Proven chip: ${detail.slice(0, 400)}`);
    });
    await step("Tab 1: the Time-Travel Stepper shows rollback and security-guard stages, and the diff gutter marks covered branch lines with their fuzz hits", async () => {
      await evaluate(`document.getElementById("legacyDiffToggle").click(); true`);
      await waitFor(`!document.getElementById("legacyDiffBlock").hidden && !document.getElementById("ttBar").hidden`, "the Time-Travel Stepper", 10_000);
      const pills = await evaluate(`Array.from(document.querySelectorAll("#ttPills .tt-pill")).map((b) => b.textContent).join("|")`);
      check(/Security Guards/.test(pills) && /Rollback/.test(pills) && /Typed/.test(pills) && /Verified/.test(pills), `Time-Travel Stepper pills: ${pills}`);
      const gutter = await evaluate(`(() => { const hit = Array.from(document.querySelectorAll("#legacyDiff .d-row[data-coverage=covered]")); const miss = document.querySelectorAll("#legacyDiff .d-row[data-coverage=uncovered]").length; return { hits: hit.length, miss: miss, titles: hit.map((r) => r.title), cls: hit.every((r) => r.children[1].classList.contains("cov-hit")), colour: hit.length ? getComputedStyle(hit[0].children[1]).boxShadow : "" }; })()`);
      check(gutter.hits >= 12 && gutter.miss === 0, `coverage gutter: ${JSON.stringify({ hits: gutter.hits, miss: gutter.miss })}`);
      check(gutter.titles.every((t) => /^Covered \u00b7 \d+ fuzz hits?$/.test(t)) && gutter.cls, `gutter tooltips: ${gutter.titles.slice(0, 3).join(" / ")}`);
      check(/rgb\(16, 185, 129\)/.test(gutter.colour), `the covered gutter is not emerald: ${gutter.colour}`);
      // Another stage of the stepper is not the code the coverage was measured on: no marker there.
      await evaluate(`document.querySelector('#ttPills [data-stage="1"]').click(); true`);
      check((await evaluate(`document.querySelectorAll("#legacyDiff .d-row[data-coverage]").length`)) === 0, "the gutter is drawn on a stage that was not measured");
      await evaluate(`document.querySelector("#ttPills .tt-pill:last-child").click(); true`);
      check((await evaluate(`document.querySelectorAll("#legacyDiff .d-row[data-coverage=covered]").length`)) === gutter.hits, "the gutter did not come back on the verified stage");
    });
    await step("Tab 1: Run 12-Case Edge Gauntlet on legacyFrankensteinEngine: Lazarus 12/12 Exact Parity while the Naive AI draft diverges", async () => {
      await evaluate(`document.getElementById("gauntletBtn").click(); true`);
      await waitFor(`!document.getElementById("gauntletResults").hidden && document.querySelectorAll("#gauntletResults tbody tr").length > 0 && !document.getElementById("gauntletBtn").disabled`, "the gauntlet scorecard", 60_000);
      const card = await evaluate(`({ score: document.querySelector("#gauntletResults .g-lazarus").textContent, naive: document.querySelector("#gauntletResults .g-naive").textContent, rows: document.querySelectorAll("#gauntletResults tbody tr").length })`);
      check(card.score === "Lazarus: 12/12 Exact Parity" && card.rows === 12, `gauntlet: ${JSON.stringify(card)}`);
      const naive = /(\d+)\/12/.exec(card.naive);
      check(naive !== null && Number(naive[1]) < 12, `the Naive AI draft did not diverge: ${card.naive}`);
    });
    await step("Tab 1: legacyFrankensteinEngine's Ed25519 certificate verifies offline with browser WebCrypto, and Simulate 1-Byte Tamper is caught", async () => {
      await waitFor(`document.getElementById("certSigBadge") && /VERIFIED/.test(document.getElementById("certSigBadge").textContent)`, "the Ed25519 badge to verify", 30_000);
      const pill = await evaluate(`({ hidden: document.getElementById("certOfflinePill").hidden, text: document.getElementById("certOfflinePill").textContent })`);
      check(pill.hidden === false && pill.text === "Verified Offline (Browser WebCrypto)", `the offline pill: ${JSON.stringify(pill)}`);
      const signed = await evaluate(`(() => { const r = window.__e2e.results.find((x) => x.name === "legacyFrankensteinEngine").detail; const p = r.certificate.signature.payload; return { hit: p.branchesHit, total: p.branchesTotal, chip: document.getElementById("covChip").textContent }; })()`);
      check(signed.hit === signed.total && signed.total > 0 && signed.chip === `Branches Proven: ${signed.hit}/${signed.total} (100%)`, `the signed coverage does not match the chip: ${JSON.stringify(signed)}`);
      await evaluate(`document.getElementById("certTamperBtn").click(); true`);
      await waitFor(`/TAMPER DETECTED/.test(document.getElementById("certSigBadge").textContent)`, "TAMPER DETECTED", 20_000);
      check((await evaluate(`document.getElementById("certOfflinePill").className`)).includes("tamper"), "the offline pill does not show the failed check");
      await evaluate(`document.getElementById("certRestoreBtn").click(); true`);
      await waitFor(`/VERIFIED/.test(document.getElementById("certSigBadge").textContent) && !/TAMPER/.test(document.getElementById("certSigBadge").textContent)`, "Restore Verified to re-verify", 20_000);
    });
    await step("Tab 1: the Frankenstein PR bundle signs the coverage and prints Branches Proven and Types Inferred in RESURRECTION_REPORT.html", async () => {
      await evaluate(`document.getElementById("exportBtn").click(); true`);
      await waitFor(`document.getElementById("bundlePanel").style.display === "block"`, "the action bar", 90_000);
      const body = await evaluate(`(() => { const r = window.__e2e.results.find((x) => x.name === "legacyFrankensteinEngine").detail; return { specimenName: "legacyFrankensteinEngine", legacyCode: document.getElementById("legacyCode").value, modernCode: document.getElementById("modernOut").textContent.trim(), schema: JSON.parse(document.getElementById("schemaJson").value), fuzzRuns: r.numRuns, seed: r.proofSeed, attempts: r.attempts, healed: true, typeSignature: r.typeSignature, branchCoverage: window.lastHasBranchCoverage === true }; })()`);
      check(body.branchCoverage === true, "the Studio does not ask for signed coverage on a measured run");
      const post = (path) => fetch(`${origin}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const bundle = await post("/api/export-bundle");
      check(bundle.ok, `export-bundle: HTTP ${bundle.status}`);
      const j = await bundle.json();
      check(typeof j.reportHtml === "string" && /Branches Proven: (\d+)\/\1 \(100%\)/.test(j.reportHtml) && /Types Inferred: \d+ strict \(0 any\)/.test(j.reportHtml) && /tsc --strict: 0 errors/.test(j.reportHtml), "RESURRECTION_REPORT.html lacks Branches Proven, Types Inferred or tsc --strict: 0 errors");
      check(j.signature.payload.branchesHit === j.signature.payload.branchesTotal && j.signature.payload.branchesTotal > 0, `the exported certificate does not sign the coverage: ${JSON.stringify(j.signature.payload)}`);
      const zip = await post("/api/export-zip");
      check(zip.ok, `export-zip: HTTP ${zip.status}`);
      const verdict = await (await fetch(`${origin}/api/verify-bundle`, { method: "POST", headers: { "Content-Type": "application/zip" }, body: Buffer.from(await zip.arrayBuffer()) })).json();
      check(verdict.valid === true, `verify-bundle: ${JSON.stringify(verdict).slice(0, 200)}`);
    });
    // ---- 5c. V20: the Time-Travel Stepper, the #proof= permalink and Copy Badge SVG on stringHash32 ----
    let proofSeedBefore = 0;
    let proofHash = "";
    await step("Tab 1: the Time-Travel Stepper scrubs and plays the real stages of stringHash32 (rollback of bitor0-trunc included)", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
      await waitFor(`document.getElementById("tscBadge").textContent === "tsc --strict: 0 errors"`, "tsc --strict: 0 errors", 60_000);
      await evaluate(`document.getElementById("legacyDiffToggle").click(); true`);
      await waitFor(`!document.getElementById("legacyDiffBlock").hidden && !document.getElementById("ttBar").hidden`, "the Time-Travel Stepper", 10_000);
      const start = await evaluate(`({ pills: Array.from(document.querySelectorAll("#ttPills .tt-pill")).map((b) => b.textContent + (b.getAttribute("aria-pressed") === "true" ? "*" : "")).join("|"), note: document.getElementById("ttNote").textContent, diff: document.getElementById("legacyDiff").textContent, prev: document.getElementById("ttPrev").disabled, next: document.getElementById("ttNext").disabled, play: document.getElementById("ttPlay").textContent })`);
      check(start.pills === "0 \u00b7 Legacy|1 \u00b7 Candidate|2 \u00b7 Rollback|3 \u00b7 Typed|4 \u00b7 Verified*", `stage pills: ${start.pills}`);
      check(/^Stage 4 \u00b7 Verified: /.test(start.note), `default note: ${start.note}`);
      check(!start.prev && start.next && start.play === "Play", `controls: ${JSON.stringify(start)}`);
      check(/\| 0/.test(start.diff) && !/Math\.trunc/.test(start.diff), "the default diff is not the final verified one");
      const stage = (n) => evaluate(`(() => { document.querySelector('#ttPills [data-stage="${n}"]').click(); return { note: document.getElementById("ttNote").textContent, diff: document.getElementById("legacyDiff").textContent, del: document.querySelectorAll("#legacyDiff .d-row.d-del").length, add: document.querySelectorAll("#legacyDiff .d-row.d-add").length, on: document.querySelector("#ttPills .tt-pill.on").dataset.stage }; })()`);
      const candidate = await stage(1);
      check(candidate.on === "1" && /AST rewrites: var-scoping .*bitor0-trunc/.test(candidate.note) && /Math\.trunc/.test(candidate.diff), `candidate stage: ${candidate.note}`);
      const rollback = await stage(2);
      check(rollback.on === "2" && /Counterexample text = "0{40}" broke Object\.is parity \(legacy 338917376 vs candidate 7\.22/.test(rollback.note) && /rolled back bitor0-trunc/.test(rollback.note), `rollback stage: ${rollback.note}`);
      check(rollback.del > 0 && rollback.add > 0 && /Math\.trunc/.test(rollback.diff), "the rollback diff does not show the rejected Math.trunc against the healed code");
      await evaluate(`document.getElementById("ttNext").click(); true`);
      const typed = await evaluate(`({ note: document.getElementById("ttNote").textContent, diff: document.getElementById("legacyDiff").textContent, on: document.querySelector("#ttPills .tt-pill.on").dataset.stage })`);
      check(typed.on === "3" && /tsc --strict: 0 errors/.test(typed.note) && /export function/.test(typed.diff), `typed stage: ${typed.note}`);
      await evaluate(`document.getElementById("ttPrev").click(); true`);
      check((await evaluate(`document.querySelector("#ttPills .tt-pill.on").dataset.stage`)) === "2", "Prev did not go back to the rollback stage");
      await evaluate(`document.querySelector('#ttPills [data-stage="0"]').click(); document.getElementById("ttPlay").click(); true`);
      check((await evaluate(`document.getElementById("ttPlay").textContent`)) === "Pause", "Play did not start the animation");
      await waitFor(`document.getElementById("ttPlay").textContent === "Play" && document.querySelector("#ttPills .tt-pill.on").dataset.stage === "4"`, "the animation to reach the verified stage", 25_000);
      const end = await evaluate(`document.getElementById("legacyDiff").textContent`);
      check(end === start.diff, "after Play the diff is not the default final diff again");
    });
    await step("Tab 1: Copy Proof Link writes a #proof= permalink (<= 8 KB) beside PR Preview, and reloading it replays the same seed", async () => {
      await evaluate(`document.getElementById("exportBtn").click(); true`);
      await waitFor(`document.getElementById("bundlePanel").style.display === "block"`, "the action bar", 60_000);
      const bar = await evaluate(`(() => { const row = (id) => document.getElementById(id).getBoundingClientRect(); const pr = row("prPreviewBtn"), link = row("copyProofLinkBtn"); return { sameRow: Math.abs(pr.top - link.top) < 40, after: link.left >= pr.right - 2, badgeInMenu: !!document.querySelector("#moreMenu #copyBadgeBtn"), text: document.getElementById("copyProofLinkBtn").textContent }; })()`);
      check(bar.sameRow && bar.after && bar.badgeInMenu && bar.text === "Copy Proof Link", `Copy Proof Link is not beside PR Preview (Copy Badge SVG lives in the More menu): ${JSON.stringify(bar)}`);
      proofSeedBefore = await evaluate(`window.lastProofSeed`);
      check(Number.isInteger(proofSeedBefore), `no proof seed: ${proofSeedBefore}`);
      await evaluate(`document.getElementById("copyProofLinkBtn").click(); true`);
      await waitFor(`/Proof Link Copied|Copy blocked/.test(document.getElementById("copyProofLinkBtn").textContent)`, "the proof link feedback", 10_000);
      const link = await evaluate(`({ hash: location.hash, last: window.lastProofLink || "", text: document.getElementById("copyProofLinkBtn").textContent, title: document.getElementById("copyProofLinkBtn").title })`);
      proofHash = link.hash;
      check(/^#proof=[A-Za-z0-9_-]+$/.test(proofHash) && proofHash.length <= 8192, `the address bar has no valid permalink: ${proofHash.slice(0, 80)}`);
      check(link.last.endsWith(proofHash) && /^https?:\/\//.test(link.last), `the full URL was not built: ${link.last.slice(0, 80)}`);
      check(/^\d+ of 8192 characters$/.test(link.title), `link size: ${link.title}`);
      const decoded = JSON.parse(Buffer.from(proofHash.slice(7), "base64url").toString("utf8"));
      check(decoded.v === 1 && decoded.p === "es5-string-hash" && decoded.seed === proofSeedBefore && decoded.s && decoded.s.text === "string", `payload: ${JSON.stringify(decoded)}`);
      // A fresh page load of that link replays the preset with that exact seed.
      await cdp.send("Page.navigate", { url: "about:blank" });
      await cdp.send("Page.navigate", { url: studio.url + "/" + proofHash });
      await waitFor(`document.readyState === "complete" && !!window.LazarusProof`, "the permalink page", 20_000);
      await waitFor(`document.getElementById("proofReplayPill") && !document.getElementById("proofReplayPill").hidden && /^Replayed from Proof Permalink/.test(document.getElementById("proofReplayPill").textContent)`, "the replay pill", 90_000);
      const replay = await evaluate(`({ pill: document.getElementById("proofReplayPill").textContent, bad: document.getElementById("proofReplayPill").className, preset: document.getElementById("presetSelect").value, name: document.getElementById("modName").value, seed: window.lastProofSeed, chip: document.getElementById("seedValue").textContent, parity: document.getElementById("parityBadge").textContent, override: window.lazarusSeedOverride === undefined })`);
      check(replay.pill === `Replayed from Proof Permalink (Seed ${proofSeedBefore})`, `replay pill: ${replay.pill}`);
      check(replay.bad === "proof-replay-pill" && replay.preset === "es5-string-hash" && replay.name === "stringHash32", `replay state: ${JSON.stringify(replay)}`);
      check(replay.seed === proofSeedBefore && replay.chip === String(proofSeedBefore) && /100% PARITY PROVEN/.test(replay.parity) && replay.override, `the seed was not replayed: ${JSON.stringify(replay)}`);
    });
    await step("Tab 1: a malformed #proof= link is ignored with a clear message and loads nothing", async () => {
      await cdp.send("Page.navigate", { url: "about:blank" });
      await cdp.send("Page.navigate", { url: studio.url + "/#proof=!!!" });
      await waitFor(`document.readyState === "complete" && !!window.LazarusProof`, "the page", 20_000);
      await waitFor(`!document.getElementById("proofReplayPill").hidden`, "the ignored-link pill", 10_000);
      await sleep(500);
      const bad = await evaluate(`({ pill: document.getElementById("proofReplayPill").textContent, cls: document.getElementById("proofReplayPill").className, code: document.getElementById("legacyCode").value.slice(0, 20), results: (window.__e2e && window.__e2e.results.length) || 0, parity: document.getElementById("parityBadge").textContent })`);
      check(/^Proof link ignored: the link is not valid base64url\.$/.test(bad.pill) && bad.cls === "proof-replay-pill bad", `ignored-link pill: ${bad.pill}`);
      check(!/PARITY PROVEN|RUNNING/.test(bad.parity), `a resurrection ran for a bad link: ${bad.parity}`);
    });
    await step("Tab 1: Copy Badge SVG previews and copies the Lazarus Verified shield", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
      await waitFor(`document.getElementById("tscBadge").textContent === "tsc --strict: 0 errors"`, "tsc --strict: 0 errors", 60_000);
      await evaluate(`document.getElementById("exportBtn").click(); true`);
      await waitFor(`document.getElementById("bundlePanel").style.display === "block"`, "the action bar", 60_000);
      await evaluate(`document.getElementById("copyBadgeBtn").click(); true`);
      await waitFor(`!document.getElementById("badgePreview").hidden && /Badge SVG Copied|Copy blocked/.test(document.getElementById("copyBadgeBtn").textContent)`, "the badge preview", 10_000);
      const badge = await evaluate(`({ svg: window.lastBadgeSvg || "", src: document.querySelector("#badgePreview img").src, note: document.querySelector("#badgePreview span").textContent, seed: window.lastProofSeed })`);
      check(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(badge.svg) && badge.svg.includes(">Lazarus Verified</text>") && badge.svg.includes(">100% Parity \u00b7 tsc 0</text>"), `badge svg: ${badge.svg.slice(0, 160)}`);
      check(badge.svg.includes(`seed ${badge.seed}`) && !/<script|onload|href|http:\/\/(?!www\.w3\.org)/i.test(badge.svg), "the badge is not self-contained or lacks the seed");
      check(badge.src.startsWith("data:image/svg+xml;charset=utf-8,") && /self-contained SVG, no script/.test(badge.note), `badge preview: ${badge.src.slice(0, 60)} / ${badge.note}`);
      const img = await evaluate(`new Promise((resolve) => { const i = document.querySelector("#badgePreview img"); if (i.complete) resolve({ w: i.naturalWidth, h: i.naturalHeight }); else { i.onload = () => resolve({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => resolve({ w: 0, h: 0 }); } })`);
      check(img.w > 100 && img.h === 20, `the shield did not render as an image: ${JSON.stringify(img)}`);
    });    // ---- 5d. V22: the Buffer CVE specimen, the Migration Wave Plan and the Benchmark Arena ----
    await step("Tab 1: legacyBufferPacket (Preset 17) resurrects with buffer-ctor-fix, exact parity, Branches Proven and tsc --strict: 0 errors", async () => {
      await load(VIEWPORTS[1]);
      const labels = await evaluate(`Array.from(document.querySelectorAll("#presetSelect option")).map((o) => o.textContent).filter((t) => /Buffer CVE Exorcist/.test(t))`);
      check(labels.length === 1 && /^Preset 17: Buffer CVE Exorcist/.test(labels[0]), `the selector label: ${JSON.stringify(labels)}`);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "legacyBufferPacket"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "legacyBufferPacket")`, "the legacyBufferPacket result", 120_000);
      await waitFor(`document.getElementById("tscBadge").textContent === "tsc --strict: 0 errors"`, "tsc --strict: 0 errors", 60_000);
      const out = await evaluate(`(() => { const r = window.__e2e.results.find((x) => x.name === "legacyBufferPacket").detail; return { ok: r.success, exact: r.fuzzReport && r.fuzzReport.exact, code: document.getElementById("modernOut").textContent, chip: document.getElementById("covChip").textContent, chipHidden: document.getElementById("covChipRow").hidden, tsc: document.getElementById("tscBadge").textContent }; })()`);
      check(out.ok && out.exact === true, `legacyBufferPacket: parity ${out.ok}, exact ${out.exact}`);
      check(/Buffer\.from\(text, "utf8"\)/.test(out.code) && /Buffer\.alloc\(payload\.length \+ 4\)/.test(out.code) && !/new Buffer/.test(out.code), `the resurrected code still allocates with new Buffer: ${out.code.slice(0, 300)}`);
      check(/^Branches Proven: (\d+)\/\1 \(100%\)$/.test(out.chip) && !out.chipHidden, `Branches Proven chip: ${out.chip}`);
      check(out.tsc === "tsc --strict: 0 errors", `legacyBufferPacket: ${out.tsc}`);
    });
    await step("Tab 2: legacy-circular-ledger shows the Migration Wave Plan strip below the Module Inspector (cycle and entry in Wave 3, High risk)", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.querySelector('[data-studio-tab="graph"]').click(); true`);
      await waitFor(`!document.getElementById("pane-graph").hidden`, "Tab 2", 5_000);
      check((await evaluate(`document.getElementById("waveStrip").hidden`)) === true, "the wave strip is visible before a run");
      await evaluate(`(() => { const s = document.getElementById("graphPreset"); s.value = "circular"; s.dispatchEvent(new Event("change")); return true; })()`);
      await sleep(200);
      await evaluate(`document.getElementById("graphRunBtn").click(); true`);
      await waitFor(`!document.getElementById("waveStrip").hidden`, "the Migration Wave Plan strip", 90_000);
      const w = await evaluate(`(() => { const strip = document.getElementById("waveStrip"); const cards = Array.from(strip.querySelectorAll(".wave-card")); return { after: strip.previousElementSibling && strip.previousElementSibling.id, summary: document.getElementById("waveSummary").textContent, titles: cards.map((c) => c.querySelector("h4").textContent), third: cards[2] ? cards[2].textContent : "", empty: cards.slice(0, 2).map((c) => /Nothing to migrate/.test(c.textContent)), risk: cards[2] ? cards[2].querySelector(".wave-risk").textContent : "", below: strip.getBoundingClientRect().top >= document.getElementById("graphVerdict").getBoundingClientRect().bottom - 1 }; })()`);
      check(w.after === "moduleInspector" && w.below, `the strip is not right below the Module Inspector: ${w.after}, below ${w.below}`);
      check(w.titles.length === 3 && /Pure Leaves/.test(w.titles[0]) && /Mid-Tier/.test(w.titles[1]) && /Circular SCCs/.test(w.titles[2]), `wave titles: ${JSON.stringify(w.titles)}`);
      check(w.empty[0] && w.empty[1], "waves 1 and 2 of the circular ledger should have nothing to migrate");
      for (const f of ["tax.cjs", "discount.cjs", "index.cjs"]) check(w.third.includes(f), `wave 3 lacks ${f}: ${w.third.slice(0, 200)}`);
      check(w.risk === "High risk", `wave 3 risk: ${w.risk}`);
      check(/^3 modules in 3 PR waves \u00b7 Legacy Debt \d+ \u2192 0 \(-\d+\)$/.test(w.summary), `wave summary: ${w.summary}`);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `Tab 2 overflow with the wave strip: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
    });
    await step("Benchmark Arena: Run Live Suite resurrects six real specimens, fills real rows, exports, and Escape closes the drawer", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.getElementById("arenaBtn").click(); true`);
      await waitFor(`!document.getElementById("arenaDrawer").hidden && !document.getElementById("arenaScrim").hidden`, "the Benchmark Arena drawer", 5_000);
      const opened = await evaluate(`({ expanded: document.getElementById("arenaBtn").getAttribute("aria-expanded"), open: Array.from(document.querySelectorAll(".dna-drawer")).filter((d) => !d.hidden).map((d) => d.id), rows: document.querySelectorAll("#arenaRows tr").length, exportsOff: document.getElementById("arenaJson").disabled && document.getElementById("arenaCsv").disabled })`);
      check(opened.expanded === "true" && opened.open.length === 1 && opened.open[0] === "arenaDrawer" && opened.rows === 6 && opened.exportsOff, `arena drawer state: ${JSON.stringify(opened)}`);
      await evaluate(`document.getElementById("arenaRun").click(); true`);
      await waitFor(`Array.from(document.querySelectorAll("#arenaRows tr")).some((r) => r.dataset.state === "done")`, "the first arena row", 180_000);
      check((await evaluate(`Array.from(document.querySelectorAll("#arenaRows tr")).some((r) => r.dataset.state === "queued" || r.dataset.state === "running")`)) === true, "the rows did not fill in one at a time");
      await waitFor(`Array.from(document.querySelectorAll("#arenaRows tr")).every((r) => r.dataset.state === "done" || r.dataset.state === "error")`, "all six arena rows", 600_000);
      const rows = await evaluate(`Array.from(document.querySelectorAll("#arenaRows tr")).map((r) => ({ name: r.dataset.specimen, state: r.dataset.state, cells: Array.from(r.children).slice(1).map((td) => td.textContent) }))`);
      check(rows.map((r) => r.name).join() === "legacyFrankensteinEngine,stringHash32,legacyReadConfigCb,legacyPromiseChain,legacyLeakyMutator,legacyBufferPacket", `arena rows: ${rows.map((r) => r.name).join()}`);
      for (const r of rows) {
        check(r.state === "done", `${r.name}: ${r.cells[0]}`);
        check(/^Object\.is \u00b7 \d+ runs$/.test(r.cells[0]), `${r.name} parity: ${r.cells[0]}`);
        check(r.cells[3] === "0 errors", `${r.name} tsc: ${r.cells[3]}`);
        check(r.cells[4] === "verified", `${r.name} Ed25519: ${r.cells[4]}`);
      }
      check(rows.slice(0, 2).every((r) => /^\d+\/\d+$/.test(r.cells[1])) && rows[4].cells[1] !== "n/a", `branch badges: ${rows.map((r) => r.cells[1]).join(" | ")}`);
      check(rows[2].cells[1] === "n/a" && rows[3].cells[1] === "n/a", "the async rows should say n/a for branches");
      check(/CVE cleared/.test(rows[5].cells[2]) && /Purity proven/.test(rows[4].cells[2]), `security badges: ${rows[4].cells[2]} / ${rows[5].cells[2]}`);
      const done = await evaluate(`({ status: document.getElementById("arenaStatus").textContent, json: document.getElementById("arenaJson").disabled, csv: document.getElementById("arenaCsv").disabled, measured: window.LazarusV22.rows().length })`);
      check(/^Done: 6 of 6 specimens fully verified/.test(done.status) && !done.json && !done.csv && done.measured === 6, `arena summary: ${JSON.stringify(done)}`);
      const pills = await evaluate(`Array.from(document.querySelectorAll("#arenaRows tr")).flatMap((tr) => { const td = tr.querySelector("td.spec"); const rg = document.createRange(); rg.selectNodeContents(td.firstChild); return [{ row: tr.dataset.specimen, col: -1, lines: rg.getClientRects().length }].concat(Array.from(tr.querySelectorAll(".arena-badge")).map((b) => { const cs = getComputedStyle(b); const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.35; return { row: tr.dataset.specimen, col: b.closest("td").cellIndex, text: b.textContent, ws: cs.whiteSpace, oneLine: b.getBoundingClientRect().height <= lh + 8, clipped: b.scrollWidth > b.clientWidth + 1, sw: b.scrollWidth, cw: b.clientWidth, w: Math.round(b.getBoundingClientRect().width), cell: Math.round(b.closest("td").getBoundingClientRect().width) }; })); })`);
      check(pills.filter((p) => p.col === -1).every((p) => p.lines === 1), `a Specimen name wraps: ${JSON.stringify(pills.filter((p) => p.col === -1))}`);
      const bad = pills.filter((p) => p.col >= 1 && p.col !== 3 && (p.ws !== "nowrap" || !p.oneLine || p.clipped));
      check(bad.length === 0, `result pills split or clip: ${JSON.stringify(bad)}`);

      await evaluate(`document.getElementById("arenaJson").click(); document.getElementById("arenaCsv").click(); true`);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `arena overflow: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("arenaDrawer").hidden && document.getElementById("arenaScrim").hidden`, "the arena drawer to close on Escape", 5_000);
      check((await evaluate(`document.activeElement && document.activeElement.id`)) === "arenaBtn", "focus did not return to the Benchmark Arena button");
    });
    // ---- 5d. V23: product polish at 1366x768, output targets, CI gate copy, reliability ----
    await step("V23: the toolbar, the header and the bundle row are tidy at 1366x768", async () => {
      await load(VIEWPORTS[0]);
      const ui = await evaluate(`(() => {
        const rect = (el) => el.getBoundingClientRect();
        const header = document.querySelector(".studio-header");
        const kids = Array.from(header.children).map((k) => Math.round(rect(k).top));
        const sel = document.getElementById("presetSelect");
        const hidden = Array.from(document.querySelectorAll(".proof-badge.hdr-static")).map((b) => getComputedStyle(b).display);
        const vis = ["badgeTests", "badgeSpecs"].map((id) => getComputedStyle(document.getElementById(id)).display !== "none");
        const label = document.getElementById("modName").previousElementSibling;
        const first = sel.options[0].textContent;
        return { headerH: Math.round(rect(header).height), kidsTop: kids, selW: Math.round(rect(sel).width), hidden, vis, labelOk: !!label && label.tagName === "LABEL" && label.getAttribute("for") === "modName" && label.textContent === "Module Identifier", chips: !!document.getElementById("npmChips"), first: first, scrollW: document.documentElement.scrollWidth, vw: innerWidth, tourBtn: Math.round(rect(document.getElementById("tourBtn")).top), headerTop: Math.round(rect(header).top) };
      })()`);
      check(ui.selW <= 420, `#presetSelect is ${ui.selW}px wide, over 420`);
      check(ui.hidden.length === 2 && ui.hidden.every((d) => d === "none"), `the two static header badges are not hidden at 1366: ${ui.hidden}`);
      check(ui.vis.every(Boolean), "#badgeTests and #badgeSpecs must stay visible");
      check(ui.headerH <= 90, `the sticky header is ${ui.headerH}px tall, not a single row`);
      check(ui.kidsTop.every((t) => Math.abs(t - ui.kidsTop[0]) <= 24), `the header children are on different rows: ${ui.kidsTop}`);
      check(ui.labelOk && !ui.chips, `Module Identifier label beside #modName: ${ui.labelOk}, #npmChips present: ${ui.chips}`);
      check(/^Featured: ini@1\.3\.5/.test(ui.first), `the first option is not the featured ini specimen: ${ui.first}`);
      check(ui.scrollW <= ui.vw, `page scrollWidth ${ui.scrollW} > ${ui.vw}`);
      // The static badges are back at 1500 px wide.
      await load({ width: 1500, height: 800 });
      check((await evaluate(`Array.from(document.querySelectorAll(".proof-badge.hdr-static")).every((b) => getComputedStyle(b).display !== "none")`)) === true, "the static badges should show above 1440 px");
      await load(VIEWPORTS[0]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
      await evaluate(`document.getElementById("exportBtn").click(); true`);
      await waitFor(`document.getElementById("bundlePanel").style.display === "block"`, "the bundle panel", 90_000);
      const row = await evaluate(`(() => {
        const vis = (id) => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); return e.checkVisibility() && r.width > 0 && r.height > 0 && r.right <= innerWidth && r.left >= 0; };
        const menu = document.getElementById("moreMenu");
        const secondary = ["copyBundleBtn", "downloadFileBtn", "downloadBundleBtn", "copyBadgeBtn", "copyLinkBtn"];
        const closedHidden = secondary.every((id) => document.getElementById(id).checkVisibility() === false);
        const order = ["copyPrSummaryBtn", "downloadZipBtn", "prPreviewBtn", "copyProofLinkBtn", "moreMenu"].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().left));
        const primary = ["copyPrSummaryBtn", "downloadZipBtn", "prPreviewBtn", "copyProofLinkBtn"].map(vis);
        menu.open = true;
        const openVisible = secondary.map(vis);
        const box = document.querySelector(".more-menu-items").getBoundingClientRect();
        menu.open = false;
        return { closedHidden, primary, openVisible, order, boxFits: box.right <= innerWidth && box.left >= 0, scrollW: document.documentElement.scrollWidth, vw: innerWidth };
      })()`);
      check(row.primary.every(Boolean), `a primary bundle action is not visible: ${row.primary}`);
      check(row.closedHidden, "the secondary actions are visible while the More menu is closed");
      check(row.openVisible.every(Boolean), `the More menu does not show its five actions inside the viewport: ${row.openVisible}`);
      check(row.order.every((v, i, a) => i === 0 || v >= a[i - 1] - 1), `the primary actions are out of order: ${row.order}`);
      check(row.scrollW <= row.vw, `the bundle row overflows: ${row.scrollW}/${row.vw}`);
    });
    await step("V23: the output switcher shows JSDoc .mjs and CJS .cts, verified, and never rewrites #modernOut", async () => {
      const before = await evaluate(`document.getElementById("modernOut").textContent`);
      check((await evaluate(`document.getElementById("targetSwitch").getAttribute("role")`)) === "radiogroup", "the switcher is not a radiogroup");
      await evaluate(`document.querySelector('#targetSwitch [data-target="mjs"]').click(); true`);
      await waitFor(`!document.getElementById("targetOut").hidden && /^\\/\\/ @ts-check/.test(document.getElementById("targetOut").textContent) && /runtime AST identical/.test(document.getElementById("targetNote").textContent)`, "the .mjs target", 60_000);
      const mjs = await evaluate(`({ code: document.getElementById("targetOut").textContent, note: document.getElementById("targetNote").textContent, modernHidden: document.getElementById("modernOut").hidden, modern: document.getElementById("modernOut").textContent, checked: document.querySelector('#targetSwitch [data-target="mjs"]').getAttribute("aria-checked") })`);
      check(/export function stringHash32\(/.test(mjs.code) && /@param \{string\}/.test(mjs.code), `the .mjs target: ${mjs.code.slice(0, 200)}`);
      check(/tsc --strict --checkJs: 0 errors/.test(mjs.note), `the .mjs note: ${mjs.note}`);
      check(mjs.modernHidden && mjs.modern === before && mjs.checked === "true", "#modernOut must only be hidden, with its text untouched");
      await evaluate(`document.querySelector('#targetSwitch [data-target="cts"]').click(); true`);
      await waitFor(`/export = stringHash32;/.test(document.getElementById("targetOut").textContent) && /NodeNext/.test(document.getElementById("targetNote").textContent)`, "the .cts target", 60_000);
      check(/tsc --strict \(NodeNext\): 0 errors/.test(await evaluate(`document.getElementById("targetNote").textContent`)), "the .cts target did not type-check");
      await evaluate(`document.querySelector('#targetSwitch [data-target="ts"]').click(); true`);
      const back = await evaluate(`({ modernHidden: document.getElementById("modernOut").hidden, targetHidden: document.getElementById("targetOut").hidden, modern: document.getElementById("modernOut").textContent })`);
      check(!back.modernHidden && back.targetHidden && back.modern === before, `Strict TS did not restore the default view: ${JSON.stringify({ ...back, modern: back.modern.length })}`);
    });
    await step("V23: the SARIF drawer offers the real lazarus-gate.yml with a copy button, inside the viewport", async () => {
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
      check((await evaluate(`document.querySelector("#sarifTitle small").textContent`)).includes("LAZ001\u2013LAZ013"), "the SARIF subtitle does not say LAZ001\u2013LAZ013");
      await evaluate(`document.getElementById("sarifRun").click(); true`);
      await waitFor(`!document.getElementById("gateBox").hidden && !document.getElementById("gateCopyBtn").disabled`, "the gate workflow box", 60_000);
      await sleep(450); // the drawer slide-in animation (0.22 s) must be over before its box is measured
      await evaluate(`document.querySelector("#gateBox details").open = true; true`);
      const gate = await evaluate(`(() => { const pre = document.getElementById("gateYaml"); const cs = getComputedStyle(pre); const box = document.getElementById("sarifDrawer").getBoundingClientRect(); const ci = document.getElementById("ciLog"), g = document.getElementById("gateBox"); return { text: pre.textContent, maxH: cs.maxHeight, overflow: cs.overflowY, h: Math.round(pre.getBoundingClientRect().height), fits: box.left >= 0 && box.right <= innerWidth + 1 && box.top >= 0 && box.bottom <= innerHeight + 1, after: !!(ci.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING), scrollW: document.documentElement.scrollWidth, vw: innerWidth }; })()`);
      check(/name: Lazarus Gate/.test(gate.text) && /path: app/.test(gate.text) && /path: \.lazarus/.test(gate.text) && /--fail-on high/.test(gate.text) && /if: always\(\)/.test(gate.text) && /checkout_path: app/.test(gate.text) && !/runner\.temp/.test(gate.text), `gate workflow text: ${gate.text.slice(0, 200)}`);
      check(gate.maxH === "240px" && gate.overflow === "auto" && gate.h <= 240, `the gate <pre> is not capped: ${JSON.stringify(gate)}`);
      check(gate.fits && gate.after && gate.scrollW <= gate.vw, `the SARIF drawer does not fit: ${JSON.stringify(gate)}`);
      await evaluate(`document.getElementById("gateCopyBtn").click(); true`);
      await waitFor(`/Gate Workflow Copied|Copy blocked/.test(document.getElementById("gateCopyBtn").textContent)`, "the copy feedback", 5_000);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
    });
    await step("V23: an invalid schema shows an inline message (no native alert), and a paste followed at once by a click uses the new schema", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`(() => { const s = document.getElementById("schemaJson"); s.value = "{bad"; document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`!document.getElementById("schemaMsg").hidden`, "the inline schema message", 5_000);
      const msg = await evaluate(`document.getElementById("schemaMsg").textContent`);
      check(/^Invalid JSON in Input Fuzz Schema: /.test(msg), `inline message: ${msg}`);
      check((await evaluate(`document.getElementById("runBtn").disabled`)) === false, "RESURRECT stayed disabled after the invalid schema");
      await evaluate(`window.__sent = []; const realFetch = window.fetch.bind(window); window.fetch = (u, o) => { if (u === "/api/resurrect") window.__sent.push(JSON.parse(o.body)); return realFetch(u, o); }; true`);
      await evaluate(`(() => { const code = document.getElementById("legacyCode"); code.value = "function triple(n) { return (n * 3) | 0; }"; code.dispatchEvent(new Event("input")); document.getElementById("schemaJson").value = '{"stale":"string"}'; document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "triple")`, "the triple result", 60_000);
      const sent = await evaluate(`window.__sent`);
      check(sent.length === 1 && sent[0].name === "triple", `the request name: ${JSON.stringify(sent.map((s) => s.name))}`);
      check((await evaluate(`document.getElementById("schemaMsg").hidden`)) === true, "the inline message stayed after a valid run");
    });
    await step("V23: the Benchmark Arena Stop button aborts the suite, and closing the drawer aborts it too", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.getElementById("arenaBtn").click(); true`);
      await waitFor(`!document.getElementById("arenaDrawer").hidden`, "the arena drawer", 5_000);
      check((await evaluate(`document.getElementById("arenaStop").hidden`)) === true, "Stop should be hidden before a run");
      await evaluate(`document.getElementById("arenaRun").click(); true`);
      await waitFor(`!document.getElementById("arenaStop").hidden && document.getElementById("arenaRun").disabled`, "Stop to appear", 5_000);
      await evaluate(`document.getElementById("arenaStop").click(); true`);
      await waitFor(`/^Stopped: /.test(document.getElementById("arenaStatus").textContent) && !document.getElementById("arenaRun").disabled && document.getElementById("arenaStop").hidden`, "the suite to stop", 30_000);
      check((await evaluate(`Array.from(document.querySelectorAll("#arenaRows tr")).filter((r) => r.dataset.state === "running").length`)) === 0, "a row is still running after Stop");
      await evaluate(`document.getElementById("arenaRun").click(); true`);
      await waitFor(`!document.getElementById("arenaStop").hidden`, "the second run", 5_000);
      await evaluate(`document.getElementById("arenaClose").click(); true`);
      await waitFor(`/^Stopped: /.test(document.getElementById("arenaStatus").textContent) && !document.getElementById("arenaRun").disabled`, "closing the drawer to stop the suite", 30_000);
    });
    // ---- 5e. V24: ReDoS CVE Exorcist, Rule-Blame X-Ray, live-recording polish ----
    await step("V24: legacyRedosValidator (Preset 18) resurrects with redos-regex-fix, shows ReDoS Exorcised and the latency cliff, tsc --strict: 0 errors", async () => {
      await load(VIEWPORTS[1]);
      const labels = await evaluate(`Array.from(document.querySelectorAll("#presetSelect option")).map((o) => o.textContent).filter((t) => /ReDoS CVE Exorcist/.test(t))`);
      check(labels.length === 1 && /^Preset 18: ReDoS CVE Exorcist/.test(labels[0]), `the selector label: ${JSON.stringify(labels)}`);
      check((await evaluate(`document.getElementById("redosRow").hidden`)) === true, "the ReDoS row is visible before a run");
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "legacyRedosValidator"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "legacyRedosValidator")`, "the legacyRedosValidator result", 120_000);
      await waitFor(`document.getElementById("tscBadge").textContent === "tsc --strict: 0 errors"`, "tsc --strict: 0 errors", 60_000);
      const out = await evaluate(`(() => { const r = window.__e2e.results.find((x) => x.name === "legacyRedosValidator").detail; return { ok: r.success, exact: r.fuzzReport && r.fuzzReport.exact, proof: r.redosProof && { proven: r.redosProof.proven, timedOut: r.redosProof.attack && r.redosProof.attack.legacyTimedOut }, code: document.getElementById("modernOut").textContent, hidden: document.getElementById("redosRow").hidden, chip: document.getElementById("redosChip").textContent, readout: document.getElementById("redosReadout").textContent }; })()`);
      check(out.ok && out.exact === true, `legacyRedosValidator: parity ${out.ok}, exact ${out.exact}`);
      check(out.proof && out.proof.proven === true && out.proof.timedOut === true, `redosProof: ${JSON.stringify(out.proof)}`);
      check(!out.hidden && out.chip === "ReDoS Exorcised", `ReDoS chip: hidden ${out.hidden}, text ${out.chip}`);
      check(/legacy timeout > 400 ms/.test(out.readout) && /resurrected \d+ ms/.test(out.readout) && /identical result/.test(out.readout), `latency readout: ${out.readout}`);
      check(/\/\^\(\[a-z0-9\]\+\)\$\/i/.test(out.code) && !/\)\+\$\/i/.test(out.code), `the resurrected code still has the nested quantifier: ${out.code.slice(0, 400)}`);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `overflow with the ReDoS row: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
    });
    await step("V24: the X-Ray chips are keyboard-operable buttons: select shows the banner and highlights, switching moves it, selecting again clears it", async () => {
      const chips = await evaluate(`Array.from(document.querySelectorAll("#xrayChips button")).map((b) => ({ rule: b.dataset.rule, tag: b.tagName, type: b.type, pressed: b.getAttribute("aria-pressed") }))`);
      check(chips.length >= 2 && chips.every((c) => c.tag === "BUTTON" && c.type === "button" && c.pressed === "false"), `X-Ray chips: ${JSON.stringify(chips)}`);
      check(chips.some((c) => c.rule === "redos-regex-fix"), `no redos-regex-fix chip: ${JSON.stringify(chips)}`);
      const other = chips.find((c) => c.rule !== "redos-regex-fix").rule;
      check((await evaluate(`document.getElementById("xrayBanner").hidden`)) === true, "the X-Ray banner is visible before a selection");
      // Keyboard: focus the chip and press Enter.
      await evaluate(`document.querySelector('#xrayChips button[data-rule="redos-regex-fix"]').focus(); true`);
      check((await evaluate(`document.activeElement && document.activeElement.dataset && document.activeElement.dataset.rule`)) === "redos-regex-fix", "the X-Ray chip cannot take focus");
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await waitFor(`!document.getElementById("xrayBanner").hidden`, "the X-Ray banner after Enter on the chip", 5_000);
      const on = await evaluate(`(() => { const b = document.getElementById("xrayBanner"); const diff = document.getElementById("legacyDiff"); return { text: b.textContent, inCard: document.getElementById("legacyDiffBlock").contains(b), before: !!(b.compareDocumentPosition(diff) & Node.DOCUMENT_POSITION_FOLLOWING), pressed: document.querySelector('#xrayChips button[data-rule="redos-regex-fix"]').getAttribute("aria-pressed"), marked: diff.querySelectorAll(".xray-applied").length, open: !document.getElementById("legacyDiffBlock").hidden }; })()`);
      check(on.inCard && on.before && on.open, `the banner is not inside the diff card above the diff: ${JSON.stringify(on)}`);
      check(/redos-regex-fix/.test(on.text) && /LAZ013/.test(on.text) && /backtrack/i.test(on.text), `banner text: ${on.text}`);
      check(on.pressed === "true" && on.marked > 0, `pressed ${on.pressed}, highlighted rows ${on.marked}`);
      await evaluate(`document.querySelector('#xrayChips button[data-rule="${other}"]').click(); true`);
      const moved = await evaluate(`({ text: document.getElementById("xrayBanner").textContent, first: document.querySelector('#xrayChips button[data-rule="redos-regex-fix"]').getAttribute("aria-pressed"), second: document.querySelector('#xrayChips button[data-rule="${other}"]').getAttribute("aria-pressed") })`);
      check(moved.text.includes(other) && !moved.text.includes("redos-regex-fix") && moved.first === "false" && moved.second === "true", `the banner did not move: ${JSON.stringify(moved)}`);
      await evaluate(`document.querySelector('#xrayChips button[data-rule="${other}"]').click(); true`);
      const off = await evaluate(`({ hidden: document.getElementById("xrayBanner").hidden, text: document.getElementById("xrayBanner").textContent, marked: document.querySelectorAll("#legacyDiff .xray-applied, #legacyDiff .xray-rolled-back").length, pressed: Array.from(document.querySelectorAll("#xrayChips button")).map((b) => b.getAttribute("aria-pressed")) })`);
      check(off.hidden && off.text === "" && off.marked === 0 && off.pressed.every((x) => x === "false"), `the X-Ray did not clear: ${JSON.stringify(off)}`);
    });
    await step("V24: the MUTANTS KILLED hero pill is a runnable button that starts the mutation audit with one click (or Enter)", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
      await waitFor(`!document.getElementById("proofStrip").hidden && document.getElementById("pillMutants").dataset.runnable === "true"`, "the runnable Mutants Killed pill", 30_000);
      const before = await evaluate(`(() => { const p = document.getElementById("pillMutants"); return { tag: p.tagName, text: p.lastElementChild.textContent, tabIndex: p.tabIndex, title: p.title, autopsyHidden: document.getElementById("mutAutopsy").hidden, borderStyle: getComputedStyle(p).borderStyle }; })()`);
      check(before.tag === "BUTTON" && before.text === "run the audit" && before.tabIndex >= 0 && /mutation audit/.test(before.title) && before.autopsyHidden, `the pill before the click: ${JSON.stringify(before)}`);
      check(before.borderStyle === "dashed", `the runnable pill has no visible affordance: ${before.borderStyle}`);
      await evaluate(`window.__mutClicks = 0; document.getElementById("mutBtn").addEventListener("click", () => { window.__mutClicks++; }); document.getElementById("pillMutants").focus(); true`);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await waitFor(`/\\d+\\/\\d+ killed/.test(document.getElementById("pillMutants").lastElementChild.textContent)`, "the Mutants Killed pill to report the audit", 90_000);
      const after = await evaluate(`({ clicks: window.__mutClicks, tone: document.getElementById("pillMutants").dataset.tone, runnable: document.getElementById("pillMutants").dataset.runnable, score: document.getElementById("mutScore").textContent, autopsyHidden: document.getElementById("mutAutopsy").hidden, tones: ["pillParity", "pillMutants", "pillEd"].map((id) => document.getElementById(id).dataset.tone) })`);
      check(after.clicks === 1, `#mutBtn was clicked ${after.clicks} times`);
      check(after.tone === "ok" && after.runnable === "false" && /\d+\s*\/\s*\d+/.test(after.score) && after.autopsyHidden, `the pill after the audit: ${JSON.stringify(after)}`);
      check(after.tones.every((t) => t === "ok"), `the hero pills are not green: ${JSON.stringify(after.tones)}`);
      // Once the audit has run, the pill keeps its V18 behavior: it opens the Mutant Autopsy.
      await evaluate(`document.getElementById("pillMutants").click(); true`);
      await waitFor(`!document.getElementById("mutAutopsy").hidden`, "the Mutant Autopsy via the pill", 10_000);
      check((await evaluate(`window.__mutClicks`)) === 1, "a second click started a second audit");
    });
    await step("V24: the Benchmark Arena shows a live `running… 0.0s` timer and the `k / 6` bar, and clears both on Stop and on close", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.getElementById("arenaBtn").click(); true`);
      await waitFor(`!document.getElementById("arenaDrawer").hidden`, "the arena drawer", 5_000);
      check((await evaluate(`document.getElementById("arenaProgress").hidden`)) === true, "the progress bar is visible before a run");
      await evaluate(`document.getElementById("arenaRun").click(); true`);
      await waitFor(`!!document.querySelector("#arenaRows .arena-badge.live")`, "the live running timer", 15_000);
      const liveRow = await evaluate(`(() => { const r = document.querySelector("#arenaRows tr[data-state=running]"); return r ? r.rowIndex : -1; })()`);
      const live = await evaluate(`(() => { const b = document.querySelector("#arenaRows .arena-badge.live"); const bar = document.getElementById("arenaProgress"); return { text: b.textContent, row: b.closest("tr").dataset.state, barHidden: bar.hidden, count: document.getElementById("arenaProgressText").textContent, now: bar.getAttribute("aria-valuenow"), role: bar.getAttribute("role"), width: document.getElementById("arenaProgressFill").style.width, animation: getComputedStyle(b).animationName }; })()`);
      check(/^running\u2026 \d+\.\ds$/.test(live.text) && live.row === "running", `the running pill: ${JSON.stringify(live)}`);
      check(!live.barHidden && live.count === "1 / 6" && live.now === "1" && live.role === "progressbar" && /^\d+%$/.test(live.width), `the progress bar: ${JSON.stringify(live)}`);
      check(live.animation === "lzArenaPulse", `the pill is not animated: ${live.animation}`);
      // The timer is a real clock: it advances while the row still runs.
      await sleep(1300);
      const later = await evaluate(`(() => { const b = document.querySelector("#arenaRows .arena-badge.live"); return b ? b.textContent : null; })()`);
      const sameRow = await evaluate(`(() => { const r = document.querySelector("#arenaRows tr[data-state=running]"); return r ? r.rowIndex : -1; })()`);
      if (later !== null && sameRow === liveRow) check(later !== live.text && parseFloat(later.replace(/[^0-9.]/g, "")) > parseFloat(live.text.replace(/[^0-9.]/g, "")), `the timer did not advance: ${live.text} -> ${later}`);
      await evaluate(`document.getElementById("arenaStop").click(); true`);
      await waitFor(`/^Stopped: /.test(document.getElementById("arenaStatus").textContent) && !document.getElementById("arenaRun").disabled`, "the suite to stop", 30_000);
      const stopped = await evaluate(`({ barHidden: document.getElementById("arenaProgress").hidden, live: document.querySelectorAll("#arenaRows .arena-badge.live").length, running: document.querySelectorAll('#arenaRows tr[data-state="running"]').length, now: document.getElementById("arenaProgress").getAttribute("aria-valuenow") })`);
      check(stopped.barHidden && stopped.live === 0 && stopped.running === 0 && stopped.now === "0", `Stop did not clear the indicators: ${JSON.stringify(stopped)}`);
      await evaluate(`document.getElementById("arenaRun").click(); true`);
      await waitFor(`!document.getElementById("arenaProgress").hidden`, "the bar on the second run", 15_000);
      await evaluate(`document.getElementById("arenaClose").click(); true`);
      await waitFor(`document.getElementById("arenaDrawer").hidden`, "the arena drawer to close", 5_000);
      await waitFor(`document.getElementById("arenaProgress").hidden && document.querySelectorAll("#arenaRows .arena-badge.live").length === 0`, "closing the drawer to clear the indicators", 30_000);
    });
    await step("V24: the SARIF drawer has Copy lazarus-gate.yml beside Download .sarif, at the top, inside the viewport, and it copies the workflow", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
      await sleep(450);
      const pre = await evaluate(`(() => { const q = document.getElementById("gateCopyQuick"), d = document.getElementById("sarifDownload"); const r = q.getBoundingClientRect(), box = document.getElementById("sarifDrawer").getBoundingClientRect(); return { next: d.nextElementSibling === q, disabled: q.disabled, text: q.textContent, top: r.top, bottom: r.bottom, right: r.right, vh: innerHeight, boxRight: box.right, vw: innerWidth, sameRow: Math.abs(r.top - d.getBoundingClientRect().top) < 40 }; })()`);
      check(pre.next && pre.disabled && pre.text === "Copy lazarus-gate.yml" && pre.sameRow, `the quick button before the audit: ${JSON.stringify(pre)}`);
      check(pre.top >= 0 && pre.bottom <= pre.vh && pre.right <= pre.vw && pre.bottom < pre.vh / 2, `the quick button is not at the top of the drawer: ${JSON.stringify(pre)}`);
      await evaluate(`document.getElementById("sarifRun").click(); true`);
      await waitFor(`!document.getElementById("gateBox").hidden && !document.getElementById("gateCopyBtn").disabled && !document.getElementById("gateCopyQuick").disabled`, "the gate workflow and the quick button", 60_000);
      await evaluate(`document.getElementById("gateCopyQuick").click(); true`);
      await waitFor(`/^Copied lazarus-gate\\.yml$|^Copy blocked by the browser$/.test(document.getElementById("gateCopyQuick").textContent)`, "the quick copy feedback", 5_000);
      const post = await evaluate(`({ text: document.getElementById("gateCopyQuick").textContent, yaml: document.getElementById("gateYaml").textContent, still: !!document.getElementById("ciLog") && !!document.getElementById("gateCopyBtn"), subtitle: document.querySelector("#sarifTitle small").textContent })`);
      check(/name: Lazarus Gate/.test(post.yaml) && /--fail-on high/.test(post.yaml) && post.still, `the gate workflow: ${post.yaml.slice(0, 120)}`);
      check(post.subtitle.includes("LAZ001\u2013LAZ013"), `the SARIF subtitle: ${post.subtitle}`);
      await waitFor(`document.getElementById("gateCopyQuick").textContent === "Copy lazarus-gate.yml"`, "the quick button to reset its label", 5_000);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `the SARIF drawer overflows: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
    });
    await step("V24: Tab 2 titles Wave 3 `Entrypoints` for an acyclic graph (legacy-invoice-engine)", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.querySelector('[data-studio-tab="graph"]').click(); true`);
      await waitFor(`!document.getElementById("pane-graph").hidden`, "Tab 2", 5_000);
      await evaluate(`(() => { const s = document.getElementById("graphPreset"); s.value = "invoice"; s.dispatchEvent(new Event("change")); return true; })()`);
      await sleep(200);
      await evaluate(`document.getElementById("graphRunBtn").click(); true`);
      await waitFor(`!document.getElementById("waveStrip").hidden`, "the Migration Wave Plan strip", 90_000);
      const titles = await evaluate(`Array.from(document.querySelectorAll("#waveStrip .wave-card h4")).map((h) => h.textContent)`);
      check(titles.length === 3 && /Pure Leaves/.test(titles[0]) && /Mid-Tier/.test(titles[1]) && /Entrypoints/.test(titles[2]) && !/Circular/.test(titles[2]), `wave titles: ${JSON.stringify(titles)}`);
    });
    // ---- 5f. V25: visual design and polish at 1920x1080 ----
    await step("V25: brand crest, 4-agent pipeline graphic and its keyboard-accessible stage tooltips", async () => {
      await load(VIEWPORTS[1]);
      const g = await evaluate(`(() => { const r = (id) => { const e = document.getElementById(id); const b = e && e.getBoundingClientRect(); return e ? { w: Math.round(b.width), h: Math.round(b.height) } : null; }; return { crest: r("v25Crest"), brand: !!document.querySelector(".brand #v25Crest"), pipe: r("v25Pipeline"), nodes: document.querySelectorAll("#v25Pipeline .v25-node").length, flows: document.querySelectorAll("#v25Pipeline .v25-flow").length, states: Array.from(document.querySelectorAll("#v25Pipeline .v25-node")).map((n) => n.getAttribute("data-state")), above: document.getElementById("v25Pipeline").getBoundingClientRect().bottom <= document.querySelector(".crew-bar").getBoundingClientRect().top + 1, tabs: document.querySelectorAll("[data-studio-tab]").length }; })()`);
      check(g.crest && g.crest.w >= 24 && g.crest.h >= 24 && g.brand, `the brand crest: ${JSON.stringify(g)}`);
      check(g.nodes === 4 && g.flows === 3 && g.states.every((s) => s === "idle") && g.above && g.pipe.w >= 300, `the pipeline graphic: ${JSON.stringify(g)}`);
      check(g.tabs === 3, "V25 must not add a tab");
      await evaluate(`document.getElementById("v25Node-necromancer").dispatchEvent(new MouseEvent("click", { bubbles: true })); true`);
      let tip = await evaluate(`({ hidden: document.getElementById("v25PipeTip").hidden, text: document.getElementById("v25PipeTip").textContent })`);
      check(!tip.hidden && /^Necromancer \u00b7 idle\./.test(tip.text), `the stage tooltip: ${JSON.stringify(tip)}`);
      await evaluate(`document.getElementById("v25Node-necromancer").focus(); true`);
      await key("Enter", "Enter", 13);
      tip = await evaluate(`({ hidden: document.getElementById("v25PipeTip").hidden })`);
      check(tip.hidden, "Enter on a focused stage did not close its tooltip");
      const rail = await evaluate(`(() => { window.LazarusV25.tourRail(2); const s = Array.from(document.querySelectorAll("#v25TourRail .v25-rail-node")).map((n) => n.getAttribute("data-state")).join(); window.LazarusV25.tourRail(0); return s; })()`);
      check(rail === "completed,active,upcoming,upcoming,upcoming", `the tour rail at step 2: ${rail}`);
    });
    await step("V25: Benchmark Arena table keeps fixed columns, and the Specimen column is at least 120 px at 1920x1080", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`document.getElementById("arenaBtn").click(); true`);
      await waitFor(`!document.getElementById("arenaDrawer").hidden`, "the Arena drawer", 5_000);
      await sleep(450);
      const t = await evaluate(`(() => { const tb = document.getElementById("arenaTable"), ths = Array.from(tb.querySelectorAll("thead th")), tw = tb.getBoundingClientRect().width; return { layout: getComputedStyle(tb).tableLayout, width: Math.round(tw), cols: ths.map((h) => h.textContent), px: ths.map((h) => Math.round(h.getBoundingClientRect().width)), pct: ths.map((h) => Math.round(h.getBoundingClientRect().width / tw * 100)), wrap: getComputedStyle(tb.querySelector("td, th")).overflowWrap, brk: getComputedStyle(tb.querySelector("th")).wordBreak, over: tb.scrollWidth > tb.clientWidth + 1 }; })()`);
      check(t.layout === "fixed", `Arena table-layout: ${t.layout}`);
      check(t.cols.join("|") === "Specimen|Parity|Branches|Security / Purity|tsc --strict|Ed25519", `Arena columns: ${t.cols.join("|")}`);
      check(t.px[0] >= 120, `the Specimen column is ${t.px[0]} px (< 120)`);
      check(t.pct.join() === "27,16,10,26,11,10", `Arena column shares: ${t.pct.join()} of ${t.width}px`);
      check(t.wrap === "anywhere" && t.brk === "normal" && !t.over, `Arena cell wrapping: ${JSON.stringify(t)}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("arenaDrawer").hidden`, "the Arena drawer to close", 5_000);
    });
    await step("V25: SARIF radial Legacy Debt Gauge and the 4-card Security Shield Matrix, and the target-switcher badges", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
      await evaluate(`(() => { const s = document.getElementById("sarifSource"); s.value = "example:legacy-text-pipeline"; s.dispatchEvent(new Event("change")); document.getElementById("sarifRun").click(); return true; })()`);
      await waitFor(`!document.getElementById("debtCard").hidden && document.getElementById("sarifRun").getAttribute("aria-busy") === null && /^\\d+$/.test(document.getElementById("v25GaugeScore").textContent)`, "the radial gauge", 30_000);
      await sleep(1200);
      const d = await evaluate(`(() => { const arc = document.getElementById("v25GaugeArc"), g = document.getElementById("v25Gauge"), b = g.getBoundingClientRect(), box = document.getElementById("sarifDrawer").getBoundingClientRect(); return { score: Number(document.getElementById("v25GaugeScore").textContent), grade: document.getElementById("v25GaugeGrade").textContent, dash: getComputedStyle(arc).strokeDasharray, tone: g.getAttribute("data-tone"), w: Math.round(b.width), inside: b.left >= box.left && b.right <= box.right, text: document.getElementById("debtScoreVal").textContent, shields: Array.from(document.querySelectorAll("#v25Shields .v25-shield")).map((s) => ({ tone: s.getAttribute("data-tone"), title: s.querySelector("b").textContent, count: s.querySelector("span").textContent, svg: !!s.querySelector("svg") })) }; })()`);
      check(d.score >= 0 && d.score <= 100 && /^Grade [A-F]$/.test(d.grade) && d.text === d.score + "/100", `the gauge: ${JSON.stringify(d)}`);
      const drawn = Number.parseFloat(d.dash);
      check(Math.abs(drawn - d.score * 0.75) < 0.6 && d.w >= 100 && d.inside && ["good", "warn", "bad"].includes(d.tone), `the gauge arc: ${JSON.stringify(d)}`);
      check(d.shields.length === 4 && d.shields.map((s) => s.title).join("|") === "Memory & Buffer|Prototype & Leaks|ReDoS & Eval|Bitwise & Types" && d.shields.every((s) => s.svg && ["clear", "warn", "bad"].includes(s.tone) && /^(clear|\d+ findings?)$/.test(s.count)), `the shield matrix: ${JSON.stringify(d.shields)}`);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `the SARIF drawer overflows: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
      const sw = await evaluate(`(() => Array.from(document.querySelectorAll("#targetSwitch button")).map((b) => ({ label: b.textContent, before: getComputedStyle(b, "::before").content, after: getComputedStyle(b, "::after").content })))()`);
      check(sw.map((b) => b.label).join("|") === "Strict TS|JSDoc .mjs|CJS .cts|Visual Diff" && sw.map((b) => b.before).join() === '"TS","MJS","CTS","DIFF"', `the target badges: ${JSON.stringify(sw)}`);
      check(sw[0].after === '"ACTIVE"' && sw[1].after === "none" && sw[2].after === "none" && sw[3].after === "none", `the active target pill: ${JSON.stringify(sw)}`);
    });
    await step("V25: layout holds at 1366x768 with the crest, the pipeline and the Arena table", async () => {
      await load(VIEWPORTS[0]);
      const l = await evaluate(LAYOUT);
      check(l.scrollWidth <= l.vw && l.offenders.length === 0, `1366x768 overflow: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
      await evaluate(`document.getElementById("arenaBtn").click(); true`);
      await waitFor(`!document.getElementById("arenaDrawer").hidden`, "the Arena drawer", 5_000);
      await sleep(450);
      const px = await evaluate(`Math.round(document.querySelector("#arenaTable thead th").getBoundingClientRect().width)`);
      check(px >= 120, `the Specimen column is ${px} px at 1366x768`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("arenaDrawer").hidden`, "the Arena drawer to close", 5_000);
    });
﻿    // ---- 5g. V26: design craft and visual fixes ----
    await step("V26: the Frankenstein SARIF audit flips Bitwise & Types and Prototype & Leaks out of CLEAR, with the quick copy button inline beside Download .sarif", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "legacyFrankensteinEngine"; s.dispatchEvent(new Event("change")); return true; })()`);
      await evaluate(`document.getElementById("sarifBtn").click(); true`);
      await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
      await evaluate(`(() => { const s = document.getElementById("sarifSource"); s.value = "code"; s.dispatchEvent(new Event("change")); document.getElementById("sarifRun").click(); return true; })()`);
      await waitFor(`!document.getElementById("debtCard").hidden && document.getElementById("sarifRun").getAttribute("aria-busy") === null && /^\\d+$/.test(document.getElementById("v25GaugeScore").textContent) && !document.getElementById("gateBox").hidden`, "the Frankenstein audit", 60_000);
      await sleep(450);
      const d = await evaluate(`(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const card = (k) => { const c = document.getElementById("v25Shield-" + k), n = document.getElementById("v25ShieldCount-" + k); return { tone: c.getAttribute("data-tone"), text: n.textContent, color: getComputedStyle(n).color, border: getComputedStyle(c).borderTopColor }; }; const dl = r("sarifDownload"), q = r("gateCopyQuick"), g = r("gateCopyBtn"), box = r("sarifDrawer"); return { memory: card("memory"), proto: card("proto"), redos: card("redos"), bitwise: card("bitwise"), sameRow: Math.abs(dl.top - q.top) < 4 && q.left >= dl.right - 1 && q.right <= box.right, gap: Math.round(q.left - dl.right), gateW: Math.round(g.width), quickW: Math.round(q.width), boxW: Math.round(box.width), summary: document.getElementById("sarifSummary").textContent }; })()`);
      check(/^[1-9]\d* findings?$/.test(d.bitwise.text) && /^[1-9]\d* findings?$/.test(d.proto.text), `Bitwise & Types / Prototype & Leaks stayed CLEAR on the Frankenstein audit: ${JSON.stringify(d)}`);
      check(["warn", "bad"].includes(d.bitwise.tone) && ["warn", "bad"].includes(d.proto.tone) && d.bitwise.color !== d.memory.color, `the finding cards are not alert-styled: ${JSON.stringify(d)}`);
      check(d.memory.text === "clear" && d.memory.tone === "clear" && d.redos.text === "clear" && d.redos.tone === "clear", `Memory & Buffer / ReDoS & Eval must stay clear: ${JSON.stringify(d)}`);
      const total = Number((/: (\d+) findings? /.exec(d.summary) || [])[1]);
      const cardTotal = Number(/^(\d+)/.exec(d.bitwise.text)[1]) + Number(/^(\d+)/.exec(d.proto.text)[1]);
      check(total >= cardTotal && cardTotal >= 2, `the shield counts (${cardTotal}) do not fit the audit summary (${d.summary})`);
      check(d.sameRow && d.gap >= 0 && d.gap <= 24, `Copy lazarus-gate.yml is not inline right beside Download .sarif: ${JSON.stringify(d)}`);
      check(d.gateW < d.boxW / 2 && d.quickW < d.boxW / 2, `a copy-workflow button is full width: ${JSON.stringify(d)}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
    });
    await step("V26: the Benchmark Arena shows one running pill per active row (Parity only, dashes elsewhere) and Specimen names stay on one line", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.getElementById("arenaBtn").click(); true`);
      await waitFor(`!document.getElementById("arenaDrawer").hidden`, "the arena drawer", 5_000);
      await sleep(450);
      await evaluate(`document.getElementById("arenaRun").click(); true`);
      await waitFor(`!!document.querySelector("#arenaRows .arena-badge.live")`, "the live running timer", 15_000);
      const s = await evaluate(`(() => { const tr = document.querySelector('#arenaRows tr[data-state="running"]'); const cells = Array.from(tr.children).slice(1); const b = cells[0].firstElementChild; const cs = getComputedStyle(b); const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.35; const td = tr.querySelector("td.spec"); const rg = document.createRange(); rg.selectNodeContents(td.firstChild); return { rows: document.querySelectorAll('#arenaRows tr[data-state="running"]').length, live: document.querySelectorAll("#arenaRows .arena-badge.live").length, runningPills: Array.from(document.querySelectorAll("#arenaRows .arena-badge")).filter((x) => /^running/.test(x.textContent)).length, parity: b.textContent, others: cells.slice(1).map((c) => c.textContent), otherPills: cells.slice(1).filter((c) => c.querySelector(".arena-badge")).length, dash: getComputedStyle(cells[1].firstElementChild).color, body: getComputedStyle(document.body).color, ws: cs.whiteSpace, oneLine: b.getBoundingClientRect().height <= lh + 8, specLines: rg.getClientRects().length, specFont: getComputedStyle(td).fontSize, name: td.firstChild.textContent }; })()`);
      check(s.rows === 1 && s.live === 1 && s.runningPills === 1, `expected exactly one running pill: ${JSON.stringify(s)}`);
      check(/^running\u2026 \d+\.\ds$/.test(s.parity) && s.ws === "nowrap" && s.oneLine, `the running pill: ${JSON.stringify(s)}`);
      check(s.others.join() === "\u2014,\u2014,\u2014,\u2014" && s.otherPills === 0 && s.dash !== s.body, `the other columns are not a muted dash: ${JSON.stringify(s)}`);
      check(s.specLines === 1 && s.specFont === "12px" && s.name === "legacyFrankensteinEngine", `the Specimen name wraps or has the wrong size: ${JSON.stringify(s)}`);
      const w = await evaluate(`(() => { const tb = document.getElementById("arenaTable"), tw = tb.getBoundingClientRect().width; return Array.from(tb.querySelectorAll("thead th")).map((h) => Math.round(h.getBoundingClientRect().width / tw * 100)).join(); })()`);
      check(w === "27,16,10,26,11,10", `Arena column shares: ${w}`);
      await evaluate(`document.getElementById("arenaStop").click(); true`);
      await waitFor(`/^Stopped: /.test(document.getElementById("arenaStatus").textContent) && !document.getElementById("arenaRun").disabled`, "the suite to stop", 30_000);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("arenaDrawer").hidden`, "the Arena drawer to close", 5_000);
    });
    for (const vp of VIEWPORTS) {
      await step(`V26: #specBox stays compact and the Multi-Target Switcher is above the fold at ${vp.width}x${vp.height}`, async () => {
        await load(vp);
        await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
        await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
        await waitFor(`document.getElementById("targetSwitch").getBoundingClientRect().height > 0 && document.getElementById("specOut").textContent.length > 60`, "the spec text", 15_000);
        await evaluate(`window.scrollTo(0, 0); true`);
        const a = await evaluate(`(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const sw = r("targetSwitch"), box = r("specBox"), out = r("modernOut"), cards = Array.from(document.querySelectorAll(".crew-bar .agent-card")).map((c) => Math.round(c.getBoundingClientRect().top)), pipe = r("v25Pipeline"), crew = document.querySelector(".crew-bar").getBoundingClientRect(); return { vh: innerHeight, boxH: Math.round(box.height), boxMax: getComputedStyle(document.getElementById("specBox")).maxHeight, overflowY: getComputedStyle(document.getElementById("specBox")).overflowY, scrolls: document.getElementById("specBox").scrollHeight >= document.getElementById("specBox").clientHeight, switchBottom: Math.round(sw.bottom), switchVisible: sw.top >= 0 && sw.bottom <= innerHeight, codeTop: Math.round(out.top), labels: Array.from(document.querySelectorAll("#targetSwitch button")).map((b) => b.textContent).join("|"), rowTops: cards.join(), crewH: Math.round(crew.height), gap: Math.round(crew.top - pipe.bottom), toggle: document.getElementById("specToggle").textContent }; })()`);
        check(a.boxH <= 137 && a.boxMax === "135px" && a.overflowY === "auto", `#specBox is not compact: ${JSON.stringify(a)}`);
        check(a.switchVisible && a.labels === "Strict TS|JSDoc .mjs|CJS .cts|Visual Diff" && a.codeTop < a.vh, `the Multi-Target Switcher is below the fold: ${JSON.stringify(a)}`);
        check(new Set(a.rowTops.split(",")).size === 1 && a.crewH <= 56, `the crew cards are not one compact row: ${JSON.stringify(a)}`);
        await evaluate(`document.getElementById("specToggle").click(); true`);
        const hidden = await evaluate(`({ text: document.getElementById("specToggle").textContent, expanded: document.querySelectorAll("#specToggle[aria-expanded]").length, shown: document.getElementById("specBox").getBoundingClientRect().height > 0 })`);
        check(hidden.text === "Show Spec" && hidden.expanded === 0 && !hidden.shown, `Hide Spec did not collapse the box: ${JSON.stringify(hidden)}`);
        await evaluate(`document.getElementById("specToggle").click(); true`);
        const shown = await evaluate(`({ text: document.getElementById("specToggle").textContent, h: Math.round(document.getElementById("specBox").getBoundingClientRect().height) })`);
        check(shown.text === "Hide Spec" && shown.h > 0 && shown.h <= 137, `Show Spec did not restore the box: ${JSON.stringify(shown)}`);
        const cov = await evaluate(`(() => { const chip = document.getElementById("covChipRow"); const row = document.querySelector(".deck-wide"); const strip = document.getElementById("proofStrip"); return { chipHidden: chip.hidden, wraps: getComputedStyle(row).flexWrap, display: getComputedStyle(row).display }; })()`);
        check(cov.wraps === "wrap" && cov.display === "flex", `the Verification Deck row does not flex-wrap: ${JSON.stringify(cov)}`);
      });
    }
    await step("V26: the Flagship Tour dock is pinned bottom-right (right 20, bottom 18, max 440) and Tab 3 stays byte-identical", async () => {
      await load(VIEWPORTS[1]);
      const t = await evaluate(`(() => { const hud = document.getElementById("tourHud"); const cs = getComputedStyle(hud); return { right: cs.right, bottom: cs.bottom, left: cs.left, transform: cs.transform, maxWidth: cs.maxWidth, width: cs.width, position: cs.position }; })()`);
      check(t.position === "fixed" && t.right === "20px" && t.bottom === "18px" && t.transform === "none" && t.maxWidth === "440px" && Number.parseFloat(t.width) <= 440, `the tour dock: ${JSON.stringify(t)}`);
      const locks = await evaluate(`(async () => { const t = (await (await fetch("/")).text()).replace(/\\r\\n/g, "\\n"); const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, "0")).join(""); const c = t.indexOf("/* ---- Red-Team Lab"); const a = t.indexOf('<div class="studio-pane" id="pane-redteam"'); const scripts = Array.from(t.matchAll(/<script>([\\s\\S]*?)<\\/script>/g)).map((m) => m[1]); const tab3 = scripts.find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")); return { css: await sha(t.slice(c, t.indexOf("\\n/* ----", c + 5))), markup: await sha(t.slice(a, t.indexOf('<div class="dna-scrim"', a))), script: await sha(tab3), tabs: (t.match(/role="tab"/g) || []).length, lz20Fetch: t.slice(t.indexOf("/* lz-v20:start */"), t.indexOf("/* lz-v20:end */")).includes("fetch(") }; })()`);
      check(locks.css === "e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f", `the Tab 3 CSS lock changed: ${locks.css}`);
      check(locks.markup === "31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1", `the Tab 3 markup lock changed: ${locks.markup}`);
      check(locks.script === "3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633", `the Tab 3 script lock changed: ${locks.script}`);
      check(locks.tabs === 3 && locks.lz20Fetch === false, `tabs ${locks.tabs}, lz-v20 fetch( ${locks.lz20Fetch}`);
    });
    // ---- 5h. V27: flagship visual craft ----
    await step("V27: highlighted #modernOut keeps textContent byte-identical to the resurrected code, and the Delta Strip appears", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
      await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success) && !!document.querySelector("#modernOut .tok-keyword")`, "the highlighted code", 90_000);
      const h = await evaluate(`(() => { const m = document.getElementById("modernOut"); const kinds = ["keyword", "type", "string", "number", "comment", "fn", "punct"].filter((k) => m.querySelector(".tok-" + k)); const st = document.getElementById("resurrectionDeltaStrip"); return { same: m.textContent === window.lastResurrectedCode, kinds: kinds.join(), len: m.textContent.length, strip: st.hidden ? "" : st.textContent, items: st.querySelectorAll(".it svg").length, oneLine: st.scrollWidth <= st.clientWidth + 1 && st.getBoundingClientRect().right <= innerWidth, color: getComputedStyle(m.querySelector(".tok-keyword")).color }; })()`);
      check(h.same && h.len > 40, `#modernOut.textContent differs from the raw modernCode: ${JSON.stringify(h)}`);
      check(h.kinds.includes("keyword") && h.kinds.includes("punct") && h.color !== "rgb(226, 232, 240)", `tokens are not colored: ${JSON.stringify(h)}`);
      check(/ES5 CJS \u2192 Strict TS/.test(h.strip) && /\d+ any/.test(h.strip) && /Ed25519/.test(h.strip) && h.items === 5 && h.oneLine, `the Delta Strip: ${JSON.stringify(h)}`);
    });
    await step("V27: the Kiro DNA drawer shows the #kiroDnaArchSvg blueprint with its flow, hover tooltip and live spec count", async () => {
      await load(VIEWPORTS[0]);
      await evaluate(`document.getElementById("dnaBtn").click(); true`);
      await waitFor(`!document.getElementById("dnaDrawer").hidden && document.getElementById("kiroDnaArchSvg").getBoundingClientRect().height > 100`, "the blueprint", 5_000);
      await sleep(450);
      const b = await evaluate(`(() => { const s = document.getElementById("kiroDnaArchSvg"); const n = s.querySelector(".v27-node.agent"); n.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); const tip = document.getElementById("kiroDnaArchTip"); return { text: s.textContent, nodes: s.querySelectorAll(".v27-node").length, flows: s.querySelectorAll(".v27-flow").length, w: Math.round(s.getBoundingClientRect().width), dash: getComputedStyle(s.querySelector(".v27-flow")).animationName, tip: tip.getAttribute("visibility"), specs: document.getElementById("v27ArchSpecs").textContent, badge: document.getElementById("badgeSpecs").textContent, sw: document.documentElement.scrollWidth, vw: window.innerWidth }; })()`);
      check(["Legacy Input", "Archaeologist", "Architect", "Necromancer", "Exorcist", "lazarus-sandbox MCP", "4 Agent Hooks", "Strict TS / MJS / CTS", "Ed25519", "SARIF 2.1.0", "Kiro Power", "lazarus-kiro-crew"].every((t) => b.text.includes(t)), `blueprint text: ${b.text}`);
      check(b.nodes === 13 && b.flows >= 15 && b.w > 400 && b.dash === "v27Dash" && b.tip === "visible", `blueprint structure: ${JSON.stringify(b)}`);
      check(b.badge.startsWith(b.specs + " "), `the blueprint spec count ${b.specs} does not match the badge ${b.badge}`);
      check(b.sw <= b.vw, `the DNA drawer overflows: ${b.sw}/${b.vw}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("dnaDrawer").hidden`, "the DNA drawer to close", 5_000);
    });
    for (const vp of VIEWPORTS) {
      await step(`V27: the SARIF gauge and all four Shield cards are visible together at ${vp.width}x${vp.height}`, async () => {
        await load(vp);
        await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "legacyFrankensteinEngine"; s.dispatchEvent(new Event("change")); return true; })()`);
        await evaluate(`document.getElementById("sarifBtn").click(); true`);
        await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 5_000);
        await evaluate(`(() => { const s = document.getElementById("sarifSource"); s.value = "code"; s.dispatchEvent(new Event("change")); document.getElementById("sarifRun").click(); return true; })()`);
        await waitFor(`!document.getElementById("debtCard").hidden && document.getElementById("sarifRun").getAttribute("aria-busy") === null && /^\\d+$/.test(document.getElementById("v25GaugeScore").textContent)`, "the audit", 30_000);
        await sleep(450);
        const d = await evaluate(`(() => { const r = (el) => el.getBoundingClientRect(); const g = r(document.getElementById("v25Gauge")); const cards = ["memory", "proto", "redos", "bitwise"].map((k) => { const el = document.getElementById("v25Shield-" + k); const b = r(el); return { k, top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), clipped: el.scrollWidth > el.clientWidth + 1 }; }); const drawer = r(document.getElementById("sarifDrawer")); return { gauge: Math.round(g.width), gTop: Math.round(g.top), vh: window.innerHeight, drawerRight: Math.round(drawer.right), cards, sw: document.documentElement.scrollWidth, vw: window.innerWidth }; })()`);
        check(d.gauge >= 100 && d.gauge <= 116, `the gauge is ${d.gauge}px, expected about 108: ${JSON.stringify(d)}`);
        check(d.cards.every((c) => c.top >= 0 && c.bottom <= d.vh && c.right <= d.drawerRight && !c.clipped && c.left > d.gauge), `a shield card is clipped or below the fold: ${JSON.stringify(d)}`);
        check(new Set(d.cards.map((c) => c.top)).size === 2 && d.cards.every((c) => c.left > 0) && Math.abs(d.cards[0].top - d.gTop) < 140, `the shields are not a 2x2 beside the gauge: ${JSON.stringify(d)}`);
        check(d.sw <= d.vw, `the SARIF drawer overflows the page: ${d.sw}/${d.vw}`);
        await key("Escape", "Escape", 27);
        await waitFor(`document.getElementById("sarifDrawer").hidden`, "the SARIF drawer to close", 5_000);
      });
    }
    await step("V27: Tab 2 draws the dot-grid pattern, status dots, glow halos and the bottom legend", async () => {
      await load(VIEWPORTS[1]);
      await evaluate(`document.querySelector('[data-studio-tab="graph"]').click(); true`);
      await waitFor(`!!document.querySelector("#graphSvg .node")`, "the graph nodes", 10_000);
      const g = await evaluate(`(() => { const svg = document.getElementById("graphSvg"); const rect = svg.querySelector(".grid-bg"); const node = svg.querySelector(".node.dead rect"); const lg = document.getElementById("graphLegend"); const wrap = svg.parentElement.getBoundingClientRect(); const l = lg.getBoundingClientRect(); return { pattern: !!svg.querySelector("pattern#lzDotGrid"), fill: rect ? rect.getAttribute("fill") : "", dots: svg.querySelectorAll(".node .dot").length, nodes: svg.querySelectorAll(".node").length, glow: node ? getComputedStyle(node).filter : "", legend: lg.textContent, below: l.top >= wrap.bottom - 1, visible: l.height > 0 && l.width > 0 }; })()`);
      check(g.pattern && g.fill === "url(#lzDotGrid)" && g.nodes > 0 && g.dots === g.nodes, `graph canvas: ${JSON.stringify(g)}`);
      check(/drop-shadow/.test(g.glow), `dead nodes have no glow halo: ${JSON.stringify(g)}`);
      check(["Dead CJS", "Circular SCC", "Resurrected ESM", "Click node for diff"].every((t) => g.legend.includes(t)) && g.below && g.visible, `graph legend: ${JSON.stringify(g)}`);
    });
    await step("V27: Verify Bundle shows a calm MULTI-FILE PROJECT ARCHIVE card for a Tab 2 .zip and still fails a tampered signed bundle", async () => {
      await load(VIEWPORTS[1]);
      const { createZip, readZip } = await import(pathToFileURL(nodePath.join(root, "src", "exporter", "zip.ts")).href);
      const project = createZip([{ name: "MIGRATION_PLAN.md", data: "# plan" }, { name: "RESURRECTION_REPORT.html", data: "<html></html>" }, { name: "src/index.ts", data: "export const a = 1;\n" }, { name: "legacy/index.js", data: "exports.a = 1;\n" }]);
      const api = await (await fetch(origin + "/api/verify-bundle", { method: "POST", headers: { "Content-Type": "application/zip" }, body: project })).json();
      check(api.kind === "project-archive" && api.valid === undefined && api.sourceFiles.join() === "src/index.ts", `the API answer: ${JSON.stringify(api)}`);
      await evaluate(`document.getElementById("verifyBtn").click(); true`);
      await waitFor(`!document.getElementById("verifyDrawer").hidden`, "the verify drawer", 5_000);
      const drop = (name, b64) => evaluate(`(() => { const bin = atob("${b64}"); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); window.LazarusVerifyBundle.verifyFiles([new File([bytes], "${name}", { type: "application/zip" })]); return true; })()`);
      await drop("lazarus-project.zip", project.toString("base64"));
      await waitFor(`/MULTI-FILE PROJECT ARCHIVE/.test(document.getElementById("verifyResult").textContent)`, "the project card", 10_000);
      const card = await evaluate(`(() => { const r = document.getElementById("verifyResult"); return { text: r.textContent, cls: r.className, border: getComputedStyle(r).borderTopColor }; })()`);
      check(!/TAMPER/i.test(card.text) && !/fail/.test(card.cls) && /src\/index\.ts/.test(card.text) && /MIGRATION_PLAN\.md present/.test(card.text) && /RESURRECTION_REPORT\.html present/.test(card.text) && /Tab 1/.test(card.text) && /Ed25519/.test(card.text), `the project card: ${JSON.stringify(card)}`);
      const body = { specimenName: "half", legacyCode: "function half(n) { return (n / 2) | 0; }", modernCode: "Math.trunc(n / 2) || 0", schema: { n: "integer" }, fuzzRuns: 100 };
      const signed = Buffer.from(await (await fetch(origin + "/api/export-zip", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).arrayBuffer());
      const good = await (await fetch(origin + "/api/verify-bundle", { method: "POST", headers: { "Content-Type": "application/zip" }, body: signed })).json();
      check(good.valid === true && good.kind === undefined, `the untouched signed bundle: ${JSON.stringify(good).slice(0, 160)}`);
      const bad = createZip(readZip(signed).map((e) => (e.name === "resurrected.ts" ? { name: e.name, data: e.data.toString("utf8") + "// tampered\n" } : { name: e.name, data: e.data })));
      await drop("tampered.zip", bad.toString("base64"));
      await waitFor(`/TAMPER DETECTED|CANNOT VERIFY/.test(document.getElementById("verifyResult").textContent)`, "the tamper verdict", 10_000);
      const t = await evaluate(`document.getElementById("verifyResult").textContent`);
      check(/TAMPER DETECTED/.test(t) && !/MULTI-FILE/.test(t), `the tampered bundle was not rejected: ${t.slice(0, 160)}`);
      await key("Escape", "Escape", 27);
      await waitFor(`document.getElementById("verifyDrawer").hidden`, "the verify drawer to close", 5_000);
    });
    for (const vp of VIEWPORTS) {
      await step(`V27: Tab 3 stays byte-identical and nothing overflows at ${vp.width}x${vp.height}`, async () => {
        await load(vp);
        const locks = await evaluate(`(async () => { const t = (await (await fetch("/")).text()).replace(/\\r\\n/g, "\\n"); const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, "0")).join(""); const c = t.indexOf("/* ---- Red-Team Lab"); const a = t.indexOf('<div class="studio-pane" id="pane-redteam"'); const scripts = Array.from(t.matchAll(/<script>([\\s\\S]*?)<\\/script>/g)).map((m) => m[1]); const tab3 = scripts.find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")); return { css: await sha(t.slice(c, t.indexOf("\\n/* ----", c + 5))), markup: await sha(t.slice(a, t.indexOf('<div class="dna-scrim"', a))), script: await sha(tab3), tabs: (t.match(/role="tab"/g) || []).length, lz20Fetch: t.slice(t.indexOf("/* lz-v20:start */"), t.indexOf("/* lz-v20:end */")).includes("fetch("), lz27Fetch: t.slice(t.indexOf("/* lz-v27:start */"), t.indexOf("/* lz-v27:end */")).includes("fetch(") }; })()`);
        check(locks.css === "e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f" && locks.markup === "31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1" && locks.script === "3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633", `a Tab 3 lock changed: ${JSON.stringify(locks)}`);
        check(locks.tabs === 3 && locks.lz20Fetch === false && locks.lz27Fetch === false, `tabs ${locks.tabs}, fetch( in lz-v20 ${locks.lz20Fetch} / lz-v27 ${locks.lz27Fetch}`);
        for (const tab of ["single", "graph", "redteam"]) {
          await evaluate(`document.querySelector('[data-studio-tab="${tab}"]').click(); true`);
          await sleep(150);
          const l = await evaluate(LAYOUT);
          check(l.scrollWidth <= l.vw && l.offenders.length === 0, `${tab} overflow at ${vp.width}x${vp.height}: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")}`);
        }
      });
    }
    // ---- V28: Visual Surgery, Scorecard SVG, SARIF toolbar, cache-safe HTML ----
    for (const vp of VIEWPORTS) {
      await step(`V28: Visual Diff, Scorecard SVG and SARIF toolbar at ${vp.width}x${vp.height}`, async () => {
        await load(vp);
        await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
        await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
        const before = await evaluate(`document.getElementById("modernOut").textContent`);
        await evaluate(`document.querySelector('#targetSwitch [data-view="diff"]').click(); true`);
        await sleep(200);
        const d = await evaluate(`(() => ({ diffHidden: document.getElementById("visualDiffOut").hidden, modernHidden: document.getElementById("modernOut").hidden, modernText: document.getElementById("modernOut").textContent, rows: document.querySelectorAll("#visualDiffOut .v28-row").length, actions: !!document.querySelector(".out-actions") && !document.querySelector(".out-actions").hidden, btn: !!document.getElementById("downloadScorecardBtn"), btnInStrip: !!document.querySelector("#resurrectionDeltaStrip #downloadScorecardBtn") }))()`);
        check(d.diffHidden === false && d.modernHidden === true && d.rows > 0, `Visual Diff did not render: ${JSON.stringify(d)}`);
        check(d.modernText === before, "#modernOut text was altered by Visual Diff");
        check(d.actions && d.btn && d.btnInStrip, `scorecard button or out-actions missing: ${JSON.stringify(d)}`);
        await evaluate(`document.querySelector('#targetSwitch [data-target="ts"]').click(); true`);
        await sleep(150);
        const back = await evaluate(`({ modern: !document.getElementById("modernOut").hidden, diff: document.getElementById("visualDiffOut").hidden })`);
        check(back.modern === true && back.diff === true, `Strict TS did not restore: ${JSON.stringify(back)}`);
        const cache = await evaluate(`(async () => { const r = await fetch("/"); const c = r.headers.get("cache-control"); await r.text(); return c; })()`);
        check(cache === "no-cache, no-store, must-revalidate", `Cache-Control was ${cache}`);
        const l = await evaluate(LAYOUT);
        check(l.scrollWidth <= l.vw && l.offenders.length === 0, `V28 overflow at ${vp.width}x${vp.height}: ${l.offenders.join(", ")}`);
        const bar = await evaluate(`(() => { const sel = document.getElementById("sarifSource"); if (!sel) return null; return { w: sel.getBoundingClientRect().width }; })()`);
        if (bar) check(bar.w <= 341, `SARIF select wider than 340px: ${bar.w}`);
      });
    }
    // ---- V29: first-impression polish ----
    await step("V29: the Tab 3 Red-Team SHA-256 locks stay byte-identical and no external URL or fetch( was added", async () => {
      const crypto = await import("node:crypto");
      const page = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
      const between = (a, b) => { const i = page.indexOf(a); const j = page.indexOf(b, i + a.length); return page.slice(i, j); };
      const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
      check(sha(between("/* ---- Red-Team Lab", "\n/* ----")) === "e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f", "the Red-Team CSS changed");
      check(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"')) === "31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1", "the Red-Team markup changed");
      const script = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      check(sha(script) === "3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633", "the Red-Team script changed");
      const v29 = between("/* lz-v29:start */", "/* lz-v29:end */");
      check(!/fetch\(|XMLHttpRequest|https?:\/\//.test(v29), "lz-v29 must make no network call and hold no URL");
      check(!between("/* lz-v20:start */", "/* lz-v20:end */").includes("fetch("), "lz-v20 must stay free of fetch(");
    });
    for (const vp of VIEWPORTS) {
      await step("V29: Judge Launchpad, one-row switcher and unclipped Delta Strip at " + vp.width + "x" + vp.height, async () => {
        await load(vp);
        const cold = await evaluate("(() => { const p = document.getElementById('judgeLaunchpad'); const r = p.getBoundingClientRect(); const cta = document.getElementById('launchpadDemoBtn'); const steps = [...p.querySelectorAll('.v29-steps li')]; return { hidden: p.hidden, w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, steps: steps.map((li) => li.textContent.trim()), svgs: p.querySelectorAll('.v29-steps svg').length, cta: cta.textContent.trim(), arena: document.getElementById('launchpadArenaBtn').textContent.trim(), modern: document.getElementById('modernOut').textContent, sw: document.documentElement.scrollWidth, vw: innerWidth }; })()");
        check(cold.hidden === false && cold.w > 200 && cold.h > 60, "the launchpad is not visible on a cold load: " + JSON.stringify(cold));
        check(cold.inside && cold.sw <= cold.vw, "the launchpad overflows: " + JSON.stringify(cold));
        check(cold.steps.join("|") === "1. Pick Legacy JS / CVE / npm Classic|2. 4-Agent Kiro Crew + Object.is Fuzzer|3. Verified Strict TS + Ed25519 + SARIF" && cold.svgs === 3, "the launchpad steps: " + JSON.stringify(cold.steps));
        check(cold.cta === "\u25B6 Run 30-Sec Flagship Demo" && cold.arena === "Open Benchmark Arena (6/6)", "the launchpad buttons: " + cold.cta + " / " + cold.arena);
        check(cold.modern === "// Modernized code will appear here after parity verification", "#modernOut was changed by the launchpad");
        const wired = await evaluate("(() => { window.__lp = { tour: 0, arena: 0 }; const t = document.getElementById('tourBtn'), a = document.getElementById('arenaBtn'); t.addEventListener('click', (e) => { window.__lp.tour++; e.stopImmediatePropagation(); }, true); a.addEventListener('click', (e) => { window.__lp.arena++; e.stopImmediatePropagation(); }, true); document.getElementById('launchpadDemoBtn').click(); document.getElementById('launchpadArenaBtn').click(); return window.__lp; })()");
        check(wired.tour === 1 && wired.arena === 1, "the launchpad buttons are not wired to #tourBtn and #arenaBtn: " + JSON.stringify(wired));
        await evaluate("(() => { const s = document.getElementById('presetSelect'); s.value = 'es5-string-hash'; s.dispatchEvent(new Event('change')); document.getElementById('runBtn').click(); return true; })()");
        await waitFor("document.getElementById('judgeLaunchpad').hidden === true", "the launchpad to hide on run start", 10_000);
        await waitFor("window.__e2e.results.some((r) => r.name === 'stringHash32' && r.success) && !document.getElementById('resurrectionDeltaStrip').hidden && !!document.getElementById('downloadScorecardBtn')", "the finished run and its Scorecard button", 90_000);
        check((await evaluate("document.getElementById('judgeLaunchpad').hidden")) === true, "the launchpad came back after the result");
        const sw = await evaluate("(() => { const b = [...document.querySelectorAll('#targetSwitch button')]; const r = b.map((x) => x.getBoundingClientRect()); const g = document.getElementById('targetSwitch').getBoundingClientRect(); return { labels: b.map((x) => x.textContent).join('|'), tops: r.map((x) => Math.round(x.top)), nowrap: b.every((x) => getComputedStyle(x).whiteSpace === 'nowrap'), insideGroup: r.every((x) => x.right <= g.right + 1 && x.right <= innerWidth) }; })()");
        check(sw.labels === "Strict TS|JSDoc .mjs|CJS .cts|Visual Diff" && sw.nowrap, "the switcher labels: " + JSON.stringify(sw));
        check(Math.max(...sw.tops) - Math.min(...sw.tops) <= 2 && sw.insideGroup, "the four output pills are not on one row: " + JSON.stringify(sw));
        const d = await evaluate("(() => { const s = document.getElementById('resurrectionDeltaStrip'), b = document.getElementById('downloadScorecardBtn'); const sr = s.getBoundingClientRect(), br = b.getBoundingClientRect(); const sig = [...s.querySelectorAll('.it')].find((x) => /Ed25519/.test(x.textContent)); const gr = sig ? sig.getBoundingClientRect() : null; const cs = getComputedStyle(s); return { wrap: cs.flexWrap, overflow: cs.overflowX, btnIn: br.left >= sr.left && br.right <= sr.right + 1 && br.right <= innerWidth, sigIn: !!gr && gr.right <= sr.right + 1 && gr.right <= innerWidth, noScroll: s.scrollWidth <= s.clientWidth + 1, label: b.textContent, aria: b.getAttribute('aria-label') }; })()");
        check(d.wrap === "wrap" && d.overflow === "visible", "the Delta Strip is not wrapping: " + JSON.stringify(d));
        check(d.btnIn && d.sigIn && d.noScroll, "the Delta Strip clips: " + JSON.stringify(d));
        check(d.label === "Scorecard" && d.aria === "Preview Scorecard", "the Scorecard button label: " + JSON.stringify(d));
        const l = await evaluate(LAYOUT);
        check(l.scrollWidth <= l.vw && l.offenders.length === 0, "V29 overflow at " + vp.width + "x" + vp.height + ": " + l.offenders.join(", "));
      });
      await step("V29: the Scorecard preview modal, PNG rasterizer and dismissal at " + vp.width + "x" + vp.height, async () => {
        await load(vp);
        await evaluate("(() => { const s = document.getElementById('presetSelect'); s.value = 'es5-string-hash'; s.dispatchEvent(new Event('change')); document.getElementById('runBtn').click(); return true; })()");
        await waitFor("window.__e2e.results.some((r) => r.name === 'stringHash32' && r.success) && !!document.getElementById('downloadScorecardBtn')", "the finished run", 90_000);
        const before = await evaluate("document.getElementById('modernOut').textContent");
        await evaluate("(() => { window.__dl = []; HTMLAnchorElement.prototype.click = function () { window.__dl.push(this.download); }; return true; })()");
        check((await evaluate("document.getElementById('scorecardModal').hidden")) === true, "the modal is open before the click");
        await evaluate("document.getElementById('downloadScorecardBtn').focus(); document.getElementById('downloadScorecardBtn').click(); true");
        await waitFor("!document.getElementById('scorecardModal').hidden && !!document.querySelector('#scorecardPreview svg')", "the scorecard modal", 10_000);
        const m = await evaluate("(() => { const d = document.getElementById('scorecardModal'), r = d.getBoundingClientRect(), svg = document.querySelector('#scorecardPreview svg'), sr = svg.getBoundingClientRect(); const names = ['scorecardSvgBtn', 'scorecardPngBtn', 'scorecardMdBtn'].map((id) => document.getElementById(id).textContent.trim()); return { role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), vb: svg.getAttribute('viewBox'), w: svg.getAttribute('width'), h: svg.getAttribute('height'), ratio: Math.round((sr.width / sr.height) * 100) / 100, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, names, text: svg.textContent, blur: getComputedStyle(d).backdropFilter, scrim: !document.getElementById('scorecardScrim').hidden, focus: document.activeElement.id, others: [...document.querySelectorAll('.dna-drawer')].filter((x) => !x.hidden).length }; })()");
        check(m.role === "dialog" && m.modal === "true" && m.vb === "0 0 1200 630" && m.w === "1200" && m.h === "630", "the modal or its SVG: " + JSON.stringify(m));
        check(m.ratio === 1.9 && m.inside && m.scrim && m.focus === "scorecardClose" && m.others === 0, "the modal geometry or focus: " + JSON.stringify(m));
        check(m.names.join("|") === "Download SVG|Download PNG (1200\u00D7630)|Copy Markdown Badge" && /stringHash32/.test(m.text), "the modal actions: " + JSON.stringify(m.names));
        check(/blur/.test(m.blur), "the modal is not dark glass: " + m.blur);
        const png = await evaluate("(async () => { const svg = document.querySelector('#scorecardPreview svg'); const xml = new XMLSerializer().serializeToString(svg); const blob = await window.LazarusV29.svgToPngBlob(xml); const b = new Uint8Array(await blob.arrayBuffer()); const dv = new DataView(b.buffer); return { type: blob.type, size: blob.size, sig: Array.from(b.slice(0, 8)).join(','), w: dv.getUint32(16), h: dv.getUint32(20) }; })()");
        check(png.type === "image/png" && png.size > 2000 && png.sig === "137,80,78,71,13,10,26,10" && png.w === 1200 && png.h === 630, "the PNG rasterizer: " + JSON.stringify(png));
        await evaluate("document.getElementById('scorecardSvgBtn').click(); document.getElementById('scorecardPngBtn').click(); true");
        await waitFor("window.__dl.length >= 2", "the SVG and PNG downloads", 15_000);
        const dl = await evaluate("window.__dl");
        check(dl[0] === "lazarus-stringhash32-scorecard.svg" && dl[1] === "lazarus-stringhash32-scorecard.png", "download names: " + JSON.stringify(dl));
        await evaluate("document.getElementById('scorecardMdBtn').click(); true");
        await waitFor("/^(Copied|Copy failed)$/.test(document.getElementById('scorecardMdBtn').textContent)", "the Markdown badge button feedback", 5_000);
        const md = await evaluate("window.LazarusV29.markdownBadge({ name: 'stringHash32', parity: { exact: true, runs: 100 }, signature: { verified: true } })");
        check(md.startsWith("> **Lazarus Resurrection Proof**") && /100 exact Object\.is fuzz runs/.test(md) && !/https?:\/\//.test(md), "the Markdown badge: " + md);
        await key("Escape", "Escape", 27);
        await waitFor("document.getElementById('scorecardModal').hidden && document.getElementById('scorecardScrim').hidden", "Escape to close the modal", 5_000);
        check((await evaluate("document.activeElement.id")) === "downloadScorecardBtn", "focus did not return to #downloadScorecardBtn after Escape");
        await evaluate("document.getElementById('downloadScorecardBtn').click(); true");
        await waitFor("!document.getElementById('scorecardModal').hidden", "the modal to reopen", 5_000);
        await evaluate("document.getElementById('scorecardScrim').click(); true");
        check((await evaluate("document.getElementById('scorecardModal').hidden")) === true && (await evaluate("document.activeElement.id")) === "downloadScorecardBtn", "the scrim click did not close the modal and return focus");
        await evaluate("document.getElementById('downloadScorecardBtn').click(); true");
        await waitFor("!document.getElementById('scorecardModal').hidden", "the modal to reopen again", 5_000);
        await evaluate("document.getElementById('scorecardClose').click(); true");
        check((await evaluate("document.getElementById('scorecardModal').hidden")) === true && (await evaluate("document.activeElement.id")) === "downloadScorecardBtn", "the Close button did not close the modal and return focus");
        await evaluate("document.getElementById('downloadScorecardBtn').click(); true");
        await waitFor("!document.getElementById('scorecardModal').hidden", "the modal before the drawer test", 5_000);
        await evaluate("document.getElementById('dnaBtn').click(); true");
        check((await evaluate("document.getElementById('scorecardModal').hidden && !document.getElementById('dnaDrawer').hidden")) === true, "opening a drawer did not close the scorecard modal");
        await evaluate("document.getElementById('dnaClose').click(); true");
        check((await evaluate("document.getElementById('modernOut').textContent")) === before, "#modernOut text changed");
        const l = await evaluate(LAYOUT);
        check(l.scrollWidth <= l.vw && l.openScrims.length === 0, "overflow or a left-open scrim: " + JSON.stringify([l.scrollWidth, l.vw, l.openScrims]));
      });
      await step("V29: the Kiro Crew card in the Kiro DNA drawer at " + vp.width + "x" + vp.height, async () => {
        await load(vp);
        await evaluate("document.getElementById('dnaBtn').click(); true");
        await waitFor("!document.getElementById('dnaDrawer').hidden", "the Kiro DNA drawer", 10_000);
        await evaluate("document.getElementById('kiroCrewCard').scrollIntoView(); true");
        const c = await evaluate("(() => { const card = document.getElementById('kiroCrewCard'), dr = document.getElementById('dnaDrawer'), r = card.getBoundingClientRect(), d = dr.getBoundingClientRect(); const a = card.querySelector('a.v29-repo'); return { prev: card.previousElementSibling && card.previousElementSibling.id, inside: dr.contains(card) && r.width > 100 && r.left >= d.left && r.right <= d.right + 1, href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel'), items: [...card.querySelectorAll('li')].map((x) => x.textContent), cmd: document.getElementById('kiroCrewInstall').textContent, ext: document.querySelectorAll('#kiroCrewCard img, #kiroCrewCard link, #kiroCrewCard script').length }; })()");
        check(c.inside && c.href === "https://github.com/anjarkar25-max/lazarus-kiro-crew" && c.target === "_blank" && c.rel === "noopener noreferrer", "the crew card link: " + JSON.stringify(c));
        const vitestCount = Number(String(await evaluate("document.getElementById('badgeTests').textContent")).replace(/[^\d]/g, ""));
        check(c.items.join("|") === "385 tests|10 specimens|Fail-closed PreToolUse Hook (LAZ001\u2013LAZ013)|Cross-Session Crew Memory|Signed Audit Ledger|" + (vitestCount + 385).toLocaleString("en-US") + " combined verified tests" && c.ext === 0, "the crew card specs: " + JSON.stringify(c.items));
        check(c.cmd === "kirocrew app install https://github.com/anjarkar25-max/lazarus-kiro-crew.git --ref main", "the install command: " + c.cmd);
        const order = await evaluate("(() => { const svg = document.getElementById('kiroDnaArchSvg'), card = document.getElementById('kiroCrewCard'); return svg.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING ? (card.getBoundingClientRect().top >= svg.getBoundingClientRect().bottom - 1 || card.offsetTop > svg.offsetTop) : false; })()");
        check(order === true, "the crew card is not below #kiroDnaArchSvg");
        await evaluate("document.getElementById('kiroCrewCopy').click(); true");
        await waitFor("/^(Copied|Copy failed)$/.test(document.getElementById('kiroCrewCopy').textContent)", "the install copy feedback", 5_000);
        await key("Escape", "Escape", 27);
        await waitFor("document.getElementById('dnaDrawer').hidden", "Escape to close the drawer", 5_000);
      });
    }
    // ---- V29 UI Craft: Neural ECG rail, command palette, forensic filter, toasts, crew dashboard link ----
    await step("UI Craft: Tab 3 locks stay byte-identical, no new tab, no fetch( or URL in the new script", async () => {
      const crypto = await import("node:crypto");
      const page = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
      const between = (a, b) => { const i = page.indexOf(a); const j = page.indexOf(b, i + a.length); return page.slice(i, j); };
      const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
      check(sha(between("/* ---- Red-Team Lab", "\n/* ----")) === "e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f", "the Red-Team CSS changed");
      check(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"')) === "31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1", "the Red-Team markup changed");
      const script = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      check(sha(script) === "3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633", "the Red-Team script changed");
      check(!/fetch\(|XMLHttpRequest|https?:\/\//.test(between("/* lz-v29-craft:start */", "/* lz-v29-craft:end */")), "lz-v29-craft must make no network call and hold no URL");
      check(!between("/* lz-v20:start */", "/* lz-v20:end */").includes("fetch("), "lz-v20 must stay free of fetch(");
      check(page.indexOf("/* ---- V29 UI Craft ---- */") > 0 && page.indexOf("/* ---- V29 UI Craft ---- */") < page.indexOf("/* ---- Red-Team Lab"), "the UI Craft CSS must be its own section before the Red-Team block");
      check((await evaluate(`document.querySelectorAll("[data-studio-tab]").length`)) === 3, "the Studio must keep exactly 3 tabs");
      check((await evaluate(`document.getElementById("badgeSpecs").textContent`)) === `${SPEC_COUNT} Kiro Specs` && SPEC_COUNT === 45, "#badgeSpecs must read 45 Kiro Specs");
    });
    for (const vp of VIEWPORTS) {
      await step(`UI Craft: header row, Neural ECG rail, Ctrl+K palette and toasts at ${vp.width}x${vp.height}`, async () => {
        await load(vp);
        const hdr = await evaluate(`(() => { const h = document.querySelector(".studio-header"); const hr = h.getBoundingClientRect(); const kids = [...h.children].map((c) => Math.round(c.getBoundingClientRect().right)); const centers = [...document.querySelectorAll(".tour-controls > *")].filter((b) => b.getClientRects().length).map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }); const k = document.getElementById("cmdPaletteBtn"), kr = k.getBoundingClientRect(); return { h: Math.round(hr.height), maxRight: Math.max(...kids), vw: innerWidth, spread: Math.max(...centers) - Math.min(...centers), btnText: k.textContent.trim(), btnIn: kr.width > 20 && kr.left >= 0 && kr.right <= innerWidth, sw: document.documentElement.scrollWidth }; })()`);
        check(hdr.h <= 90 && hdr.spread <= 8, `the header wrapped: ${JSON.stringify(hdr)}`);
        check(hdr.maxRight <= hdr.vw && hdr.sw <= hdr.vw && hdr.btnIn && hdr.btnText === "\u2318K", `the header overflows or lacks the keycap: ${JSON.stringify(hdr)}`);
        const idle = await evaluate(`(() => { const r = document.getElementById("neuralEcgRail"), d = document.getElementById("verifyDeck"); const rr = r.getBoundingClientRect(); return { phase: r.getAttribute("data-phase"), above: rr.bottom <= d.getBoundingClientRect().top + 1, w: Math.round(rr.width), h: Math.round(rr.height), inside: rr.right <= innerWidth, order: [...r.querySelectorAll(".v29c-stage b")].map((b) => b.textContent).join("|"), svg: r.querySelectorAll("svg.v29c-ecg").length, status: document.getElementById("ecgStatus").textContent, glass: getComputedStyle(r).backdropFilter }; })()`);
        check(idle.phase === "idle" && idle.above && idle.w > 300 && idle.h > 30 && idle.h < 90 && idle.inside && idle.svg === 1, `the ECG rail: ${JSON.stringify(idle)}`);
        check(idle.order === "Archaeologist|Architect|Exorcist|Necromancer" && idle.status === "STANDBY" && /blur/.test(idle.glass), `the ECG rail content: ${JSON.stringify(idle)}`);
        // Ctrl+K opens the palette
        await evaluate(`document.body.focus(); true`);
        await key("k", "KeyK", 75, 2);
        await waitFor(`!document.getElementById("cmdPaletteModal").hidden`, "Ctrl+K to open the palette", 5_000);
        const open = await evaluate(`(() => { const m = document.getElementById("cmdPaletteModal"), r = m.getBoundingClientRect(); return { focus: document.activeElement.id, scrim: !document.getElementById("cmdPaletteScrim").hidden, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, rows: document.querySelectorAll("#cmdPaletteList .v29c-opt").length, titles: [...document.querySelectorAll("#cmdPaletteList .v29c-group-title")].map((t) => t.textContent).join("|"), expanded: document.getElementById("cmdPaletteBtn").getAttribute("aria-expanded"), drawers: [...document.querySelectorAll(".dna-drawer")].filter((x) => !x.hidden).length }; })()`);
        check(open.focus === "cmdPaletteInput" && open.scrim && open.inside && open.rows === 15 && open.expanded === "true" && open.drawers === 0, `the palette after Ctrl+K: ${JSON.stringify(open)}`);
        check(open.titles === "Specimens|Drawers & Modals|Tabs", `the palette groups: ${open.titles}`);
        await key("Escape", "Escape", 27);
        await waitFor(`document.getElementById("cmdPaletteModal").hidden && document.getElementById("cmdPaletteScrim").hidden`, "Escape to close the palette", 5_000);
        check((await evaluate(`document.activeElement.id`)) === "cmdPaletteBtn", "focus did not return to #cmdPaletteBtn after Escape");
        // The keycap button opens it, the filter and the arrow keys run an action
        await evaluate(`document.getElementById("cmdPaletteBtn").focus(); document.getElementById("cmdPaletteBtn").click(); true`);
        await waitFor(`!document.getElementById("cmdPaletteModal").hidden`, "the keycap button to open the palette", 5_000);
        await evaluate(`(() => { const i = document.getElementById("cmdPaletteInput"); i.value = "dependency"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        check((await evaluate(`[...document.querySelectorAll("#cmdPaletteList .v29c-opt")].map((o) => o.getAttribute("data-action")).join()`)) === "tab:2", "the fuzzy filter did not narrow to Tab 2");
        await key("Enter", "Enter", 13);
        await waitFor(`document.getElementById("cmdPaletteModal").hidden && document.getElementById("tab-graph").getAttribute("aria-selected") === "true"`, "Enter to switch to Tab 2", 5_000);
        const t1 = await evaluate(`(() => { const s = document.getElementById("toastStack"), t = s.firstElementChild, r = s.getBoundingClientRect(), cs = getComputedStyle(s); return { text: t && t.textContent, tone: t && t.getAttribute("data-tone"), pe: cs.pointerEvents, pos: cs.position, live: s.getAttribute("aria-live"), left: Math.round(r.left), inside: r.bottom <= innerHeight + 1 && r.right <= innerWidth, blur: t && getComputedStyle(t).backdropFilter }; })()`);
        check(t1.text === "Tab 2 \u00B7 Dependency Graph" && t1.tone === "violet" && t1.pe === "none" && t1.pos === "fixed" && t1.live === "polite" && t1.left <= 20 && t1.inside && /blur/.test(t1.blur), `the palette toast: ${JSON.stringify(t1)}`);
        await evaluate(`document.getElementById("tab-single").click(); true`);
        // Tab and Shift+Tab stay inside the open palette
        await key("k", "KeyK", 75, 2);
        await waitFor(`!document.getElementById("cmdPaletteModal").hidden`, "the palette to reopen", 5_000);
        await key("Tab", "Tab", 9);
        check((await evaluate(`document.getElementById("cmdPaletteModal").contains(document.activeElement)`)) === true, "Tab left the palette");
        await evaluate(`document.getElementById("cmdPaletteScrim").click(); true`);
        check((await evaluate(`document.getElementById("cmdPaletteModal").hidden`)) === true, "the scrim did not close the palette");
        await evaluate(`document.getElementById("cmdPaletteBtn").click(); true`);
        await evaluate(`document.getElementById("cmdPaletteClose").click(); true`);
        check((await evaluate(`document.getElementById("cmdPaletteModal").hidden`)) === true, "Close did not close the palette");
        // Specimen action loads the preset
        await evaluate(`document.getElementById("cmdPaletteBtn").click(); (() => { const i = document.getElementById("cmdPaletteInput"); i.value = "legacyBufferPacket"; i.dispatchEvent(new Event("input", { bubbles: true })); })(); true`);
        await key("Enter", "Enter", 13);
        await waitFor(`document.getElementById("presetSelect").value === "legacyBufferPacket" && document.getElementById("modName").value === "legacyBufferPacket"`, "the specimen to load from the palette", 5_000);
        // A real resurrection drives the rail to ALIVE
        await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
        await waitFor(`document.getElementById("neuralEcgRail").getAttribute("data-phase") === "running"`, "the rail to start running", 10_000);
        await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
        await waitFor(`document.getElementById("ecgStatus").textContent === "ALIVE \u00B7 0 Drift"`, "the rail to reach ALIVE", 10_000);
        const alive = await evaluate(`(() => { const r = document.getElementById("neuralEcgRail"); return { lit: r.getAttribute("data-lit"), meta: document.getElementById("ecgMeta").textContent, labels: ["archaeologist", "architect", "exorcist", "necromancer"].map((a) => document.getElementById("ecgLabel-" + a).textContent).join("|"), states: [...r.querySelectorAll(".v29c-stage")].map((s) => s.getAttribute("data-state")).join(), text: r.textContent, pill: getComputedStyle(document.getElementById("ecgStatus").parentElement).color }; })()`);
        check(alive.lit === "4" && /^\d+ ms \u00B7 \d+ checks$/.test(alive.meta) && alive.labels === "AST Parsed|Object.is Fuzzing|CVEs Exorcised|Ed25519 Signed" && alive.states === "done,done,done,done" && alive.text.includes("ALIVE \u00B7 0 Drift"), `the settled rail: ${JSON.stringify(alive)}`);
        // Forensic filter
        const before = await evaluate(`document.getElementById("modernOut").textContent`);
        const f0 = await evaluate(`(() => { const b = document.getElementById("forensicFilterBar"); return { pressed: [...b.querySelectorAll("[data-filter]")].map((x) => x.getAttribute("data-filter") + ":" + x.getAttribute("aria-pressed")).join(), hidden: [...document.querySelectorAll("[data-fgroup]")].filter((g) => g.hidden).length, labels: [...b.querySelectorAll("[data-filter]")].map((x) => x.textContent).join("|"), above: b.getBoundingClientRect().bottom <= document.querySelector(".deck-wide").getBoundingClientRect().top + 1 }; })()`);
        check(f0.pressed === "all:true,security:false,parity:false,ai:false,time:false" && f0.hidden === 0 && f0.labels === "All Proofs|Security & CVEs|Parity & Fuzz|AI vs Lazarus|Time-Travel" && f0.above, `the filter default: ${JSON.stringify(f0)}`);
        const probeId = "probeCard";
        for (const [filter, shown, hiddenIds] of [["security", "certCard", ["probeCard", "mutCard"]], ["parity", "probeCard", ["certCard"]], ["ai", null, ["certCard", "probeCard"]], ["time", null, ["certCard", "probeCard"]]]) {
          await evaluate(`document.querySelector('#forensicFilterBar [data-filter="${filter}"]').click(); true`);
          const r = await evaluate(`(() => ({ active: document.getElementById("forensicFilterBar").getAttribute("data-active"), shown: ${JSON.stringify(shown)} ? !document.getElementById(${JSON.stringify(shown)}).closest("[data-fgroup]").hidden && !document.getElementById(${JSON.stringify(shown)}).hidden : null, hidden: ${JSON.stringify(hiddenIds)}.map((id) => { const e = document.getElementById(id); return e.hidden || (e.closest("[data-fgroup]") ? e.closest("[data-fgroup]").hidden : false); }), visibleGroups: [...document.querySelectorAll("[data-fgroup]")].filter((g) => !g.hidden).map((g) => g.getAttribute("data-fgroup")).filter((v, i, a) => a.indexOf(v) === i).join(), modern: document.getElementById("modernOut").textContent }))()`);
          check(r.active === filter && r.hidden.every((x) => x === true) && (r.shown === null || r.shown === true) && r.visibleGroups === filter && r.modern === before, `the ${filter} filter: ${JSON.stringify(r)}`);
        }
        void probeId;
        await evaluate(`document.querySelector('#forensicFilterBar [data-filter="all"]').click(); true`);
        const back = await evaluate(`({ hidden: [...document.querySelectorAll("[data-fgroup]")].filter((g) => g.hidden).length, pressed: document.querySelector('#forensicFilterBar [aria-pressed="true"]').getAttribute("data-filter"), modern: document.getElementById("modernOut").textContent })`);
        check(back.hidden === 0 && back.pressed === "all" && back.modern === before, `All Proofs did not restore: ${JSON.stringify(back)}`);
        // Toast on a key action: the permalink copy
        await evaluate(`document.querySelector('#forensicFilterBar [data-filter="security"]').click(); true`);
        await evaluate(`document.getElementById("copyProofLinkBtn").click(); true`);
        await waitFor(`[...document.querySelectorAll("#toastStack .v29c-toast")].some((t) => /permalink copied/.test(t.textContent))`, "the permalink toast", 5_000);
        await waitFor(`document.querySelectorAll("#toastStack .v29c-toast").length === 0`, "the toast to dismiss itself", 6_000);
        await evaluate(`document.querySelector('#forensicFilterBar [data-filter="all"]').click(); true`);
        // Crew card
        await evaluate(`document.getElementById("dnaBtn").click(); true`);
        await waitFor(`!document.getElementById("dnaDrawer").hidden`, "the Kiro DNA drawer", 10_000);
        const crew = await evaluate(`(() => { const c = document.getElementById("kiroCrewCard"), a = document.getElementById("kiroCrewLaunch"); return { items: [...c.querySelectorAll("li")].map((x) => x.textContent), text: a.textContent, href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel"), tests: document.getElementById("badgeTests").textContent }; })()`);
        const vitest = Number(String(crew.tests).replace(/[^\d]/g, ""));
        check(crew.items[0] === "385 tests" && crew.items[crew.items.length - 1] === `${(vitest + 385).toLocaleString("en-US")} combined verified tests`, `the crew card tallies: ${JSON.stringify(crew)}`);
        check(crew.text === "Launch Live Crew Dashboard \u2197" && crew.target === "_blank" && crew.rel === "noopener noreferrer" && /^https:\/\/lazarus-kiro-crew\.onrender\.com(\/\?specimen=[\w.-]+&parity=(pending|100|0)&rules=[A-Z0-9,]*&source=lazarus-studio)?$/.test(crew.href), `the crew dashboard link: ${JSON.stringify(crew)}`);
        await key("Escape", "Escape", 27);
        await waitFor(`document.getElementById("dnaDrawer").hidden`, "Escape to close the drawer", 5_000);
        check((await evaluate(`document.getElementById("modernOut").textContent`)) === before, "#modernOut text changed");
        for (const tab of ["single", "graph", "redteam"]) {
          await evaluate(`document.querySelector('[data-studio-tab="${tab}"]').click(); true`);
          await sleep(150);
          const l = await evaluate(LAYOUT);
          const h = await evaluate(`(() => { const x = document.querySelector(".studio-header").getBoundingClientRect(); return Math.round(x.height); })()`);
          check(l.scrollWidth <= l.vw && l.offenders.length === 0 && h <= 90, `${tab} overflow or header wrap at ${vp.width}x${vp.height}: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")} header ${h}`);
        }
      });
    }
    // ---- V29 Impact Polish: live crew link, drag-and-drop .js, off-script diagnostic shield, Tab 3 locks ----
    await step("Impact Polish: Tab 3 locks stay byte-identical, no new tab, no new URL or fetch( outside the allowed set", async () => {
      const crypto = await import("node:crypto");
      const page = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
      const between = (a, b) => { const i = page.indexOf(a); const j = page.indexOf(b, i + a.length); return page.slice(i, j); };
      const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
      check(sha(between("/* ---- Red-Team Lab", "\n/* ----")) === "e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f", "the Red-Team CSS changed");
      check(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"')) === "31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1", "the Red-Team markup changed");
      const script = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      check(sha(script) === "3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633", "the Red-Team script changed");
      check(!between("/* lz-v20:start */", "/* lz-v20:end */").includes("fetch("), "lz-v20 must stay free of fetch(");
      check(page.split("\n").filter((l) => /redteam/i.test(l)).length === 10, "the number of lines mentioning redteam changed");
      const hrefs = [...page.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
      check(hrefs.every((h) => h === "https://github.com/anjarkar25-max/lazarus-kiro-crew" || h === "https://lazarus-kiro-crew.onrender.com"), `unexpected external URL: ${hrefs.join(", ")}`);
      check(page.indexOf("/* ---- V29 Impact Polish ---- */") > page.indexOf("/* ---- V29 UI Craft ---- */") && page.indexOf("/* ---- V29 Impact Polish ---- */") < page.indexOf("/* ---- Red-Team Lab"), "the Impact CSS must be its own section before the Red-Team block");
      check((await evaluate(`document.querySelectorAll("[data-studio-tab]").length`)) === 3, "the Studio must keep exactly 3 tabs");
    });
    for (const vp of VIEWPORTS) {
      await step(`Impact Polish ${vp.width}x${vp.height}: crew link, off-script cards, drag-and-drop, clean recovery`, async () => {
        await load(vp);
        const SAMPLE = "var half = (n / 2) | 0; half;";
        const setCode = (text) => evaluate(`(() => { const e = document.getElementById("legacyCode"); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        const card = () => evaluate(`(() => { const c = document.getElementById("offscriptDiagCard"); return { hidden: c.hidden, title: document.getElementById("offscriptDiagTitle").textContent, text: c.textContent, tone: c.getAttribute("data-tone"), runs: window.__e2e.starts, results: window.__e2e.results.length, runBtn: document.getElementById("runBtn").disabled, badge: document.getElementById("parityBadge").textContent }; })()`);
        const before = await evaluate(`document.getElementById("modernOut").textContent`);
        // Crew link
        await evaluate(`document.getElementById("dnaBtn").click(); true`);
        await waitFor(`!document.getElementById("dnaDrawer").hidden`, "the Kiro DNA drawer", 10_000);
        const crew = await evaluate(`(() => { const a = document.getElementById("kiroCrewLaunch"), g = document.querySelector('#kiroCrewCard a.v29-repo'); return { href: a.getAttribute("href"), target: a.target, rel: a.rel, repo: g && g.getAttribute("href"), items: [...document.querySelectorAll("#kiroCrewCard li")].map((x) => x.textContent), tests: document.getElementById("badgeTests").textContent }; })()`);
        const vitest = Number(String(crew.tests).replace(/[^\d]/g, ""));
        check(/^https:\/\/lazarus-kiro-crew\.onrender\.com(\/\?specimen=[\w.-]+&parity=(pending|100|0)&rules=[A-Z0-9,]*&source=lazarus-studio)?$/.test(crew.href) && crew.target === "_blank" && crew.rel === "noopener noreferrer", `the crew dashboard link: ${JSON.stringify(crew)}`);
        check(crew.repo === "https://github.com/anjarkar25-max/lazarus-kiro-crew" && crew.items[0] === "385 tests" && crew.items[crew.items.length - 1] === `${(vitest + 385).toLocaleString("en-US")} combined verified tests`, `the crew card: ${JSON.stringify(crew)}`);
        await key("Escape", "Escape", 27);
        await waitFor(`document.getElementById("dnaDrawer").hidden`, "Escape to close the drawer", 5_000);
        // Hidden by default, no run started by any off-script case
        check((await card()).hidden === true, "#offscriptDiagCard must be hidden by default");
        // Empty and whitespace-only
        for (const blank of ["", "  \n\t  "]) {
          await setCode(blank);
          await evaluate(`document.getElementById("runBtn").click(); true`);
          const c = await card();
          check(!c.hidden && /Nothing to resurrect/.test(c.title) && /Run 30-Sec Flagship Demo/.test(c.text) && /drop a \.js file/.test(c.text) && c.results === 0 && c.runBtn === false && c.badge !== "RUNNING...", `the empty-input card: ${JSON.stringify(c)}`);
        }
        // Syntax error with line and column
        await setCode("var a = 1;\nfunction broken( {\n");
        await evaluate(`document.getElementById("runBtn").click(); true`);
        await waitFor(`/syntax error/i.test(document.getElementById("offscriptDiagTitle").textContent)`, "the syntax-error card", 10_000);
        const syn = await card();
        check(!syn.hidden && /line 2, column \d+/.test(syn.title) && !/\bat\s+\S+\s+\(|stack/i.test(syn.text) && syn.results === 0 && syn.runBtn === false, `the syntax-error card: ${JSON.stringify(syn)}`);
        // Modern TypeScript blocks calmly
        await setCode("interface Point { x: number }\nexport const origin: Point = { x: 0 };");
        await evaluate(`document.getElementById("runBtn").click(); true`);
        await waitFor(`/already uses modern/.test(document.getElementById("offscriptDiagTitle").textContent)`, "the modern TypeScript card", 10_000);
        const ts = await card();
        check(ts.tone === "info" && /interface/.test(ts.text) && /Audit checks that still apply/.test(ts.text) && ts.results === 0, `the TypeScript card: ${JSON.stringify(ts)}`);
        // Oversized paste
        const t0 = Date.now();
        await setCode("var x = 1;\n".repeat(7000));
        await evaluate(`document.getElementById("runBtn").click(); true`);
        const big = await card();
        check(/64 KB/.test(big.title) && big.tone === "warn" && big.results === 0 && Date.now() - t0 < 5_000, `the size-limit card: ${JSON.stringify(big)}`);
        // Dropped files: overlay, load, toast, rejections
        const drop = (name, content, bytes) => evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(new File([${bytes ? "new Uint8Array([0, 1, 2, 0, 255])" : JSON.stringify(content)}], ${JSON.stringify(name)}, ${bytes ? "{ type: 'application/octet-stream' }" : "{ type: 'text/javascript' }"})); const z = document.getElementById("legacyIn"); const o = document.getElementById("legacyDropOverlay"); z.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true })); z.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true })); const shown = !o.hidden && o.textContent.includes("Drop legacy .js / .cjs file to resurrect"); z.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); return { shown, hiddenAfter: o.hidden }; })()`);
        const d1 = await drop("legacy-int-halve.cjs", SAMPLE, false);
        check(d1.shown && d1.hiddenAfter, `the drop overlay: ${JSON.stringify(d1)}`);
        await waitFor(`document.getElementById("legacyCode").value === ${JSON.stringify(SAMPLE)}`, "the dropped file text in the editor", 5_000);
        await waitFor(`[...document.querySelectorAll("#toastStack .v29c-toast")].some((t) => t.textContent === "Loaded legacy-int-halve.cjs")`, "the Loaded toast", 5_000);
        check((await evaluate(`document.getElementById("modName").value`)) === "legacy-int-halve" && (await card()).hidden === true, "the file name was not applied or the card stayed after a load");
        await drop("blob.js", "", true);
        await waitFor(`/Could not load blob\\.js/.test(document.getElementById("offscriptDiagTitle").textContent)`, "the rejected-binary card", 5_000);
        check((await evaluate(`document.getElementById("legacyCode").value`)) === SAMPLE, "a rejected drop changed the editor");
        await drop("notes.txt", "hello", false);
        await waitFor(`/Could not load notes\\.txt/.test(document.getElementById("offscriptDiagTitle").textContent)`, "the rejected-extension card", 5_000);
        await drop("huge.js", "var a = 1;\n".repeat(7000), false);
        await waitFor(`/Could not load huge\\.js/.test(document.getElementById("offscriptDiagTitle").textContent) && /64 KB/.test(document.getElementById("offscriptDiagBody").textContent)`, "the rejected-oversize card", 5_000);
        // Clean recovery on a valid resurrection, with the same modern output as ever
        await evaluate(`document.getElementById("runBtn").click(); true`);
        await waitFor(`window.__e2e.results.some((r) => r.success)`, "a valid resurrection after the off-script cards", 90_000);
        const ok = await card();
        check(ok.hidden === true && ok.badge === "100% PARITY PROVEN", `the card did not dismiss on a valid run: ${JSON.stringify(ok)}`);
        const modern = await evaluate(`document.getElementById("modernOut").textContent`);
        check(modern !== before && modern.trim().length > 0, "#modernOut did not receive the resurrected code");
        // Layout: one header row, no overflow
        for (const tab of ["single", "graph", "redteam"]) {
          await evaluate(`document.querySelector('[data-studio-tab="${tab}"]').click(); true`);
          await sleep(150);
          const l = await evaluate(LAYOUT);
          const h = await evaluate(`Math.round(document.querySelector(".studio-header").getBoundingClientRect().height)`);
          check(l.scrollWidth <= l.vw && l.offenders.length === 0 && h <= 90, `${tab} overflow or header wrap at ${vp.width}x${vp.height}: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")} header ${h}`);
        }
        await evaluate(`document.querySelector('[data-studio-tab="single"]').click(); true`);
      });
    }
    // ---- 5b. Judge Power-Ups: trap bar, PR review, CI gate builder, Kiro inspector ----
    for (const vp of VIEWPORTS) {
      await step(`Judge Power-Ups ${vp.width}x${vp.height}: #llmTrapBar, #copyPrReviewBtn, #ciGateBuilder, #kiroInspector, no overflow`, async () => {
        await load(vp);
        const SAMPLE = "var half = (n / 2) | 0; half;";
        const toastSeen = (re) => waitFor(`[...document.querySelectorAll("#toastStack .v29c-toast")].some((t) => ${re}.test(t.textContent))`, `a toast matching ${re}`, 8_000);
        const layout = async (what) => {
          for (const tab of ["single", "graph", "redteam"]) {
            await evaluate(`document.querySelector('[data-studio-tab="${tab}"]').click(); true`);
            await sleep(120);
            const l = await evaluate(LAYOUT);
            const h = await evaluate(`Math.round(document.querySelector(".studio-header").getBoundingClientRect().height)`);
            check(l.scrollWidth <= l.vw && l.offenders.length === 0 && h <= 90, `${what}: ${tab} overflow or header wrap at ${vp.width}x${vp.height}: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")} header ${h}`);
          }
          await evaluate(`document.querySelector('[data-studio-tab="single"]').click(); true`);
        };
        const before = await evaluate(`document.getElementById("modernOut").textContent`);
        // The review button before any run: a toast, no copy
        await evaluate(`document.getElementById("copyPrReviewBtn").click(); true`);
        await toastSeen(/Resurrect first/);
        check((await evaluate(`window.lastPrReview === undefined`)) === true, "the PR review was built before any resurrection");
        // Trap bar: four traps, naive FAIL beside Lazarus PASS, specimen loads into the editor
        const traps = [
          ["signed-zero", /^-0 Signed Zero$/, "var r = -n; r;"],
          ["bitor-trunc", /32-Bit Truncation/, "var r = n | 0; r;"],
          ["proto-pollution", /__proto__ Pollution/, "var src = JSON.parse(raw)"],
          ["redos", /ReDoS Backtrack/, "var ok = /^(a+)+$/.test(s); ok;"]
        ];
        check((await evaluate(`document.querySelectorAll("#llmTrapBar [data-trap]").length`)) === 4, "#llmTrapBar must hold four pills");
        for (const [id, , code] of traps) {
          await evaluate(`document.querySelector('#llmTrapBar [data-trap="${id}"]').click(); true`);
          await waitFor(`!document.getElementById("llmTrapResult").hidden`, `the ${id} result strip`, 10_000);
          const r = await evaluate(`(() => { const b = document.getElementById("llmTrapResult"); const n = b.querySelector(".v29p-col.naive"), z = b.querySelector(".v29p-col.lazarus"); const rc = b.getBoundingClientRect(); return { naive: n && n.getAttribute("data-state"), lazarus: z && z.getAttribute("data-state"), naiveText: n && n.textContent, lazText: z && z.textContent, pressed: document.querySelector('#llmTrapBar [data-trap="${id}"]').getAttribute("aria-pressed"), load: !!document.getElementById("llmTrapLoad"), fits: rc.left >= 0 && rc.right <= window.innerWidth && b.scrollWidth <= b.clientWidth + 1 }; })()`);
          check(r.naive === "fail" && r.lazarus === "pass" && r.pressed === "true" && r.load && r.fits, `${id} result strip: ${JSON.stringify(r)}`);
          check(/Naive LLM Rewrite/.test(r.naiveText) && /FAIL/.test(r.naiveText) && /Lazarus Deterministic Proof/.test(r.lazText) && /PASS/.test(r.lazText), `${id} column titles: ${r.naiveText} | ${r.lazText}`);
          await evaluate(`document.getElementById("llmTrapLoad").click(); true`);
          const loaded = await evaluate(`document.getElementById("legacyCode").value`);
          check(loaded.startsWith(code.slice(0, 24)), `${id}: Load Specimen put ${JSON.stringify(loaded)} in the editor`);
          await toastSeen(/Specimen loaded/);
        }
        const redos = await evaluate(`document.getElementById("llmTrapResult").textContent`);
        check(/nested quantifier/.test(redos) && /linear form/.test(redos) && /\d+\.\d ms/.test(redos), `the ReDoS timing verdict: ${redos}`);
        check((await evaluate(`document.getElementById("modernOut").textContent`)) === before, "#modernOut changed while only probing traps");
        await layout("after the traps");
        // PR review after a real resurrection
        await evaluate(`(() => { const e = document.getElementById("legacyCode"); e.value = ${JSON.stringify(SAMPLE)}; e.dispatchEvent(new Event("input", { bubbles: true })); const s = document.getElementById("schemaJson"); s.value = '{"n": "integer"}'; s.dispatchEvent(new Event("input", { bubbles: true })); document.getElementById("runBtn").click(); return true; })()`);
        await waitFor(`window.__e2e.results.some((r) => r.success)`, "a resurrection for the PR review", 90_000);
        await evaluate(`document.getElementById("copyPrReviewBtn").click(); true`);
        await toastSeen(/GitHub PR review copied|Copy blocked by the browser/);
        const md = await evaluate(`window.lastPrReview || ""`);
        check(/^### Lazarus Audit Review: `/.test(md) && /Object\.is parity \| PASS, \d+ exact Object\.is fuzz runs/.test(md) && /tsc --strict \| PASS, 0 errors/.test(md) && /SARIF debt score \|/.test(md) && /Legacy SHA-256 \| `[0-9a-f]{64}`/.test(md) && /Resurrected SHA-256 \| `[0-9a-f]{64}`/.test(md) && /Ed25519 signature \|/.test(md), `the PR review Markdown: ${md}`);
        const after = await evaluate(`document.getElementById("modernOut").textContent`);
        check(after.trim().length > 0 && after !== before, "#modernOut did not receive the resurrected code");
        // CI Gate and ROI Builder in the SARIF drawer
        await evaluate(`document.getElementById("sarifBtn").click(); true`);
        await waitFor(`!document.getElementById("sarifDrawer").hidden`, "the SARIF drawer", 10_000); await sleep(450);
        const ci = () => evaluate(`(() => { const g = (id) => document.getElementById(id); const c = g("ciGateBuilder").getBoundingClientRect(); const body = g("sarifDrawer").querySelector(".dna-body"); return { files: g("ciFileOut").textContent, hours: g("ciHours").textContent, bugs: g("ciBugs").textContent, runtime: g("ciRuntime").textContent, yaml: g("ciGateYaml").textContent, flag: g("ciGateYaml").getAttribute("data-fail-on"), tokens: g("ciGateYaml").querySelectorAll("span").length, high: document.querySelector('#ciFailOn [data-sev="high"]').getAttribute("aria-checked"), medium: document.querySelector('#ciFailOn [data-sev="medium"]').getAttribute("aria-checked"), min: g("ciFileCount").min, max: g("ciFileCount").max, fits: c.left >= 0 && c.right <= window.innerWidth && body.scrollWidth <= body.clientWidth + 1, geo: [Math.round(c.left), Math.round(c.right), window.innerWidth, body.scrollWidth, body.clientWidth] }; })()`);
        let s = await ci();
        check(s.files === "120" && s.hours === "54 h" && s.bugs === "22" && s.runtime === "1 min 0 s" && s.flag === "high" && /--fail-on high\n/.test(s.yaml) && s.tokens > 50 && s.min === "25" && s.max === "500" && s.fits, `the default CI builder: ${JSON.stringify(s)}`);
        await evaluate(`(() => { const r = document.getElementById("ciFileCount"); r.value = "500"; r.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        s = await ci();
        check(s.files === "500" && s.hours === "225 h" && s.bugs === "90" && s.runtime === "3 min 13 s", `the 500-file readout: ${JSON.stringify(s)}`);
        await evaluate(`document.querySelector('#ciFailOn [data-sev="medium"]').click(); true`);
        s = await ci();
        check(s.flag === "medium" && s.medium === "true" && s.high === "false" && /--fail-on medium\n/.test(s.yaml) && !/--fail-on high/.test(s.yaml) && s.bugs === "122" && s.fits, `the medium threshold: ${JSON.stringify(s)}`);
        await evaluate(`document.getElementById("ciGateCopy").click(); true`);
        await toastSeen(/lazarus-gate\.yml copied|Copy blocked by the browser/);
        await key("Escape", "Escape", 27);
        await waitFor(`document.getElementById("sarifDrawer").hidden`, "Escape to close the SARIF drawer", 5_000);
        // Kiro Inspector in the Kiro DNA drawer
        await evaluate(`document.getElementById("dnaBtn").click(); true`);
        await waitFor(`!document.getElementById("dnaDrawer").hidden`, "the Kiro DNA drawer", 10_000); await sleep(450);
        const pills = await evaluate(`[...document.querySelectorAll("#kiroInspector [data-kiro]")].map((b) => b.getAttribute("data-kiro"))`);
        check(pills.length === 8, `the inspector pills: ${JSON.stringify(pills)}`);
        for (const id of pills) {
          await evaluate(`document.querySelector('#kiroInspector [data-kiro="${id}"]').click(); true`);
          const c = await evaluate(`(() => { const card = document.getElementById("kiroInspectorCard"); const r = card.getBoundingClientRect(); const body = document.getElementById("dnaDrawer").querySelector(".dna-body"); return { kind: card.getAttribute("data-kind"), text: card.textContent, pressed: document.querySelector('#kiroInspector [data-kiro="${id}"]').getAttribute("aria-pressed"), fits: r.left >= 0 && r.right <= window.innerWidth && body.scrollWidth <= body.clientWidth + 1 }; })()`);
          const agent = c.kind === "agent";
          check(c.pressed === "true" && c.fits && c.text.includes(agent ? `.kiro/agents/${id}.json` : `.kiro/hooks/${id}.json`) && /Linked specs/.test(c.text) && /\.kiro\/specs\//.test(c.text) && (agent ? /Tools/.test(c.text) : /PostFileSave/.test(c.text) && /Blocking/.test(c.text)), `inspector ${id}: ${JSON.stringify(c)}`);
        }
        check(/PreToolUse/.test(await evaluate(`document.querySelector('#kiroInspector [data-kiro="sandbox-security-guard"]').click(), document.getElementById("kiroInspectorCard").textContent`)), "the Security Guard card must explain where the PreToolUse hook lives");
        await key("Escape", "Escape", 27);
        await waitFor(`document.getElementById("dnaDrawer").hidden`, "Escape to close the Kiro DNA drawer", 5_000);
        // Final layout with everything in place
        await layout("after the power-ups");
        check(((await evaluate(`document.getElementById("modernOut").textContent`)) === after), "#modernOut changed after the power-up clicks");
        check((await evaluate(`document.querySelectorAll('#llmTrapBar, #copyPrReviewBtn, #ciGateBuilder, #kiroInspector').length`)) === 4, "a power-up element is missing");
        check((await evaluate(`document.querySelectorAll('.studio-tab').length`)) === 3, "a top-level tab was added");
      });
    }
    // ---- 5c. V30 Grand Prize Triple-Play: Exploit Lab, Cycle Topology Map, Crew deep link ----
    await step("V30: Tab 3 locks stay byte-identical, no new tab, no fetch( or external URL in lz-v30, lz-v20 free of fetch(", async () => {
      const crypto = await import("node:crypto");
      const page = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
      const between = (a, b) => { const i = page.indexOf(a); const j = page.indexOf(b, i + a.length); return page.slice(i, j); };
      const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
      check(sha(between("/* ---- Red-Team Lab", "\n/* ----")) === "e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f", "the Red-Team CSS changed");
      check(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"')) === "31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1", "the Red-Team markup changed");
      const script = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      check(sha(script) === "3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633", "the Red-Team script changed");
      check(page.split("\n").filter((l) => /redteam/i.test(l)).length === 10, "the number of lines mentioning redteam changed");
      const v30 = between("/* lz-v30:start */", "/* lz-v30:end */");
      check(!/fetch\(|XMLHttpRequest|WebSocket|new Worker/.test(v30), "lz-v30 must make no network call");
      check((v30.match(/https?:\/\/[^"'\s)]+/g) ?? []).every((u) => u === "https://lazarus-kiro-crew.onrender.com"), "lz-v30 holds an external URL");
      check(!between("/* lz-v20:start */", "/* lz-v20:end */").includes("fetch("), "lz-v20 must stay free of fetch(");
      check(page.indexOf("/* ---- V30 Grand Prize Triple-Play ---- */") > 0 && page.indexOf("/* ---- V30 Grand Prize Triple-Play ---- */") < page.indexOf("/* ---- Red-Team Lab"), "the V30 CSS must be its own section before the Red-Team block");
      check(page.includes(`<span class="proof-badge" id="badgeSpecs">${SPEC_COUNT} Kiro Specs</span>`) && SPEC_COUNT === 45, "#badgeSpecs must read 45 Kiro Specs");
    });
    for (const vp of VIEWPORTS) {
      await step(`V30 ${vp.width}x${vp.height}: #exploitLabCard attacks, #cycleTopologyCard toggle and waves, #openSpecimenCrewBtn deep link, no overflow`, async () => {
        await load(vp);
        const CREW = "https://lazarus-kiro-crew.onrender.com";
        const layout = async (what) => {
          for (const tab of ["single", "graph", "redteam"]) {
            await evaluate(`document.querySelector('[data-studio-tab="${tab}"]').click(); true`);
            await sleep(120);
            const l = await evaluate(LAYOUT);
            const h = await evaluate(`Math.round(document.querySelector(".studio-header").getBoundingClientRect().height)`);
            check(l.scrollWidth <= l.vw && l.offenders.length === 0 && h <= 90, `${what}: ${tab} overflow or header wrap at ${vp.width}x${vp.height}: ${l.scrollWidth}/${l.vw} ${l.offenders.join(", ")} header ${h}`);
          }
          await evaluate(`document.querySelector('[data-studio-tab="single"]').click(); true`);
        };
        const modernBefore = await evaluate(`document.getElementById("modernOut").textContent`);
        check(modernBefore === "// Modernized code will appear here after parity verification", "#modernOut changed on load");
        // ---- Exploit Lab ----
        const lab = await evaluate(`(() => { const c = document.getElementById("exploitLabCard"); const r = c.getBoundingClientRect(); const t = document.getElementById("llmTrapResult"); return { atk: [...c.querySelectorAll("[data-attack]")].map((b) => b.getAttribute("data-attack")), slider: ["min", "max", "value"].map((k) => document.getElementById("redosSlider")[k]), svg: !!document.getElementById("redosCurveSvg"), below: c.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_PRECEDING ? true : false, w: Math.round(r.width) }; })()`);
        check(lab.atk.join() === "proto,redos,precision" && lab.slider.join() === "10,28,22" && lab.svg && lab.below && lab.w > 100, `the Exploit Lab shell: ${JSON.stringify(lab)}`);
        check((await evaluate(`!document.getElementById("exploitLabBody").hidden && !document.getElementById("exploitLabToggle").hasAttribute("aria-expanded") && document.getElementById("exploitAttacks").getBoundingClientRect().width > 100`)) === true, "the Exploit Lab must start open and must not use aria-expanded (the Escape handler would collapse it)");
        await evaluate(`document.getElementById("exploitInjectBtn").click(); true`);
        const proto = await evaluate(`(() => { const L = document.getElementById("exploitProtoLegacy"), Z = document.getElementById("exploitProtoLazarus"); const col = (n) => getComputedStyle(n.querySelector(".v30-verdict")).color.match(/\\d+/g).map(Number); return { l: L.textContent, z: Z.textContent, ls: L.getAttribute("data-state"), zs: Z.getAttribute("data-state"), lc: col(L), zc: col(Z), clean: ({}).isAdmin === undefined }; })()`);
        check(proto.ls === "bad" && proto.zs === "good" && proto.l.includes("COMPROMISED \u00b7 isAdmin: true") && proto.z.includes("IMMUNE \u00b7 0 Prototype Keys Mutated"), `proto attack: ${JSON.stringify(proto)}`);
        check(proto.lc[0] > proto.lc[1] && proto.zc[1] > proto.zc[0] && proto.clean, `proto colors (crimson vs emerald) or a polluted Object.prototype: ${JSON.stringify(proto)}`);
        await evaluate(`document.querySelector('#exploitLabCard [data-attack="redos"]').click(); true`);
        const redosAt = (n) => evaluate(`(() => { const s = document.getElementById("redosSlider"); s.value = "${n}"; s.dispatchEvent(new Event("input", { bubbles: true })); return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => { const svg = document.getElementById("redosCurveSvg"); const r = svg.getBoundingClientRect(); res({ len: document.getElementById("redosLenOut").textContent, legacy: document.getElementById("redosLegacyMs").textContent, linear: document.getElementById("redosLinearMs").textContent, bad: svg.querySelector(".v30-curve.bad").getAttribute("d").length, good: svg.querySelector(".v30-curve.good").getAttribute("d").length, fits: r.width > 100 && r.right <= innerWidth }); }))); })()`);
        let t0 = Date.now();
        const r22 = await redosAt(22);
        const r28 = await redosAt(28);
        const r10 = await redosAt(10);
        check(Date.now() - t0 < 5_000, "dragging the ReDoS slider took too long");
        check(r22.len === "22" && /^18\d ms/.test(r22.legacy) && !/PAST/.test(r22.legacy) && r22.bad > 100 && r22.good > 100 && r22.fits, `ReDoS at 22: ${JSON.stringify(r22)}`);
        check(r28.len === "28" && /^12,0\d\d ms/.test(r28.legacy) && /PAST 12,000 ms/.test(r28.legacy) && /^0\.1\d\d ms/.test(r28.linear), `ReDoS at 28: ${JSON.stringify(r28)}`);
        check(r10.len === "10" && /^0\.0\d\d ms/.test(r10.legacy), `ReDoS at 10: ${JSON.stringify(r10)}`);
        await redosAt(22);
        await evaluate(`document.querySelector('#exploitLabCard [data-attack="precision"]').click(); document.getElementById("precisionProbeBtn").click(); true`);
        const prec = await evaluate(`(() => { const N = document.getElementById("precisionNaive"), Z = document.getElementById("precisionLazarus"); return { n: N.textContent, z: Z.textContent, ns: N.getAttribute("data-state"), zs: Z.getAttribute("data-state") }; })()`);
        check(prec.ns === "bad" && prec.zs === "good" && prec.n.includes("FAIL: +0 / 3000000000") && prec.z.includes("PASS: -0 / -1294967296"), `precision probe: ${JSON.stringify(prec)}`);
        await evaluate(`document.getElementById("exploitLabToggle").click(); true`);
        check((await evaluate(`document.getElementById("exploitLabBody").hidden`)) === true, "the Exploit Lab did not collapse");
        await evaluate(`document.getElementById("exploitLabToggle").click(); true`);
        check((await evaluate(`document.getElementById("modernOut").textContent`)) === modernBefore, "#modernOut changed during the Exploit Lab");
        await layout("after the Exploit Lab");
        // ---- Deep link before and after a real run ----
        const link0 = await evaluate(`(() => { const a = document.getElementById("openSpecimenCrewBtn"); const r = a.getBoundingClientRect(); return { href: a.href, target: a.target, rel: a.rel, launch: document.getElementById("kiroCrewLaunch").href, vis: r.width > 0 && r.right <= innerWidth }; })()`);
        check(link0.href.startsWith(CREW + "/?specimen=") && /&parity=pending&rules=&source=lazarus-studio$/.test(link0.href) && link0.target === "_blank" && /noopener/.test(link0.rel) && /noreferrer/.test(link0.rel) && link0.launch === link0.href, `deep link before a run: ${JSON.stringify(link0)}`);
        await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
        await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
        const link1 = await evaluate(`({ open: document.getElementById("openSpecimenCrewBtn").href, launch: document.getElementById("kiroCrewLaunch").href })`);
        check(link1.open.startsWith(CREW + "/?specimen=stringHash32&parity=100&rules=") && link1.open.endsWith("&source=lazarus-studio") && link1.launch === link1.open, `deep link after a run: ${JSON.stringify(link1)}`);
        check(new URL(link1.open).origin === CREW, "the deep link must point strictly to the live Crew dashboard");
        // ---- Tab 2 topology ----
        await evaluate(`document.querySelector('[data-studio-tab="graph"]').click(); true`);
        await sleep(200);
        const t1 = await evaluate(`(() => { const c = document.getElementById("cycleTopologyCard"); const r = c.getBoundingClientRect(); const w = [...document.querySelectorAll("#cycleWaveStrip [data-wave]")].map((li) => li.textContent); return { w, nodes: document.querySelectorAll("#cycleTopologySvg .v30-node").length, edges: document.querySelectorAll("#cycleTopologySvg .v30-edge").length, cyc: document.querySelectorAll("#cycleTopologySvg .v30-edge.cyc").length, loadHidden: document.getElementById("topoLoadCycleBtn").hidden, project: document.getElementById("cycleTopologyProject").textContent, fits: r.width > 100 && r.right <= innerWidth, inPane: !!document.getElementById("pane-graph").contains(c) }; })()`);
        check(t1.w[0] === "Wave 1: Leaf Pure Modulesmoney.cjs" && t1.w[1] === "Wave 2: Cycle Breaker Interfacestax.cjs" && t1.w[2] === "Wave 3: Entry Facadeinvoice.cjs", `the default waves: ${JSON.stringify(t1.w)}`);
        check(t1.nodes === 3 && t1.edges === 3 && t1.cyc === 0 && t1.loadHidden === false && t1.project === "legacy-invoice-engine" && t1.fits && t1.inPane, `the default topology: ${JSON.stringify(t1)}`);
        await evaluate(`document.getElementById("topoLoadCycleBtn").click(); true`);
        await waitFor(`document.querySelectorAll("#cycleTopologySvg .v30-edge.cyc").length === 2`, "two pulsing cycle arrows", 5_000);
        const t2 = await evaluate(`(() => { const e = document.querySelector("#cycleTopologySvg .v30-edge.cyc"); const cs = getComputedStyle(e); return { w: [...document.querySelectorAll("#cycleWaveStrip .v30-wave-mods")].map((n) => n.textContent), stroke: cs.stroke, anim: cs.animationName, note: document.getElementById("cycleTopologyNote").textContent, pressed: document.getElementById("topoBeforeBtn").getAttribute("aria-pressed"), cycNodes: document.querySelectorAll("#cycleTopologySvg .v30-node.cyc").length, dl: document.getElementById("downloadMigrationPlanBtn").textContent }; })()`);
        check(t2.w[0] === "none in this project" && t2.w[1] === "discount.cjs, tax.cjs" && t2.w[2] === "index.cjs" && /^rgb\(239, 68, 68\)/.test(t2.stroke) && /v30Flow/.test(t2.anim) && /discount\.cjs <-> tax\.cjs/.test(t2.note) && t2.pressed === "true" && t2.cycNodes === 2, `the cycle view: ${JSON.stringify(t2)}`);
        await evaluate(`document.getElementById("topoAfterBtn").click(); true`);
        const t3 = await evaluate(`({ cyc: document.querySelectorAll("#cycleTopologySvg .v30-edge.cyc").length, ok: document.querySelectorAll("#cycleTopologySvg .v30-edge.ok").length, okNodes: document.querySelectorAll("#cycleTopologySvg .v30-node.ok").length, pressed: document.getElementById("topoAfterBtn").getAttribute("aria-pressed"), labels: [...document.querySelectorAll("#cycleTopologySvg .v30-label")].map((n) => n.textContent).sort().join(), note: document.getElementById("cycleTopologyNote").textContent })`);
        check(t3.cyc === 0 && t3.ok === 4 && t3.okNodes === 3 && t3.pressed === "true" && t3.labels === "discount.ts,index.ts,tax.ts" && /live bindings/.test(t3.note), `the resurrected view: ${JSON.stringify(t3)}`);
        // Download MIGRATION_PLAN.md: capture the Blob instead of saving a file
        await evaluate(`(() => { window.__plan = null; const make = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { window.__planBlob = b; return make(b); }; HTMLAnchorElement.prototype.click = function () { window.__plan = this.download; }; document.getElementById("downloadMigrationPlanBtn").click(); return true; })()`);
        const plan = await evaluate(`window.__planBlob.text().then((t) => ({ name: window.__plan, text: t, toast: document.getElementById("toastStack").textContent }))`);
        check(plan.name === "MIGRATION_PLAN.md" && /^# MIGRATION_PLAN\.md/.test(plan.text) && /### Wave 2: Cycle Breaker Interfaces/.test(plan.text) && /`discount\.cjs` <-> `tax\.cjs`/.test(plan.text) && /## Verification checklist/.test(plan.text) && /MIGRATION_PLAN\.md downloaded/.test(plan.toast), `the migration plan: ${JSON.stringify({ name: plan.name, toast: plan.toast, head: plan.text.slice(0, 80) })}`);
        await layout("after the topology map");
        check((await evaluate(`document.querySelectorAll("[data-studio-tab]").length`)) === 3 && (await evaluate(`document.getElementById("badgeSpecs").textContent`)) === `${SPEC_COUNT} Kiro Specs`, "a tab was added or #badgeSpecs changed");
      });
    }
    // ---- 6. Final layout sweep with the results on screen ----
    for (const vp of VIEWPORTS) {
      await step(`result layout ${vp.width}x${vp.height}: no overflow with a finished resurrection on screen`, async () => {
        await load(vp);
        await evaluate(`(() => { const s = document.getElementById("presetSelect"); s.value = "es5-string-hash"; s.dispatchEvent(new Event("change")); document.getElementById("runBtn").click(); return true; })()`);
        await waitFor(`window.__e2e.results.some((r) => r.name === "stringHash32" && r.success)`, "the stringHash32 result", 90_000);
        await waitFor(`!document.getElementById("perfBadge").hidden`, "the Perf Parity chip", 30_000);
        const l = await evaluate(LAYOUT);
        check(l.scrollWidth <= l.vw, `scrollWidth ${l.scrollWidth} > viewport ${l.vw}`);
        check(l.offenders.length === 0, `elements past the right edge: ${l.offenders.join(", ")}`);
      });
    }
  } catch (err) {
    failures.push(`setup: ${err.message}`);
    console.log(`  FAIL  setup: ${err.message}`);
  } finally {
    browser?.cdp.close();
    if (browser) killTree(browser.child);
    await studio?.close().catch(() => undefined);
    await sleep(300);
    try {
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch {
      console.log(`e2e-smoke: could not remove ${profileDir}`);
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const unique = [...new Set(browserErrors)];
  if (unique.length) for (const e of unique) console.log(`  browser error: ${e}`);
  if (failures.length === 0 && unique.length === 0) {
    console.log(`e2e-smoke: PASSED (${checks} checks, 0 browser errors, ${seconds} s)`);
    return 0;
  }
  console.log(`e2e-smoke: FAILED (${failures.length} failed step(s), ${unique.length} browser error(s), ${seconds} s)`);
  return 1;
}

const isMain = process.argv[1] !== undefined && nodePath.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const code = await main().catch((err) => {
    console.error(`e2e-smoke: ${err instanceof Error ? err.stack : String(err)}`);
    return 1;
  });
  process.exit(code);
}
