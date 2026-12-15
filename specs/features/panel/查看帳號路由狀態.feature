@query
Feature: 查看帳號路由狀態
  作為 使用者
  我要 在「Agent 帳號」面板的「目前」檢視（預設）看到聚焦的 workspace 每種 agent 用哪個帳號、為什麼，並切到「管理」檢視查看所有 bot / 專案 / 其他目錄的綁定
  以便 確認帳號從哪來並就地修改

  # 觸發：panel request `state.get`（面板開啟、聚焦 workspace 改變、收到 `state.changed` 時都會呼叫）。
  # 回傳 RouterState（src/protocol.ts）。畫面規則來自 src/panel.tsx。
  # 版面：頂端「目前 / 管理」切換，預設「目前」。「目前」只顯示健康警告與聚焦 workspace 的帳號、綁定此目錄 / 整個專案 / 此 bot；
  # 「管理」顯示 Bots / 專案 / 其他目錄 / 帳號分頁、啟動紀錄與優先順序說明。兩種檢視讀同一份 RouterState。

  Background:
    Given 本機環境為：
      | platform | ccswap                    | claudeRun | codexRun | agyRun |
      | linux    | /home/me/.local/bin/ccswap | 支援     | 支援     | 不支援 |
    And ccswap 已有以下帳號：
      | provider | number | email              | needsRelogin |
      | claude   | 1      | me@example.com     | 否           |
      | claude   | 2      | work@example.com   | 是           |
      | claude   | 3      | team@example.com   | 否           |
      | codex    | 1      | me@example.com     | 否           |
      | codex    | 2      | client@example.com | 否           |
    And 本機有以下 Orca bot：
      | slug | name    |
      | ui   | UI 主管 |
    And 已有以下目錄綁定：
      | provider | path                  | email              |
      | claude   | /home/me/.orca/bots/ui | team@example.com  |
      | claude   | /home/me/DEV          | me@example.com     |
      | codex    | /home/me/DEV/site     | client@example.com |

  Rule: 前置（狀態）- 查看狀態時會在背景觸發自動設定（見 setup/自動設定.feature），不等它完成就回傳

    Example: 查看狀態不被自動設定拖慢
      Given 自動設定需要 10 秒
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 操作成功
      And 自動設定應已在背景開始

  Rule: 後置（回應）- 沒有聚焦的 workspace 時，workspace 為空並說明「目前沒有聚焦的 workspace」

    Example: 未聚焦
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的 workspace 應為空
      And 回傳的 workspace 說明應為 "目前沒有聚焦的 workspace"

  Rule: 後置（回應）- 聚焦的 workspace 在其他主機時，回傳遠端資訊與「到那台主機安裝並核准 plugin」的說明，不顯示此目錄的綁定選單

    Example: 遠端 workspace
      Given Orca 列出以下 workspace：
        | id  | name       | path                    | hostId      |
        | rw1 | 行銷 bot | /home/u/.orca/bots/seo | runtime:abc |
      When 使用者在面板查看狀態：
        | workspaceId |
        | rw1         |
      Then 回傳的 workspace 應為空
      And 回傳的遠端 workspace 應為：
        | workspaceId | hostId      | hostLabel      | kind    |
        | rw1         | runtime:abc | 遠端 Orca 主機 | runtime |
      And 回傳的 workspace 說明應包含 "也安裝並核准 Agent Account Router"
      And 面板不應顯示 "此目錄的 Claude Code 帳號" 選單

  Rule: 後置（回應）- 聚焦的本機 workspace 查不到路徑時，說明可能是遠端或 Orca CLI 沒回應

    Example: 查不到的 workspace
      When 使用者在面板查看狀態：
        | workspaceId |
        | ghost       |
      Then 回傳的 workspace 應為空
      And 回傳的 workspace 說明應包含 "還查不到這個 workspace 的路徑"

  Rule: 後置（回應）- 沒有 Orca CLI、topology 也沒有記錄時，以 workspace.list 的 path 顯示聚焦的本機 workspace 與它自己的綁定（沒有上層資訊）
    # 裁決 Q2，v0.4.0 實作。

    Example: 沒有 Orca CLI 時仍顯示目前 workspace 的綁定
      Given 本機沒有 Orca CLI
      And Orca 列出以下 workspace：
        | id | name | path         | hostId |
        | w7 | dev  | /home/me/DEV | local  |
      When 使用者在面板查看狀態：
        | workspaceId |
        | w7          |
      Then 回傳的 workspace 應為：
        | workspaceId | name | path         | gitRoot |
        | w7          | dev  | /home/me/DEV |         |
      And 回傳的各 agent 目前帳號應為：
        | provider | source | email          | matchedPath  | detail         |
        | claude   | direct | me@example.com | /home/me/DEV | 直接綁定此目錄 |

  Rule: 後置（回應）- 本機已知的 workspace：回傳路徑、原 repo，以及每種 agent 的目前帳號、來源種類、比對到的綁定與來源說明（最多花 4 秒查上下層）

    Example: worker 所在資料夾的 Claude 綁定優先於上層 bot、專案綁定的 Codex 帳號
      # 原 repo /home/me/DEV/site 在 Background 的 Claude 綁定 /home/me/DEV 底下，自己的綁定優先於沿用上層。
      Given Orca 已知以下 workspace：
        | workspaceId | path                        | gitRoot           | name | parent | hostId |
        | w9          | /home/me/orca/ws/site/goby  | /home/me/DEV/site | goby | id:ui  | local  |
        | ui          | /home/me/.orca/bots/ui      |                   | UI 主管 |     | local  |
      When 使用者在面板查看狀態：
        | workspaceId |
        | w9          |
      Then 回傳的 workspace 應為：
        | workspaceId | name | path                       | gitRoot           |
        | w9          | goby | /home/me/orca/ws/site/goby | /home/me/DEV/site |
      And 回傳的各 agent 目前帳號應為：
        | provider | source    | email              | matchedPath            | detail                                              |
        | claude   | ancestor  | me@example.com     | /home/me/DEV           | 所在資料夾綁定（/home/me/DEV，含子目錄）            |
        | codex    | project   | client@example.com | /home/me/DEV/site      | 專案綁定（原 repo /home/me/DEV/site）               |
        | agy      | default   |                    |                        | Orca 預設帳號輪替                                   |

  Rule: 後置（回應）- 一律回傳三種 agent（Claude Code、Codex、Antigravity，依此順序），各自標示是否支援依目錄綁定與說明

    Scenario Outline: 各 agent 的支援狀態與說明
      Given 本機環境為：
        | platform | ccswap   | claudeRun | codexRun   | agyRun   |
        | linux    | <ccswap> | 支援      | <codexRun> | 不支援   |
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的 "<provider>" 應為：
        | supported   | note   |
        | <supported> | <note> |

      Examples:
        | ccswap                     | codexRun | provider | supported | note                                                                                                                |
        | /home/me/.local/bin/ccswap | 支援     | claude   | 是        |                                                                                                                     |
        | /home/me/.local/bin/ccswap | 支援     | codex    | 是        | Codex 的目錄綁定存在 plugin 裡（ccswap 沒有 Codex 的 map）；只對 Orca 啟動的 Codex 生效。                            |
        | /home/me/.local/bin/ccswap | 不支援   | codex    | 否        | 這版 ccswap 沒有 codex run；請更新 ccswap（ccswap upgrade）。                                                        |
        | /home/me/.local/bin/ccswap | 支援     | agy      | 否        | ccswap 目前只能切換 Antigravity 全機共用的登入，沒有「單一程序用指定帳號」的 agy run，所以無法依目錄綁定。ccswap 之後支援時這裡會自動啟用。 |
        |                            | 支援     | claude   | 否        |                                                                                                                     |

  Rule: 後置（回應）- 綁定依路徑排序；bot 標示是否有 DeepSeek 規則（以 bot 名稱比對，僅 Claude 分頁顯示徽章）

    Example: bot 的 DeepSeek 徽章
      Given 路由器腳本狀態為 "ok"
      And 已有以下 DeepSeek 規則：
        | kind | value   |
        | bot  | UI 主管 |
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的 bot 應為：
        | slug | name    | path                   | deepseek |
        | ui   | UI 主管 | /home/me/.orca/bots/ui | 是       |
      And 回傳的 "claude" 綁定應依序為：
        | path                   |
        | /home/me/.orca/bots/ui |
        | /home/me/DEV           |

  Rule: 後置（回應）- 沒有路由器腳本時 bot 不標示 DeepSeek，目前帳號也不會是 DeepSeek（顯示的就是實際使用的帳號）
    # （裁決 Q3，v0.4.0 實作）。

    Example: 沒有路由器腳本時不顯示 DeepSeek 徽章
      Given 路由器腳本狀態為 "none"
      And 已有以下 DeepSeek 規則：
        | kind | value   |
        | bot  | UI 主管 |
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的 bot 應為：
        | slug | name    | path                   | deepseek |
        | ui   | UI 主管 | /home/me/.orca/bots/ui | 否       |

  Rule: 後置（回應）- 專案清單來自 Orca 的 project.list，排除隱藏與在其他主機的專案，依名稱排序；Orca 沒有 project.list 時為空

    Example: 專案清單過濾與排序
      Given Orca 有以下專案：
        | id | name   | path              | hidden | hostId     |
        | p2 | site   | /home/me/DEV/site | 否     | local      |
        | p1 | api    | /home/me/DEV/api  | 否     |            |
        | p3 | old    | /home/me/DEV/old  | 是     | local      |
        | p4 | remote | /srv/remote       | 否     | ssh:devbox |
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的專案應依序為：
        | id | name | path              |
        | p1 | api  | /home/me/DEV/api  |
        | p2 | site | /home/me/DEV/site |

  Rule: 後置（回應）- 設定就緒 = 有 ccswap 且任一 agent 至少有一個帳號；未就緒時顯示「第一次使用」卡片，就緒後才顯示目前 workspace 總覽

    Scenario Outline: 設定卡片與總覽的顯示
      Given 本機環境為：
        | platform | ccswap   | claudeRun | codexRun | agyRun |
        | linux    | <ccswap> | 支援      | 支援     | 不支援 |
      And ccswap 的帳號數為 <count>
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的設定就緒應為 "<ready>"
      And 面板顯示「第一次使用：設定帳號切換」卡片應為 "<card>"

      Examples:
        | ccswap                     | count | ready | card |
        | /home/me/.local/bin/ccswap | 5     | 是    | 否   |
        | /home/me/.local/bin/ccswap | 0     | 否    | 是   |
        |                            | 0     | 否    | 是   |

  Rule: 後置（回應）- 回傳 Claude Code 預設登入（最多 60 秒快取）以及它是否已在 ccswap 裡

    Example: 預設登入已在 ccswap
      Given Claude Code 預設登入為 "me@example.com"
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的設定應為：
        | claudeFound | claudeLoggedIn | claudeEmail    | currentInCcswap |
        | 是          | 是             | me@example.com | 是              |

  Rule: 後置（回應）- 健康檢查：回報路由器腳本狀態、ccswap 與 Orca CLI 是否存在、已知 workspace 數、是否掃描中；找不到 Orca CLI 時面板警告
    # 裁決 Q2：警告文字「派出的 worker 不會沿用上層的帳號（目錄與專案綁定仍有效）」維持；
    # workspace.list 後備（上方 Rule 與 launch，v0.4.0 實作）落地後文字與行為一致。

    Scenario Outline: 路由器腳本狀態
      Given 路由器腳本狀態為 "<script>"
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的路由器狀態應為 "<state>"

      Examples:
        | script                                             | state    |
        | ~/.local/bin/claude 不是路由器腳本                  | none     |
        | 路由器腳本不認得 CLAUDE_ROUTER_ACCOUNT               | outdated |
        | 路由器腳本與正本 ~/.local/share/claude-router/claude 不同 | outdated |
        | 路由器腳本與正本相同且認得 CLAUDE_ROUTER_ACCOUNT      | ok       |

  Rule: 後置（回應）- 目前 workspace 用的帳號已不在 ccswap 或需要重新登入時，目前帳號附上警告，面板在該 agent 的卡片顯示警告
    # （裁決 Q5，v0.4.0 實作）警告文字與啟動紀錄一致：「ccswap 沒有此帳號」/「此帳號需要重新登入」；CurrentRow 新增 warning 欄位（可為 null）。

    Scenario Outline: 失效帳號的警告
      Given Orca 已知以下 workspace：
        | workspaceId | path         | name | hostId |
        | w1          | /home/me/DEV | dev  | local  |
      And 已有以下目錄綁定：
        | provider | path         | email   |
        | claude   | /home/me/DEV | <email> |
      When 使用者在面板查看狀態：
        | workspaceId |
        | w1          |
      Then 回傳的 "claude" 目前帳號的警告應為 "<warning>"
      And 面板「目前 workspace 的 Claude Code 帳號」卡片顯示警告應為 "<shown>"

      Examples:
        | email            | warning            | shown |
        | gone@example.com | ccswap 沒有此帳號  | 是    |
        | work@example.com | 此帳號需要重新登入 | 是    |
        | team@example.com |                    | 否    |

  Rule: 後置（回應）- 綁定選單：選項為「（未綁定：預設帳號）」加 ccswap 帳號；需重新登入的帳號加註；綁到 ccswap 已沒有的帳號仍顯示並加註

    Example: 選單選項
      Given 已有以下目錄綁定：
        | provider | path       | email           |
        | claude   | /home/me/x | gone@example.com |
      When 使用者在面板查看 "/home/me/x" 的 Claude Code 選單
      Then 選單選項應依序為：
        | value            | label                                 |
        | __unbound__      | （未綁定：預設帳號）                  |
        | me@example.com   | 1: me@example.com                     |
        | work@example.com | 2: work@example.com（需重新登入）     |
        | team@example.com | 3: team@example.com                   |
        | gone@example.com | gone@example.com（ccswap 沒有此帳號） |

  Rule: 後置（回應）- 綁定選單在處理中、agent 不支援依目錄綁定、或該 agent 沒有任何帳號時停用

    Scenario Outline: 選單停用條件
      Given 面板處理中為 "<busy>"
      And "<provider>" 支援依目錄綁定為 "<supported>"
      And "<provider>" 的帳號數為 <count>
      When 使用者在面板查看 "/home/me/x" 的選單
      Then 選單停用應為 "<disabled>"

      Examples:
        | busy | provider | supported | count | disabled |
        | 否   | claude   | 是        | 3     | 否       |
        | 是   | claude   | 是        | 3     | 是       |
        | 否   | agy      | 否        | 1     | 是       |
        | 否   | codex    | 是        | 0     | 是       |

  Rule: 後置（回應）- 「此目錄」選單只在來源是直接綁定時顯示該帳號；原 repo 與 workspace 路徑不同時才多一個「整個專案」選單；來源為自己的綁定時提供「解除 <比對到的路徑>」按鈕

    Scenario Outline: 目前 workspace 卡片的選單
      Given 聚焦的 workspace 路徑為 "<path>"，原 repo 為 "<gitRoot>"
      And "claude" 的目前帳號來源為 "<source>"，帳號 "team@example.com"，比對到 "<matched>"
      When 使用者在面板查看目前 workspace 的 Claude Code 卡片
      Then 「此目錄」選單的值應為 "<dirValue>"
      And 顯示「整個專案」選單應為 "<projectPicker>"
      And 顯示「解除」按鈕應為 "<unbindButton>"

      Examples:
        | path            | gitRoot      | source    | matched                | dirValue         | projectPicker | unbindButton |
        | /home/me/DEV/a  |              | direct    | /home/me/DEV/a         | team@example.com | 否            | 是           |
        | /home/me/ws/a   | /home/me/DEV | project   | /home/me/DEV           | __unbound__      | 是            | 是           |
        | /home/me/DEV/a  |              | ancestor  | /home/me/DEV           | __unbound__      | 否            | 是           |
        | /home/me/ws/a   |              | inherited | /home/me/.orca/bots/ui | __unbound__      | 否            | 否           |

  Rule: 後置（回應）- 「其他目錄」分頁列出不屬於 bot 或專案的綁定；新增綁定需要絕對路徑與該 agent 的 ccswap 帳號

    Example: 其他目錄只列非 bot、非專案的綁定
      Given Orca 有以下專案：
        | id | name | path              | hidden | hostId |
        | p2 | site | /home/me/DEV/site | 否     | local  |
      When 使用者在面板查看 "claude" 的「其他目錄」分頁
      Then 列出的其他目錄綁定應為：
        | path         | email          |
        | /home/me/DEV | me@example.com |

    Scenario Outline: 新增目錄綁定按鈕的啟用條件
      When 使用者在「其他目錄」輸入路徑 "<path>" 並選擇帳號 "<email>"
      Then 「綁定」按鈕啟用應為 "<enabled>"

      Examples:
        | path              | email          | enabled |
        | /home/me/work     | me@example.com | 是      |
        | work              | me@example.com | 否      |
        | /home/me/work     | x@example.com  | 否      |

  Rule: 後置（回應）- 面板記住上次選的 agent 分頁與子分頁（Bots / 專案 / 其他目錄 / 帳號）

    Example: 重新開啟面板回到上次的分頁
      Given 使用者上次在面板選了 "Codex" 分頁的 "其他目錄"
      When 使用者重新開啟面板
      Then 面板應顯示 "Codex" 分頁的 "其他目錄"
