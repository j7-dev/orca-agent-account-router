@command
Feature: 啟動 agent 前改寫指令
  作為 Orca
  我要 在啟動任何 agent 前（新分頁、建立 workspace、CLI、automation、orchestration 派出的 worker）讓 plugin 決定帳號
  以便 agent 以該目錄 / 專案 / 上層 workspace 綁定的 ccswap 帳號啟動

  # 觸發：hook `agent.launch.before`（src/worker.ts）。Hook 預設 onError: pass——2 秒內沒回應、throw、崩潰
  # 都由 Orca 視為通過（照原指令啟動）。帳號解析見 routing/帳號解析優先序.feature，
  # 改寫格式見 launch/啟動指令改寫格式.feature。

  Background:
    Given 本機環境為：
      | platform | ccswap                     | claudeRun | codexRun | agyRun |
      | linux    | /home/u/.local/bin/ccswap  | 支援      | 支援     | 不支援 |
    And Orca 已知以下 workspace：
      | workspaceId | path                    | gitRoot | name   | parent | hostId |
      | w1          | /home/u/DEV/client      |         | client |        | local  |
      | w2          | /home/u/orca/ws/goby    |         | goby   | id:bot | local  |
      | bot         | /home/u/.orca/bots/pm   |         | PM bot |        | local  |
    And 已有以下目錄綁定：
      | provider | path                   | email      |
      | claude   | /home/u/DEV/client     | b@x.com    |
      | codex    | /home/u/DEV/client     | codex@x.com |
      | claude   | /home/u/.orca/bots/pm  | c@x.com    |

  Rule: 前置（狀態）- 不是 ccswap 管理的 agent（claude / codex / antigravity|agy 以外）照原樣啟動，且不寫啟動紀錄

    Example: opencode 不受影響
      When Orca 準備啟動 agent：
        | agent    | workspaceId | command  |
        | opencode | w1          | opencode |
      Then 啟動指令維持原樣
      And 不新增啟動紀錄

  Rule: 前置（狀態）- 沒有 workspace 的啟動照原樣，啟動紀錄記為「沒有 workspace」

    Scenario Outline: 沒有 workspace 時不改寫也不帶環境變數
      When Orca 準備啟動 agent：
        | agent   | workspaceId | command |
        | <agent> |             | <agent> |
      Then 啟動指令維持原樣
      And 啟動環境變數不應包含 "CLAUDE_ROUTER_ACCOUNT"
      And 最新一筆啟動紀錄應為：
        | provider   | workspaceId | email | source  | detail                   |
        | <provider> |             |       | unknown | 沒有 workspace：照原樣啟動 |

      Examples:
        | agent  | provider |
        | claude | claude   |
        | codex  | codex    |

  Rule: 前置（狀態）- 在其他主機（SSH / 配對 Orca 主機）的 workspace 照原樣啟動，帳號由那台主機上的 plugin 決定

    Example: 配對 Orca 主機上的 bot 啟動 Claude 不被改寫
      Given Orca 列出以下 workspace：
        | id  | name       | path                    | hostId      |
        | rw1 | 行銷 bot | /home/u/.orca/bots/seo | runtime:abc |
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | rw1         | claude  |
      Then 啟動指令維持原樣
      And 啟動環境變數不應包含 "CLAUDE_ROUTER_ACCOUNT"
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | name       | email | source  | detail                                                  |
        | claude   | rw1         | 行銷 bot |       | unknown | 在遠端 Orca 主機：照原樣啟動，帳號由那台的 plugin 決定 |

  Rule: 前置（狀態）- topology 與 Orca 的 workspace.list 都查不到 workspace 路徑時照原樣啟動
    # 裁決 Q2：先查 topology（Orca CLI），查不到再用 workspace.list 後備（v0.4.0 實作）；本 Rule 只剩「兩者都查不到」的情況。

    Example: 未知 workspace 照原樣啟動
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | ghost       | claude  |
      Then 啟動指令維持原樣
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | email | source  | detail                     |
        | claude   | ghost       |       | unknown | 查不到 workspace：照原樣啟動 |

  Rule: 前置（狀態）- 找不到 Orca CLI、topology 也沒有記錄時，用 Orca host API workspace.list 的 path 補上 workspace 路徑：目錄 / 專案綁定仍生效，只失去「沿用上層」
    # 裁決 Q2，v0.4.0 實作。補上的 workspace 沒有 parent（只有 Orca CLI 查得到），gitRoot 仍以 git 查詢取得。

    Example: 沒有 Orca CLI 時直接綁定的目錄仍以綁定帳號啟動
      Given 本機沒有 Orca CLI
      And Orca 列出以下 workspace：
        | id | name | path                | hostId |
        | w7 | new  | /home/u/DEV/client  | local  |
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w7          | claude  |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run b@x.com --"
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | email   | source | detail         |
        | claude   | w7          | b@x.com | direct | 直接綁定此目錄 |

    Example: 沒有 Orca CLI 時派出的 worker 無法沿用上層
      Given 本機沒有 Orca CLI
      And Orca 列出以下 workspace：
        | id | name | path                  | hostId |
        | w8 | goby | /home/u/orca/ws/fresh | local  |
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w8          | claude  |
      Then 啟動指令維持原樣
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | source  |
        | claude   | w8          | default |

  Rule: 前置（狀態）- 查 workspace 路徑與上下層（含每個 workspace 的 git 查詢）共用 1.3 秒預算；時限內沒查完的上層當作不存在，啟動紀錄註明「上層查詢逾時」
    # 裁決 Q6，v0.4.0 實作。預算自 hook 進入時起算；CLI 已回答但 git 還沒回來的 workspace 只當暫定節點回答這次啟動，
    # 不存進 topology，背景查完才寫入。註明只在結果來源為預設或沿用上層時附加（自己的綁定不受上層影響）。
    # 註明文字附加在來源說明後面，例如「Orca 預設帳號輪替（上層查詢逾時）」。

    Example: 上層查詢逾時時紀錄註明
      Given workspace "w2" 的上層 "id:bot" 尚未查過，且 Orca CLI 查它需要 3 秒
      And 已有以下目錄綁定：
        | provider | path                  | email   |
        | claude   | /home/u/.orca/bots/pm | c@x.com |
      And topology 不含 "bot"
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w2          | claude  |
      Then hook 應在 2 秒內回應
      And 啟動指令維持原樣
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | source  | detail                             |
        | claude   | w2          | default | Orca 預設帳號輪替（上層查詢逾時） |

    Example: git 查詢很慢時不讓 hook 超過 Orca 的 2 秒
      Given workspace "w9" 尚未查過，Orca CLI 立即回答路徑 "/home/u/DEV/client/w9"
      And 對 "/home/u/DEV/client/w9" 的 git 查詢需要 3 秒
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w9          | claude  |
      Then hook 應在 2 秒內回應
      And 啟動指令應為 "/home/u/.local/bin/ccswap run b@x.com --"

  Rule: 後置（狀態）- 每次啟動 Claude 前重讀 ccswap mappings.json，在 Orca 外用 `ccswap map` 做的綁定立即生效

    Example: 外部新增的 ccswap 綁定在下一次啟動就生效
      Given 使用者在 Orca 外執行了 "ccswap map b@x.com /home/u/orca/ws/goby"
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w2          | claude  |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run b@x.com --"

  Rule: 後置（狀態）- 有綁定帳號且可改寫時，以改寫後的指令啟動；Claude 另帶 CLAUDE_ROUTER_ACCOUNT、CLAUDE_ROUTER_VIA、CLAUDE_ROUTER_INNER=1

    Example: Claude 直接綁定的目錄以綁定帳號啟動
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command            |
        | claude | w1          | claude --model opus |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run b@x.com -- --model opus"
      And 啟動環境變數應包含：
        | name                  | value          |
        | CLAUDE_ROUTER_ACCOUNT | b@x.com        |
        | CLAUDE_ROUTER_VIA     | 直接綁定此目錄 |
        | CLAUDE_ROUTER_INNER   | 1              |
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | name   | email   | source | detail         |
        | claude   | w1          | client | b@x.com | direct | 直接綁定此目錄 |

    Example: Codex 以綁定帳號啟動且不帶 CLAUDE_ROUTER 環境變數
      When Orca 準備啟動 agent：
        | agent | workspaceId | command      |
        | codex | w1          | codex --yolo |
      Then 啟動指令應為 "env -u CODEX_HOME /home/u/.local/bin/ccswap codex run codex@x.com -- --yolo"
      And 啟動環境變數不應包含 "CLAUDE_ROUTER_ACCOUNT"
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | email       | source | detail         |
        | codex    | w1          | codex@x.com | direct | 直接綁定此目錄 |

    Example: orchestration 派出的 worker 沿用上層 bot 的帳號
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w2          | claude  |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run c@x.com --"
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | email   | source    | detail                                         |
        | claude   | w2          | c@x.com | inherited | 沿用上層 workspace「PM bot」（/home/u/.orca/bots/pm） |

  Rule: 後置（狀態）- 來源是 DeepSeek 或預設時照原樣啟動，不帶 CLAUDE_ROUTER 環境變數，紀錄寫明來源
    # DeepSeek 來源只在偵測到路由器腳本時出現（裁決 Q3，見 routing/帳號解析優先序.feature）。

    Scenario Outline: 不需指定帳號時照原樣啟動
      Given 路由器腳本狀態為 "ok"
      And 已有以下 DeepSeek 規則：
        | kind | value         |
        | path | /home/u/DEV/x |
      And Orca 已知以下 workspace：
        | workspaceId | path   | name | hostId |
        | <ws>        | <path> | n    | local  |
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | <ws>        | claude  |
      Then 啟動指令維持原樣
      And 啟動環境變數不應包含 "CLAUDE_ROUTER_ACCOUNT"
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId | email | source   | detail   |
        | claude   | <ws>        |       | <source> | <detail> |

      Examples:
        | ws | path           | source   | detail                            |
        | d1 | /home/u/DEV/x  | deepseek | DeepSeek 規則（path:/home/u/DEV/x） |
        | n1 | /srv/nowhere   | default  | Orca 預設帳號輪替                 |

  Rule: 後置（狀態）- 沒有路由器腳本時 DeepSeek 規則不生效，照綁定改寫
    # （裁決 Q3，v0.4.0 實作）。

    Example: 沒有路由器腳本時 DeepSeek 路徑下的綁定照常套用
      Given 路由器腳本狀態為 "none"
      And 已有以下 DeepSeek 規則：
        | kind | value              |
        | path | /home/u/DEV/client |
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w1          | claude  |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run b@x.com --"
      And 最新一筆啟動紀錄應為：
        | provider | email   | source | detail         |
        | claude   | b@x.com | direct | 直接綁定此目錄 |

  Rule: 後置（狀態）- 綁定帳號已不在 ccswap 或需要重新登入時仍照綁定改寫（啟動會由 ccswap 報錯），啟動紀錄的來源說明附加警告
    # （裁決 Q5，v0.4.0 實作；照綁定改寫是既有行為）。警告文字：「（警告：ccswap 沒有此帳號）」或「（警告：此帳號需要重新登入）」。

    Scenario Outline: 失效帳號照樣改寫並警告
      Given ccswap 的 Claude 帳號 "b@x.com" 狀態為 "<state>"
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w1          | claude  |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run b@x.com --"
      And 最新一筆啟動紀錄應為：
        | provider | email   | source | detail   |
        | claude   | b@x.com | direct | <detail> |

      Examples:
        | state      | detail                                   |
        | 不存在     | 直接綁定此目錄（警告：ccswap 沒有此帳號） |
        | 需重新登入 | 直接綁定此目錄（警告：此帳號需要重新登入） |

  Rule: 後置（狀態）- 有綁定帳號但指令格式不認得時不改寫；Claude 仍帶 CLAUDE_ROUTER_ACCOUNT 與 CLAUDE_ROUTER_VIA（不帶 INNER），讓路由器腳本照帳號走

    Example: 自訂 Claude 指令不改寫但帶帳號環境變數
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command      |
        | claude | w1          | FOO=1 claude |
      Then 啟動指令維持原樣
      And 啟動環境變數應包含：
        | name                  | value          |
        | CLAUDE_ROUTER_ACCOUNT | b@x.com        |
        | CLAUDE_ROUTER_VIA     | 直接綁定此目錄 |
      And 啟動環境變數不應包含 "CLAUDE_ROUTER_INNER"
      And 最新一筆啟動紀錄應為：
        | provider | email   | source | detail                                   |
        | claude   | b@x.com | direct | 直接綁定此目錄（啟動指令格式不認得，未套用） |

    Example: 自訂 Codex 指令不改寫且紀錄不記帳號
      When Orca 準備啟動 agent：
        | agent | workspaceId | command     |
        | codex | w1          | FOO=1 codex |
      Then 啟動指令維持原樣
      And 最新一筆啟動紀錄應為：
        | provider | email | source | detail                                   |
        | codex    |       | direct | 直接綁定此目錄（啟動指令格式不認得，未套用） |

  Rule: 後置（狀態）- 有綁定帳號但沒有 ccswap、或 ccswap 不支援該 agent 的 run 時不改寫，紀錄註明「ccswap 無法替此 agent 指定帳號」
    # 「不支援」以目前已知的 run 支援度為準；剛啟用時的來源見下一條 Rule（裁決 Q8）。

    Example: ccswap 不支援 codex run 時 Codex 不改寫
      Given 本機環境為：
        | platform | ccswap                    | claudeRun | codexRun | agyRun |
        | linux    | /home/u/.local/bin/ccswap | 支援      | 不支援   | 不支援 |
      When Orca 準備啟動 agent：
        | agent | workspaceId | command |
        | codex | w1          | codex   |
      Then 啟動指令維持原樣
      And 最新一筆啟動紀錄應為：
        | provider | email | source | detail                                             |
        | codex    |       | direct | 直接綁定此目錄（ccswap 無法替此 agent 指定帳號，未套用） |

  Rule: 後置（狀態）- 剛啟用、背景的 run 支援度偵測還沒完成時，沿用 storage 裡上次偵測的結果
    # （裁決 Q8，v0.4.0 實作）。實作前：偵測完成前 Codex / Antigravity 一律視為不支援。從未偵測過時才用預設（Claude 支援，其他不支援）。

    Example: 剛啟用時 Codex 依上次結果改寫
      Given storage 記錄上次的 run 支援度為：
        | claude | codex | agy    |
        | 支援   | 支援  | 不支援 |
      And Orca 剛啟用 plugin，背景的 run 支援度偵測尚未完成
      When Orca 準備啟動 agent：
        | agent | workspaceId | command |
        | codex | w1          | codex   |
      Then 啟動指令應為 "env -u CODEX_HOME /home/u/.local/bin/ccswap codex run codex@x.com --"

  Rule: 後置（狀態）- Windows 上改寫時使用 Windows 引號規則，且 Codex 不加 `env -u CODEX_HOME`

    Example: Windows 上的 Codex 改寫
      Given 本機環境為：
        | platform | ccswap                              | claudeRun | codexRun | agyRun |
        | win32    | C:\Users\me\.local\bin\ccswap.exe   | 支援      | 支援     | 不支援 |
      When Orca 準備啟動 agent：
        | agent | workspaceId | command |
        | codex | w1          | codex   |
      Then 啟動指令應為 "C:\Users\me\.local\bin\ccswap.exe codex run codex@x.com --"

  Rule: 後置（狀態）- Windows 上改寫 Codex 時，hook 從啟動環境變數移除 CODEX_HOME（取代 POSIX 的 `env -u`）
    # （裁決 Q9，v0.4.0 實作）。

    Example: Windows 上 Codex 改寫後不帶 CODEX_HOME
      Given 本機環境為：
        | platform | ccswap                              | claudeRun | codexRun | agyRun |
        | win32    | C:\Users\me\.local\bin\ccswap.exe   | 支援      | 支援     | 不支援 |
      When Orca 準備啟動 agent，環境變數 CODEX_HOME 為 "C:\Users\me\.orca\codex-1"：
        | agent | workspaceId | command |
        | codex | w1          | codex   |
      Then 啟動指令應為 "C:\Users\me\.local\bin\ccswap.exe codex run codex@x.com --"
      And 啟動環境變數不應包含 "CODEX_HOME"

  Rule: 後置（狀態）- 啟動紀錄最新的在最前面，最多保留 50 筆；每次寫入後通知面板重新讀取狀態

    Example: 第 51 筆啟動會擠掉最舊的一筆
      Given 啟動紀錄已有 50 筆
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w1          | claude  |
      Then 啟動紀錄應有 50 筆
      And 最新一筆啟動紀錄應為：
        | provider | workspaceId |
        | claude   | w1          |
      And 面板應收到 "state.changed" 通知

  Rule: 後置（狀態）- 綁定只影響之後啟動的 agent；已在執行的 agent 不會換帳號

    Example: 改綁定後只有新啟動的 agent 用新帳號
      Given workspace "w1" 已有一個以 "b@x.com" 執行中的 Claude agent
      And 使用者把 "/home/u/DEV/client" 的 Claude 綁定改為 "a@x.com"
      When Orca 準備啟動 agent：
        | agent  | workspaceId | command |
        | claude | w1          | claude  |
      Then 啟動指令應為 "/home/u/.local/bin/ccswap run a@x.com --"
      And 執行中的 Claude agent 仍使用 "b@x.com"
