# TDD 協調藍圖：Agent Account Router v0.4.0

> 產出者：tdd-coordinator（2026-12-15）。輸入：`specs/plans/implementation/plan.md`（planner，623 行）。
> 本藍圖**不修改計劃內容**，只把計劃的 Phase 0–3 收斂成 6 張可逐一派發的任務卡，並定義每張卡的 Red / Green Gate。
> 細節（介面、資料流、每條 Rule 的 Red 測試內容與 Green 實作點）一律以 `plan.md` 的對應段落為準，卡片只寫「指向哪一段 + 額外約束」。
>
> 已裁決、直接採用：R11 / GAP-1 規格修正於卡 3 的 Q13 步驟一併處理；ASM-1～ASM-10 全部採用建議預設。

---

## 第 1 節：環境確認

| 項目 | 結果 |
|------|------|
| 執行模式 | **本地**（`printenv GITHUB_ACTIONS` 無輸出）→ 不 commit、不開 PR，保留變更給老大驗收 |
| Repo | `<repo>`（獨立 git repo，`main`，HEAD `d131aa3`；目前只有 `specs/plans/implementation/` 未追蹤） |
| 規格 | 完整：22 個 `.feature`、`api.yml`、`erm.dbml`、`clarify/`、`plans/reverse-spec/execution-plan.md`。**不是** spec-less 模式 |
| `@pending` 現況 | 17 個標籤（`grep -rnE "^\s*@pending\s*$" specs/features --include=*.feature \| wc -l` = 17） |
| Milestone | 無 `specs/milestones/` → 第 7 節的 milestone 同步跳過 |
| 技術棧 | Orca plugin（manifest v2、`execution: trusted-worker`、pluginApi 1）；TypeScript 由 Orca 直接 transpile，**無 package.json、無 npm 依賴**；worker `src/worker.ts`（Node 內建模組，型別手寫於 `src/node.d.ts`）；components panel `src/panel.tsx`（Orca components，**不是 React**：無 hooks、無 DOM、無 className）；測試框架 `orca/testing`（`mountWorker` / `mockHost` / `mount` / `defineCheck`） |
| 基準 | `plugin test` 35/35 pass（約 20 s） |
| Orca 載入狀態 | 本機 Orca **沒有**載入此 plugin（新 id 待老大核准）→ 只用 `test` / `check` / `validate`，**不用 dev reload / dev watch** |
| 派發 agent | `@zenbu-powers:nodejs-master`（worker / TS 生產碼與 testkit）、`@zenbu-powers:test-creator`（Phase 1 回補）、`@zenbu-powers:react-master`（`panel.tsx`，須遵守 components 規則）、`@zenbu-powers:doc-updater`（README / 規格說明） |

### 1.1 共用前言（主窗口派發每張卡時，原文貼在 prompt 最前面）

```text
【共用前言 — agent-account-router v0.4.0 TDD】
- 工作目錄：<repo>（獨立 git repo）。用繁體中文回報；稱使用者「老大」。
- 必讀：specs/plans/implementation/plan.md（你的卡片指到的段落）、specs/plans/implementation/tdd-blueprint.md（本卡）、
  <workspace>/.claude/rules/orca-plugin.rule.md、
  <workspace>/.claude/skills/orca-plugin-authoring/references/testing.md（另依需要讀 workers-hooks.md、host-api.md、components.md）。
- 驗證指令（在 repo 目錄執行）：
    O=$(ls -d /tmp/.mount_Orca.*/resources/bin/orca-ide | head -1)
    npx -y -p typescript@5 tsc -p . --noEmit
    $O plugin test . --json
    $O plugin check . --json
    $O plugin validate . --json
  PATH 上的 `orca` 是 GNOME 螢幕閱讀器，絕對不要執行。Orca 沒有載入此 plugin，不要用 dev watch / reload。
- 硬性限制：
  * 測試絕不可呼叫真實 ccswap / claude / codex / git / Orca CLI，也不可安裝任何東西；一律經 fake Machine（src/testkit.ts）。
  * 不新增 npm 依賴、不建立 package.json；panel 只能 import 'orca'、'orca/*' 或相對路徑；worker 對 'orca/worker' 只能 import type。
  * 不可改 orca-plugin.json（version 也由主窗口在最後改）。
  * 不 commit、不 push、不 tag、不帶 --approve。
- 卡內 TDD 規約（每個 Qn 步驟都要照做）：
  1. Red：先寫測試。若測試要 import 尚不存在的 export，先放「型別正確但行為錯誤」的 stub（例如回傳 null），
     讓失敗原因是**斷言不符**，而不是 import / 型別錯誤。
     跑 `$O plugin test . --json > .orca/tdd/card<N>-<Qn>-red.json; echo EXIT=$?`，確認 EXIT 非 0、
     且失敗的只有本步驟新增的測試（舊測試必須仍綠）。
  2. Green：最小實作；跑 `$O plugin test . --json > .orca/tdd/card<N>-<Qn>-green.json; echo EXIT=$?`，EXIT 必須為 0。
  3. Refactor：整理後跑完整四道驗證指令。
  4. 移除該 Rule 上的 `  @pending` 標籤；feature 中「（新行為，待實作）」類註解改為「（裁決 Qn，v0.4.0 實作）」；
     同步移除 specs/erm.dbml、specs/api.yml 中對應的「【待實作 Qn】」字樣。
  （`.orca/` 已在 .gitignore，證據檔放 `.orca/tdd/`，先 `mkdir -p .orca/tdd`。）
- 測試命名：`[<domain>/<feature 檔名>] <Rule 摘要> — <Example>`。worker 測試結尾斷言 `machine.unexpected` 為空、`worker.refusals` 為 []。
  hook 測試一律用 testkit 的 `fireHook()`（同時檢查 logs 沒有 timeout / throw，見 plan.md R1）。
- 若發現 plan.md 與程式或規格矛盾、或某步做不下去：**停下來回報**，不要自行改規格或擴大範圍。
- 回報格式：每個步驟列出 Red/Green 證據檔路徑、最終四道指令的 EXIT code 與 test 通過數、改動檔案清單、剩餘 @pending 數。
```

---

## 任務卡總表（派發順序）

| 卡 | 範圍（plan.md 步驟） | 派給 | 涵蓋 `@pending` | 卡後剩餘 `@pending` | 依賴 | 可平行 |
|----|----------------------|------|-----------------|---------------------|------|--------|
| 1 | Phase 0（0-1～0-4）+ 1-0 遷移 `worker.test.ts` | `nodejs-master` | 0 | 17 | — | 否 |
| 2 | Phase 1 回補 1-A～1-F（P3 可選，預設不做） | `test-creator` | 0 | 17 | 卡 1 | 否 |
| 3 | Phase 2 第一組：2-1 Q13（含 R11 規格修正）→ 2-2 Q12 → 2-3 Q3 → 2-4 Q5（**worker 側**）→ 2-5 Q8 → 2-6 Q9 | `nodejs-master` | 9 | 8 | 卡 2 | 否 |
| 4 | Phase 2：2-4 Q5（**panel 側**：`panel.tsx`、`panel.test.tsx`、`fixtures.ts` 的 `staleAccount`、`panel.check.ts` 的 `stale account` scenario） | `react-master` | 1 | 7 | 卡 3 | **可與卡 5 平行**（見下方注意） |
| 5 | Phase 2 第二組：2-7 Q10 → 2-8 Q2 → 2-9 Q6 → 2-10 Q19 → 2-11 Q15 → 2-12 Q16 | `nodejs-master` | 7 | 0（卡 4 也完成時） | 卡 3 | **可與卡 4 平行** |
| 6 | Phase 3：版本 0.4.0（主窗口）+ README 中英 / execution-plan 標記（doc-updater）+ 最終 Gate + inspect | 主窗口 + `doc-updater` | 0 | 0 | 卡 4、卡 5 | 否 |

說明：
- 與 plan.md 的唯一調整是**派發粒度**：Q5 拆成 worker 側（卡 3）與 panel 側（卡 4），以符合「`panel.tsx` 交給 react-master」；步驟的實作順序不變（Q5 worker 側仍在 Q3 之後、Q8 之前）。
- **卡 4 ∥ 卡 5 平行的注意事項**：兩卡檔案集不相交（卡 4 只碰 `src/panel.tsx`、`src/panel.test.tsx`、`src/panel.check.ts`、`src/fixtures.ts` 新增 fixture、`panel/查看帳號路由狀態.feature` L233；卡 5 不碰這些檔），但兩者共用同一個工作樹，`plugin test` 會跑到對方紅燈中的測試。平行時：
  - 兩張卡的 prompt 都加一句：「另一個 agent 同時在改 <對方檔案清單>；判斷 Red/Green 時只看你自己的測試檔，對方檔案的失敗不要修、也不要動。」
  - 主窗口在**兩張都回報後**才跑卡 4、卡 5 的 Green Gate（一次跑完即可）。
  - 若老大不想承擔干擾，預設改為序列：卡 4 → 卡 5。
- 每張卡由**單一 agent** 完成該卡全部步驟的紅綠重構；主窗口只在卡與卡之間做 Gate。卡內每個 Qn 的 Red/Green 由 agent 留證據檔，主窗口在 Gate 時抽驗。

---

## 第 2 節：Red 階段藍圖（各卡的 Red 內容）

各卡 Red 的具體測試內容以 plan.md 為準，下表是索引與額外要求。

| 卡 | Red 是什麼 | 預期 Red 形態 |
|----|------------|---------------|
| 1 | `src/system.machine.test.ts`（plan.md「零行為改變的保證方式」第 4 點 + 0-4 的 (a)(b)）：`realMachine()` 欄位等價、`useMachine` restore、testkit smoke（`findCcswap`、`readMappings`、`showWorktree`、`run()` 逾時、`unexpected`） | 因 `Machine` / testkit 不存在而失敗。**此卡為零行為改變的重構，允許首輪 Red 是 import 失敗**（這是唯一例外）；但舊 35 個測試在整個卡 1 期間必須保持綠 |
| 2 | **無 Red**（特性化測試：鎖住現行行為，預期一寫就綠） | 以「可失敗性抽查」取代：每個新測試檔至少挑 1 個斷言暫時反轉 → 確認變紅 → 還原，證據存 `.orca/tdd/card2-<file>-flip.json` |
| 3 | 依序：2-1 Q13（plan.md L433–438）、2-2 Q12（L440–444）、2-3 Q3（L446–454）、2-4 Q5 worker 側（L456–468 中 launch 與 state.get 部分）、2-5 Q8（L470–478）、2-6 Q9（L480–484） | 每步斷言不符而失敗；舊測試仍綠 |
| 4 | 2-4 Q5 panel 側：`panel.test.tsx` 中 current 帶 `warning` → 卡片 `find({ text: /此帳號需要重新登入/ })` 存在；`warning: null` → 不存在；`view.errors`、`view.refusals` 為 [] | 因 panel 尚未渲染警告而失敗 |
| 5 | 依序：2-7 Q10（L486–492）、2-8 Q2（L494–504）、2-9 Q6（L506–517）、2-10 Q19（L519–523）、2-11 Q15（L525–532）、2-12 Q16（L534–541） | 每步斷言不符而失敗；Q6 的時間斷言只設上限（`ms < 2000`） |

---

## 第 3 節：Red Gate 驗證藍圖（主窗口親跑 / 抽驗）

因為每張卡由單一 agent 連續做完紅綠，主窗口無法在卡內即時擋 Red。改用**證據檔 + 事後抽驗**：

```sh
cd <repo>
ls -la .orca/tdd/card<N>-*-red.json .orca/tdd/card<N>-*-green.json
# 抽驗任一步驟的 Red 證據：必須有失敗、且失敗原因是斷言而非 import/型別錯誤
grep -nE '"ok": *false|AssertionError|Expected|actual' .orca/tdd/card<N>-<Qn>-red.json | head -20
grep -nE 'SyntaxError|does not provide an export|Cannot find module|TypeError: .* is not a function' .orca/tdd/card<N>-<Qn>-red.json | head
```

| 卡 | Red Gate 通過條件 |
|----|-------------------|
| 1 | `card1-*-red.json` 存在且 EXIT 非 0；Phase 0 結束時舊 35 個測試檔 `git diff --stat -- 'src/*.test.ts' 'src/*.test.tsx'` 無輸出（1-0 之前） |
| 2 | 每個新測試檔都有 `card2-<file>-flip.json`，且其中有失敗 |
| 3 | 6 個步驟（Q13、Q12、Q3、Q5w、Q8、Q9）各有一對 red/green 證據；red 的失敗是斷言型 |
| 4 | `card4-Q5p-red.json` 存在且失敗是斷言型 |
| 5 | 6 個步驟（Q10、Q2、Q6、Q19、Q15、Q16）各有一對 red/green 證據；red 的失敗是斷言型 |

失敗處理：

| 失敗模式 | 應對 |
|----------|------|
| 某步沒有 red 證據檔 | 以 SendMessage 退回同一 agent：補做該步的 Red（暫時還原該步實作或對照 stub 版本重跑）並補證據；不接受口頭說明 |
| red 證據中測試全綠 | 斷言沒鑑別力 → 退回同一 agent 修正測試，使其在舊實作下會失敗 |
| red 失敗原因是 import / 型別錯誤（卡 1 除外） | 退回：補 stub 後重做 Red |
| 環境錯（找不到 `orca-ide` 掛載點） | 主窗口確認 Orca AppImage 正在執行（掛載點每次啟動會變），重找 `$O` 後重試，最多 2 次；仍失敗則停下回報老大 |

---

## 第 4 節：Green 任務卡（完整派發 prompt）

每張卡的 prompt = 第 1.1 節共用前言 + 下方卡片內容。

### 卡 1 — Phase 0 可測性重構 + 1-0 遷移（派給 `@zenbu-powers:nodejs-master`）

```text
【卡 1：Machine 接縫、testkit、等價測試、遷移 worker.test.ts】
目標：plan.md「Phase 0 設計：Machine 接縫」整段 + 實作步驟 0-1、0-2、0-3、0-4，最後做 Phase 1 的 1-0。零行為改變。
順序：
 0. mkdir -p .orca/tdd。先跑一次 test 存 .orca/tdd/card1-baseline.json（應為 35/35 綠）。
 1. Red：寫 src/system.machine.test.ts（plan.md「零行為改變的保證方式」第 4 點，與 0-4 的 (a)(b)）→ 存 card1-machine-red.json。
    本卡允許首輪 Red 是因 Machine / testkit 不存在而失敗。
 2. Green：
    - 0-1 src/system.ts、src/node.d.ts：Machine 介面、realMachine()、machine()、useMachine()；常數改函式但保留舊 export
      （HOME、BOTS_DIR、ROUTER_LIVE、ROUTER_MASTER、ccswapDataDir()、orcaCliCandidates() 簽名與預設值不變）。
      run() 的 kill 計時器仍用全域 setTimeout（plan.md 規則第 1 點）。node.d.ts 補 node:path 的 win32 / posix。
    - 0-2 src/setup.ts、src/worker.ts：改經 machine()；POSIX 改呼叫時判斷；autoSetup 守衛讀 machine().env 並加 !machine().fake；
      長壽命定時器與 setup 15 分鐘登入逾時改 machine().timers；deactivate 用 timers.clear。
    - 0-3 src/testkit.ts（新，測試專用，Orca 不載入）：fakeMachine、linuxBox、winBox、mountRouter、fireHook、waitFor、deferred，
      以及 plan.md 0-3 列出的假 CLI 回應產生器。fake spawn 絕不碰 node:child_process；未腳本化指令回 code 127 並記入 unexpected。
      FakeChild 的 kill() 要清計時器；mountRouter().close() 必須 deactivate + restore + kill 所有未結束 FakeChild（R2）。
    → 存 card1-machine-green.json。
 3. Phase 0 檢查點（此時尚未改任何舊測試檔）：
    - git diff --stat -- 'src/*.test.ts' 'src/*.test.tsx'  → 必須無輸出
    - 靜態守門：grep -nE "from 'node:(child_process|fs|fs/promises|os)'|process\.(platform|env)" src/*.ts src/*.tsx | grep -v "^src/system.ts" | grep -v "^src/node.d.ts"  → 必須無輸出
    - 四道驗證指令全綠；git diff --stat orca-plugin.json 無輸出。
 4. 1-0：src/worker.test.ts 改用 mountRouter(linuxBox())，行為斷言不變；移除檔頭「只能測不依賴本機」註解；
    加上 machine.unexpected 為空的斷言。→ 存 card1-migrate-green.json。
完成條件：四道指令全綠；test 數 ≥ 35 + 新增數；靜態守門無輸出；orca-plugin.json 無 diff；@pending 仍為 17（本卡不碰規格）。
不要做：Phase 1 其他回補、任何 @pending 實作、任何行為改變。
```

### 卡 2 — Phase 1 回補非 pending 規則測試（派給 `@zenbu-powers:test-creator`）

```text
【卡 2：特性化測試回補 1-A～1-F】
目標：plan.md「Phase 1」表格中 P0、P1、P2 列（1-A hook、1-B binding、1-C orca-events、1-D setup、1-E state.get/refresh、1-F 純邏輯）。
P3（panel 畫面規則）為可選，本卡預設不做。
規約（plan.md Phase 1 開頭）：
 - 每條列出的 Rule 至少一個代表 Example；Outline 取最有鑑別力的 1–2 列。
 - 一律用卡 1 的 src/testkit.ts（mountRouter / linuxBox / winBox / fireHook / waitFor）；DeepSeek 相關一律佈置 routerScript: 'ok'（R12）。
 - 1-B 中「解除目錄綁定 L22 沒有 ccswap」先不要寫（卡 3 會修 Example 後再寫）。
 - 只可新增 / 修改測試檔（*.test.ts、*.test.tsx）與 src/testkit.ts（只能擴充 helper、不得改既有 helper 的語意）；
   其他任何 src 檔、specs、orca-plugin.json 都不准改。
 - **若某條非 pending Rule 與現行程式行為不符：不要修程式、不要改規格、不要寫成會失敗的測試**；
   把該 Rule 的位置、規格預期、實際行為記下，本卡結束時一併回報（主窗口會帶去給老大裁決）。
 - 可失敗性抽查：每個新測試檔挑至少 1 個斷言暫時反轉 → 跑 test 存 .orca/tdd/card2-<檔名>-flip.json（必須有失敗）→ 還原。
建議順序：1-A → 1-B → 1-C → 1-D → 1-E → 1-F（1-A、1-B 是 Phase 2 紅燈測試的骨架，品質優先）。
完成條件：四道指令全綠；P0–P2 列出的每條 Rule 都能用 feature 檔名 grep 到至少一個測試名；
所有 worker 測試斷言 machine.unexpected 為空、refusals 為 []；@pending 仍為 17。
回報需包含：新增測試數、每個 feature 涵蓋的 Rule 行號清單、未涵蓋的 Rule（若有）與原因、發現的行為落差清單。
```

主窗口在派卡 2 前先做快照，用於 Gate 檢查「未改非測試檔」：

```sh
cd <repo>
sha256sum $(ls src/*.ts src/*.tsx | grep -vE '\.test\.tsx?$|/testkit\.ts$') > .orca/tdd/before-card2.sha
```

### 卡 3 — Phase 2 第一組：Q13 → Q12 → Q3 → Q5(worker) → Q8 → Q9（派給 `@zenbu-powers:nodejs-master`）

```text
【卡 3：2-1 Q13、2-2 Q12、2-3 Q3、2-4 Q5 worker 側、2-5 Q8、2-6 Q9】
依序執行，每步走共用前言的「卡內 TDD 規約」，證據檔名 card3-<Qn>-red.json / card3-<Qn>-green.json（Q5 用 Q5w）。

2-1 Q13（plan.md 2-1）
 - Rule：specs/features/binding/解除目錄綁定.feature L31（@pending 在 L31）。
 - 先修規格（已裁決 R11 / GAP-1）：同檔 L22–30「沒有 ccswap」Example 在 Given 本機沒有 ccswap 之後補
   `And 已有以下目錄綁定：` 表格 `| provider | path | email |` / `| claude | /home/me/DEV | me@example.com |`（沿用該 feature 既有的綁定句型），
   並在 src/worker.binding.test.ts 補上這個 Example 的測試（預期 unavailable「找不到 ccswap」）。
 - Red / Green：plan.md 2-1（Green 檔：src/bindings.ts unbind()）。
2-2 Q12（plan.md 2-2）
 - Rule：binding/綁定目錄帳號.feature L82。Green 檔：src/worker.ts bind handler。
 - 注意 runSupport 在啟動瞬間是預設值：此步測試要 waitFor 背景偵測完成。
2-3 Q3（plan.md 2-3）
 - Rules：routing/帳號解析優先序.feature L56、launch/啟動agent前改寫指令.feature L207、panel/查看帳號路由狀態.feature L152（共 3 個標籤）。
 - 必含對照組：routerScript 'ok' 與 'outdated' 時 DeepSeek 仍生效。Green 檔：src/worker.ts（Cache.router、rulesFor、BotRow.deepseek）。
2-4 Q5 worker 側（plan.md 2-4 的 launch 與 state.get 部分）
 - Rule：launch/啟動agent前改寫指令.feature L224（只移除這一個標籤；panel/查看帳號路由狀態.feature L233 留給卡 4）。
 - Red：launch 四種情況（沒有此帳號 / needsRelogin / ccswap list 尚未回來不警告 ASM-5 / CLAUDE_ROUTER_VIA 不含警告 ASM-6）；
   state.get 的 providers[claude].current.warning 三列 Example（gone / work / team）。
 - Green 檔：src/resolve.ts（accountWarning，加單元測試於 resolve.test.ts）、src/worker.ts（Cache.accountsFrom、detail 依 ASM-6 順序、CurrentRow.warning）、
   src/protocol.ts（CurrentRow.warning: string | null）、src/fixtures.ts（既有 current 補 warning: null，讓 tsc 過；**不要**新增 staleAccount fixture）。
 - **不要改 src/panel.tsx、src/panel.test.tsx、src/panel.check.ts**（卡 4 負責）。
2-5 Q8（plan.md 2-5）
 - Rules：orca-events/啟用plugin.feature L41、launch/啟動agent前改寫指令.feature L283（共 2 個）。
 - storage key 名 runSupport（ASM-10）；含「形狀錯 → 預設」邊界；同步移除 specs/erm.dbml 的【待實作 Q8】。
2-6 Q9（plan.md 2-6）
 - Rule：launch/啟動agent前改寫指令.feature L308。用 winBox；含 POSIX 與「格式不認得」兩個對照。

完成條件：四道指令全綠；git diff --stat orca-plugin.json 無輸出；
grep -rnE "^\s*@pending\s*$" specs/features --include=*.feature | wc -l  → 8；
上述 9 個標籤所在 Rule 都有測試（測試名含 feature 檔名）。
```

### 卡 4 — Q5 panel 側（派給 `@zenbu-powers:react-master`）

```text
【卡 4：2-4 Q5 panel 側 — 失效帳號警告顯示】
重要：這是 Orca components panel，不是 React。先讀
 <workspace>/.claude/skills/orca-plugin-authoring/references/components.md 與 testing.md。
 不可用 hooks、不可用 DOM / className / style、只能 import 'orca'、'orca/*' 或相對路徑；只用 panel 已在用的元件（Callout 已在使用，不需 ui.has()）。
前提：卡 3 已在 src/protocol.ts 加上 CurrentRow.warning，src/fixtures.ts 既有 current 已有 warning: null。
Rule：specs/features/panel/查看帳號路由狀態.feature L233（只移除這一個 @pending）。
Red（存 .orca/tdd/card4-Q5p-red.json）：src/panel.test.tsx 新增
 - fixture 的 claude current 帶 warning「此帳號需要重新登入」→ 卡片內 find({ text: /此帳號需要重新登入/ }) 存在；
 - warning: null → 不存在；兩者 view.errors、view.refusals 皆為 []。
Green（存 card4-Q5p-green.json）：
 - src/panel.tsx：Current 元件在 KeyValue 下方加 `{c.warning ? <Callout tone="warning" title="帳號可能無法使用">…</Callout> : null}`；總覽卡該列 tone 改 warning（plan.md 2-4）。
 - src/fixtures.ts：新增 staleAccount 狀態。
 - src/panel.check.ts：新增 'stale account' scenario（plugin check 會 render，不可有 warnings / 被丟棄的 props）。
只准改：src/panel.tsx、src/panel.test.tsx、src/panel.check.ts、src/fixtures.ts（只新增 fixture）、panel/查看帳號路由狀態.feature。
完成條件：四道指令全綠（plugin check 的輸出中 stale account scenario 無 error / warning）；@pending 數比派發前少 1。
```

### 卡 5 — Phase 2 第二組：Q10 → Q2 → Q6 → Q19 → Q15 → Q16（派給 `@zenbu-powers:nodejs-master`）

```text
【卡 5：2-7 Q10、2-8 Q2、2-9 Q6、2-10 Q19、2-11 Q15、2-12 Q16】
依序執行，每步走「卡內 TDD 規約」，證據檔 card5-<Qn>-red.json / card5-<Qn>-green.json。
不准改 src/panel.tsx、src/panel.test.tsx、src/panel.check.ts（卡 4 範圍）。

2-7 Q10（plan.md 2-7）— Rule：routing/遠端workspace判定.feature L67。純函式先行（src/remote.ts findRemote 第三參數預設 []、localHosts），
     既有 remote.test.ts 不傳 locals 的結果不得改變；含 ASM-7 裸路徑列；再接 worker 的 locals 快取。
2-8 Q2（plan.md 2-8）— Rules：launch/啟動agent前改寫指令.feature L79、panel/查看帳號路由狀態.feature L74（2 個）。
     關鍵約束 R7：後備節點只放 worker 記憶體表 listed，**不得**寫入 topology / storage；需有測試證明之後 CLI 出現時 ensureChain 仍會查 parent。
     遠端列不得當後備（ASM-2）。gitRootOf(path, timeoutMs = 3000) 加參數、預設值不變。
2-9 Q6（plan.md 2-9）— Rule：launch/啟動agent前改寫指令.feature L109。風險最高。
     - 真實時間測試只斷言上限（fireHook 的 ms < 2000），不斷言下限。
     - R6：預算內 git 沒回時只用暫定節點回答這次 hook，snapshot() 不輸出暫定節點；背景完成後寫正式節點並 saveTopology（要有 waitFor 測試）。
     - ASM-3：只有結果來源為 default / inherited 時附「（上層查詢逾時）」；含「自己有直接綁定、上層逾時 → 不附」對照。
     - testkit close() 必須清乾淨所有 FakeChild 計時器，test process 不可殘留。
     - 本步 Green 後**連跑兩次** plugin test（card5-Q6-green.json、card5-Q6-green-2.json），兩次都要綠（抓 flaky）。
2-10 Q19（plan.md 2-10）— Rule：orca-events/切換聚焦workspace.feature L78。
     必含 (c)：statusBar.update 失敗一次後，下一次 timers.fire(30_000) 仍會重試（失敗不更新 lastStatus）。ASM-9：只有 30 s 定時重讀走「有變才更新」。
2-11 Q15（plan.md 2-11）— Rule：setup/重新登入帳號.feature L63。
     codexEmailFromAuth 單元測試（壞 JSON / 無 tokens / 壞 JWT → null）；比對不分大小寫、去空白（ASM-8）；
     回歸：account.add codex 仍不比對 email（新增帳號.feature L85）。兩種結果暫存資料夾都要被刪。
2-12 Q16（plan.md 2-12）— Rule：orca-events/啟用plugin.feature L94。
     三個情境：登入工作 hang 中停用（child killed + 暫存刪除）、安裝工作 hang 中停用（run 的 onSpawn kill handle）、沒有工作時停用不報錯。
     deactivate 先同步清 timers / kill，再 await 清理（R9）。

完成條件：四道指令全綠（plugin test 再連跑一次也綠）；git diff --stat orca-plugin.json 無輸出；
本卡 7 個標籤全部移除（卡 4 也完成時 grep -rnE "^\s*@pending\s*$" specs/features --include=*.feature 無輸出）；
grep -rn "待實作" specs/erm.dbml specs/api.yml specs/features 只剩歷史說明或無。
```

---

## 第 5 節：Green Gate 驗證藍圖（主窗口親跑，每張卡回報後）

**Evidence over Claims**：agent 回報「完成」不算數，主窗口必須在當前訊息親跑以下指令並貼輸出 + EXIT_CODE。

```sh
cd <repo>
O=$(ls -d /tmp/.mount_Orca.*/resources/bin/orca-ide | head -1); echo "O=$O"
npx -y -p typescript@5 tsc -p . --noEmit; echo "TSC_EXIT=$?"
$O plugin test . --json > .orca/tdd/gate-card<N>-test.json; echo "TEST_EXIT=$?"; head -c 600 .orca/tdd/gate-card<N>-test.json
$O plugin check . --json > .orca/tdd/gate-card<N>-check.json; echo "CHECK_EXIT=$?"
$O plugin validate . --json; echo "VALIDATE_EXIT=$?"
git diff --stat orca-plugin.json                                   # 卡 1–5：必須無輸出
grep -rnE "^\s*@pending\s*$" specs/features --include=*.feature | wc -l   # 對照下表
```

各卡額外檢查：

| 卡 | 額外檢查 | 期望 |
|----|----------|------|
| 1 | 靜態守門 grep（卡 1 prompt 第 3 點）；`git diff --stat -- src/*.test.ts src/*.test.tsx` | 守門無輸出；測試檔 diff 只有 `src/worker.test.ts` |
| 1 | `grep -rn "child_process" src/testkit.ts` | 無輸出 |
| 2 | `sha256sum -c .orca/tdd/before-card2.sha` | 全部 OK（非測試檔未變） |
| 2 | 逐 feature 抽查：`grep -rln "\[launch/啟動agent前改寫指令\]" src/*.test.ts` 等 | 每個 P0–P2 feature 都有命中 |
| 3 | `@pending` 數 | 8 |
| 4 | `@pending` 數；`grep -n "stale account" src/panel.check.ts`；check JSON 無 warning | 7（若卡 5 已完成則 0）；有命中 |
| 5 | `@pending` 數；`plugin test` 再跑一次 | 0（卡 4 完成時）；兩次都綠 |

Gate 證據格式（主窗口貼給老大 / 留在對話）：

```
✅ 卡<N> Green Gate 通過

執行命令：
$ npx -y -p typescript@5 tsc -p . --noEmit   → TSC_EXIT=0
$ $O plugin test . --json                    → TEST_EXIT=0（<passed>/<total>）
$ $O plugin check . --json                   → CHECK_EXIT=0
$ $O plugin validate . --json                → VALIDATE_EXIT=0
$ git diff --stat orca-plugin.json           → （無輸出）
$ @pending 剩餘                              → <n>

輸出（節錄）：
<test JSON 前 5 行 + 各 EXIT 段>
```

失敗處理：

| 失敗模式 | 應對 | 上限 |
|----------|------|------|
| tsc / test / check / validate 任一非 0 | SendMessage 給**同一個** agent（保留上下文），附失敗輸出要求修復 | 3 次；超過則停下回報老大 |
| 新測試本身設計有誤（測錯規格） | 卡 2：退回 test-creator；卡 3–5：退回該 nodejs-master 並指出對應 Rule / Example | 3 次 |
| 卡 2 回報「非 pending Rule 與程式不符」 | **停下**，把落差清單交老大裁決；不得在卡 3 順手修 | — |
| `orca-plugin.json` 有 diff | 退回並要求還原（卡 1–5 不准改 manifest） | — |
| `sha256sum -c` 失敗（卡 2 改了非測試檔） | 退回 test-creator 還原該檔 | — |
| `@pending` 數不符 | 退回：列出仍帶標籤的 Rule 行號，確認是否漏做或誤刪 | — |
| test 偶發失敗（尤其 Q6） | 視為 bug，不接受「flaky」；退回修測試或實作，兩次連跑皆綠才過 | 3 次 |
| `$O` 找不到 | 請老大確認 Orca AppImage 正在執行，重找掛載點 | 2 次 |

---

## 第 6 節：Refactor 階段藍圖

- 各卡的 Refactor 已包含在卡內 TDD 規約第 3 步；Green Gate 通過後**不強制**派 reviewer，直接進入下一張卡 / 收尾。
- **Optional Manual Quality Pass**（老大要求時才啟用）：
  - 本 repo 是 Node.js/TypeScript + Orca components，**沒有**對應的 `nodejs-reviewer`；可選 `@zenbu-powers:react-reviewer` 看 `panel.tsx`（需提醒它這是 Orca components 規則、不是 React），或使用內建 `/code-review` 看整體 diff。
  - `@zenbu-powers:security-reviewer` 為 WordPress 專用，**本專案不建議派**。
  - 若老大要安全面檢查，重點是：hook 改寫指令時的引號 / 注入（`command.ts`）、Q9 刪 env、Q15 解析 JWT（只讀 payload、不驗簽是預期行為）。

---

## 第 7 節：收尾藍圖（卡 6）

0. **Milestone 同步**：無 `specs/milestones/`，跳過。
1. **版本 bump（主窗口親做）**：`orca-plugin.json` 只把 `"version": "0.3.3"` 改為 `"0.4.0"`；其他欄位不動。
   驗證：`git diff orca-plugin.json` 只有 version 一行變更。
2. **派 `@zenbu-powers:doc-updater`**，prompt：

   ```text
   【卡 6：文件同步 — agent-account-router v0.4.0】
   （貼第 1.1 節共用前言中「工作目錄 / 硬性限制」兩段）
   依 specs/plans/implementation/plan.md「3-2 文件」：
   - README.md 與 README.zh-TW.md 內容對齊，補：Q7（Claude 綁定留在 ccswap、Codex/agy 綁定隨 plugin 移除消失）、
     Q3（沒有路由器腳本時 DeepSeek 規則不生效）、Q5（失效帳號警告會出現在啟動紀錄與面板）、
     Q2（沒有 Orca CLI 時只失去「沿用上層」，目錄 / 專案綁定仍生效）、Q9（Windows 上由 hook 移除 CODEX_HOME，尚待 Windows 實機驗證）、
     Q12 / Q13 的綁定 / 解除行為變化。
   - specs/plans/reverse-spec/execution-plan.md 的 Phase 05–07 標記完成並連到 specs/plans/implementation/plan.md。
   - plan.md 的「進度追蹤」表與 Phase 2 表打勾。
   - 不改 src/、不改 orca-plugin.json、不 commit。本 repo 沒有 CLAUDE.md；若你認為需要專案層 CLAUDE.md，只提建議不要建立。
   回報改動檔案清單。
   ```
3. **最終 Green Gate（主窗口親跑）**：第 5 節全部指令，另加：
   ```sh
   $O plugin inspect . --json; echo "INSPECT_EXIT=$?"   # 給老大確認權限：capabilities 仍只有 workspace:read、storage:own
   grep -rnE "^\s*@pending\s*$" specs/features --include=*.feature | wc -l   # 0
   git diff orca-plugin.json                            # 只有 version 0.3.3 → 0.4.0
   git status --short                                   # 列給老大看
   ```
   期望：tsc / test / check / validate 皆 EXIT 0；`@pending` = 0；inspect 的 capabilities 與 0.3.3 相同（若 EXIT 3 = 需要核准，**絕不**代替老大帶 `--approve`，交老大決定）。
4. **本地模式收尾**：保留所有變更未 commit，等老大驗收。若老大要求 commit，依 `zenbu-powers:git-commit` 拆分（建議：`refactor(system): Machine 接縫` → `test: testkit 與回補測試` → `feat(worker): …` 各 Q 群 → `feat(panel): 失效帳號警告` → `docs: README` → `chore: release 0.4.0`）；tag / push / release-entry / catalog 一律等老大明確要求。
5. **彙整回報老大**：
   - 測試數（35 → N）、四道 Gate 的 EXIT 證據。
   - 17 條 `@pending` 對應的 Q 與測試檔。
   - R11 規格修正（`解除目錄綁定.feature` 沒有 ccswap Example 補既有綁定）。
   - 卡 2 發現的行為落差（若有）。
   - 人工驗證殘餘項：Q9 需 Windows 實機（R5）、Q16 需真 Orca 停用 plugin（R9）、Q15 依賴 Codex `auth.json` 格式（R10）。
   - 可選：opt-in 審查建議（第 6 節）；`orca plugin inspect` 權限摘要；發佈步驟（需老大要求）。

---

## 阻擋條件（目前無）

- 規格與計劃一致（唯一矛盾 R11 已裁決）；ASM-1～ASM-10 已採用。
- 若卡 2 回報行為落差、或任何卡回報 plan.md 與程式矛盾：主窗口停在該卡 Gate，回頭找老大（必要時找 planner 補計劃），裁決後再續派。

## WHERE NEXT

- 控制權回主窗口：依「任務卡總表」順序派發 卡 1 → 卡 2 → 卡 3 → （卡 4 ∥ 卡 5，或序列）→ 卡 6；每張卡回報後先跑第 5 節 Green Gate（含第 3 節 Red 證據抽驗）再派下一張。
- 主窗口派卡前，記得照 plan.md 最後一段把 ASM-1～ASM-10 / GAP-1 的採用結果知會老大（已裁決，只需告知）。
