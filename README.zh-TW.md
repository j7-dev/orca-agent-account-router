# Agent Account Router

[English](README.md) · **繁體中文**

![Agent Account Router](assets/cover.png)

一個 [Orca](https://github.com/stablyai/orca) plugin：讓每個**專案、目錄、Orca bot** 使用各自的 **Claude Code** 或 **Codex** 帳號。Orca 派發出去的 worker（orchestration、automation、子 worktree）會沿用派它的上層 workspace 的帳號。

帳號由第三方多帳號工具 [ccswap](https://github.com/errhythm/ccswap) 管理，plugin 會自動安裝並設定好。

<img src="docs/panel-current.png" alt="「目前」檢視：目前 workspace 的 Claude Code 與 Codex 帳號，以及綁定選單" width="340"> <img src="docs/panel-manage.png" alt="「管理」檢視：所有 Orca bot 的綁定、啟動紀錄與優先順序" width="340">

## 功能

- **把帳號綁到目錄、專案或 bot**，每種 agent 各自綁定。綁專案時，它所有的 worktree 都一起生效；綁 bot 時，它派出去的東西都生效。
- **改寫 agent 的啟動指令**。Orca 在任何地方啟動 agent 前（新分頁、建立 workspace、CLI、automation、orchestration），plugin 會先算出該用的帳號，再改成透過 ccswap 啟動：

  | Agent | Orca 原本啟動 | plugin 改成 |
  | --- | --- | --- |
  | Claude Code | `claude --model opus` | `ccswap run work@example.com -- --model opus` |
  | Codex | `codex --yolo` | `env -u CODEX_HOME ccswap codex run work@example.com -- --yolo` |

  Orca 的 agent 指令若設成 `ccswap run -- …`，plugin 會補上帳號；看不懂的自訂指令維持原樣。Windows 上啟動 Codex 時，plugin 改為從環境變數移除 `CODEX_HOME`（不用 `env -u`）。
- **讓你看得到帳號從哪來**：panel（每種 agent 各一頁）、狀態列，以及最近的啟動紀錄都會顯示。
- **自動設定**。沒有 ccswap 就自動安裝：先用 `uv tool install ccswap`，沒有 uv 就用 `pipx install ccswap`，兩者都沒有就先用 uv 官方安裝程式裝 uv。接著把這台電腦已登入的 Claude Code、Codex 帳號加進 ccswap。要加其他帳號可以在 panel 登入；登入在暫時的設定資料夾裡進行，不會改掉電腦目前的預設登入。

### 用哪個帳號

1. 目錄或專案綁定：路徑最長的那筆勝出。Orca worktree 也會比對它的原 repo。
2. 沒有的話，用派出它的上層 workspace 的綁定（最多往上 3 層）。這個查詢若逾時，啟動紀錄會註明。
3. 都沒有就用預設登入，不做任何改動。

沒有 Orca CLI 時只會失去第 2 項「沿用上層」，目錄與專案綁定仍然生效（路徑改由 Orca 的 workspace 清單取得）。

綁定的帳號若已不在 ccswap，或需要重新登入，agent 仍照綁定的帳號啟動（會啟動失敗，而不是悄悄換成別的帳號），啟動紀錄與 panel 會顯示警告。

### 支援的 agent

| Agent | 依目錄綁定 | 綁定存在哪 |
| --- | --- | --- |
| Claude Code | ✅ | ccswap 自己的目錄對應（`ccswap map`），終端機裡的 `ccswap run` 也看得到 |
| Codex | ✅ | plugin 的 storage（ccswap 沒有 Codex 的目錄對應） |
| Antigravity | ❌ 只列出帳號 | ccswap 只能切換全機共用的 Antigravity 登入，沒有只對單一程序生效的 run。ccswap 若之後加上，plugin 會自動啟用 |

## 安裝

1. 在 Orca 打開 **Settings → Plugins**，找到 **Agent Account Router** 並安裝。
2. 核准它要求的權限。它以 trusted worker 身分執行，因為要啟動 ccswap。它要求兩項權限：`workspace:read`（知道 agent 在哪個 workspace 啟動）和 `storage:own`。
3. 打開 **Agent 帳號** panel。第一次使用會顯示設定步驟卡片，全部自動進行。

需求：Orca 1.4.248 以上（macOS、Linux 或 Windows），以及 Claude Code 和／或 Codex CLI。不處理 SSH 主機上的 workspace。

## 使用

- 面板上方有「目前／管理」切換，打開時是「目前」。
- **目前**：只顯示目前 workspace 每個 agent（Claude Code / Codex）用的帳號和原因；可以綁定這個目錄或整個專案；如果這個 workspace 是 Orca bot，就直接綁這個 bot。
- **管理 → Bots／專案／其他目錄**：每列一個選單，選「未綁定」就是解除（解除一個本來就沒綁定的路徑也會成功）。「其他目錄」可以填任意絕對路徑。不支援依目錄綁定的 agent（Antigravity）會被拒絕。
- **管理 → 帳號**：新增帳號（瀏覽器會開登入頁），或替過期的帳號重新登入。Codex 重新登入必須是同一個 email。停用 plugin 會停止進行中的設定工作。
- 綁定只影響**之後**啟動的 agent；已經在跑的不會換帳號。
- 移除 plugin 後，Claude Code 的綁定仍留在 ccswap（終端機的 `ccswap run` 照樣套用，可用 `ccswap unmap <路徑>` 移除）；Codex 的綁定存在 plugin storage，會跟著 plugin 一起消失。

### 遠端 workspace（SSH 主機、配對的 Orca 主機）

plugin 讀的是它所在那台電腦的 bot、ccswap 綁定與 DeepSeek 規則。在其他主機上的 workspace，帳號由
**那台主機上安裝的 plugin** 決定，所以那台也要安裝並核准。聚焦的 workspace 在遠端時，面板會直接說明
（不會顯示成「未綁定」），狀態列顯示「帳號：由遠端決定」，在那裡啟動的 agent 也不會被改寫。

## 隱私與會在你電腦上執行的東西

- 沒有任何追蹤或遙測，plugin 自己不會把資料送到任何地方。
- 會執行本機指令：`ccswap`、`claude auth …`、`codex login`，以及 Orca CLI 的 `orca worktree show`（用來查哪個 workspace 派出了哪個）。沒有 Orca CLI 時，無法沿用上層 workspace 的帳號。
- 第一次安裝會從 PyPI 下載 ccswap，需要時也會從 astral.sh 下載 uv。
- 登入時，瀏覽器打開的是各家自己的登入頁（claude.ai、auth.openai.com）。

## 選用：`claude` 路由器腳本

啟動時也會帶上 `CLAUDE_ROUTER_ACCOUNT`、`CLAUDE_ROUTER_VIA` 兩個環境變數，裝成 `claude` 的包裝腳本可以照著用。若腳本會讀 `~/.config/claude-router/deepseek-{paths,bots}` 的 DeepSeek 規則，panel 也會一起顯示。沒有路由器腳本時 DeepSeek 規則不生效，啟動只依綁定。兩者都不是必要的。

## 開發

```sh
orca plugin test . --json
orca plugin check . --json
orca plugin validate . --json
npx -p typescript@5 tsc -p . --noEmit
```

測試不會安裝或改動 ccswap。

## 授權

MIT。與 Anthropic、OpenAI、Google 及 ccswap 作者無關。
