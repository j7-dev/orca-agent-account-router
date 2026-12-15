# 實作計劃：Agent Account Router — 測試回補與 17 條 `@pending` 規則

> 產出者：planner（2026-12-15）。依據：`specs/plans/reverse-spec/execution-plan.md`、`specs/clarify/2026-12-15-2049.md`（Q1–Q19 裁決）、
> `specs/features/**/*.feature`（22 檔、155 條 Rule，其中 17 條 `@pending`）、`specs/api.yml`、`specs/erm.dbml`、`specs/arguments.yml`、
> `src/*`（v0.3.3 + 未發佈的 d131aa3）、`<workspace>/.claude/rules/orca-plugin.rule.md`、skill `orca-plugin-authoring`（testing / workers-hooks / host-api）。
>
> **範圍模式：HOLD SCOPE**（範圍已由 17 條 `@pending` 與老大裁決鎖定；不新增功能）。
> 預估觸及 src 12 檔 + 新增 1 個測試工具檔 + 約 8 個新測試檔 + 規格標籤 / README，未超過 30 檔，不需暫停；
> 測試回補刻意不追求 100%（這是本計劃的縮減槓桿，見 Phase 1 優先序）。

---

## 概述

worker 目前直接執行真的 ccswap / Orca CLI / git / claude / codex，路徑（`SWAP_DIR`、`HOME`、`IS_WIN`、`POSIX`）在 module 載入時就定死，
所以 `worker.test.ts` 只能測不碰本機的行為（而且現在 activation 其實會在背景跑真的 `ccswap list --json`、`orca-ide worktree list`）。
本計劃先在 `src/system.ts` 最底層開一個**可整組替換的 `Machine` 接縫**（零行為改變），用它回補 hook / 綁定 / 設定 / 事件的核心測試，
再以 Red → Green 逐條實作 17 條 `@pending` Rule，完成後 bump 到 **0.4.0**（發佈由主窗口處理）。

## 需求重述

- **對象**：老大（plugin 作者兼使用者）與之後維護這個 plugin 的 agent。
- **要建的東西**：
  1. 可測性重構：讓測試能以假的「這台電腦」（檔案、可執行檔、子程序輸出、平台、家目錄、定時器）掛載 worker，**測試絕不 spawn 真的程序**。
  2. 為非 pending 的核心 Rule 補 worker 層測試（hook、bind/unbind、自動設定 / 設定工作、Orca 事件、state.get）。
  3. 實作 17 條 `@pending` Rule（對應裁決 Q2、Q3、Q5、Q6、Q8、Q9、Q10、Q12、Q13、Q15、Q16、Q19），每條先紅燈後綠燈，綠燈後移除 `@pending`。
- **成功的樣子**：`tsc`、`orca plugin test`、`orca plugin check`、`orca plugin validate` 全綠；`grep -rn "@pending" specs/features --include=*.feature` 只剩註解中的引用（Rule 上 0 個標籤）；
  manifest 的 `capabilities`、`hooks`、`events`、`execution` 與 0.3.3 完全相同（不需老大重新核准）；`version` = `0.4.0`。

## 已知風險（來自研究）

| # | 風險 | 來源 | 緩解 | 需求中已處理？ |
|---|------|------|------|----------------|
| R1 | `orca/testing` 的 `hooks.fire` 套用與 Orca 相同的 2 s 期限，逾時「視為通過」並只寫進 `logs`——測試若只看 `kind === 'continue'` 會把逾時誤當成功 | `.orca/types/orca-testing/index.d.ts`（`fire` 註解）、workers-hooks.md L168 | 所有 hook 測試同時斷言 `worker.logs` 不含 timeout / throw，以及改寫後的 `command` | 否 → 本計劃 testkit 提供 `fireHook()` 一併檢查 |
| R2 | `mountWorker` 接受任何 `WorkerModule` 物件（`{ default, deactivate }`），但 worker 的 `timers` 是 module 層變數，同一檔多個測試若忘了 `deactivate` 會互相干擾 / 讓 process 不結束 | `orca-testing` `WorkerModule` 型別、`src/worker.ts` L62 | testkit `mountRouter()` 回傳的 `close()` 一定 `deactivate` 並還原 Machine；`afterEach` 呼叫 | 否 → Phase 0 處理 |
| R3 | 現行 `worker.test.ts` 的 activation 會在背景執行真的 `ccswap list --json`、`ccswap codex --help`、`orca-ide worktree list`（唯讀，但違反「測試不碰本機」） | `src/worker.ts` L485–491 | Phase 1 第一步就把 `worker.test.ts` 改掛 fake Machine | 否 → Phase 1-0 |
| R4 | Windows 行為（Q9、路徑比對）在 Linux 上測：`node:path` 的 `join` / `delimiter` 是 POSIX 版，`findCli` 會組出 `C:\Users\me\.local\bin/ccswap.exe` | `src/system.ts` `findCli` / `searchPath` | `Machine.path` 欄位：真機用 `node:path`，fake win32 用 `node:path` 的 `win32` 物件（`node.d.ts` 補宣告） | 否 → Phase 0 |
| R5 | Q9：hook 從 `event.env` 刪掉 `CODEX_HOME`，在真的 Orca 是否真的讓子程序沒有這個變數，取決於 Orca 怎麼合併 `env`（文件只說 `next` 可改 `env`，且「agent 自身環境變數不會顯示」） | host-api.md L143、workers-hooks.md L172 | 測試只能驗證 hook 回傳的 `env`；在計劃中列為**需 Windows 實機人工驗證**的殘餘風險，不擋發佈 | 否 → 列入限制條件 |
| R6 | Q6：把 git 查詢納入 1.3 s 預算後，若在預算內沒查完就把 `gitRoot: null` 寫進 topology（並存進 storage），該 workspace 之後永遠失去「專案綁定」 | `src/topology.ts` `fetch` | 預算內沒查完時只用「暫定節點」回答這次 hook，git 查詢在背景繼續，完成後才寫正式節點（見 Phase 2-9） | 否 → 設計已處理 |
| R7 | Q2：若把 `workspace.list` 補來的節點寫進 topology，`ensureChain` 會因 `this.get()` 有值而**再也不向 Orca CLI 查 parent**，worker 永久失去沿用上層 | `src/topology.ts` `ensureChain` L69 | 後備節點放在 worker 自己的記憶體表（`listed`），不進 topology、不存 storage | 否 → 設計已處理 |
| R8 | Q5：worker 啟動到第一次 `ccswap list` 回來前，Codex 帳號清單是空的、Claude 帳號來自 sequence.json（沒有 needsRelogin）→ 會誤報「ccswap 沒有此帳號」 | `src/worker.ts` `reloadLocal` L131 | 快取記錄帳號清單來源（`none` / `sequence` / `ccswap`）；清單未載入時不給警告 | 否 → ASM-5 |
| R9 | Q16：安裝工作的子程序走 `run()`，`Setup` 沒有它的 handle，現行 `cancel()` 根本殺不到安裝程序；且 `deactivate()` 回傳 Promise 時真的 Orca 是否等待未知 | `src/setup.ts` `step` / `cancel`、`src/worker.ts` `deactivate` | `RunOptions.onSpawn` 交出 kill handle；`deactivate` 先同步 kill，再 await 刪暫時資料夾（就算 Orca 不等，kill 已生效） | 否 → 設計已處理 |
| R10 | Q15：Codex 登入的 email 要從暫時 `CODEX_HOME/auth.json` 的 `tokens.id_token`（JWT）解出；格式是 Codex 內部細節，可能變 | 裁決 Q15 註解「由實作決定」 | 抽成純函式 `codexEmailFromAuth(text)` 單元測試；取不到時依規格「視為不同」→ 工作 failed、不加入 ccswap（安全側） | 部分（規格已定 fallback） |
| R11 | 規格內部矛盾：`binding/解除目錄綁定.feature` 的「沒有 ccswap」Example 沒有既有綁定，套用 Q13 後會變成「成功」而不是 `unavailable` | 該 feature L22–30 vs L31–56 | Phase 2-1 一併修 Example：補上 `Given 已有以下目錄綁定（claude /home/me/DEV）`（建議預設；不改架構，不需暫停） | 否 → GAP-1 |
| R12 | Q3 落地後，既有「DeepSeek 最優先」的回歸測試若沒在 fake Machine 放路由器腳本，會在 Q3 Green 時一起變紅 | `routing/帳號解析優先序.feature` L34、launch L182 | Phase 1 寫 DeepSeek 相關測試時一律以 `routerScript: 'ok'` 佈置 | 否 → Phase 1 規約 |

未發現其他已知風險（無 npm 依賴、無網路呼叫的測試）。

## 待老大確認的假設（不擋執行，皆採建議預設；若老大推翻，只影響對應步驟）

| 代號 | 位置 | 假設（採用的預設） | 理由 |
|------|------|------|------|
| ASM-1 | Q2 | `workspace.list` 後備只要「topology 查不到 self」就啟用（包含有 Orca CLI 但查詢失敗 / 逾時的情況），不限於「完全沒有 Orca CLI」 | launch L67 Rule 已寫成「topology 與 workspace.list 都查不到才照原樣」，兩者一致 |
| ASM-2 | Q2 | 後備列以 `id` 完全相同、或 hook id 以 `::<path>` 結尾比對；只取 `hostId` 為 `local` / null 的列 | 與 `findRemote` 的 id 規則對稱 |
| ASM-3 | Q6 | 「（上層查詢逾時）」只在上下層沒查完**且**結果來源為 `default` 或 `inherited` 時附加（自己的綁定 / DeepSeek 命中時上層不影響結果，不附加） | 避免誤導；規格兩個 Example 都相容 |
| ASM-4 | Q6 | 1.3 s 預算從 hook 進入時起算，涵蓋 `remoteOf`、`reloadClaude`、`ensureChain`、Q2 後備的 git 查詢 | Q6 原意是確保 2 s 內回應 |
| ASM-5 | Q5 | 帳號清單尚未從 ccswap 載入時不發警告；「需要重新登入」只依 `ccswap list --json` 判斷 | 見 R8 |
| ASM-6 | Q5 | 警告附加在啟動紀錄 `detail`，**不**放進 `CLAUDE_ROUTER_VIA` 環境變數；文字順序：`<來源說明>（上層查詢逾時）（警告：…）<未套用原因>` | 最小變更；路由器腳本不需要警告 |
| ASM-7 | Q10 | 遠端列沒有 repo id、而查詢 id 是「裸路徑」（`r.workspaceId.endsWith('::' + id)` 的分支）時，同樣以「本機有同路徑 workspace → 判為本機」消歧 | 規格只寫路徑後綴；對稱處理 |
| ASM-8 | Q15 | email 比對不分大小寫、去頭尾空白；取不到 email 時訊息為「登入的是（無法確認的帳號），不是 <email>；未加入 ccswap」 | 規格要求取不到視為不同 |
| ASM-9 | Q19 | 只有 30 秒定時重讀改成「有變才更新」；聚焦改變、bind / unbind、啟用時維持一律更新（但會記住最後一次內容） | 規格只約束定時重讀 |
| ASM-10 | Q8 | storage key 名為 `runSupport`（`erm.dbml` 的建議名），值不合法時當作從未偵測 | erm.dbml L135 |

---

## 架構變更

| 檔案 | 變更 | Phase |
|------|------|-------|
| `src/system.ts` | 新增 `Machine` 介面、`realMachine()`、`useMachine(m): restore`；所有 spawn / fs / 平台 / 家目錄 / PATH 改經 `machine()`；常數改成函式（`home()`、`botsDir()`、`swapDir()`、`rulesDir()`、`routerLive()`、`routerMaster()`、`isWin()`），保留舊名 export（`HOME`、`BOTS_DIR`、`ROUTER_LIVE`、`ROUTER_MASTER`）指向真機值；`RunOptions.onSpawn`（Phase 2-12）；`gitRootOf(path, timeoutMs)`（Phase 2-9） | 0、2 |
| `src/node.d.ts` | 補 `node:path` 的 `win32` / `posix` 物件型別 | 0 |
| `src/setup.ts` | `spawnCommand` / `existsSync` / `mkdtemp` / `rm` / `tmpdir` / `process.platform` 改經 `machine()`；Phase 2：`reloginCodex(email)`、`codexEmailFromAuth()`、`cancel(): Promise<void>`、install 步驟可被 kill | 0、2 |
| `src/worker.ts` | `POSIX` 改為呼叫時判斷；`process.env` 改 `machine().env`；長壽命定時器改用 `machine().timers`；Phase 2 各裁決的邏輯（見逐條） | 0、2 |
| `src/testkit.ts`（新） | 測試專用、Orca 不載入（與 `fixtures.ts` 同性質）：`fakeMachine()`、`linuxBox()` / `winBox()` 預設佈置、`mountRouter()`、`fireHook()`、`waitFor()`、假 Orca CLI / git / ccswap 回應產生器 | 0 |
| `src/topology.ts` | Phase 2-9：`ensureChain` 回傳 `{ timedOut }`、暫定節點、git 查詢納入預算 | 2 |
| `src/bindings.ts` | Phase 2-1：`unbind` 以 `samePath` 找既有綁定 | 2 |
| `src/remote.ts` | Phase 2-7：`findRemote(rows, id, locals?)` 消歧；`localHosts()` | 2 |
| `src/resolve.ts` | Phase 2-4：純函式 `accountWarning()` | 2 |
| `src/protocol.ts` | Phase 2-4：`CurrentRow.warning: string \| null` | 2 |
| `src/panel.tsx` | Phase 2-4：目前帳號卡片顯示警告 | 2 |
| `src/fixtures.ts`、`src/panel.check.ts` | Phase 2-4：`warning` 欄位、新增「失效帳號」scenario | 2 |
| `specs/features/**/*.feature` | 綠燈後移除 `@pending`；修 R11 的 Example | 2 |
| `specs/erm.dbml`、`specs/api.yml` | 移除「【待實作】」字樣、補 `runSupport` 定稿 | 2 |
| `orca-plugin.json` | 只改 `version` → `0.4.0` | 3 |
| `README.md`、`README.zh-TW.md` | Q7、Q3 等文件工作（doc-updater） | 3 |

**不變**：`orca-plugin.json` 的 `execution`、`capabilities`（`workspace:read`、`storage:own`）、`hooks`（無 `onError`，維持 pass）、`events`、`contributes.panels` / `statusBarItems`；`engines.orca >=1.4.248`。

### Capability 檢查（逐條）

| 裁決 | 用到的 host API / 資源 | 需要的 capability | 已宣告？ |
|------|------|------|------|
| Q2、Q10 | `workspace.list`（host API 1.3，worker） | `workspace:read` | 是（且已以 `orca.host.has('workspace.list')` 守衛） |
| Q8 | `orca.storage` 新 key `runSupport` | `storage:own` | 是 |
| Q19 | `statusBar.update`（host API 1.2） | 不需要 | — |
| Q3、Q5、Q6、Q9、Q12、Q13、Q15、Q16 | 本機檔案 / 子程序（trusted-worker 本來就能） | 不需要 | — |

結論：**沒有任何一條需要新 capability**，manifest 不必改權限、不需老大重新核准。

---

## Phase 0 設計：`Machine` 接縫

### 為什麼選「最底層接縫」而不是把依賴注入到 `activate`

- worker、`Bindings`、`Topology`、`Setup` 都直接 import system 函式。若改成建構子注入，四個類別 + worker 的簽名都要動；
  在最底層（spawn / fs / 平台）替換，**上層所有函式（`findCcswap`、`readMappings`、`ccswapRunSupport`、`showWorktree`、`gitRootOf`、
  `routerHealth`、`readBots`、`claudeLogin`…）原封不動地被測到**，包含 `run()` 的逾時邏輯與 `.cmd` 經 cmd.exe 的分支。
- 測試直接 `mountWorker({ default: activate, deactivate })`，不必新增 `activateWith` 之類的 export。

### 介面（`src/system.ts`）

```ts
export interface ChildLike {           // spawn 回傳值裡 system/setup 用到的部分（與 node.d.ts 的 ChildProcess 一致）
  stdout: Readable; stderr: Readable; stdin: { write(d: string): boolean; end(): void } | null
  kill(): boolean
  on(event: 'error', l: (err: Error) => void): void
  on(event: 'close', l: (code: number | null) => void): void
}
export interface Machine {
  readonly fake: boolean               // fakeMachine() 為 true；realMachine() 為 false
  platform: string                     // process.platform
  home: string                         // homedir()（真機在載入時算一次，與現在相同）
  env: Record<string, string | undefined>   // process.env
  execPath: string                     // process.execPath
  tmpdir: string                       // tmpdir()
  path: { join(...p: string[]): string; dirname(p: string): string; delimiter: string }
  spawn(cmd: string, args: string[], options: SpawnOptions): ChildLike
  exists(path: string): boolean
  readFile(path: string): Promise<string>          // 不存在時 reject（與 fs 相同）
  readdir(path: string): Promise<string[]>
  mkdtemp(prefix: string): Promise<string>
  rm(path: string, options: { recursive?: boolean; force?: boolean }): Promise<void>
  timers: { setTimeout(fn: () => void, ms: number): unknown; setInterval(fn: () => void, ms: number): unknown; clear(handle: unknown): void }
}
export function machine(): Machine
export function useMachine(m: Machine): () => void    // 回傳 restore；同時重設 ccswapOverride
```

規則：
- `run()` 的 kill 計時器**仍用全域 `setTimeout`**（不走 `machine().timers`），讓 Q6 的逾時測試以真實時間（< 2 s）驗證。
  `machine().timers` 只給 worker 的長壽命定時器（15 s 自動設定、3 s 再查、30 s / 10 min / 5 min interval），讓測試可「手動觸發 30 秒重讀」。
- `useMachine` 只接受**完整的** `Machine`（不接受 Partial），fake 由 `testkit.fakeMachine()` 產生，其 `spawn` 只回放腳本、**沒有任何路徑會呼叫 `node:child_process`**；
  未列在腳本的指令回 `code 127` 並記入 `machine.unexpected`，測試可斷言它為空。
- 自動設定的守衛改讀 `machine().env`：真機 `env === process.env`，在 `orca plugin test` 下仍有 `NODE_TEST_CONTEXT` → 仍不做；
  fake 的 env 預設沒有 `NODE_TEST_CONTEXT`，所以 `setup/自動設定.feature` 可以被測——但只可能跑到 fake spawn。
  額外保險：守衛加一條「`NODE_TEST_CONTEXT` 存在且 `!machine().fake` 時不做」，等同現行行為。

### 零行為改變的保證方式

1. **逐字等價替換**：`realMachine()` 的每個欄位直接是現行呼叫的同一個 Node API（`spawn`、`existsSync`、`readFile(.., 'utf8')`、`readdir`、`mkdtemp`、`rm`、`homedir()`、`tmpdir()`、`process.*`、`node:path`、全域 timers）。
   `HOME` 仍在 module 載入時算一次（`realMachine` 建立時快取），與現行 `export const HOME = homedir()` 時機相同。
2. **舊 export 保留**：`HOME`、`BOTS_DIR`、`ROUTER_LIVE`、`ROUTER_MASTER`、`ccswapDataDir()`、`orcaCliCandidates()` 的簽名與預設值不變；`system.test.ts` 不需修改。
3. **既有 35 個測試不改一行**仍全綠（Phase 0 的驗收條件；`worker.test.ts` 在 Phase 1-0 才遷移）。
4. **新增等價測試** `src/system.machine.test.ts`：`realMachine()` 的 `home === homedir()`、`platform === process.platform`、`env === process.env`、`path.join === join`；
   `useMachine` 後 restore 會還原同一個物件與 `ccswapOverride`。
5. **靜態守門**（Phase 0 驗收指令之一）：除了 `system.ts` 的 `realMachine()` 之外，`src/` 內不得再出現對 `node:child_process` / `node:fs` / `node:fs/promises` / `node:os` 的 import，也不得出現 `process.platform`、`process.env`：
   `grep -nE "from 'node:(child_process|fs|fs/promises|os)'|process\.(platform|env)" src/*.ts | grep -v "^src/system.ts"` 必須無輸出（`node.d.ts` 只有 declare，不算）。
6. `orca plugin check`（真的掛載 worker 與 panel）與 `validate` 全綠；`git diff --stat orca-plugin.json` 為空。

### `src/testkit.ts`（測試專用）

```ts
fakeMachine(spec: {
  platform?: 'linux' | 'darwin' | 'win32'; home?: string; env?: Record<string, string>
  files?: Record<string, string>       // 絕對路徑 → 內容；readdir 由路徑前綴推導
  bins?: string[]                      // 存在的可執行檔（exists 為 true）
  commands?: Script[]                  // { match: string | RegExp（比對 "<basename> <args…>"）, stdout?, stderr?, code?, delayMs?, hang?, respond?(call) }
}): FakeMachine   // .calls、.unexpected、.files（可在測試中改，模擬「Orca 外執行 ccswap map」）、.timers.fire(ms)、.children（可檢查 killed）

linuxBox(overrides?)   // 對應多數 feature 的 Background：home /home/u、ccswap /home/u/.local/bin/ccswap、
                       // ccswap codex --help 含 run、agy --help 不含、ccswap list --json 依 accounts 參數產生、
                       // mappings.json 依 claude 綁定產生、git rev-parse 依 gitRoots 參數回答、可選 Orca CLI（worktree show/list 依 workspaces 參數回答）、
                       // routerScript: 'none' | 'ok' | 'outdated'（寫 ~/.local/bin/claude 與正本）
winBox(overrides?)     // platform win32、home C:\Users\me、path = node:path 的 win32
mountRouter(m, host?: { workspaces?, readContext?, projects?, storage? }) → { worker, machine, close() }
                       // useMachine → mountWorker({ default: activate, deactivate }, { host: mockHost(...) })；close() = deactivate + restore
fireHook(worker, event) → { decision, ms }   // 斷言 worker.logs 無 timeout/throw（R1）
waitFor(pred, timeoutMs = 1000)              // 等背景工作（reloadAccounts 等）；輪詢 10 ms，逾時 throw
deferred<T>()                                // 控制「背景偵測尚未完成」（Q8）
```

佈置慣例：
- 「Orca 已知以下 workspace」→ 以 mockHost `storage.topology` 種 snapshot（與重啟後的 worker 一致），不必模擬 CLI。
- Claude 綁定 → fake `files[<swapDir>/mappings.json]`；Codex / agy 綁定 → mockHost `storage.bindings`。
- 帳號 → `ccswap list --json` 腳本；啟動到 list 回來之前的 Claude 帳號 → `sequence.json`。
- 測試命名：`[<domain>/<feature>] <Rule 摘要> — <Example>`，方便以 grep 對回 `.feature`。

---

## 資料流分析

### A. `agent.launch.before` hook（Phase 2 完成後）

```
event{agent,workspaceId,command,env}
  │
  ├─ providerForAgent ──▶ null ──────────────────────────────▶ 照原樣（不寫紀錄）
  ├─ workspaceId 空 ──────────────────────────────────────────▶ 照原樣，紀錄「沒有 workspace」
  │
  ▼  deadline = now + 1300 ms（ASM-4）
remoteOf(id)  ── workspace.list（≤30 s 快取）── 同時更新 remotes[] 與 locals[]（Q10/Q2 共用）
  │   [host 無 workspace.list?] → 跳過   [throw?] → 保留舊值
  │   命中遠端（Q10 消歧後）────────────────────────────────▶ 照原樣，紀錄「在<主機>」
  ▼
reloadClaude（只 Claude）   [mappings.json 壞/缺] → 視為沒有綁定
  ▼
topology.ensureChain(id, deadline)  → { timedOut }      (Q6)
  │   self：已知 / 暫定節點（show 已回、git 未回） / 查無
  │   parents：時限內沒查完 → 當作不存在，timedOut = true
  ▼
self 查無？──▶ locals 後備（Q2，ASM-1/2）：path + gitRoot(剩餘預算)，無 parent
  │   仍查無 ─────────────────────────────────────────────▶ 照原樣，紀錄「查不到 workspace」
  ▼
resolveAccount(self, parents, bindings[provider], rules)
  │   rules = provider==claude && router∈{ok,outdated} ? deepseek : NO_RULES   (Q3)
  ▼
warning = accountWarning(email, accounts[provider], accountsFrom)              (Q5, ASM-5)
runSupport = cache（啟用時先載入 storage，Q8）
  ▼
wrapCommand(..., posix = !isWin())
  │   [格式不認得] → Claude 帶 ROUTER env、不改指令；其他照原樣
  │   [無 ccswap / 不支援 run] → 照原樣，紀錄「ccswap 無法替此 agent 指定帳號」
  ▼
env：Claude 加 CLAUDE_ROUTER_*；win32 + codex 改寫 → delete env.CODEX_HOME   (Q9)
  ▼
appendLaunch(detail = 說明 + 逾時註記(ASM-3) + 警告 + 未套用原因)  [storage 失敗] → 吞掉（void .catch）
  ▼
next({...event, command, env})   —— 全程 < 2 s；任何 throw → Orca onError: pass（照原樣）
```

### B. bind / unbind（Phase 2 完成後）

```
bind{provider,path,email}
  ▼ checkProvider ─[不認得]→ invalid_params「不認得的 agent」
  ▼ checkPath ─────[相對/NUL]→ invalid_params「路徑必須是絕對路徑」；去結尾分隔符（保留 / 與 C:\）
  ▼ 支援度（Q12）─[無 ccswap 或 !runSupport[p]]→ unavailable「ccswap 無法替 <label> 指定帳號，不能依目錄綁定」
  ▼ 帳號存在？─[快取無]→ reloadAccounts → 仍無 → invalid_params「ccswap 沒有 <label> 帳號 <email>」
  ▼ Bindings.bind ─ claude: ccswap map（失敗 → action_failed「ccswap map 失敗：…」）→ reloadClaude
  │               ─ codex/agy: storage.set（失敗 → reject，面板顯示）
  ▼ updateStatusBar（void） + state.changed + 回傳 state

unbind{provider,path}
  ▼ checkProvider / checkPath（同上）
  ▼ (Q13) 既有綁定 = bindings.get(p).find(samePath(m.path, path))   ← claude 先 reloadClaude
  │   [沒有] → 直接成功，不呼叫 ccswap、不寫 storage
  ▼ claude: ccswap unmap <既有寫法>（無 ccswap → unavailable「找不到 ccswap」；失敗 → action_failed）
  │ codex/agy: delete stored[p][既有寫法] → storage.set
  ▼ 回傳 state
```

### C. 設定工作與停用（Q15、Q16）

```
account.relogin{provider=codex, number, email}
  ▼ Setup.reloginCodex(email) ── start('relogin') ─[已有工作]→ conflict
  ▼ mkdtemp(CODEX_HOME 暫存) → signIn(codex login …)
  │   [非 0 結束 / 15 分鐘逾時 / spawn 失敗] → failed（cleanup 刪暫存）
  ▼ after(): email = codexEmailFromAuth(readFile(<home>/auth.json))
  │   [讀不到 / 解不出] → 視為不同（ASM-8）
  │   [不同] → failed「登入的是 X，不是 Y；未加入 ccswap」（不執行 ccswap codex add）
  ▼ [相同] ccswap codex add ─[失敗]→ failed；成功 → done「已加入 Codex 帳號」
  ▼ finish → cleanup 刪暫存資料夾 → onChange

deactivate()
  ▼ 清所有 machine().timers
  ▼ current?.setup.cancel()：同步 kill 子程序（登入 child 或 install 的 run handle）→ finish('cancelled') → await rm(暫存)
  ▼ current = null
```

### D. 狀態列（Q19）

```
每 30 s：reloadLocal() ─[失敗]→ 吞掉（現行）
  ▼ computeStatus(focused) → {text,tone,tooltip}
  ▼ 與 lastStatus 相同？ ── 是 → 不呼叫 statusBar.update
  │                     └ 否 → statusBar.update（失敗吞掉）；lastStatus = 新值
其他觸發（聚焦改變、bind/unbind、啟用）：一律呼叫並更新 lastStatus（ASM-9）
```

## 錯誤處理登記表

| 方法/路徑 | 可能失敗原因 | 錯誤類型 | 處理方式 | 使用者可見? |
|-----------|--------------|----------|----------|-------------|
| hook `remoteOf` → `workspace.list` | host 沒有此方法 / throw | host error | 跳過 / 保留舊 remotes、locals | 否（照本機流程） |
| hook `ensureChain` | CLI 慢、git 慢 | 逾時 | 預算內停止；暫定節點；`timedOut` 註記 | 是：啟動紀錄「（上層查詢逾時）」 |
| hook Q2 後備 git | git 慢 / 非 git | 逾時 / 非 0 | gitRoot = null | 否（只失去專案綁定，紀錄來源可見） |
| hook `appendLaunch` | storage 寫入失敗 | host error | `void … .catch(() => {})`（現行） | 否（紀錄少一筆，啟動不受影響） |
| hook 整體 | 任何 throw | exception | Orca `onError: pass` → 照原樣啟動 | 否（`orca plugin logs` 可見） |
| `bind` 支援度 | 無 ccswap / 不支援 run | `unavailable` | throw | 是：面板錯誤訊息 |
| `bind` 帳號 | ccswap 沒有該帳號 | `invalid_params` | 重讀一次後 throw | 是 |
| `bind`/`unbind` Claude | ccswap map/unmap 非 0 | `action_failed` | throw 附 ccswap 輸出末 300 字 | 是 |
| `unbind` 無綁定 | — | — | 直接成功（Q13） | 是：成功 |
| `Bindings.bind/unbind` Codex | storage.set reject | host error | 向上 reject（現行） | 是 |
| storage `runSupport` 讀取 | 不存在 / 形狀錯 / reject | 資料錯 | 用預設 `{claude:true,codex:false,agy:false}` | 否 |
| storage `runSupport` 寫入 | reject | host error | `.catch(() => {})`，下次偵測再寫 | 否 |
| `reloginCodex` email 解析 | auth.json 缺 / JWT 壞 | 資料錯 | 視為不同 → failed | 是：工作訊息 |
| `Setup.cancel` 刪暫存 | rm 失敗 | fs error | `.catch(() => {})`（現行 finish 行為） | 否（殘留風險，見限制） |
| `deactivate` | Orca 不等 Promise | 生命週期 | kill 先同步執行 | 否 |
| 30 s 重讀 `statusBar.update` | host reject | host error | 吞掉；lastStatus **不更新**（下次重試） | 否 |
| `accountWarning` | 帳號清單未載入 | 狀態 | 不警告（ASM-5） | 否 |

無「處理方式 = 無 且 靜默」的 CRITICAL GAP。注意第 30 s 列：失敗時不可更新 `lastStatus`，否則永遠不再重試——已寫入步驟 2-10 的測試。

## 失敗模式登記表

| 程式碼路徑 | 失敗模式 | 已處理? | 有測試? | 使用者可見? | 恢復路徑 |
|-----------|----------|---------|---------|-------------|----------|
| `Topology.fetch` 暫定節點 | git 在預算後才回 | 是（2-9） | 2-9 Example 2 + 背景完成後節點含 gitRoot 的測試 | 否 | 背景完成寫正式節點並 saveTopology |
| `Topology.fetch` 暫定節點 | git 永遠不回 | 是（`gitRootOf` 自身 3 s 上限） | 2-9 | 否 | 寫入 gitRoot null 的正式節點（同現行） |
| worker `listed` 後備 | workspace.list 截斷（`truncated`） | 部分：查不到 → 照原樣 | 否（低優先） | 紀錄「查不到 workspace」 | 下次 30 s 快取過期重查 |
| `findRemote` 消歧 | 本機與遠端同路徑同 repo id | 判為遠端（規格） | 2-7 | 面板說遠端 | 使用者辨識；不處理 |
| `runSupport` 舊值 | ccswap 已降版但 storage 說支援 | 部分：背景偵測完成即更新 | 2-5 | 啟動可能由 ccswap 報錯 | 背景偵測（數秒內） |
| Q9 env 刪除 | Orca 合併 env 時仍帶 CODEX_HOME | 否（R5） | 只測 hook 輸出 | 是：ccswap codex run 報錯 | Windows 實機驗證後再議 |
| `Setup.cancel` | install 子程序 kill 後 uv 已寫半套 | 否（外部工具） | 否 | 工作 cancelled | 使用者重按安裝 |
| 狀態列定時更新 | statusBar.update reject | 是（2-10） | 是 | 否 | 下次 30 s 重試 |

---

## 實作步驟

### 進度追蹤（檢查點）

每完成一個步驟就在此表打勾，並跑該步驟的驗收指令；驗收失敗不得進入下一步。中斷後從第一個未打勾的步驟續作。

| 步驟 | 狀態 |
|------|------|
| 0-1 Machine 接縫 | [ ] |
| 0-2 setup/worker 改經 Machine | [ ] |
| 0-3 testkit | [ ] |
| 0-4 等價測試與靜態守門 | [ ] |
| 1-0 遷移 worker.test.ts | [ ] |
| 1-A hook | [ ] |
| 1-B binding | [ ] |
| 1-C orca-events | [ ] |
| 1-D setup | [ ] |
| 1-E state.get / refresh | [ ] |
| 1-F system / topology 純邏輯 | [ ] |
| 2-1 … 2-12 | 見 Phase 2 表 |
| 3-1 版本 / 文件 | [ ] |

### 共用驗收指令

```sh
cd <repo>
O=$(ls -d /tmp/.mount_Orca.*/resources/bin/orca-ide | head -1)   # 絕不執行 PATH 上的 orca（GNOME 螢幕閱讀器）
npx -y -p typescript@5 tsc -p . --noEmit
$O plugin test . --json        # 期望 ok: true
$O plugin check . --json       # 期望 exit 0
$O plugin validate . --json    # 期望 exit 0
git diff --stat orca-plugin.json   # Phase 0–2 期望無輸出
```

---

### Phase 0：可測性重構（零行為改變）— 複雜度：中，風險：中

1. **0-1 `Machine` 接縫**（檔案：`src/system.ts`、`src/node.d.ts`）
   - 行動：依上方介面新增 `Machine`、`realMachine()`、`machine()`、`useMachine()`；把 `SWAP_DIR`、`RULES_DIR`、`IS_WIN`、`searchPath()`、`childEnv()`、`findCli()`、`findCcswap()`、`spawnCommand()`、`run()`、`findClaude()`、`readText()`、`readBots()`、`botSlugOf()`、`readDeepseek()`、`routerHealth()`、`findOrcaCli()`（含 `/tmp/.mount_Orca*` 掃描）改為呼叫時經 `machine()` 取值。
     `ccswapDataDir()` / `orcaCliCandidates()` 的**預設參數**改為 `machine().platform` 等（顯式參數的呼叫不受影響）。`node.d.ts` 補 `node:path` 的 `win32`、`posix: { join; dirname; delimiter }`。
   - 原因：讓上層函式不改一行就能在假機器上執行。
   - 依賴：無。風險：中（`spawnCommand` 的 win32 分支要讀 `machine().env.ComSpec`；`childEnv` 要用 `machine().env`）。
2. **0-2 setup / worker 改經 Machine**（檔案：`src/setup.ts`、`src/worker.ts`）
   - 行動：`setup.ts` 的 `spawnCommand`（已在 system）、`existsSync` → `machine().exists`、`mkdtemp`/`rm`/`tmpdir` → `machine()`、`process.platform` → `machine().platform`、`join` → `machine().path.join`；
     `worker.ts` 的 `POSIX` 常數改 `const posix = () => machine().platform !== 'win32'`；`autoSetup` 守衛改讀 `machine().env`（加 `!machine().fake` 條件）；
     `setTimeout`/`setInterval`/`clear*` 改 `machine().timers`（`deactivate` 用 `timers.clear`）。`setup.ts` 的 15 分鐘登入逾時也改 `machine().timers`（可測「登入逾時」）。
   - 依賴：0-1。風險：低。
3. **0-3 testkit**（檔案：`src/testkit.ts`，新）
   - 行動：實作 `fakeMachine`、`linuxBox`、`winBox`、`mountRouter`、`fireHook`、`waitFor`、`deferred`，與假 CLI 回應產生器：
     `ccswap list --json`（由帳號表產生 `docs/json.md` 形狀）、`orca-ide worktree show --worktree <sel> --json`（`{ result: { worktree: { id, path, displayName, parent: { selector } } } }`）、
     `orca-ide worktree list --json`、`git -C <p> rev-parse --path-format=absolute --git-common-dir`、`claude auth status --json`、`codex login status`。
     FakeChild：依腳本以真實 `setTimeout(delayMs)` 送出 stdout/stderr/close；`kill()` 清計時器並送 `close(null)`；`hang` 永不結束直到 kill。
   - 原因：Phase 1、2 所有 worker 測試的共同底座。依賴：0-1、0-2。風險：中（假 CLI JSON 形狀要與 `showWorktree`/`listWorktreeIds` 的解析一致——以 0-4 的 smoke test 鎖住）。
4. **0-4 等價測試與靜態守門**（檔案：`src/system.machine.test.ts`，新）
   - 行動：(a) `realMachine()` 欄位等價測試（見「零行為改變的保證方式」4）；(b) testkit smoke：在 `linuxBox()` 上 `findCcswap()` = `/home/u/.local/bin/ccswap`、`readMappings()` 讀到種的綁定、`showWorktree()` 解析假 CLI、`run()` 對 `delayMs > timeoutMs` 回 `code null` 且 stderr 含 `timed out`、未腳本化指令記入 `unexpected`；(c) 執行靜態守門 grep。
   - 依賴：0-3。風險：低。

**Phase 0 完成條件**：共用驗收指令全綠；既有 35 個測試**原檔未改**全過；新增測試全過；靜態守門 grep 無輸出；`orca-plugin.json` 無 diff。

---

### Phase 1：回補非 pending 規則的測試 — 複雜度：中，風險：低

規約：每條 Rule 至少一個代表 Example（Scenario Outline 取最有鑑別力的 1–2 列）；測試名以 `[<domain>/<feature>]` 開頭；
DeepSeek 相關一律佈置 `routerScript: 'ok'`（R12）；每個 worker 測試結尾斷言 `machine.unexpected` 為空、`worker.refusals` 為 `[]`。
**Phase 1 只補「目前行為」——若回補時發現程式與非 pending Rule 不符，停下來回報，不得順手修**（屬規格 / 程式的新落差，需主窗口裁決）。

| 優先 | 步驟 | 新測試檔 | 涵蓋的 Feature / Rule（非 pending） |
|------|------|----------|-------------------------------------|
| P0 | **1-0** 遷移 | `src/worker.test.ts`（改） | 既有 3 個測試改用 `mountRouter(linuxBox())`，行為斷言不變；移除檔頭「只能測不依賴本機」註解 |
| P0 | **1-A** hook | `src/worker.hook.test.ts` | `launch/啟動agent前改寫指令`：L26 非 ccswap agent、L35 無 workspace、L52 遠端、L67 都查不到（現行：topology 查不到）、L138 每次重讀 mappings、L147 改寫 + CLAUDE_ROUTER_*（claude/codex/agy 各一）、L182 DeepSeek/預設照原樣、L243 格式不認得、L268 無 ccswap / 不支援 run、L297 Windows 引號且 Codex 不加 env -u（`winBox`）、L322 紀錄 50 筆上限且通知面板、L335 綁定只影響之後；`routing/帳號解析優先序` 的 L77（DeepSeek 不傳 worker）、L126（3 層上限）、L177（只看同 agent）以端到端 hook 各驗一次 |
| P0 | **1-B** binding | `src/worker.binding.test.ts` | `binding/綁定目錄帳號`：L18、L26、L39（含「Orca 外加入後重讀」）、L57、L101、L110（斷言 `ccswap map me@example.com /home/me/DEV` 呼叫）、L124（覆蓋且不影響其他 agent）、L139、L148（statusBar.update 與 state.changed）；`binding/解除目錄綁定`：L9、L58、L78。**L22「沒有 ccswap」先不寫**（R11，2-1 一起修） |
| P1 | **1-C** orca-events | `src/worker.events.test.ts` | `orca-events/啟用plugin`：L9（重啟後 hook 立即用 storage topology、沒有 CLI）、L28（readContext 失敗視為無聚焦；背景讀帳號後更新狀態列）、L61（15 s 後才自動設定：`timers.fire(15000)` 前後）、L73（三個 interval 的週期）、L85（停用清定時器）；`新workspace建立`：L10、L17（立即 + 3 s 再查）、L33、L46（同時查詢共用）；`workspace移除`：L9、L23；`切換聚焦workspace`：L19、L31、L57、L70 |
| P1 | **1-D** setup | `src/setup.jobs.test.ts`、`src/worker.setup.test.ts` | `setup/自動設定` 全 6 條（fake env 驗 NODE_TEST_CONTEXT 與兩個關閉開關；24 h 以 storage `autoInstallAt` 佈置）；`安裝並設定ccswap` L10、L36（uv / pipx / 官方安裝程式三分支，斷言指令序列）、L63、L71、L87、L104（40 行）、L114；`新增帳號` L10、L18、L26、L41、L68、L85、L98（URL 與 paste code）、L115（非 0、逾時用 `timers.fire(15*60_000)`）、L130；`取消設定工作` 2 條；`送出登入代碼` 3 條；`重新登入帳號` L9、L36、L51；`匯入Antigravity登入` L18；`關閉設定工作結果` L18 |
| P2 | **1-E** state.get / refresh | `src/worker.state.test.ts` | `panel/查看帳號路由狀態`：L30、L40、L49、L65、L93、L113、L134、L168、L185、L204、L215（找不到 Orca CLI 時 `health.orcaCli=false`）；`panel/重新整理` L16、L23 |
| P2 | **1-F** 純邏輯 | `src/system.test.ts`（增）、`src/topology.test.ts`（新）、`src/resolve.test.ts`（增）、`src/command.test.ts`（增） | `platform/偵測本機環境` 尚缺的：L52 AppImage 掃描、L60 PATH 擴充與 Windows 副檔名順序、L67 `.cmd` 經 cmd.exe、L74 Claude 原生版本排序、L81 childEnv、L113 sequence.json、L126 mappings.json 壞檔、L134 run 支援度、L146 DeepSeek 規則檔、L156 readBots；routing/launch 純函式的缺口（execution-plan 列的「上層無名稱」L155、「Codex 不沿用 Claude 綁定」L177）；Topology `forget` 雙 key、`places` 3 層 |
| P3 | （可選，不擋 Phase 2） | `src/panel.test.tsx`（增） | panel 畫面規則 L256、L271、L287、L304、L325、`安裝並設定ccswap` L21、`新增帳號` L52、`重新登入帳號` L22 |

依賴：1-0 先做；1-A、1-B 是 Phase 2 大多數紅燈測試的骨架，**必須在 Phase 2 前完成**；1-C 的「啟用」與「切換聚焦」需在 2-5、2-10 前完成；1-D 的設定工作需在 2-11、2-12 前完成；1-E 需在 2-3、2-4、2-8 前完成；1-F、P3 可與 Phase 2 並行。

**Phase 1 完成條件**：共用驗收指令全綠；P0–P2 列出的每條 Rule 都有至少一個測試（測試名可 grep 到 feature 名）；`machine.unexpected` 全部為空；未修改任何 `src/*.ts` 的非測試檔（`testkit.ts` 除外）。

---

### Phase 2：逐條實作 17 條 `@pending`（Red → Green → Refactor）— 複雜度：高，風險：中

每個步驟的固定流程：
1. **Red**：依該 Rule 的 Example 寫測試（放在對應 Phase 1 的測試檔），執行 `plugin test` 確認**因為行為不符而失敗**（不是因為 import / 型別錯誤）。
2. **Green**：最小實作讓它通過，其他測試維持綠。
3. **Refactor**：整理；跑共用驗收指令全綠。
4. 移除該 Rule 的 `@pending`，並把 feature 內「（新行為，待實作）」註解改成「（裁決 Qn，v0.4.0 實作）」；同步 `erm.dbml` / `api.yml` 的「【待實作 Qn】」字樣。

排序依據：先做獨立、低風險、能熱身 testkit 的（Q13、Q12），再做會改共用快取的（Q3、Q5、Q8），然後是共用 `workspace.list` 本機列的（Q10 → Q2），再做最難、依賴 Q2 的時間預算（Q6），最後是設定工作與生命週期（Q19、Q15、Q16）。
與 `execution-plan.md` 建議順序不同之處：Q10 移到 Q2 之前（兩者共用 locals 快取，Q10 的改動是純函式、較安全），Q6 移到 Q2 之後（Q2 的後備 git 查詢要納入同一預算）。

| 步驟 | 裁決 | @pending Rule 數 | 狀態 |
|------|------|------|------|
| 2-1 | Q13 | 1 | [ ] |
| 2-2 | Q12 | 1 | [ ] |
| 2-3 | Q3 | 3 | [ ] |
| 2-4 | Q5 | 2 | [ ] |
| 2-5 | Q8 | 2 | [ ] |
| 2-6 | Q9 | 1 | [ ] |
| 2-7 | Q10 | 1 | [ ] |
| 2-8 | Q2 | 2 | [ ] |
| 2-9 | Q6 | 1 | [ ] |
| 2-10 | Q19 | 1 | [ ] |
| 2-11 | Q15 | 1 | [ ] |
| 2-12 | Q16 | 1 | [ ] |
| 合計 | | **17** | |

#### 2-1 Q13：解除沒有綁定的路徑一律成功（1 條）
- **Rule**：`binding/解除目錄綁定.feature` L31「解除一個本來就沒有綁定的路徑一律成功…用正規化路徑比對」。
- **Red**（`src/worker.binding.test.ts`）：(a) claude / codex 各解除 `/home/me/never` → 成功，且 `machine.calls` 沒有 `ccswap unmap`、storage `bindings` 未被寫；(b) `winBox`：storage 種 codex `C:\Work\Client`，解除 `c:/work/client` → 成功且 storage 不再含該 key；(c) 補 claude 存在綁定時以**儲存時寫法**呼叫 `ccswap unmap`（Windows 小寫寫法）。
- **Green**：`src/bindings.ts` `unbind()`：claude 先 `reloadClaude()`；`const hit = this.get(provider).find((m) => samePath(m.path, path))`；沒有就 return；有就以 `hit.path` 呼叫 `ccswapUnmap` / 刪 `stored[provider][hit.path]`。
- **規格修正（R11 / GAP-1）**：`解除目錄綁定.feature` L22–30 的「沒有 ccswap」Example 加 `Given 已有以下目錄綁定：| claude | /home/me/DEV | me@example.com |`，並在 Phase 1-B 補上它的測試。
- **風險**：低。注意 Q13 使「沒有 ccswap 也沒有綁定」從 `unavailable` 變成功——這正是裁決內容。

#### 2-2 Q12：worker 拒絕不支援依目錄綁定的 agent（1 條）
- **Rule**：`binding/綁定目錄帳號.feature` L82。
- **Red**：(a) `linuxBox`（agy 不支援 run）綁 agy → `unavailable`「ccswap 無法替 Antigravity 指定帳號，不能依目錄綁定」，storage 無 agy 綁定；(b) 沒有 ccswap 綁 codex → 同上訊息（Codex）；(c) 順序：不認得的 agent / 相對路徑仍回 `invalid_params`（先於支援度）；支援度先於帳號檢查（不支援的 agy + 不存在帳號 → `unavailable` 而非 `invalid_params`）。
- **Green**：`src/worker.ts` `bind` handler 在 `checkPath` 之後加 `if (!findCcswap() || !cache.runSupport[p]) throw Object.assign(new Error(\`ccswap 無法替 ${providerLabel(p)} 指定帳號，不能依目錄綁定\`), { code: 'unavailable' })`。
- **依賴**：1-B。**風險**：低；注意 Q8 之前 runSupport 在啟動瞬間是預設值，測試要 `waitFor` 背景偵測完成（或 2-5 之後改用 storage 佈置）。

#### 2-3 Q3：沒有路由器腳本時忽略 DeepSeek（3 條）
- **Rules**：`routing/帳號解析優先序.feature` L56；`launch/啟動agent前改寫指令.feature` L207；`panel/查看帳號路由狀態.feature` L152。
- **Red**：
  - routing（`src/worker.state.test.ts`，以 state.get 的 `current` 驗證解析結果；或在 `resolve.test.ts` 對新 helper 驗證）：`routerScript: 'none'` + 路徑規則 `/home/u/DEV/client` → `ancestor b@x`；bot 規則 `PM bot` → `direct c@x`。
  - launch（`worker.hook.test.ts`）：`routerScript: 'none'` + 路徑規則 → 指令 `/home/u/.local/bin/ccswap run b@x.com --`、紀錄 `direct / 直接綁定此目錄`。
  - panel（`worker.state.test.ts`）：`routerScript: 'none'` + bot 規則「UI 主管」→ `bots[0].deepseek === false`。
  - 對照組（回歸）：`routerScript: 'ok'` 與 `'outdated'` 時 DeepSeek 仍生效。
- **Green**：`src/worker.ts`：`Cache` 加 `router: RouterState`，在 `reloadLocal()` 內與其他檔案一起讀 `routerHealth()`；新增 `const rulesFor = (p) => p === 'claude' && cache.router !== 'none' ? cache.deepseek : NO_RULES`，`resolveFor` 改用它；`state()` 的 `BotRow.deepseek` 改為 `cache.router !== 'none' && cache.deepseek.bots.includes(b.name)`；`state()` 已呼叫的 `routerHealth()` 結果同步回 `cache.router`。狀態列因共用 `resolveFor` 自動一致。
- **依賴**：1-A、1-E。**風險**：低；hook 不新增檔案讀取（用快取，30 s 更新），符合 Q6 時間預算。

#### 2-4 Q5：失效帳號警告（2 條）
- **Rules**：`launch/啟動agent前改寫指令.feature` L224；`panel/查看帳號路由狀態.feature` L233。
- **Red**：
  - launch：`ccswap list` 不含 `b@x.com` → 指令仍為 `ccswap run b@x.com --`、detail「直接綁定此目錄（警告：ccswap 沒有此帳號）」；`needsRelogin` → 「（警告：此帳號需要重新登入）」；ccswap list 尚未回來（`deferred` 卡住）時不附警告（ASM-5）；`CLAUDE_ROUTER_VIA` 不含警告（ASM-6）。
  - panel worker 端：state.get 的 `providers[claude].current.warning` 三列 Example（gone / work / team）。
  - panel 畫面（`src/panel.test.tsx`）：fixture 的 current 帶 `warning` → 卡片內 `find({ text: /此帳號需要重新登入/ })` 存在；`warning: null` → 不存在；`view.errors`、`view.refusals` 為 `[]`。
- **Green**：
  - `src/resolve.ts`：`export function accountWarning(email: string | null, accounts: readonly { email: string; needsRelogin: boolean }[] | null): string | null`（null 清單 → null；找不到 → 「ccswap 沒有此帳號」；needsRelogin → 「此帳號需要重新登入」）。
  - `src/worker.ts`：`Cache.accountsFrom: Record<Provider, 'none' | 'sequence' | 'ccswap'>`（`reloadLocal` 設 claude=`sequence`，`reloadAccounts` 成功設全部 `ccswap`）；「沒有此帳號」需 `!== 'none'`，「需重新登入」需 `=== 'ccswap'`；hook detail 依 ASM-6 順序附加；`state()` 的 `CurrentRow` 帶 `warning`。
  - `src/protocol.ts`：`CurrentRow.warning: string | null`。
  - `src/panel.tsx`：`Current` 元件在 KeyValue 下方加 `{c.warning ? <Callout tone="warning" title="帳號可能無法使用">{c.warning}…</Callout> : null}`（Callout 已在 panel 使用，非新元件，不需 `ui.has()`）；總覽卡的 KeyValue 該列 tone 改 `warning`。
  - `src/fixtures.ts`：既有 current 補 `warning: null`；新增 `staleAccount` 狀態；`src/panel.check.ts` 新增 `'stale account'` scenario。
- **依賴**：2-3（同一段 hook detail / state 程式）。**風險**：中（protocol 形狀改變；panel 與 worker 同版本出貨，無相容問題）。

#### 2-5 Q8：run 支援度存進 storage（2 條）
- **Rules**：`orca-events/啟用plugin.feature` L41；`launch/啟動agent前改寫指令.feature` L283。
- **Red**：
  - 啟用：storage `runSupport = { claude: true, codex: true, agy: false }`，`ccswap codex --help` 以 `deferred`/`hang` 卡住 → 啟用後立即 state.get 的 `providers[codex].supported === true`。
  - 寫回：`agy --help` 含 `run` → `waitFor` 背景完成 → `host.data().storage.runSupport` 為三個 true。
  - launch：同上佈置、偵測卡住 → codex 啟動改寫為 `env -u CODEX_HOME /home/u/.local/bin/ccswap codex run codex@x.com --`。
  - 邊界：storage 值形狀錯（`'x'`、缺欄位）→ 用預設（Codex 不改寫）。
- **Green**：`src/worker.ts`：常數 `RUN_SUPPORT_KEY = 'runSupport'`；activate 一開始（與 topology 一起）讀 storage 並驗證（三個 boolean）後設 `cache.runSupport`；`reloadAccounts()` 偵測後若與舊值不同才 `storage.set`（`.catch(() => {})`）。`erm.dbml` 移除【待實作 Q8】。
- **依賴**：1-C。**風險**：低。

#### 2-6 Q9：Windows 上 hook 移除 CODEX_HOME（1 條）
- **Rule**：`launch/啟動agent前改寫指令.feature` L308。
- **Red**（`winBox`，ccswap `C:\Users\me\.local\bin\ccswap.exe`，codex 支援 run）：event.env `{ CODEX_HOME: 'C:\\Users\\me\\.orca\\codex-1', OTHER: '1' }` → 指令 `C:\Users\me\.local\bin\ccswap.exe codex run codex@x.com --`、回傳 env 無 `CODEX_HOME` 且保留 `OTHER`。對照：POSIX 時 env 原樣保留 CODEX_HOME（`env -u` 負責）；win32 但指令沒改寫（格式不認得）時 env 不動。
- **Green**：`src/worker.ts` hook 的 `env` 組裝處：`if (provider === 'codex' && !posix()) delete env.CODEX_HOME`（只在 `command` 有值時）。
- **依賴**：0-1 的 `Machine.path`（win32 join）、1-A 的 L297 測試。**風險**：中（R5，實機效果待驗）。

#### 2-7 Q10：遠端判定的路徑消歧（1 條）
- **Rule**：`routing/遠端workspace判定.feature` L67。
- **Red**（`src/remote.test.ts`）：依 Example 表四列；另加 ASM-7 的裸路徑列；既有測試（不傳 locals）結果不變。worker 端（`worker.hook.test.ts`）：workspace.list 同時有本機 `localrepo::/home/u/.orca/bots/seo` 與遠端 `c` 同路徑，hook 對 `localrepo::…` 不被判為遠端。
- **Green**：
  - `src/remote.ts`：`export function localHosts(rows)`（hostId local / null 的 `{ id, path }`）；`findRemote(rows, id, locals: readonly { id: string; path: string }[] = [])`：先找 id 完全相同 → 命中；否則找路徑後綴命中者，再消歧：`repoOf(x) = x.includes('::') ? x.slice(0, x.indexOf('::')) : null`；雙方都有 repo id → 必須相同；遠端無 repo id → `locals.some((l) => samePath(l.path, r.path))` 時視為本機。
  - `src/worker.ts`：`refreshRemotes` 同時存 `locals = localHosts(res.workspaces)`（也存 name，供 2-8）；`remoteOf` 傳入 locals。
- **依賴**：1-A。**風險**：低（純函式）。

#### 2-8 Q2：沒有 Orca CLI 時以 workspace.list 補路徑（2 條）
- **Rules**：`launch/啟動agent前改寫指令.feature` L79；`panel/查看帳號路由狀態.feature` L74。
- **Red**：
  - launch：無 Orca CLI（`linuxBox({ orcaCli: false })`），workspace.list 有 `w7 /home/u/DEV/client local` → 指令 `ccswap run b@x.com --`、紀錄 `direct`；`w8 /home/u/orca/ws/fresh` → 原樣、`default`；兩邊都查不到 `ghost` → 「查不到 workspace」（回歸）；遠端列不會被當後備。
  - panel：同上無 CLI，state.get(`w7`) → `workspace = { w7, dev, /home/me/DEV, gitRoot: null }`、claude current `direct me@example.com`；`workspaceNote` 為 null。
  - 後備節點**不**寫入 storage topology（R7）：之後 CLI 出現時 `ensureChain` 仍會查 parent。
- **Green**：`src/worker.ts`：
  - `listed = new Map<string, { node, at }>()`（記憶體，不存 storage）；`async function fallbackPlace(id, deadline)`：`await refreshRemotes(30_000)`（已在 hook 開頭做過就是快取）、在 locals 依 ASM-2 找列，`gitRoot = await gitRootOf(path, max(150, deadline - now))`，建立 `{ id, path, name, parent: null, gitRoot }` 放入 `listed`。
  - `resolveFor` 改為先 `topology.places()`，`self` 為 null 時用 `listed` 的節點（無 parents）；hook 與 `state()` 在 `ensureChain` 之後、`self` 仍為 null 時呼叫 `fallbackPlace`。
  - `gitRootOf(path, timeoutMs = 3000)` 加參數（預設值同現行）。
- **依賴**：2-7（locals）。**風險**：中（R7 已設計避開）。

#### 2-9 Q6：上下層查詢共用 1.3 秒預算（1 條）
- **Rule**：`launch/啟動agent前改寫指令.feature` L109。
- **Red**（真實時間，`fireHook` 量測 `ms`）：
  - Example 1：storage topology 有 `w2 (parent id:bot)`、沒有 `bot`；假 CLI 對 `worktree show --worktree id:bot` `delayMs: 3000` → `ms < 2000`、指令原樣、紀錄 `default`、detail「Orca 預設帳號輪替（上層查詢逾時）」、`logs` 無 timeout。
  - Example 2：`w9` 未知，CLI 立即回 `/home/u/DEV/client/w9`，`git rev-parse` `delayMs: 3000` → `ms < 2000`、指令 `ccswap run b@x.com --`（ancestor）。
  - 背景完成：Example 2 結束後 `waitFor` git 回應 → topology 的 `w9` 正式節點已寫入（gitRoot 依 git 回應），且 storage 有存（R6）。
  - 對照：上層都在預算內查完 → detail 不附註記；自己有直接綁定、上層逾時 → 不附註記（ASM-3）。
- **Green**：
  - `src/topology.ts`：`fetch(selector, timeoutMs, onInfo?)`：`showWorktree` 回來後先放 `provisional.set(selector, nodeWithGitRootNull)`，再 `await gitRootOf(info.path)`（git 自己的 3 s 上限），完成後寫正式節點、刪 provisional；`get()` / `getSel()` 在正式節點不存在時回 provisional；`snapshot()` 只輸出正式節點。
    `ensureChain(workspaceId, timeoutMs): Promise<{ timedOut: boolean }>`：每次等待 `fetch` 都與 `deadline` 計時器 `Promise.race`；輸了（或 `left < 150` 提前返回時鏈還沒走完）→ `timedOut: true`。
  - `src/worker.ts` hook：`deadline` 自進入時起算（ASM-4）；`const { timedOut } = await topology.ensureChain(id, deadline - Date.now())`；detail 依 ASM-3 附「（上層查詢逾時）」；fetch 背景完成時（`fetch` 的 `.then`）呼叫 `saveTopology`。`state()`（4 s）與 `updateStatusBar()`（3 s）只用新回傳型別，不附註記。
- **依賴**：2-8（後備的 git 也吃剩餘預算）。**風險**：高（併發 + 時間；測試要清乾淨 FakeChild 計時器，避免 process 不結束——testkit `close()` 會 kill 所有未結束的 FakeChild）。

#### 2-10 Q19：30 秒重讀後狀態列有變才更新（1 條）
- **Rule**：`orca-events/切換聚焦workspace.feature` L78。
- **Red**（`worker.events.test.ts`）：emit `workspace.changed`（w1）→ 記下 `host.callsOf('statusBar.update').length`；(a) 改 fake `files[mappings.json]` 加 `/home/u/DEV/client → work@example.com`（模擬 Orca 外 `ccswap map`）→ `machine.timers.fire(30_000)` → `waitFor` 呼叫數 +1 且 text 為 `Claude Code: work`；(b) 不改 → fire → 呼叫數不變；(c) statusBar.update 回 `hostError('action_failed')` 一次後，下一次 fire 仍會重試（lastStatus 未更新）。
- **Green**：`src/worker.ts`：把 `updateStatusBar` 拆成 `computeStatus(): Promise<{ text, tone, tooltip }>` 與送出；`lastStatus: string | null`（JSON）；30 s interval 改為 `reloadLocal().then(() => updateStatusBar({ onlyIfChanged: true }))`；送出成功才更新 `lastStatus`；遠端狀態列也走同一比較。
- **依賴**：1-C、0-2 的 timers 接縫。**風險**：低。

#### 2-11 Q15：Codex 重新登入比對 email（1 條）
- **Rule**：`setup/重新登入帳號.feature` L63。
- **Red**：
  - 純函式（`src/setup.test.ts`）：`codexEmailFromAuth()` 對 `{ tokens: { id_token: <header>.<base64url({"email":"client@example.com"})>.<sig> } }` 回 email；壞 JSON / 無 tokens / 壞 JWT → null。
  - 工作（`src/worker.setup.test.ts`）：`account.relogin { provider: 'codex', number: 2, email: 'client@example.com' }`；假 `codex login` 成功並在暫存 CODEX_HOME 寫 `auth.json`（FakeChild `respond` 寫入 `machine.files`）；signedIn = client → `ccswap codex add` 有被呼叫、job `done`「已加入 Codex 帳號」；signedIn = other → 未呼叫、job `failed`「登入的是 other@example.com，不是 client@example.com；未加入 ccswap」；兩者暫存資料夾都被刪。
  - 回歸：`account.add { provider: 'codex', email: 'x@y' }` 仍不比對（`新增帳號` L85「email 參數不使用」）。
- **Green**：`src/setup.ts`：`addCodex(expected?: string)`；`after()` 在 `expected` 存在時讀 `${home}/auth.json`、比對（ASM-8），不同就 `throw new Error(...)`（signIn 會轉為 failed）；新增 `reloginCodex(email)`（job kind `relogin`、title「重新登入 Codex 帳號」）。`src/worker.ts` `account.relogin` 的 codex 分支改呼叫 `setup.reloginCodex(email)`。
- **依賴**：1-D。**風險**：中（R10）。

#### 2-12 Q16：停用時取消設定工作並清暫存（1 條）
- **Rule**：`orca-events/啟用plugin.feature` L94。
- **Red**（`src/worker.setup.test.ts`）：`fakeMachine` 的 `mkdtemp('/tmp/agent-account-router-')` 回 `/tmp/agent-account-router-abc` 並建立該目錄；`account.add claude` 讓假 `claude auth login` `hang` → `worker.deactivate()` → FakeChild `killed === true`、`machine.exists('/tmp/agent-account-router-abc') === false`。另：安裝工作進行中（`uv tool install` hang）停用 → 該子程序被 kill；沒有工作時停用不報錯。
- **Green**：
  - `src/system.ts`：`RunOptions.onSpawn?: (kill: () => void) => void`，`run()` 在 spawn 後呼叫。
  - `src/setup.ts`：`LiveJob.kill: (() => void) | null`；`step()` 以 `onSpawn` 記錄；`cancel(): Promise<void>`——同步 `job.child?.kill(); job.kill?.()`，再 `await this.finish(job, 'cancelled', '已取消')`（finish 內 cleanup 刪暫存）。`job.cancel` handler 改 `await setup.cancel()`（行為相同，只是等清理完）。
  - `src/worker.ts`：module 層 `let live: { setup: Setup } | null`；activate 設定；`export async function deactivate()` 先清 timers、再 `await live?.setup.cancel().catch(() => {})`、`live = null`。
- **依賴**：2-11（同檔）、0-2。**風險**：中（R9）。

**Phase 2 完成條件**：共用驗收指令全綠；`grep -rn -B0 "^  @pending" specs/features --include=*.feature` 無輸出；每條原 `@pending` Rule 至少有一個對應測試（測試名含 feature 名）；`grep -rn "待實作" specs/erm.dbml specs/api.yml specs/features` 只剩歷史說明（或無）；`orca-plugin.json` 僅 `version` 以外無 diff（Phase 2 結束時仍為 0.3.3）。

---

### Phase 3：版本與文件 — 複雜度：低，風險：低

1. **3-1 版本**（檔案：`orca-plugin.json`）：`version` `0.3.3` → **`0.4.0`**。
   理由：含新行為（Q2/Q3/Q5/Q6/Q8/Q9/Q10/Q12/Q13/Q15/Q16/Q19，其中 Q13 讓 unbind 對無綁定改為成功、Q12 讓 bind 多一種錯誤、protocol 新增 `warning`）以及尚未發佈的 d131aa3 修正，屬 minor；不改 `engines.orca`（未使用更新的 host API / 欄位）。
2. **3-2 文件**（交 `doc-updater`，非 TDD）：`README.md`、`README.zh-TW.md` 補 Q7（Claude 綁定留在 ccswap、Codex 綁定隨 plugin 移除消失）、Q3（沒有路由器腳本時 DeepSeek 規則不生效）、Q5（失效帳號警告）、Q2（沒有 Orca CLI 時只失去沿用上層）、Q9（Windows 實機驗證狀態）；`specs/plans/reverse-spec/execution-plan.md` 的 Phase 05-07 標記完成並連到本計劃。
3. **3-3 交付前**：共用驗收指令全綠；`$O plugin inspect . --json` 給主窗口確認權限與 0.3.3 相同。
4. **不做**：commit、tag、push、`release-entry`、catalog——**發佈由主窗口處理**（且只在老大要求時）。

---

## 測試策略

- **單元測試**（純函式）：`resolve.test.ts`（`accountWarning`、DeepSeek 規則選擇）、`remote.test.ts`（`findRemote` 消歧、`localHosts`）、`setup.test.ts`（`codexEmailFromAuth`）、`command.test.ts`、`system.test.ts`、`topology.test.ts`（暫定節點、`ensureChain` 的 `timedOut`）。
- **整合測試**（worker 經 `mountWorker` + `mockHost` + fake Machine）：`worker.hook.test.ts`、`worker.binding.test.ts`、`worker.events.test.ts`、`worker.setup.test.ts`、`worker.state.test.ts`、`setup.jobs.test.ts`。
- **Panel 測試**：`panel.test.tsx`（`mount` + `mockHost` requests）；`panel.check.ts` 新增 `stale account` scenario（`orca plugin check` 會 render）。
- **E2E**：無自動 E2E（需要真的 Orca 與帳號）。Q9 在 Windows、Q16 在真 Orca 停用 plugin 列為人工驗證項（見限制）。
- **測試執行指令**：見「共用驗收指令」；本機目前 35 個測試約 20 s，預估完成後 < 60 s（Q6 兩個真實時間測試各 ~1.4 s）。
- **關鍵邊界情況**：hook 2 s 期限（R1）；啟動瞬間（帳號 / run 支援度尚未偵測）；Windows 路徑大小寫與分隔符（Q13、Q9）；同路徑本機 / 遠端（Q10）；storage 值形狀錯（Q8）；auth.json 缺 / 壞（Q15）；statusBar.update 失敗後重試（Q19）；停用時沒有工作 / 有登入工作 / 有安裝工作（Q16）；重複觸發（同一 workspace 同時查詢共用、掃描中不重複掃描）。

## 依賴項目

- Orca IDE AppImage 內的 `orca-ide`（`plugin test/check/validate/inspect`）——掛載路徑每次啟動會變，用前重新找。
- `npx -y -p typescript@5 tsc`（只做型別檢查，不加進 package.json）。
- 無 npm 依賴；worker 只用 Node 內建模組（型別在 `src/node.d.ts` 手寫，需補 `node:path` 的 `win32`/`posix`）。
- 測試**不依賴**本機 ccswap / Orca CLI / git / claude / codex（Phase 1-0 之後）。

## 風險與緩解措施

- **高**：Q6 的時間預算與暫定節點（併發、真實時間測試可能偶發）— 測試只斷言上限（< 2000 ms）不斷言下限；FakeChild 計時器在 `close()` 全部清除；暫定節點不進 snapshot（R6）。
- **中**：Machine 接縫改動 system.ts 大量呼叫點 — 「零行為改變的保證方式」6 項全過才進 Phase 1；保留舊 export。
- **中**：Q9 實機效果未知（R5）— 列入限制條件與 README，等 Windows 實機回報。
- **中**：Q15 依賴 Codex auth.json 格式（R10）— 失敗走安全側（不加入 ccswap）。
- **中**：Q16 `deactivate` 是否被 Orca 等待（R9）— kill 同步先做。
- **低**：Phase 1 回補時發現程式與非 pending Rule 不符 — 停下回報，不在本計劃範圍內修。
- **低**：測試檔變多使 `plugin test` 變慢 — 每檔獨立 process，可接受。

## 錯誤處理策略

沿用現行策略並補齊：hook 一律 fail-open（`onError: pass`，任何錯誤都照原樣啟動），但「為什麼沒改寫」必須寫進啟動紀錄（逾時、警告、未套用原因）；
panel request 的錯誤以 `code` 區分（`invalid_params` / `unavailable` / `action_failed` / `conflict`），訊息為使用者看得懂的中文；
背景工作（偵測、掃描、自動設定、狀態列）失敗一律吞掉並在下個週期重試，但「已更新」的記憶（`lastStatus`、storage `runSupport`）只在成功後寫入。

## 限制條件（此計劃不會做的事）

- 不改 manifest 的 `execution`、`capabilities`、`hooks`（含 `onError`）、`events`、`engines.orca`；只改 `version`。
- 不新增 npm 依賴、package.json、bundle；panel 不新增 bare import；不新增 node 內建模組以外的 worker import。
- 不改 Q1、Q4、Q7、Q11、Q14、Q17、Q18 裁決為「維持」的行為。
- 不追求非 pending Rule 的 100% 測試覆蓋（P3 panel 畫面規則為可選）。
- 不在 Phase 1 修正任何現行行為；發現落差即回報。
- 不 commit / tag / push / 發佈 / 改 catalog；不代替老大帶 `--approve`。
- 不保證 Q9 在真實 Windows Orca 生效、不保證 Q16 在 Orca 強制結束 worker 時刪除暫存（僅盡力）；兩者列為人工驗證。
- 不處理 `workspace.list` 回 `truncated: true` 時的分頁（查不到就照原樣啟動）。

## 成功標準

- [ ] Phase 0：既有 35 個測試原檔不改全綠；靜態守門 grep 無輸出；`orca-plugin.json` 無 diff。
- [ ] Phase 1：P0–P2 列出的 Rule 皆有測試；所有 worker 測試在 fake Machine 上執行，`unexpected` 為空。
- [ ] Phase 2：17 條 Rule 全部移除 `@pending` 且各有測試；R11 的 Example 已修。
- [ ] `npx -y -p typescript@5 tsc -p . --noEmit` exit 0。
- [ ] `orca plugin test . --json` → `ok: true`。
- [ ] `orca plugin check . --json` exit 0（含新 `stale account` scenario）。
- [ ] `orca plugin validate . --json` exit 0。
- [ ] `orca-plugin.json`：`version` = `0.4.0`，其他欄位與 0.3.3 相同；`inspect` 權限不變。
- [ ] README 中英文版補齊 Q7 / Q3 / Q5 / Q2 / Q9 說明。

## 預估複雜度：高（Phase 0 中、Phase 1 中、Phase 2 高、Phase 3 低）

---

## WHERE NEXT

- **下一棒：`@zenbu-powers:tdd-coordinator`**——以本計劃產出 Red → Green → Refactor 協調藍圖，主窗口依藍圖逐一派發：
  - Phase 0、Phase 1 的測試基礎與回補 → `@zenbu-powers:test-creator`（testkit 與 Machine 接縫的生產碼部分 → `@zenbu-powers:nodejs-master`）。
  - Phase 2 每一步：Red → `test-creator`；Green / Refactor → `nodejs-master`（`panel.tsx` 的 2-4 → `@zenbu-powers:react-master`，注意 components panel 規則：無 hooks、無 className、只能 import `orca`/相對檔）。
  - Phase 3 文件 → `@zenbu-powers:doc-updater`；版本 bump 與發佈 → 主窗口（發佈須老大要求）。
- Milestone：本 repo 沒有 `specs/milestones/`，不掛接。
- 開工前請主窗口把「待老大確認的假設」ASM-1～ASM-10 與 GAP-1（R11）轉給老大過目；老大未回覆時依建議預設執行。
