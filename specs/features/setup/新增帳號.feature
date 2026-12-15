@command
Feature: 新增帳號
  作為 使用者
  我要 在面板「帳號」分頁按「新增 Claude Code / Codex 帳號」，在瀏覽器登入另一個帳號
  以便 該帳號加入 ccswap 可供綁定，而電腦目前的預設登入（~/.claude、~/.codex）完全不變

  # 觸發：panel request `account.add`（src/worker.ts → src/setup.ts addAccount）。
  # 登入在暫時的設定資料夾進行：Claude 用 CLAUDE_CONFIG_DIR，Codex 用 CODEX_HOME（檔案式憑證，ccswap 需要）。

  Rule: 前置（參數）- email 可省略；有填時必須像 email（`x@y`，不含空白）

    Example: email 格式不對
      When 使用者新增帳號：
        | provider | email   |
        | claude   | not-an-email |
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "email 格式不對"

  Rule: 前置（參數）- Antigravity 不能在面板登入，要先用 agy 登入再按「匯入目前的 Antigravity 登入」

    Example: 新增 Antigravity 帳號被拒絕
      When 使用者新增帳號：
        | provider | email |
        | agy      |       |
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "Antigravity 帳號請先用 agy 登入，再按「匯入目前的登入」"

  Rule: 前置（狀態）- 需要 ccswap 與該 agent 的 CLI；缺少時回報 unavailable

    Scenario Outline: 缺少必要工具
      Given <missing>
      When 使用者新增帳號：
        | provider   | email |
        | <provider> |       |
      Then 操作失敗，錯誤碼為 "unavailable"，訊息為 "<message>"

      Examples:
        | missing           | provider | message                    |
        | 本機沒有 ccswap   | claude   | 請先安裝 ccswap            |
        | 本機沒有 claude   | claude   | 找不到 Claude Code（claude） |
        | 本機沒有 codex    | codex    | 找不到 Codex CLI（codex）  |

  Rule: 前置（狀態）- 已有設定工作在跑時拒絕

    Example: 另一個步驟進行中
      Given 有設定工作正在進行：
        | kind    | title             |
        | install | 安裝並設定 ccswap |
      When 使用者新增帳號：
        | provider | email |
        | claude   |       |
      Then 操作失敗，錯誤碼為 "conflict"，訊息為 "另一個設定步驟還在進行中"

  Rule: 前置（狀態）- 面板的「新增帳號」按鈕在有工作進行、面板處理中、沒有 ccswap、或這台電腦沒有該 CLI 時停用

    Scenario Outline: 新增帳號按鈕停用條件
      Given 設定工作進行中為 "<running>"
      And 本機有 ccswap 為 "<ccswap>"
      And 本機有 "codex" CLI 為 "<installed>"
      When 使用者查看 "Codex" 的帳號分頁
      Then 「新增 Codex 帳號」按鈕停用應為 "<disabled>"

      Examples:
        | running | ccswap | installed | disabled |
        | 否      | 是     | 是        | 否       |
        | 是      | 是     | 是        | 是       |
        | 否      | 否     | 是        | 是       |
        | 否      | 是     | 否        | 是       |

  Rule: 後置（狀態）- Claude：在暫時資料夾執行 `claude auth login [--email <email>]`，登入完成後以 `claude auth status --json` 取得 email，再 `ccswap add` 加入

    Example: 新增 Claude 帳號成功
      When 使用者新增帳號：
        | provider | email            |
        | claude   | work@example.com |
      Then 應以暫時的 CLAUDE_CONFIG_DIR 執行 "claude auth login --email work@example.com"
      And 設定工作應為：
        | kind | title           | status  | message                                   |
        | add  | 新增 Claude 帳號 | running | 瀏覽器應該已開啟登入頁；登入後這裡會自動完成 |
      When 瀏覽器登入完成，帳號為 "work@example.com"
      Then 應以同一個 CLAUDE_CONFIG_DIR 執行 "ccswap add"
      And 設定工作應為：
        | status | message                 |
        | done   | 已加入 work@example.com |
      And Claude Code 預設登入應維持不變

  Rule: 後置（狀態）- Codex：在暫時 CODEX_HOME 執行 `codex login -c cli_auth_credentials_store="file"`，完成後 `ccswap codex add`；email 參數不使用

    Example: 新增 Codex 帳號成功
      When 使用者新增帳號：
        | provider | email |
        | codex    |       |
      Then 應以暫時的 CODEX_HOME 執行 "codex login -c cli_auth_credentials_store=\"file\""
      When 瀏覽器登入完成
      Then 應以同一個 CODEX_HOME 執行 "ccswap codex add"
      And 設定工作應為：
        | status | message           |
        | done   | 已加入 Codex 帳號 |

  Rule: 後置（回應）- CLI 印出的登入網址（含 OSC 8 超連結碼）會被擷取，面板提供「開啟登入頁」連結；CLI 要求貼代碼時面板顯示代碼輸入框

    Scenario Outline: 擷取登入網址
      When CLI 輸出 "<output>"
      Then 擷取的登入網址應為 "<url>"

      Examples:
        | output                                                                                                   | url                                                                 |
        | \x1b]8;;https://claude.ai/oauth/authorize?a=1&b=2\x07https://claude.ai/oauth/authorize?a=1&b=2\x1b]8;;\x07 | https://claude.ai/oauth/authorize?a=1&b=2                           |
        | navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?response_type=code&state=x | https://auth.openai.com/oauth/authorize?response_type=code&state=x |
        | nothing here                                                                                             |                                                                     |

    Example: CLI 要求貼代碼
      Given 新增 Claude 帳號的工作進行中
      When CLI 輸出 "Paste code here if prompted > "
      Then 設定工作的等待代碼應為 "是"

  Rule: 後置（狀態）- 登入程序非 0 結束、超過 15 分鐘、或加入 ccswap 失敗時，工作標示失敗

    Scenario Outline: 登入失敗
      Given 新增 Claude 帳號的工作進行中
      When <event>
      Then 設定工作應為：
        | status | message   |
        | failed | <message> |

      Examples:
        | event                         | message                     |
        | 登入程序以結束代碼 1 結束     | 登入沒有完成（結束代碼 1）  |
        | 登入超過 15 分鐘              | 登入逾時（15 分鐘）         |
        | ccswap add 失敗並輸出 "boom"  | ccswap add 失敗：boom       |

  Rule: 後置（狀態）- 工作結束（完成、失敗、取消）時刪除暫時設定資料夾
    # plugin 停用時的處理見 orca-events/啟用plugin.feature 的「停用時取消進行中的設定工作」Rule（裁決 Q16，v0.4.0 實作）。

    Example: 完成後暫時資料夾被刪除
      Given 新增 Claude 帳號的工作進行中，暫時資料夾為 "/tmp/agent-account-router-abc"
      When 設定工作完成
      Then 暫時資料夾 "/tmp/agent-account-router-abc" 不應存在
