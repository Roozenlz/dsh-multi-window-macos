# dsh-multi-window-macos

[简体中文](./README.md) · English

**Open any DSH conversation in its own native macOS window, so you can watch several sessions at once.**

[![license](https://img.shields.io/badge/license-MIT-green?style=flat-square)](./LICENSE)

This plugin targets the **macOS desktop client** of DSH.

---

## What it does

The DSH desktop shell manages a single main window by default. This plugin adds **Open in new window** to a Session's context menu:

- The Host spawns a **separate Electron window** that loads the exact same Web UI as the main window and anchors it to the Session you picked through the URL hash `#dsh-window=<session id>`.
- The window is the **complete, interactive DSH UI** — sidebar, plugins, skills, scheduled tasks, context insights, every button — because it loads the same frontend.
- Each window uses its own `--user-data-dir`, so localStorage, sign-in state and scroll position never collide; closing it leaves the main window untouched and vice versa.
- Choosing the same Session again only **focuses the existing window** instead of opening a second one.
- The window title (used only as the window-manager / accessibility name) is the Session title.

## Requirements

- **macOS** (Apple Silicon / Intel)
- **DSH desktop client 0.3.0-rc.1 or newer** (`engines.dsh` requires `^0.3.0-rc.1`)
- The system `rsync` and `codesign` (both ship with macOS)

## Install

Install from npm (package name `dsh-multi-window-macos`), or in DSH go to **Settings → Plugins → Add local directory** and pick this folder; then **restart the DSH desktop app**.

After installing, right-click any Session → **Open in new window**.

## Window behavior

- **Hidden title bar**: the `hiddenInset` style — no text title, with the traffic lights floating in the top-left of the content area.
- **Drag and zoom**: the top strip and the Session header are draggable; double-clicking empty space there toggles between the standard size and filling the screen (macOS native *zoom*, **not** fullscreen). Interactive controls in the sidebar top are excluded from the drag region, so clicks still work.
- **Traffic-light clearance**: the sidebar reserves 32px at the top so the logo is never hidden under the traffic lights.

## How it works

On macOS, DSH is a Developer ID + hardened-runtime `.app` bundle; launching its executable from a new path trips a code-signing check and crashes, so the installed executable cannot be reused directly. This plugin therefore:

1. On the **first** window, `rsync` a full copy of the `.app` bundle (~750 MB) into the temp directory;
2. Remove the original `app.asar` and drop in a minimal custom Electron main process (`Resources/app/main.js`) plus a minimal preload that only exposes a zoom helper;
3. Strip `ElectronAsarIntegrity` from `Info.plist` and **ad-hoc re-sign** the bundle (`codesign --deep`, without hardened runtime) so it can launch from the new path;
4. Write a `.built` marker when done; every later window **reuses** the same runtime.

The authenticated URL is obtained from DSH 0.3's `webserver/entry-url` event; the client menu uses the 0.3 Slots API.

## Performance and stability

- All copy/remove/sign/plist work runs through **asynchronous child processes**, so the DSH main thread is never blocked.
- No background prewarm: the runtime is built on demand on the first click, avoiding startup races or a fatal load failure.
- An interrupted build is rebuilt automatically because the `.built` marker is missing.

## Known limits

- **The first window is slow**: it copies ~750 MB of Electron framework and re-signs it (a few seconds). Later windows open instantly.
- **Each window is a full frontend cold start**, which triggers DSH's frontend load and some third-party plugins' settings computation. If `experimental-inspector` is installed you may see `Main thread stall` diagnostics — that is DSH's own performance monitor recording the cold-start spike, it does not affect function; raise that plugin's `stallThresholdMs` (default 200 ms) to reduce the noise.
- **Tokens are regenerated when DSH restarts**, so already-open windows must be reopened.
- **macOS only**.

## Uninstall

Remove the plugin in DSH **Settings → Plugins**, or delete its local-directory dependency from the profile. The temp runtime and per-Session profiles live under the system temp dir as `dsh-multi-window-macos-runtime` and `dsh-multi-window-macos-profiles`, and can be deleted manually.

## Releasing (maintainers)

New versions are published automatically to the official npm registry by GitHub Actions (`.github/workflows/publish.yml`), triggered when a **GitHub Release** is published.

It uses **Trusted Publishing (OIDC)**: no npm token is stored in the repository — GitHub Actions exchanges an OIDC token with npm for short-lived credentials and attaches provenance automatically. This requires a Trusted Publisher to be configured on npm for this package (Repository `Roozenlz/dsh-multi-window-macos`, Workflow `publish.yml`).

To release:

1. Bump `version` in `package.json` (e.g. `1.0.1`).
2. Commit and push to `main`.
3. Create a GitHub **Release** with tag `v<version>` (e.g. `v1.0.1`).
4. After verifying the tag matches `package.json`, the workflow publishes to npm via OIDC.

## License

[MIT](./LICENSE)
