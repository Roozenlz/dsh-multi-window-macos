// dsh-multi-window-macos — Host half.
//
// macOS port of dsh-multi-window. The Windows original rebuilds the Electron
// payload next to the executable (hard links, .exe/.dll, junctions). That does
// not work on macOS: DSH is a Developer ID + hardened-runtime .app bundle, and
// launching its executable from a new path crashes a code-signing CHECK. We
// therefore build the sidecar once by copying the whole .app bundle into a temp
// directory, replacing Contents/Resources/app with our own tiny Electron main
// process, and ad-hoc re-signing it (--deep, no hardened runtime). Later windows
// reuse the same runtime.
//
// The sidecar is a separate Electron GUI process. It inherits no
// ELECTRON_RUN_AS_NODE (removed below), so it starts as an app, loads the real
// DSH Web UI with this Host's authenticated URL, and anchors to a Session via
// the #dsh-window hash. The Client half selects that Session on boot.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const name = "multi-window-macos";
export const OPEN_PATH = "/api/multi-window.open";
export const inject = ["connection", "webServer", "sessions"];

const here = dirname(fileURLToPath(import.meta.url));

/** One shared runtime + one Chromium profile per Session. */
const RUNTIME_DIR = join(tmpdir(), "dsh-multi-window-macos-runtime");
const PROFILES_DIR = join(tmpdir(), "dsh-multi-window-macos-profiles");
const BUNDLE_NAME = "DSH Window.app";
const READY_MARKER = join(RUNTIME_DIR, ".built");
const APP_MANIFEST = '{"name":"dsh-window","version":"0.1.0","private":true,"main":"main.js"}\n';
const ENTITLEMENTS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>com.apple.security.cs.disable-library-validation</key><true/>
<key>com.apple.security.cs.allow-jit</key><true/>
<key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
</dict></plist>
`;

/** sessionId -> pid of the window already raised for it. */
const running = new Map();

/** The authenticated entry URL captured from webserver/entry-url, refreshed on each emit. */
let authenticatedBase = undefined;

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function appBundlePath() {
  // process.execPath = /Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness
  // Walk up to the .app bundle root.
  const contents = dirname(dirname(process.execPath));
  return dirname(contents);
}

function executableIn(bundle) {
  return join(bundle, "Contents", "MacOS", "DeepSeek Harness");
}

/** Run a child process asynchronously; resolve with { status, stderr }. */
function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => resolve({ status: -1, stderr: String(error) }));
    child.on("close", (status) => resolve({ status: status ?? -1, stderr }));
  });
}

/** Serialise concurrent builds into one promise. */
let buildPromise = undefined;

/**
 * Build the sidecar .app once, asynchronously. Copies the whole source bundle
 * (Frameworks, Resources, helper apps, executable), swaps in our main.js,
 * removes the asar integrity requirement, then ad-hoc re-signs so it can launch
 * from a fresh path. All heavy I/O is async so the Host main thread never
 * stalls. Returns the sidecar executable path.
 */
export function ensureRuntime() {
  const override = process.env.DSH_MULTI_WINDOW_MACOS_EXE;
  if (override !== undefined && override !== "") return override;

  const target = join(RUNTIME_DIR, BUNDLE_NAME);
  const exe = executableIn(target);
  const mainJs = join(target, "Contents", "Resources", "app", "main.js");
  const preloadJs = join(target, "Contents", "Resources", "app", "preload.js");
  // Reuse only a complete runtime. A marker file written last guarantees this;
  // a partial/interrupted build must be rebuilt.
  if (existsSync(exe) && existsSync(mainJs) && existsSync(preloadJs) && existsSync(READY_MARKER)) return exe;
  if (buildPromise !== undefined) return buildPromise;
  buildPromise = buildRuntime(target, exe).finally(() => { buildPromise = undefined; });
  return buildPromise;
}

async function buildRuntime(target, exe) {
  const readyMarker = READY_MARKER;

  const source = appBundlePath();
  if (!existsSync(join(source, "Contents", "Info.plist")) || !existsSync(executableIn(source))) {
    const error = new Error(`no DSH .app bundle at ${source}`);
    error.hint = "start from the DSH desktop app, or point DSH_MULTI_WINDOW_MACOS_EXE at a window executable";
    throw error;
  }

  // Heavy operations are async. A stale marker means an interrupted build.
  if (existsSync(RUNTIME_DIR)) await run("rm", ["-rf", RUNTIME_DIR]);
  mkdirSync(RUNTIME_DIR, { recursive: true });

  // Copy the bundle with rsync, which preserves the framework symlink
  // structure. cpSync dereferences those symlinks and fails with ENOTDIR.
  const rsync = await run("rsync", [
    "-a",
    "--exclude", "Contents/Resources/runtime/",
    source + "/", target + "/",
  ]);
  if (rsync.status !== 0) {
    const error = new Error(`rsync failed: ${rsync.stderr}`);
    error.hint = "rsync must be available on macOS";
    throw error;
  }

  // Remove the original asar (our app/ directory takes over). Electron prefers
  // app.asar over app/, so it must actually be gone.
  const resources = join(target, "Contents", "Resources");
  for (const name of ["app.asar", "app.asar.unpacked", "default_app.asar"]) {
    await run("rm", ["-rf", join(resources, name)]);
  }

  const infoPath = join(target, "Contents", "Info.plist");
  try {
    // Remove the asar-integrity key with a real plist parser so the file stays
    // valid. A regex edit once corrupted the plist and broke helper discovery.
    const py = `
import plistlib, sys
p = sys.argv[1]
with open(p, "rb") as f:
    data = plistlib.load(f)
data.pop("ElectronAsarIntegrity", None)
with open(p, "wb") as f:
    plistlib.dump(data, f)
`;
    const result = await run("/usr/bin/python3", ["-c", py, infoPath]);
    if (result.status !== 0) throw new Error(result.stderr);
  } catch {}

  const appDir = join(resources, "app");
  mkdirSync(appDir, { recursive: true });
  writeFileSync(join(appDir, "package.json"), APP_MANIFEST);
  writeFileSync(join(appDir, "main.js"), readFileSync(join(here, "window-main.js")));
  // Minimal preload: exposes a zoom helper for double-click on the title strip.
  writeFileSync(join(appDir, "preload.js"), readFileSync(join(here, "preload.js")));

  const entitlementsPath = join(RUNTIME_DIR, "entitlements.plist");
  writeFileSync(entitlementsPath, ENTITLEMENTS);

  // Ad-hoc re-sign the executable with the needed entitlements, then the whole
  // bundle deeply. No hardened runtime option, so a fresh path is accepted.
  const signExe = await run("codesign", ["--force", "--sign", "-", "--entitlements", entitlementsPath, exe]);
  if (signExe.status !== 0) {
    const error = new Error(`codesign failed for executable: ${signExe.stderr}`);
    error.hint = "codesign must be available (Xcode command line tools)";
    throw error;
  }
  const signApp = await run("codesign", ["--force", "--deep", "--sign", "-", target]);
  if (signApp.status !== 0) {
    const error = new Error(`codesign failed for bundle: ${signApp.stderr}`);
    error.hint = "check that the temp directory allows signing";
    throw error;
  }

  if (!existsSync(exe)) {
    const error = new Error(`cannot build the window runtime in ${RUNTIME_DIR}`);
    error.hint = "check that the temporary directory is writable and has room for the Electron app";
    throw error;
  }
  // Written last: its presence means the runtime is fully built and signed.
  writeFileSync(readyMarker, "ok\n");
  return exe;
}

function windowProfile(session) {
  const safe = session.replace(/[^A-Za-z0-9_.-]/gu, "_").slice(0, 64);
  const dir = join(PROFILES_DIR, safe === "" ? "shell" : safe);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function spawnWindow(executable, url, profile, onExit) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_INTERNAL_TESTS;
  const child = spawn(executable, [`--user-data-dir=${profile}`, url], {
    detached: true,
    stdio: "ignore",
    env,
  });
  if (typeof onExit === "function") child.on("exit", onExit);
  child.unref();
  return child.pid;
}

function anchorUrl(session, title) {
  const url = new URL(authenticatedBase ?? "");
  if (session !== undefined) {
    const anchor = new URLSearchParams({ "dsh-window": session });
    if (title !== undefined && title !== "") anchor.set("title", title);
    url.hash = anchor.toString();
  }
  return url.href;
}

/**
 * Refresh the authenticated URL on demand by asking the web app to publish its
 * entry URLs, then reading the token-bearing one. Needed because the plugin may
 * be installed after DSH boot, so the original startup emit was missed.
 */
function refreshAuthenticatedUrl(ctx) {
  const webServer = ctx.get("webServer");
  if (webServer === undefined) return;
  const captured = [];
  const dispose = ctx.on("webserver/entry-url", (_baseUrl, entries) => {
    for (const entry of entries ?? []) {
      if (typeof entry?.url === "string" && entry.url.includes("token=")) captured.push(entry.url);
    }
  });
  try {
    ctx.emit(webServer, "webserver/entry-url", webServer.getOrigin(), []);
  } finally {
    dispose();
  }
  if (captured.length > 0) authenticatedBase = captured[0];
}

export async function openWindowResponse(ctx, request) {
  const url = new URL(request.url);
  const sessions = url.searchParams.getAll("session");
  if (sessions.length > 1 || sessions[0] === "") {
    return Response.json({ error: "session must appear at most once" }, { status: 400 });
  }
  const titles = url.searchParams.getAll("title");
  if (titles.length > 1) return Response.json({ error: "title must appear once" }, { status: 400 });
  const session = sessions[0];
  const title = titles[0];

  if (authenticatedBase === undefined) {
    refreshAuthenticatedUrl(ctx);
    if (authenticatedBase === undefined) {
      return Response.json({ error: "the authenticated URL is not ready", hint: "wait for the web UI to finish booting" }, { status: 503 });
    }
  }

  let executable;
  try {
    executable = await ensureRuntime();
  } catch (error) {
    return Response.json({ error: `the window runtime is unavailable: ${error.message}`, hint: error.hint ?? "see the plugin README" }, { status: 503 });
  }
  if (!existsSync(executable)) {
    return Response.json({ error: `window executable missing: ${executable}` }, { status: 503 });
  }

  const target = anchorUrl(session, title);
  const profile = windowProfile(session ?? "default");

  let pid;
  let focused = false;
  try {
    const known = session === undefined ? undefined : running.get(session);
    if (known !== undefined && alive(known)) {
      spawnWindow(executable, target, profile);
      focused = true;
      pid = known;
    } else {
      let started;
      const onExit = session === undefined
        ? undefined
        : () => { if (running.get(session) === started) running.delete(session); };
      started = spawnWindow(executable, target, profile, onExit);
      pid = started;
      if (session !== undefined && pid !== undefined) running.set(session, pid);
    }
  } catch (error) {
    return Response.json({ error: `cannot start the window: ${String(error)}` }, { status: 500 });
  }
  return Response.json({ url: target, session, pid, focused });
}

export function apply(ctx) {
  // Capture this Host's authenticated URL whenever the web app publishes it.
  ctx.on("webserver/entry-url", (baseUrl, entries) => {
    const entry = (entries ?? []).find((e) => typeof e?.url === "string" && e.url.includes("token="));
    if (entry !== undefined) authenticatedBase = entry.url;
    else if (typeof baseUrl === "string" && baseUrl !== "") authenticatedBase = baseUrl;
  });

  ctx.effect(() => ctx.connection.fetch.register({
    path: OPEN_PATH,
    methods: ["GET"],
    requestBody: "buffered",
    fetch: (request) => openWindowResponse(ctx, request),
  }), "multi-window-macos: open route");
}
