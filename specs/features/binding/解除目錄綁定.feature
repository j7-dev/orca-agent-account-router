@command
Feature: 解除目錄綁定
  作為 使用者
  我要 解除某個目錄某種 agent 的帳號綁定（選單選「未綁定」或按「解除 <路徑>」）
  以便 該目錄之後啟動的 agent 回到下一個優先序（上層 workspace 或預設登入）

  # 觸發：panel request `unbind`（src/worker.ts）。

  Rule: 前置（參數）- agent 種類與路徑的檢查與綁定相同

    Scenario Outline: 不合法的參數被拒絕
      When 使用者解除目錄綁定：
        | provider   | path   |
        | <provider> | <path> |
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "<message>"

      Examples:
        | provider | path          | message            |
        | claude   | relative/path | 路徑必須是絕對路徑 |
        | gemini   | /tmp/x        | 不認得的 agent     |

  Rule: 前置（狀態）- 解除 Claude 綁定需要 ccswap；沒有 ccswap 或 ccswap unmap 失敗時回報錯誤

    Example: 沒有 ccswap
      Given 本機沒有 ccswap
      And 已有以下目錄綁定：
        | provider | path         | email          |
        | claude   | /home/me/DEV | me@example.com |
      When 使用者解除目錄綁定：
        | provider | path         |
        | claude   | /home/me/DEV |
      Then 操作失敗，錯誤碼為 "unavailable"，訊息為 "找不到 ccswap"

  Rule: 前置（狀態）- 解除一個本來就沒有綁定的路徑一律成功、不做任何改動；判斷「有沒有綁定」用正規化路徑比對
    # （裁決 Q13，v0.4.0 實作）。實作前：Claude 交給 ccswap unmap（可能報錯），Codex 用字串完全相同的 key 刪除。
    # 有綁定時刪除的是「儲存時的寫法」那一筆（Claude 以該寫法呼叫 ccswap unmap）；ccswap unmap 對存在的綁定失敗時仍回 action_failed。

    Scenario Outline: 沒有綁定時解除也成功
      When 使用者解除目錄綁定：
        | provider   | path           |
        | <provider> | /home/me/never |
      Then 操作成功
      And ccswap 不應收到 "unmap" 指令

      Examples:
        | provider |
        | claude   |
        | codex    |

    Example: Windows 上不同寫法也能解除 Codex 綁定
      Given 已有以下目錄綁定：
        | provider | path           | email              |
        | codex    | C:\Work\Client | client@example.com |
      When 使用者解除目錄綁定：
        | provider | path           |
        | codex    | c:/work/client |
      Then 操作成功
      And 目錄綁定不應包含 "codex" 的 "C:\Work\Client"

  Rule: 後置（狀態）- Claude 以 `ccswap unmap <路徑>` 解除並重讀 mappings.json；Codex / Antigravity 從 plugin storage 刪除

    Scenario Outline: 解除綁定後該路徑不再有該 agent 的綁定
      Given 已有以下目錄綁定：
        | provider | path              | email              |
        | claude   | /home/me/DEV/site | me@example.com     |
        | codex    | /home/me/DEV/site | client@example.com |
      When 使用者解除目錄綁定：
        | provider   | path              |
        | <provider> | /home/me/DEV/site |
      Then 操作成功
      And 目錄綁定應為：
        | provider | path              | email   |
        | <other>  | /home/me/DEV/site | <email> |

      Examples:
        | provider | other  | email              |
        | claude   | codex  | client@example.com |
        | codex    | claude | me@example.com     |

  Rule: 後置（回應）- 成功後回傳新的完整狀態，並更新狀態列、通知面板

    Example: 解除後目前帳號回到上層或預設
      Given 已有以下目錄綁定：
        | provider | path              | email              |
        | codex    | /home/me/DEV/site | client@example.com |
      And 使用者聚焦的 workspace 路徑為 "/home/me/DEV/site"
      When 使用者解除目錄綁定：
        | provider | path              |
        | codex    | /home/me/DEV/site |
      Then 回傳的狀態中 "codex" 的目前帳號應為：
        | source  | email |
        | default |       |
      And 狀態列應更新
      And 面板應收到 "state.changed" 通知
