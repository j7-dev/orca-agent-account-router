@command
Feature: 切換聚焦 workspace
  作為 Orca
  我要 在聚焦的 workspace 改變時通知 plugin
  以便 狀態列顯示目前 workspace 每種 agent 用哪個帳號

  # 觸發：事件 `workspace.changed`（context.workspaceId）。狀態列項目 id 為 "account"。
  # 狀態列也會在綁定 / 解除綁定後、啟用時，以及每 30 秒重讀後內容有變時更新。

  Background:
    Given 本機環境為：
      | platform | ccswap                    | claudeRun | codexRun | agyRun |
      | linux    | /home/u/.local/bin/ccswap | 支援      | 支援     | 不支援 |
    And Orca 已知以下 workspace：
      | workspaceId | path               | name   | hostId |
      | w1          | /home/u/DEV/client | client | local  |
      | w3          | /srv/nowhere       | x      | local  |

  Rule: 前置（狀態）- 聚焦的 workspace 在其他主機時，狀態列顯示「帳號：由遠端決定」（warning），提示到那台安裝 plugin

    Example: 遠端 workspace 的狀態列
      Given Orca 列出以下 workspace：
        | id  | name       | path                    | hostId      |
        | rw1 | 行銷 bot | /home/u/.orca/bots/seo | runtime:abc |
      When Orca 通知聚焦的 workspace 改為 "rw1"
      Then 狀態列應為：
        | text             | tone    |
        | 帳號：由遠端決定 | warning |
      And 狀態列提示應包含 "也安裝並核准 Agent Account Router"

  Rule: 後置（狀態）- 只列出支援依目錄綁定的 agent；有綁定帳號的顯示「<agent>: <email @ 前面>」，DeepSeek 顯示「<agent>: DeepSeek」，以「 · 」連接；任一 agent 有綁定帳號時為 accent，否則 neutral

    Scenario Outline: 狀態列文字
      Given 已有以下目錄綁定：
        | provider | path               | email              |
        | claude   | /home/u/DEV/client | work@example.com   |
        | codex    | /home/u/DEV/client | client@example.com |
      When Orca 通知聚焦的 workspace 改為 "<ws>"
      Then 狀態列應為：
        | text   | tone   |
        | <text> | <tone> |

      Examples:
        | ws | text                              | tone    |
        | w1 | Claude Code: work · Codex: client | accent  |
        | w3 | 帳號：預設                        | neutral |

    Example: DeepSeek 規則的狀態列
      Given 已有以下 DeepSeek 規則：
        | kind | value        |
        | path | /srv/nowhere |
      When Orca 通知聚焦的 workspace 改為 "w3"
      Then 狀態列應為：
        | text                  | tone    |
        | Claude Code: DeepSeek | neutral |

  Rule: 後置（狀態）- 狀態列提示每種支援的 agent 一行：「<agent>：<帳號|DeepSeek|預設>（<來源說明>）」

    Example: 狀態列提示
      Given 已有以下目錄綁定：
        | provider | path               | email            |
        | claude   | /home/u/DEV/client | work@example.com |
      When Orca 通知聚焦的 workspace 改為 "w1"
      Then 狀態列提示應為：
        """
        Claude Code：work@example.com（直接綁定此目錄）
        Codex：預設（Orca 預設帳號輪替）
        """

  Rule: 後置（狀態）- 沒有聚焦的 workspace 時狀態列顯示「帳號：預設」

    Example: 沒有聚焦
      When Orca 通知聚焦的 workspace 改為 ""
      Then 狀態列應為：
        | text       | tone    |
        | 帳號：預設 | neutral |

  Rule: 後置（狀態）- 每 30 秒重讀本機設定後，聚焦 workspace 的狀態列內容若有改變就更新（沒變就不呼叫 statusBar.update）
    # 裁決 Q19，v0.4.0 實作。只有 30 秒定時重讀比對「上次 Orca 接受的內容」；聚焦改變、面板綁定 / 解除、啟用時一律更新。
    # statusBar.update 失敗不算已更新，下一次定時重讀會再試。

    Scenario Outline: 定時重讀後更新狀態列
      Given Orca 通知聚焦的 workspace 改為 "w1"
      And <change>
      When 經過 30 秒的定時重讀
      Then statusBar.update 應被呼叫為 "<called>"

      Examples:
        | change                                                         | called |
        | 使用者在 Orca 外執行了 "ccswap map work@example.com /home/u/DEV/client" | 是     |
        | 綁定沒有任何改變                                               | 否     |
