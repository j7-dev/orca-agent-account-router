@command
Feature: 新 workspace 建立
  作為 Orca
  我要 在建立 workspace 時通知 plugin
  以便 plugin 記下這個 workspace 是誰派出的，之後在裡面啟動的 agent 能沿用上層帳號

  # 觸發：事件 `workspace.created`。上層資訊只能由 `orca worktree show --worktree id:<id> --json` 取得
  # （result.worktree.parent.selector，或 parentWorkspaceKey），每次查詢最多 4 秒。

  Rule: 前置（狀態）- 沒有 Orca CLI 或查詢失敗時，不記錄任何東西

    Example: 沒有 Orca CLI
      Given 本機沒有 Orca CLI
      When Orca 通知 workspace 已建立 "w5"
      Then topology 不應包含 "w5"

  Rule: 後置（狀態）- 立即查一次、3 秒後再查一次（上層可能晚一點才記錄），每次查完存進 storage

    Example: 第二次查詢才拿到上層
      Given Orca CLI 對 "id:w5" 第一次回答：
        | id | path                 | displayName | parent |
        | w5 | /home/u/orca/ws/goby | goby        |        |
      And 3 秒後回答：
        | id | path                 | displayName | parent |
        | w5 | /home/u/orca/ws/goby | goby        | id:bot |
      When Orca 通知 workspace 已建立 "w5"
      And 經過 3 秒
      Then topology 中 "w5" 應為：
        | path                 | name | parent |
        | /home/u/orca/ws/goby | goby | id:bot |
      And storage 的 topology 應已更新

  Rule: 後置（狀態）- 記錄 workspace 時一併記下它的原 repo（`git rev-parse --git-common-dir`，非 git 目錄為空）

    Scenario Outline: 原 repo
      Given "<path>" 的 git common dir 為 "<commonDir>"
      When Orca 通知 workspace 已建立，路徑為 "<path>"
      Then 記下的原 repo 應為 "<gitRoot>"

      Examples:
        | path                  | commonDir              | gitRoot      |
        | /home/u/orca/ws/fish  | /home/u/DEV/client/.git | /home/u/DEV/client |
        | /home/u/DEV/client    | /home/u/DEV/client/.git | /home/u/DEV/client |
        | /home/u/notes         | （不是 git）            |              |

  Rule: 後置（狀態）- 同一個 workspace 同時被查詢時共用同一次查詢

    Example: 同時查詢只執行一次 CLI
      When 同時對 "id:w5" 查詢 2 次
      Then Orca CLI "worktree show" 應只執行 1 次
