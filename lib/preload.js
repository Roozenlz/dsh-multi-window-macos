// Sidecar preload — deliberately minimal.
//
// It only exposes a zoom helper used by our injected double-click handler.
// It must NOT set html[data-platform=darwin]: that would switch the Web UI into
// desktop mode, which expects a full native IPC bridge (dshDesktop.keyboard,
// boot channels, etc.) that a standalone window does not have, and the plugins
// would fail to load.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("__dshWindowZoom", () => {
  ipcRenderer.send("dsh-window:zoom");
});
