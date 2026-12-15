# Orca

## 描述

Orca IDE 主程式（stablyai/orca）。對本 plugin 而言是「第三方系統」型 Actor：它啟用 / 停用 worker、
在啟動 agent 前呼叫 `agent.launch.before` hook，並送出 workspace 事件。

## 關鍵屬性

- 啟用 plugin：呼叫 worker 的 `activate(orca)`；停用時呼叫 `deactivate()`。
- `agent.launch.before` hook：每次在任何地方（新分頁、建立 workspace、CLI、automation、orchestration 派出的 worker）
  啟動 agent 前觸發，帶 `agent`、`workspaceId`、`workspaceKind`、`command`、`env`。
  Hook 預設 `onError: pass`：**2 秒內沒回應、throw 或崩潰都視為通過**（照原指令啟動）。
- 事件：`workspace.created`、`workspace.removed`、`workspace.changed`（聚焦的 workspace 改變）。
- Host API（plugin 呼叫 Orca）：`workspace.list`（含 `hostId`）、`workspace.readContext`、`project.list`、`statusBar.update`、`orca.storage`。
- Orca CLI（`orca worktree show / list`，Linux 為 `orca-ide`）：唯一能查出「哪個 workspace 派出了哪個」的來源。

## 相依的外部系統（非 Actor，是被呼叫的 Gateway）

| 系統 | plugin 怎麼用 |
|------|--------------|
| ccswap | `list --json`、`map`、`unmap`、`add`、`codex add`、`agy add`、`relogin`、`<sub> --help`；讀 `mappings.json`、`sequence.json` |
| Claude Code CLI | `claude auth status --json`、`claude auth login [--email]`（暫時 `CLAUDE_CONFIG_DIR`） |
| Codex CLI | `codex login status`、`codex login -c cli_auth_credentials_store="file"`（暫時 `CODEX_HOME`） |
| uv / pipx / astral.sh 安裝程式 | 自動安裝 ccswap |
| git | `git rev-parse --git-common-dir` 找 worktree 的原 repo |
