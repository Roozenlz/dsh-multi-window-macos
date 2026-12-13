// dsh-multi-window-macos — Client half.
// Adds "Open in new window" to a Session's context menu and anchors a raised
// window to the Session carried in the URL hash. Adapted to DSH 0.3 slot API.
window.__ModuleLoader__.load({
  id: "@local/dsh-multi-window-macos",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require("react");
    const primitives = require("@deepseek-ai/dsh-client-ui-primitives");

    const NS = "multi-window-macos";
    const zh = {
      "menu.openInWindow": "在独立窗口中打开",
      "toast.openFailed": "无法打开独立窗口，请稍后再试",
    };
    const en = {
      "menu.openInWindow": "Open in new window",
      "toast.openFailed": "Could not open the window. Try again.",
    };
    const OPEN_ROUTE = "/api/multi-window.open";
    const ANCHOR_KEY = "dsh-window";
    const CORRECT_DEADLINE_MS = 8e3;
    const CORRECT_INTERVAL_MS = 300;
    const CORRECT_HOLD_MS = 3e3;

    let failure = null;
    let failureSeq = 0;
    const listeners = new Set();
    const publish = (notice) => { failure = notice; for (const l of listeners) l(); };
    const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
    const readFailure = () => failure;

    function FailureToast() {
      const notice = React.useSyncExternalStore(subscribe, readFailure);
      if (notice === null) return null;
      return React.createElement("div", {
        style: {
          position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)",
          zIndex: 99999, padding: "10px 16px", borderRadius: 8,
          background: "var(--dsw-alias-bg-elevated, #2a2a2d)",
          color: "var(--dsw-alias-fg-default, #fff)",
          boxShadow: "0 4px 20px rgba(0,0,0,.4)", fontSize: 13,
        },
      }, notice.text);
    }

    function anchoredSessionId() {
      return new URLSearchParams(location.hash.slice(1)).get(ANCHOR_KEY) ?? undefined;
    }

    function followAnchor(ctx, sessionId) {
      const workspace = ctx.get("uiWorkspace");
      let done = false, timer, attempts = 0;
      const maxAttempts = Math.ceil(CORRECT_DEADLINE_MS / CORRECT_INTERVAL_MS);
      const finish = () => { done = true; if (timer !== undefined) clearTimeout(timer); };
      const step = () => {
        if (done) return;
        attempts += 1;
        try { workspace.openSession(sessionId); } catch {}
        if (attempts >= maxAttempts) { finish(); return; }
        timer = setTimeout(step, CORRECT_INTERVAL_MS);
      };
      // 启动恢复（boot restore）会稍后才落下，所以延迟一小段再开始纠偏。
      timer = setTimeout(step, 400);
      const yieldToReader = () => finish();
      if (typeof document !== "undefined") {
        document.addEventListener("pointerdown", yieldToReader, { capture: true, once: true });
        document.addEventListener("keydown", yieldToReader, { capture: true, once: true });
      }
      return () => {
        finish();
        if (typeof document !== "undefined") {
          document.removeEventListener("pointerdown", yieldToReader, { capture: true });
          document.removeEventListener("keydown", yieldToReader, { capture: true });
        }
      };
    }

    const inject = ["slots", "locale", "uiWorkspace", "sessions"];

    function apply(ctx) {
      ctx.effect(() => {
        const a = ctx.locale.register(NS, "zh", zh);
        const b = ctx.locale.register(NS, "en", en);
        return () => { a(); b(); };
      }, "multi-window-macos: dictionaries");
      const t = ctx.locale.bind(NS);

      const openInWindow = async (sessionId, title) => {
        const query = new URLSearchParams({ session: sessionId });
        if (typeof title === "string" && title !== "") query.set("title", title);
        try {
          const response = await fetch(`${OPEN_ROUTE}?${query}`);
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(body.error ?? `open route failed (${response.status})`);
          }
        } catch (error) {
          console.error("multi-window-macos: cannot open the window", error);
          publish({ text: t("toast.openFailed"), seq: ++failureSeq });
          setTimeout(() => publish(null), 6000);
        }
      };

      ctx.slots.inject("shell.overlay", () => ctx.slots.register(
        { name: "shell.overlay", id: "multi-window-macos.failure-toast" },
        FailureToast,
      ));

      ctx.slots.inject("sidebar.workspaces.session.menu.item", () => ctx.slots.register(
        { name: "sidebar.workspaces.session.menu.item", id: "open-window-macos", order: 500 },
        ({ sessionId, displayTitle, useMenuOpenState }) => {
          const [, setMenuOpen] = useMenuOpenState();
          return React.createElement(primitives.MenuItemButton, {
            icon: React.createElement(primitives.IconRightUpOutlineRegular, {}),
            onSelect: () => {
              setMenuOpen(false);
              void openInWindow(sessionId, displayTitle);
            },
          }, t("menu.openInWindow"));
        },
      ));

      const anchored = anchoredSessionId();
      if (anchored !== undefined) ctx.effect(() => followAnchor(ctx, anchored), "multi-window-macos: anchored session");
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
