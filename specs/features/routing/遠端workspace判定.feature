@query @rule-library
Feature: 遠端 workspace 判定
  作為 Orca 與 使用者
  我要 分辨 workspace 是在本機還是其他主機（SSH 主機、配對的 Orca 主機）
  以便 遠端 workspace 不被本機的綁定與 ccswap 路徑改寫，面板也不誤顯示「未綁定」

  # 規則庫：src/remote.ts。來源是 host API `workspace.list` 每列的 hostId。

  Rule: 後置（回應）- hostId 為空或 `local` 是本機；`ssh:` 是 SSH 主機；`runtime:` 是配對的 Orca 主機；其他值視為遠端（other）

    Scenario Outline: 依 hostId 判定主機種類
      When 判定 hostId "<hostId>"
      Then 主機種類應為 "<kind>"

      Examples:
        | hostId       | kind    |
        |              | local   |
        | local        | local   |
        | ssh:devbox   | ssh     |
        | runtime:abc  | runtime |
        | weird        | other   |

    Scenario Outline: 遠端主機的顯示名稱
      When 判定 hostId "<hostId>"
      Then 主機名稱應為 "<label>"

      Examples:
        | hostId       | label             |
        | ssh:devbox   | SSH 主機 devbox   |
        | runtime:abc  | 遠端 Orca 主機    |
        | weird        | 遠端主機（weird） |

  Rule: 後置（回應）- 只有非本機的 workspace 會列為遠端

    Example: 本機與 hostId 為空的 workspace 不列入
      Given Orca 列出以下 workspace：
        | id            | name       | path                     | hostId      |
        | a             | here       | /home/me/a               | local       |
        | b             | folder     | /home/me/b               |             |
        | c             | 行銷 bot | /home/u/.orca/bots/seo  | runtime:abc |
        | repo::/srv/x  | x          | /srv/x                   | ssh:devbox  |
      When 列出遠端 workspace
      Then 遠端 workspace 應為：
        | workspaceId  | kind    |
        | c            | runtime |
        | repo::/srv/x | ssh     |

  Rule: 後置（回應）- 以 id 找遠端 workspace 時，id 相同、或 id 以 `::<遠端路徑>` 結尾、或遠端 id 以 `::<id>` 結尾都算命中
    # 裁決 Q10：本 Rule 的 Examples 是現行行為的回歸保護；路徑相同時的消歧規則見下一條 @pending Rule。

    Scenario Outline: 依 id 或路徑後綴找到遠端 workspace
      Given Orca 列出以下 workspace：
        | id            | name       | path                     | hostId      |
        | a             | here       | /home/me/a               | local       |
        | c             | 行銷 bot | /home/u/.orca/bots/seo  | runtime:abc |
        | repo::/srv/x  | x          | /srv/x                   | ssh:devbox  |
      When 以 id "<id>" 找遠端 workspace
      Then 找到的遠端 workspace 應為 "<found>"

      Examples:
        | id                                    | found        |
        | c                                     | c            |
        | otherrepo::/home/u/.orca/bots/seo    | c            |
        | /srv/x                                | repo::/srv/x |
        | a                                     |              |

  @pending
  Rule: 後置（回應）- 只靠路徑後綴命中時要再消歧：雙方都有 repo id（`<repoId>::<path>`）就必須相同；遠端那筆沒有 repo id 時，本機也有同路徑的 workspace 就判為本機
    # 裁決 Q10（新行為，待實作）。「本機也有同路徑」以同一份 workspace.list 中 hostId 為 local / 空的列判斷。

    Scenario Outline: 路徑相同但其實是本機的 workspace
      Given Orca 列出以下 workspace：
        | id                                  | name       | path                    | hostId      |
        | c                                   | 行銷 bot | /home/u/.orca/bots/seo | runtime:abc |
        | repo::/srv/x                        | x          | /srv/x                  | ssh:devbox  |
        | localrepo::/home/u/.orca/bots/seo  | seo        | /home/u/.orca/bots/seo | local       |
      When 以 id "<id>" 找遠端 workspace
      Then 找到的遠端 workspace 應為 "<found>"

      Examples:
        | id                                  | found        |
        | localrepo::/home/u/.orca/bots/seo  |              |
        | other::/srv/x                       |              |
        | repo::/srv/x                        | repo::/srv/x |
        | c                                   | c            |

  Rule: 後置（回應）- 遠端說明文字要指示使用者到那台主機安裝並核准 plugin

    Example: 配對 Orca 主機的說明
      When 產生 hostId "runtime:abc" 的遠端說明
      Then 說明應包含 "遠端 Orca 主機的 Orca 也安裝並核准 Agent Account Router"
