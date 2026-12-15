@command
Feature: workspace 移除
  作為 Orca
  我要 在移除 workspace 時通知 plugin
  以便 plugin 不再保留它的上下層紀錄

  # 觸發：事件 `workspace.removed`。

  Rule: 後置（狀態）- 移除該 workspace 的所有 topology 紀錄（含以 selector 與以 id 記下的），並存回 storage；其他 workspace 不受影響

    Example: 移除後遺忘
      Given topology 已記錄：
        | key   | id | path        |
        | id:w5 | w5 | /home/u/w5  |
        | w5    | w5 | /home/u/w5  |
        | w6    | w6 | /home/u/w6  |
      When Orca 通知 workspace 已移除 "w5"
      Then topology 的 key 應為：
        | key |
        | w6  |
      And storage 的 topology 應已更新

  Rule: 後置（狀態）- 被移除 workspace 派出的 worker 仍記得它的 parent selector，但查不到該上層，因此不會再沿用它的帳號
    # 裁決 Q18：維持。被移除上層派出的 worker 改用下一優先序（通常是預設登入）；topology 紀錄沒有過期機制，只在 workspace.removed 時清除。

    Example: 上層被移除後 worker 改用預設
      Given ccswap 位於 "/home/u/.local/bin/ccswap"
      And topology 已記錄：
        | key | id  | path                  | parent |
        | w2  | w2  | /home/u/orca/ws/goby  | id:bot |
        | bot | bot | /home/u/.orca/bots/pm |        |
      And 已有以下目錄綁定：
        | provider | path                  | email   |
        | claude   | /home/u/.orca/bots/pm | c@x.com |
      And 本機沒有 Orca CLI
      When Orca 通知 workspace 已移除 "bot"
      And Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w2          | claude  |
      Then 啟動指令維持原樣
