# Execution Plan — Agent Account Router 逆向規格化

> 起始狀態：greenfield（specs/ 不存在）。程式 v0.3.3 已完成，本計畫的「實作」階段是**以規格回補 / 對齊測試**，
> 以及在老大裁決 Q1–Q19 後修改行為。

## 概覽

| 類型 | 數量 |
|------|------|
| Create | 4 activities、2 actors、22 features、8 分析文件（系統抽象＋7 句型）、erm.dbml、api.yml、arguments.yml |
| Modify | 依裁決修改 4 activities、14 features、7 句型.md、erm.dbml、api.yml |
| Delete | 0 |

## 刻意偏離 AIBDD 預設之處

- **規則庫 Feature（`@rule-library`）**：routing/帳號解析優先序、routing/路徑比對、routing/遠端workspace判定、
  launch/啟動指令改寫格式、setup/自動設定、platform/偵測本機環境 不是獨立觸發點，而是多個觸發點共用的純函式規則。
  依「1 Feature = 1 外部觸發」應併入觸發者 Feature，但會讓 hook / state.get 的 Feature 過大，且現有單元測試
  （resolve.test.ts、command.test.ts、remote.test.ts、system.test.ts）本來就按純函式切分，所以獨立成檔並在檔頭註明觸發者。
- **Boundary 不是 web-backend**：erm.dbml 描述檔案與 orca.storage，api.yml 描述 plugin request / hook / event 契約。
- **便條紙已歸零**（2026-12-15 裁決 Q1–Q19，紀錄見 `specs/clarify/2026-12-15-2049.md`）。新行為的 Rule 標 `@pending`（共 17 條），
  其餘 Rule 是現行行為的回歸保護。

## Phase 02: Entity Modeling（specs/erm.dbml）

| 操作 | 目標 | 說明 |
|------|------|------|
| create | ccswap_mappings、ccswap_accounts | ccswap 自己的檔案（只讀，寫入經 ccswap 指令） |
| create | storage_bindings、storage_topology、storage_launches、storage_auto_install | orca.storage 的 4 個 key |
| create | memory_setup_job、memory_run_support、memory_remote_workspaces | worker 記憶體狀態 |
| create | file_bots、file_deepseek_rules、file_router_script | 其他只讀檔案 |

## Phase 03: BDD Analysis（specs/features/）

| 操作 | 目標 | 說明 |
|------|------|------|
| create | 系統抽象.md | 實體、操作全景、前置狀態、共用契約、共用句型 G1–G17 |
| create | routing/、launch/、binding/、panel/、setup/、orca-events/、platform/ 句型.md | 每個 domain 的句型、QA 五維分析、覆蓋矩陣 |
| create | 22 個 .feature 的 Examples | 每條 Rule 都有 Example；新行為的 Rule 標 @pending（17 條） |

## Phase 04: API Contract（specs/api.yml）

| 操作 | 目標 | 說明 |
|------|------|------|
| create | /requests/{11 個 request} | PluginRequests 契約（state.get、bind、unbind、refresh、setup.install、account.add、account.relogin、account.importAgy、job.code、job.cancel、job.dismiss） |
| create | /hooks/agent.launch.before | 啟動 hook，永遠 continue |
| create | /events/workspace.{created,removed,changed}、/panel-events/state.changed | 事件 |

## Phase 05-07: Implementation（已完成，v0.4.0）

> 狀態：已完成。回補測試與 17 條 `@pending` Rule 的實作皆已在 v0.4.0 完成，執行細節與進度見 [implementation/plan.md](../implementation/plan.md)。以下表格保留為當時的計畫紀錄。

| 操作 | 目標 | 說明 |
|------|------|------|
| test-backfill | routing/*.feature、launch/啟動指令改寫格式.feature、platform/*.feature | 對照既有 *.test.ts，補缺的 Example（如上層無名稱、Codex 不沿用 Claude 綁定、sequence.json、readBots、spawnCommand） |
| test-backfill | launch/啟動agent前改寫指令.feature、binding/*.feature、panel/*.feature、orca-events/*.feature、setup/*.feature | 以 mountWorker + mockHost 補 worker 行為測試；ccswap / CLI 需可注入替身（目前 worker.test.ts 只能測不依賴本機 ccswap 的行為） |
| red-green-refactor | 17 條 `@pending` Rule | 每條拿掉 `@pending` 當 Red，實作到 Green。清單如下 |

### `@pending` 實作清單（建議順序）

| # | 裁決 | Feature | 實作重點（src） |
|---|------|---------|----------------|
| 1 | Q2 | launch/啟動agent前改寫指令、panel/查看帳號路由狀態 | worker.ts resolveFor：topology 沒有時以 workspace.list 的本機列補 Place（無 parent） |
| 2 | Q6 | launch/啟動agent前改寫指令 | topology.ts ensureChain / fetch：gitRootOf 納入 deadline；逾時旗標傳到 detail |
| 3 | Q3 | routing/帳號解析優先序、launch、panel | worker.ts：routerHealth 為 none 時 rules 用 NO_RULES；BotRow.deepseek 同步 |
| 4 | Q5 | launch、panel | worker.ts hook detail 附警告；protocol.ts CurrentRow.warning；panel.tsx 卡片顯示 |
| 5 | Q8 | orca-events/啟用plugin、launch | worker.ts：runSupport 存取 storage key（建議 runSupport） |
| 6 | Q9 | launch/啟動agent前改寫指令 | worker.ts hook：win32 且 codex 改寫時從 env 刪除 CODEX_HOME |
| 7 | Q10 | routing/遠端workspace判定 | remote.ts findRemote：路徑後綴命中後的 repo id / 本機同路徑消歧（需要本機列） |
| 8 | Q12 | binding/綁定目錄帳號 | worker.ts bind：supported 檢查 → unavailable |
| 9 | Q13 | binding/解除目錄綁定 | bindings.ts unbind：samePath 找既有綁定，沒有就直接成功 |
| 10 | Q15 | setup/重新登入帳號 | setup.ts addCodex：relogin 模式帶預期 email，登入後比對 |
| 11 | Q16 | orca-events/啟用plugin | worker.ts deactivate：呼叫 setup.cancel（需取得 Setup 實例） |
| 12 | Q19 | orca-events/切換聚焦workspace | worker.ts：30 秒 reloadLocal 後比對狀態列內容，有變才 update |

文件工作（不屬 TDD）：README 補 Q7（Claude 綁定留在 ccswap、Codex 綁定隨 plugin 移除消失）；Q3 後 README「選用：claude 路由器腳本」段落補「沒有路由器腳本時 DeepSeek 規則不生效」。

## 測試可行性提醒（給 planner / tdd-coordinator）

- `src/system.ts` 在 module 載入時就算好 `SWAP_DIR`、`IS_WIN`，且直接 spawn 真實指令；要測 hook / bind / setup 的大多數 Example，
  需要先把 ccswap、Orca CLI、git、claude、codex 的呼叫抽成可替換的 gateway（或以環境變數指向假的執行檔）。這是測試回補的前置工作。
- 測試絕不能安裝或改動真的 ccswap（`NODE_TEST_CONTEXT` 已讓 autoSetup 停用）。
