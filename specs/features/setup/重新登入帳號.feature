@command
Feature: 重新登入帳號
  作為 使用者
  我要 替標示「需要重新登入」的帳號重新登入
  以便 綁定到它的目錄能再次正常啟動 agent，且不切換電腦目前的預設登入

  # 觸發：panel request `account.relogin`（src/worker.ts）。

  Rule: 前置（參數）- 帳號編號必須是大於等於 1 的整數

    Scenario Outline: 帳號編號不對
      When 使用者重新登入帳號：
        | provider | number   | email          |
        | claude   | <number> | me@example.com |
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "帳號編號不對"

      Examples:
        | number |
        | 0      |
        | 1.5    |

  Rule: 前置（狀態）- 面板只在帳號需要重新登入、且不是 Antigravity 時顯示「重新登入」按鈕

    Scenario Outline: 重新登入按鈕顯示條件
      Given "<provider>" 帳號 1 需要重新登入為 "<needsRelogin>"
      When 使用者查看 "<provider>" 的帳號分頁
      Then 帳號 1 顯示「重新登入」按鈕應為 "<shown>"

      Examples:
        | provider | needsRelogin | shown |
        | claude   | 是           | 是    |
        | claude   | 否           | 否    |
        | codex    | 是           | 是    |
        | agy      | 是           | 否    |

  Rule: 後置（狀態）- Claude：以 `ccswap relogin <編號>` 進行登入工作（不切換到該帳號）

    Example: 重新登入 Claude 帳號 2
      When 使用者重新登入帳號：
        | provider | number | email            |
        | claude   | 2      | work@example.com |
      Then 應執行 "ccswap relogin 2"
      And 設定工作應為：
        | kind    | title          | status  |
        | relogin | 重新登入帳號 2 | running |
      When 瀏覽器登入完成
      Then 設定工作應為：
        | status | message            |
        | done   | 帳號 2 已重新登入 |

  Rule: 後置（狀態）- Codex：重新走一次「新增 Codex 帳號」的登入；ccswap 對已存在的帳號會原地更新
    # 本 Rule 是現行行為；登入後的帳號比對見下一條 Rule（裁決 Q15，v0.4.0 實作）。

    Example: 重新登入 Codex 帳號
      When 使用者重新登入帳號：
        | provider | number | email              |
        | codex    | 2      | client@example.com |
      Then 應以暫時的 CODEX_HOME 執行 "codex login -c cli_auth_credentials_store=\"file\""
      And 設定工作應為：
        | kind | title          |
        | add  | 新增 Codex 帳號 |

  Rule: 後置（狀態）- Codex 重新登入後比對登入的帳號：與要重新登入的帳號（email）不同時不加入 ccswap，工作標示失敗並提示
    # 裁決 Q15，v0.4.0 實作。登入 email 取自暫時 CODEX_HOME 的 auth.json（tokens.id_token 的 email）；比對不分大小寫、去頭尾空白；
    # 取不到 email 時視為不同，訊息為「登入的是（無法確認的帳號），不是 <email>；未加入 ccswap」。工作的 kind / title 仍同上一條 Rule。

    Scenario Outline: 登入帳號比對
      Given 使用者要重新登入 Codex 帳號 2 "client@example.com"
      When 瀏覽器登入完成，帳號為 "<signedIn>"
      Then 執行 "ccswap codex add" 應為 "<added>"
      And 設定工作應為：
        | status   | message   |
        | <status> | <message> |

      Examples:
        | signedIn           | added | status | message                                                          |
        | client@example.com | 是    | done   | 已加入 Codex 帳號                                                |
        | other@example.com  | 否    | failed | 登入的是 other@example.com，不是 client@example.com；未加入 ccswap |
