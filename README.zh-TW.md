# Agent Account Router（Orca plugin）

讓不同的**專案 / 目錄 / Orca bot** 使用不同的 **Claude Code / Codex / Antigravity** 帳號（每種 agent 各自綁定），Orca 派發出去的 worker 也沿用派它的上層的帳號。帳號由 [ccswap](https://github.com/errhythm/ccswap) 管理，plugin 會自己安裝與設定。

## 第一次使用（全自動）

不用先裝任何東西，也不用開終端機：

1. 啟用 plugin 後，worker 會自動檢查 ccswap；沒有就自動安裝（有 uv 用 `uv tool install ccswap`，否則有 pipx 用 pipx，兩者都沒有就先用 uv 官方安裝程式裝 uv）。第一次會一併下載 Python 3.12+，不必自己裝。
2. 自動把這台電腦目前登入 Claude Code 的帳號加進 ccswap（`ccswap add`）。
3. 要加其他帳號：panel「帳號」分頁按「新增 Claude 帳號」→ 瀏覽器開登入頁 → 登入完成就加好了。登入在暫時的設定資料夾裡進行，不會改掉這台電腦預設登入的帳號。
4. 帳號過期：同一頁按「重新登入」（`ccswap relogin`）。

自動安裝失敗時每天最多再自動試一次；panel 的「自動安裝並設定」按鈕可隨時手動重試，詳細紀錄會顯示在 panel 裡。

## 運作方式

| 層 | 做什麼 |
| --- | --- |
| 綁定資料 | ccswap 的目錄對應（`ccswap map` / `ccswap unmap`）。綁 bot = 綁 `~/.orca/bots/<slug>`；綁專案 = 綁原 repo 路徑（所有 worktree 一起生效）。 |
| Hook（`agent.launch.before`） | Orca 啟動任何 Claude agent 前（新分頁、建立 workspace、CLI、automation、orchestration 派發）算出帳號，把啟動指令改成 `ccswap run <帳號> -- …`。Orca「Claude command」設成 `ccswap run -- …` 的也會補上帳號。看不懂的自訂指令不改。 |
| 環境變數 | 另外帶 `CLAUDE_ROUTER_ACCOUNT`、`CLAUDE_ROUTER_VIA`，給（選用的）`~/.local/bin/claude` 路由器腳本用。沒有路由器也能運作。 |

優先順序：DeepSeek 規則（`~/.config/claude-router/deepseek-*`，有才算）> 目錄 / 專案綁定（最長前綴）> 沿用派出它的上層 workspace（最多 3 層）> Orca 預設帳號。

上下層關係用 `orca worktree show --json` 的 `parent.selector` 查，查過的存在 plugin storage，hook 不必每次問 Orca。

## 支援的 agent

| Agent | Orca agent id | 依目錄綁定 | 綁定存在哪 | 啟動時改寫成 |
| --- | --- | --- | --- | --- |
| Claude Code | `claude` | ✅ | ccswap `mappings.json`（`ccswap map`，終端機的 `ccswap run` 也看得到） | `ccswap run <帳號> -- …` |
| Codex | `codex` | ✅ | plugin storage（ccswap 沒有 Codex 的 map） | `env -u CODEX_HOME ccswap codex run <帳號> -- …` |
| Antigravity | `antigravity` | ❌（只顯示帳號） | — | 不改寫 |

- Codex：Orca 自己的 Codex 帳號功能會設 `CODEX_HOME`，而 `ccswap codex run` 拒絕繼承的 `CODEX_HOME`，所以前面加 `env -u CODEX_HOME`。只對 Orca 啟動的 Codex 生效（終端機手打 `codex` 不經過 plugin）。
- 新增 Codex 帳號：panel → Codex → 帳號 →「新增 Codex 帳號」，在暫時的 `CODEX_HOME` 跑 `codex login`（檔案憑證），再 `ccswap codex add`；不影響 `~/.codex` 目前的登入。若 ccswap 還沒有任何 Codex 帳號，plugin 會自動匯入目前的 Codex 登入。
- Antigravity：ccswap 只有全機切換（`ccswap agy switch`，Linux 上還被擋），沒有單一程序用指定帳號的 `agy run`，無法依目錄綁定。panel 會顯示原因；哪天 ccswap 加了 `agy run`，plugin 會自動偵測並啟用。
- DeepSeek 規則只作用於 Claude Code。

## Panel

- 第一次使用：設定步驟與進度（安裝、登入、加入帳號）。
- 目前 workspace：生效帳號與來源；可綁定此目錄、綁定整個專案、解除。
- 分頁：Bots、專案、其他目錄（可新增任意路徑）、啟動紀錄（最近 50 次）、帳號（新增帳號、重新登入）。
- 狀態列顯示目前 workspace 用哪個帳號。

## 注意

- 綁定只影響「之後」啟動的 Claude；已經在跑的不會換帳號。
- 同一個終端機裡 Claude 再開的 Claude（subagent、`claude -p`）沿用同一個帳號。
- DeepSeek 規則只看 workspace 自己，不往下傳給它派出的 worker。
- 只在本機（非 SSH）workspace 上判斷。
- 測試時（`orca plugin test`）不會自動安裝或改動 ccswap。

## 開發

```sh
orca plugin test . --json
orca plugin check . --json
orca plugin validate . --json
npx -p typescript@5 tsc -p . --noEmit
```
