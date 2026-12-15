@command
Feature: 啟用 plugin
  作為 Orca
  我要 啟用（activate）與停用（deactivate）plugin 的 worker
  以便 hook 立即可用、背景資料保持新鮮，停用時不留下定時器

  # 觸發：Orca 呼叫 worker 的 activate(orca) / deactivate()（src/worker.ts）。worker 因為有 hook 會常駐。

  Rule: 後置（狀態）- 啟用時先載入 storage 裡的 topology，再讀本機設定（綁定、bot、DeepSeek 規則、ccswap sequence.json 的 Claude 帳號），
    才回到 Orca，讓重啟後的 worker 能立即回答 hook

    Example: 重啟後 hook 立即用已知的上下層
      Given ccswap 位於 "/home/u/.local/bin/ccswap"
      And storage 的 topology 已記錄：
        | key   | id  | path                  | parent | name   |
        | w2    | w2  | /home/u/orca/ws/goby  | id:bot | goby   |
        | bot   | bot | /home/u/.orca/bots/pm |        | PM bot |
      And 已有以下目錄綁定：
        | provider | path                  | email   |
        | claude   | /home/u/.orca/bots/pm | c@x.com |
      And 本機沒有 Orca CLI
      When Orca 啟用 plugin
      And Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w2          | claude  |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run c@x.com --"

  Rule: 後置（狀態）- 讀聚焦的 workspace（workspace.readContext，失敗視為沒有聚焦）；背景執行：讀 ccswap 帳號與 run 支援度後更新狀態列、掃描尚未認識的 workspace
    # 裁決 Q8：偵測完成前改用 storage 裡上次的結果（見下一條 Rule）。

    Example: 啟用後狀態列顯示目前帳號
      Given Orca 聚焦的 workspace 為 "w1"，路徑 "/home/u/DEV/client"
      And 已有以下目錄綁定：
        | provider | path               | email   |
        | claude   | /home/u/DEV/client | b@x.com |
      When Orca 啟用 plugin
      Then 狀態列應為：
        | text              | tone   |
        | Claude Code: b    | accent |

  Rule: 後置（狀態）- run 支援度每次偵測完就存進 storage；啟用時先載入上次的結果，背景偵測完成後再更新
    # （裁決 Q8，v0.4.0 實作）。從未偵測過時用預設：Claude 支援、Codex / Antigravity 不支援。

    Example: 啟用時載入上次的 run 支援度
      Given storage 記錄上次的 run 支援度為：
        | claude | codex | agy    |
        | 支援   | 支援  | 不支援 |
      When Orca 啟用 plugin
      Then 背景偵測完成前，目前的 run 支援度應為：
        | claude | codex | agy    |
        | 支援   | 支援  | 不支援 |

    Example: 偵測結果寫回 storage
      Given "ccswap agy --help" 的輸出有包含 "run"
      When Orca 啟用 plugin 並完成背景偵測
      Then storage 記錄的 run 支援度應為：
        | claude | codex | agy  |
        | 支援   | 支援  | 支援 |

  Rule: 後置（狀態）- 啟用 15 秒後才第一次自動設定（`orca plugin check` 只短暫掛載 worker，不能觸發安裝）

    Scenario Outline: 自動設定的延遲
      Given 本機沒有 ccswap
      When Orca 啟用 plugin 並經過 <seconds> 秒
      Then 自動設定已觸發應為 "<triggered>"

      Examples:
        | seconds | triggered |
        | 10      | 否        |
        | 15      | 是        |

  Rule: 後置（狀態）- 定時器：每 30 秒重讀本機設定、每 10 分鐘重讀 ccswap 帳號並通知面板、每 5 分鐘掃描尚未認識的 workspace

    Scenario Outline: 定時工作
      When Orca 啟用 plugin 並經過 <minutes> 分鐘
      Then "<job>" 應已執行至少 <times> 次

      Examples:
        | minutes | job                | times |
        | 1       | 重讀本機設定       | 2     |
        | 10      | 重讀 ccswap 帳號   | 1     |
        | 5       | 掃描未認識的 workspace | 1 |

  Rule: 後置（狀態）- 停用時清除所有定時器（含尚未觸發的 15 秒自動設定）

    Example: 停用後不再自動設定
      Given 本機沒有 ccswap
      When Orca 啟用 plugin
      And Orca 在 5 秒後停用 plugin
      And 再經過 20 秒
      Then 自動設定已觸發應為 "否"

  Rule: 後置（狀態）- 停用時取消進行中的設定工作：結束登入 / 安裝子程序並刪除暫時設定資料夾
    # 裁決 Q16，v0.4.0 實作。停用時先同步結束子程序（登入程序與安裝步驟皆可），再刪除暫時資料夾；工作取消後不再執行下一個步驟。
    # Orca 若不等 deactivate 的 Promise，子程序仍已結束，但暫時資料夾的刪除是盡力而為。

    Example: 停用時清理進行中的登入
      Given 新增 Claude 帳號的工作進行中，暫時資料夾為 "/tmp/agent-account-router-abc"
      When Orca 停用 plugin
      Then 登入程序應已結束
      And 暫時資料夾 "/tmp/agent-account-router-abc" 不應存在
