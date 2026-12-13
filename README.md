# dsh-multi-window-macos

简体中文 · [English](./README.en.md)

**在独立的原生 macOS 窗口中打开任意 DSH 会话，同时查看多个会话。**

[![license](https://img.shields.io/badge/license-MIT-green?style=flat-square)](./LICENSE)

本插件面向 DSH 的 **macOS 桌面客户端**。

---

## 它做什么

DSH 桌面外壳默认只管理一个主窗口。本插件在会话右键菜单中加入「**在独立窗口中打开**」：

- 由 Host 进程 **spawn 一个独立的 Electron 窗口**，加载与主窗口完全相同的 Web UI，并通过 URL hash `#dsh-window=<session id>` 定位到你选中的会话。
- 窗口是**完整、可交互的 DSH 界面**——侧边栏、插件、技能、自动化任务、上下文洞察，所有按钮俱全，因为加载的就是同一份前端。
- 每个窗口使用独立的 `--user-data-dir`，localStorage、登录态、滚动位置互不冲突；关闭窗口不影响主窗口，反之亦然。
- 同一会话再次点击只**聚焦已有窗口**，不会重复打开。
- 窗口标题（仅作为窗口管理器/无障碍名称）等于会话标题。

## 环境要求

- **macOS**（Apple Silicon / Intel）
- **DSH 桌面客户端 0.3.0-rc.1 或更高**（本插件 `engines.dsh` 要求 `^0.3.0-rc.1`）
- 系统自带 `rsync` 与 `codesign`（macOS 默认提供）

## 安装

从 npm 安装（包名 `dsh-multi-window-macos`），或在 DSH **设置 → 插件 → 添加本地目录** 选择本文件夹；然后重启 DSH 桌面应用。

安装后，右键任意会话 →「在独立窗口中打开」。

## 窗口行为

- **隐藏式标题栏**：采用 `hiddenInset` 风格——无文字标题，红绿灯（关闭/最小化/缩放）浮在内容区左上角。
- **拖动与缩放**：顶部与会话标题栏是可拖拽区域，可拖动窗口；双击顶部空白处可在标准尺寸与「填满屏幕」之间切换（macOS 原生 zoom，**非**全屏）。侧栏顶部的交互控件被排除在拖拽区之外，点击不受影响。
- **红绿灯留白**：侧栏顶部预留 32px，避免 logo 被红绿灯遮挡。

## 实现原理

macOS 的 DSH 是 Developer ID + hardened runtime 的 `.app` bundle，从新路径启动其可执行文件会触发代码签名校验而崩溃，因此不能直接复用安装路径下的可执行文件。本插件改为：

1. **首次开窗时**用 `rsync` 完整复制整个 `.app` bundle 到临时目录（约 750 MB）；
2. 删除原 `app.asar`，替换为极简的自定义 Electron 主进程（`Resources/app/main.js`）与一个仅暴露 zoom 助手的最小 preload；
3. 移除 Info.plist 的 `ElectronAsarIntegrity`，用 **ad-hoc 签名（`codesign --deep`，去掉 hardened runtime）** 重新签名，使其能从新路径启动；
4. 用 `.built` 标记文件表示构建完成，后续所有窗口**复用**同一运行时。

认证 URL 通过 DSH 0.3 的 `webserver/entry-url` 事件获取；客户端菜单适配 0.3 的 Slots API。

## 性能与稳定性

- 运行时的复制、删除、签名、Info.plist 处理**全部使用异步子进程**，不阻塞 DSH 主线程。
- 不做后台预热：运行时仅在首次点击时按需构建，避免 Host 启动早期出现竞态或致命加载失败。
- 构建中断会因缺少 `.built` 标记而在下次自动重建。

## 已知限制

- **首次开窗较慢**：需要一次性复制约 750 MB 的 Electron 框架并重签名（数秒），后续窗口秒开。
- **每个窗口是一次完整的前端冷启动**：会触发 DSH 前端加载与部分第三方插件的 settings 计算。若你的 DSH 装了 `experimental-inspector`，可能看到 `Main thread stall` 这类诊断日志——那是 DSH 自带的性能监控在记录冷启动尖峰，不影响功能；可将该插件的 `stallThresholdMs` 调高（默认 200ms）以减少提示。
- **令牌随 DSH 重启而变**：DSH 重启后，已打开的窗口需要重新打开。
- **仅支持 macOS**。

## 卸载

在 DSH **设置 → 插件** 中移除本插件，或删除 profile 中对应的本地目录依赖。临时运行时与各会话 profile 位于系统临时目录下的 `dsh-multi-window-macos-runtime` 与 `dsh-multi-window-macos-profiles`，可手动删除。

## 发布（维护者）

发布新版本由 GitHub Actions 自动完成（`.github/workflows/publish.yml`），在 **发布 GitHub Release** 时触发，自动 `npm publish` 到 npm 官方仓库。

采用 **Trusted Publishing（OIDC）**：无需在仓库里存放任何 npm 令牌——GitHub Actions 通过 OIDC 向 npm 换取短期凭据，并自动附带 provenance 证明。这需要 npm 侧为该包配置信任发布者（Repository 为 `Roozenlz/dsh-multi-window-macos`，Workflow 为 `publish.yml`）。

发布步骤：

1. 修改 `package.json` 的 `version`（如 `1.0.1`）。
2. 提交并推送到 `main`。
3. 在 GitHub 上创建对应的 **Release**，标签为 `v<version>`（如 `v1.0.1`）。
4. 工作流校验标签与 `package.json` 版本一致后，通过 OIDC 发布到 npm。

## 许可

[MIT](./LICENSE)
