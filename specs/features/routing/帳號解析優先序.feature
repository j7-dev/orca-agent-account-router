@query @rule-library
Feature: 帳號解析優先序
  作為 Orca（啟動 agent 前）與 使用者（查看面板）
  我要 知道某個 workspace 的某種 agent 該用哪個 ccswap 帳號、以及原因
  以便 不同專案 / 目錄 / bot 使用不同帳號，且派出去的 worker 沿用上層帳號

  # 規則庫：本 Feature 不是獨立觸發點。它是 hook（launch/啟動agent前改寫指令.feature）、
  # 面板（panel/查看帳號路由狀態.feature）與狀態列（orca-events/切換聚焦workspace.feature）共用的純函式規則
  # （src/resolve.ts resolveAccount / describe）。優先序：DeepSeek（僅 Claude，且需偵測到路由器腳本）> 自己的綁定 > 上層 workspace（最多 3 層）> 預設。

  Background:
    Given 已有以下目錄綁定：
      | provider | path                   | email |
      | claude   | /home/u/DEV            | a@x   |
      | claude   | /home/u/DEV/client     | b@x   |
      | claude   | /home/u/.orca/bots/pm  | c@x   |

  Rule: 前置（參數）- 只有 Claude 會套用 DeepSeek 規則，Codex / Antigravity 一律視為沒有 DeepSeek 規則

    Example: Codex 在 DeepSeek 規則路徑下仍使用 Codex 綁定
      Given 已有以下目錄綁定：
        | provider | path               | email      |
        | codex    | /home/u/DEV/client | codex@x    |
      And 已有以下 DeepSeek 規則：
        | kind | value              |
        | path | /home/u/DEV/client |
      When 解析 "codex" 帳號：
        | path                 |
        | /home/u/DEV/client/w |
      Then 解析結果應為：
        | source   | email   | matchedPath        |
        | ancestor | codex@x | /home/u/DEV/client |

  Rule: 後置（回應）- 偵測到路由器腳本時 DeepSeek 規則最優先：路徑規則比對 workspace 路徑或其原 repo（含子目錄），bot 規則比對 bot 名稱
    # 裁決 Q3：「偵測到路由器腳本」= 路由器腳本狀態為 ok 或 outdated（~/.local/bin/claude 含 claude-account-router 標記）。
    # 本 Rule 是回歸保護（v0.4.0 之前不看路由器腳本，一律套 DeepSeek）。

    Scenario Outline: 命中 DeepSeek 規則時不看任何帳號綁定
      Given 路由器腳本狀態為 "ok"
      And 已有以下 DeepSeek 規則：
        | kind   | value   |
        | <kind> | <value> |
      When 解析 "claude" 帳號：
        | path   | botName   |
        | <path> | <botName> |
      Then 解析結果應為：
        | source   | email | deepseek   |
        | deepseek |       | <deepseek> |
      And 來源說明應為 "<detail>"

      Examples:
        | kind | value              | path                  | botName | deepseek                | detail                                  |
        | path | /home/u/DEV/client | /home/u/DEV/client/w  |         | path:/home/u/DEV/client | DeepSeek 規則（path:/home/u/DEV/client） |
        | bot  | PM bot             | /home/u/.orca/bots/pm | PM bot  | bot:PM bot              | DeepSeek 規則（bot:PM bot）              |

  Rule: 後置（回應）- 偵測不到路由器腳本時忽略 DeepSeek 規則，往下解析帳號綁定（面板與狀態列顯示的就是實際使用的帳號）
    # （裁決 Q3，v0.4.0 實作）：路由器腳本狀態為 none 時，DeepSeek 規則不產生 deepseek 來源。

    Scenario Outline: 沒有路由器腳本時 DeepSeek 規則不生效
      Given 路由器腳本狀態為 "none"
      And 已有以下 DeepSeek 規則：
        | kind   | value   |
        | <kind> | <value> |
      When 解析 "claude" 帳號：
        | path   | botName   |
        | <path> | <botName> |
      Then 解析結果應為：
        | source   | email   | matchedPath   |
        | <source> | <email> | <matched>     |

      Examples:
        | kind | value              | path                  | botName | source   | email | matched               |
        | path | /home/u/DEV/client | /home/u/DEV/client/w  |         | ancestor | b@x   | /home/u/DEV/client    |
        | bot  | PM bot             | /home/u/.orca/bots/pm | PM bot  | direct   | c@x   | /home/u/.orca/bots/pm |

  Rule: 後置（回應）- DeepSeek 規則只看 workspace 自己，不會傳給它派出的 worker：worker 沿用上層的帳號綁定
    # 裁決 Q4：維持現行行為（DeepSeek 是 bot 自己的選擇，worker 用真帳號）。

    Example: DeepSeek bot 派出的 worker 用 bot 綁定的真帳號
      Given 路由器腳本狀態為 "ok"
      And 已有以下 DeepSeek 規則：
        | kind | value  |
        | bot  | PM bot |
      And 此 workspace 的上層 workspace 依序為：
        | path                  | name   | botName |
        | /home/u/.orca/bots/pm | PM bot | PM bot  |
      When 解析 "claude" 帳號：
        | path |
        | /w   |
      Then 解析結果應為：
        | source    | email | matchedPath           | via    |
        | inherited | c@x   | /home/u/.orca/bots/pm | PM bot |

  Rule: 後置（回應）- 自己的綁定：路徑最長的綁定勝出，workspace 路徑與其原 repo（git worktree）都參與比對

    Scenario Outline: 依比對到的綁定決定來源種類
      When 解析 "claude" 帳號：
        | path   | gitRoot   |
        | <path> | <gitRoot> |
      Then 解析結果應為：
        | source   | email   | matchedPath   |
        | <source> | <email> | <matched>     |
      And 來源說明應為 "<detail>"

      Examples:
        | path                                 | gitRoot            | source   | email | matched            | detail                                           |
        | /home/u/DEV/client                   |                    | direct   | b@x   | /home/u/DEV/client | 直接綁定此目錄                                   |
        | /home/u/DEV/zzz                      |                    | ancestor | a@x   | /home/u/DEV        | 所在資料夾綁定（/home/u/DEV，含子目錄）          |
        | /home/u/DEV/client/src               |                    | ancestor | b@x   | /home/u/DEV/client | 所在資料夾綁定（/home/u/DEV/client，含子目錄）   |
        | /home/u/orca/workspaces/client/fish  | /home/u/DEV/client | project  | b@x   | /home/u/DEV/client | 專案綁定（原 repo /home/u/DEV/client）           |

  Rule: 後置（回應）- 自己的綁定優先於上層 workspace 的綁定

    Example: workspace 自己有綁定時不沿用上層
      Given 此 workspace 的上層 workspace 依序為：
        | path                  | name   |
        | /home/u/.orca/bots/pm | PM bot |
      When 解析 "claude" 帳號：
        | path                 |
        | /home/u/DEV/client/w |
      Then 解析結果應為：
        | source   | email | matchedPath        |
        | ancestor | b@x   | /home/u/DEV/client |

  Rule: 後置（回應）- 自己沒有綁定時，沿用最近一個有綁定的上層 workspace，最多往上看 3 層

    Example: 派出的 worker 沿用最近有綁定的上層 bot
      Given 此 workspace 的上層 workspace 依序為：
        | path                  | name   |
        | /tmp/nothing          |        |
        | /home/u/.orca/bots/pm | PM bot |
      When 解析 "claude" 帳號：
        | path                               | gitRoot  |
        | /home/u/orca/workspaces/site/goby  | /srv/site |
      Then 解析結果應為：
        | source    | email | matchedPath           | via    |
        | inherited | c@x   | /home/u/.orca/bots/pm | PM bot |
      And 來源說明應為 "沿用上層 workspace「PM bot」（/home/u/.orca/bots/pm）"

    Example: 第 4 層以上的綁定不會被沿用
      Given 此 workspace 的上層 workspace 依序為：
        | path        |
        | /a          |
        | /b          |
        | /c          |
        | /home/u/DEV |
      When 解析 "claude" 帳號：
        | path |
        | /z   |
      Then 解析結果應為：
        | source  | email |
        | default |       |

  Rule: 後置（回應）- 上層 workspace 沒有名稱時，來源說明改用它的路徑

    Example: 沒名稱的上層以路徑顯示
      Given 此 workspace 的上層 workspace 依序為：
        | path                  |
        | /home/u/.orca/bots/pm |
      When 解析 "claude" 帳號：
        | path |
        | /w   |
      Then 來源說明應為 "沿用上層 workspace「/home/u/.orca/bots/pm」（/home/u/.orca/bots/pm）"

  Rule: 後置（回應）- 哪裡都沒有綁定時使用預設登入，不指定帳號

    Example: 沒有任何綁定時回報預設
      When 解析 "claude" 帳號：
        | path     |
        | /nowhere |
      Then 解析結果應為：
        | source  | email | matchedPath |
        | default |       |             |
      And 來源說明應為 "Orca 預設帳號輪替"

  Rule: 後置（回應）- 綁定與上層沿用都只看同一種 agent 的綁定

    Example: 上層只綁了 Claude 時 Codex worker 用預設
      Given 此 workspace 的上層 workspace 依序為：
        | path                  | name   |
        | /home/u/.orca/bots/pm | PM bot |
      When 解析 "codex" 帳號：
        | path |
        | /w   |
      Then 解析結果應為：
        | source  | email |
        | default |       |

  Rule: 後置（回應）- 綁定到 ccswap 已不存在、或需要重新登入的帳號時，解析結果照樣回報該帳號（不偷偷換帳號）
    # 裁決 Q5：解析維持現行行為；警告由 launch 啟動紀錄與 panel 顯示（見 launch 與 panel 已實作的 Rule，v0.4.0）。

    Example: 綁到 ccswap 已沒有的帳號仍回報該帳號
      Given 已有以下目錄綁定：
        | provider | path       | email   |
        | claude   | /home/u/gone | gone@x |
      And ccswap 的 Claude 帳號沒有 "gone@x"
      When 解析 "claude" 帳號：
        | path         |
        | /home/u/gone |
      Then 解析結果應為：
        | source | email  | matchedPath  |
        | direct | gone@x | /home/u/gone |
