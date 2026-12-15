@command
Feature: 綁定目錄帳號
  作為 使用者
  我要 把某個目錄（此目錄、整個專案的原 repo、bot 資料夾、任意絕對路徑）綁定到某種 agent 的 ccswap 帳號
  以便 之後在該目錄（含子目錄、其 worktree、它派出的 worker）啟動的 agent 用這個帳號

  # 觸發：panel request `bind`（src/worker.ts）。Claude 綁定寫進 ccswap 的 mappings.json（`ccswap map`），
  # 終端機裡的 `ccswap run` 與路由器腳本也看得到；Codex / Antigravity 綁定寫進 plugin storage 的 `bindings` 鍵。

  Background:
    Given ccswap 已有以下帳號：
      | provider | number | email          | needsRelogin |
      | claude   | 1      | me@example.com | 否           |
      | claude   | 2      | work@example.com | 是         |
      | codex    | 1      | me@example.com | 否           |
      | codex    | 2      | client@example.com | 否       |

  Rule: 前置（參數）- agent 種類必須是 claude、codex 或 agy

    Example: 不認得的 agent 被拒絕
      When 使用者綁定目錄：
        | provider | path   | email          |
        | gemini   | /tmp/x | me@example.com |
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "不認得的 agent"

  Rule: 前置（參數）- 路徑必須是絕對路徑且不含 NUL 字元

    Scenario Outline: 非絕對路徑被拒絕
      When 使用者綁定目錄：
        | provider | path   | email          |
        | claude   | <path> | me@example.com |
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "路徑必須是絕對路徑"

      Examples:
        | path          |
        | relative/path |
        | x\y           |

  Rule: 前置（參數）- 帳號必須是 ccswap 裡該 agent 的帳號；不在快取中時先重讀一次 ccswap 帳號清單再判斷

    Example: ccswap 沒有的 Codex 帳號被拒絕
      When 使用者綁定目錄：
        | provider | path             | email          |
        | codex    | /home/me/DEV/site | nobody@x.com  |
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "ccswap 沒有 Codex 帳號 nobody@x.com"

    Example: 剛在 Orca 外加入 ccswap 的帳號重讀後可綁定
      Given 使用者在 Orca 外把 "team@example.com" 加入 ccswap 的 Claude 帳號
      When 使用者綁定目錄：
        | provider | path         | email            |
        | claude   | /home/me/DEV | team@example.com |
      Then 操作成功
      And 目錄綁定應包含：
        | provider | path         | email            |
        | claude   | /home/me/DEV | team@example.com |

  Rule: 前置（參數）- 路徑結尾的分隔符會被去掉，但 `/` 與 `C:\` 這類根目錄保留原樣

    Scenario Outline: 儲存前整理路徑
      When 使用者綁定目錄：
        | provider | path   | email              |
        | codex    | <path> | client@example.com |
      Then 目錄綁定應包含：
        | provider | path     | email              |
        | codex    | <stored> | client@example.com |

      Examples:
        | path               | stored            |
        | /home/me/DEV/site/ | /home/me/DEV/site |
        | C:\work\client\    | C:\work\client    |
        | /                  | /                 |
        | C:\                | C:\               |

  Rule: 前置（狀態）- agent 不支援依目錄綁定（ccswap 沒有該 agent 的 run）時，面板的選單停用
    # 面板行為見 panel/查看帳號路由狀態.feature「選單停用條件」（現行行為）。

    Example: Antigravity 不支援時面板選單停用
      Given "agy" 支援依目錄綁定為 "否"
      When 使用者在面板查看 "/home/me/DEV" 的 Antigravity 選單
      Then 選單停用應為 "是"

  @pending
  Rule: 前置（狀態）- worker 也拒絕不支援依目錄綁定的 agent（沒有 ccswap、或 ccswap 沒有該 agent 的 run），錯誤碼 unavailable
    # 裁決 Q12（新行為，待實作）。檢查順序：agent 種類 → 路徑 → 支援度 → 帳號。現行程式只有面板擋，直接送 request 仍會寫入。

    Scenario Outline: 不支援的 agent 被 worker 拒絕
      Given 本機環境為：
        | platform | ccswap   | claudeRun | codexRun | agyRun |
        | linux    | <ccswap> | 支援      | 支援     | 不支援 |
      When 使用者綁定目錄：
        | provider   | path         | email          |
        | <provider> | /home/me/DEV | me@example.com |
      Then 操作失敗，錯誤碼為 "unavailable"，訊息為 "<message>"
      And 目錄綁定不應包含 "<provider>" 的 "/home/me/DEV"

      Examples:
        | ccswap                     | provider | message                                          |
        | /home/me/.local/bin/ccswap | agy      | ccswap 無法替 Antigravity 指定帳號，不能依目錄綁定 |
        |                            | codex    | ccswap 無法替 Codex 指定帳號，不能依目錄綁定       |

  Rule: 前置（狀態）- 綁定 Claude 需要 ccswap；ccswap map 失敗時回報 ccswap 的錯誤訊息

    Example: ccswap map 失敗
      Given ccswap map 會失敗並輸出 "permission denied"
      When 使用者綁定目錄：
        | provider | path         | email          |
        | claude   | /home/me/DEV | me@example.com |
      Then 操作失敗，錯誤碼為 "action_failed"，訊息為 "ccswap map 失敗：permission denied"

  Rule: 後置（狀態）- Claude 綁定以 `ccswap map <帳號> <路徑>` 寫進 ccswap，並立即重讀 mappings.json
    # 裁決 Q7：維持。Claude 綁定在 plugin 停用 / 移除後仍留在 ccswap（終端機的 ccswap run 照樣套用）；
    # Codex / Antigravity 綁定存在 plugin storage，移除 plugin 就消失。README 需寫明（文件待補）。

    Example: 綁定 Claude 目錄
      When 使用者綁定目錄：
        | provider | path         | email          |
        | claude   | /home/me/DEV | me@example.com |
      Then 操作成功
      And ccswap 應收到指令 "map me@example.com /home/me/DEV"
      And 目錄綁定應包含：
        | provider | path         | email          |
        | claude   | /home/me/DEV | me@example.com |

  Rule: 後置（狀態）- Codex / Antigravity 綁定寫進 plugin storage；同一路徑重綁會覆蓋同一種 agent 的舊綁定，不影響其他 agent

    Example: 同一路徑改綁 Codex 帳號
      Given 已有以下目錄綁定：
        | provider | path              | email          |
        | codex    | /home/me/DEV/site | me@example.com |
        | claude   | /home/me/DEV/site | me@example.com |
      When 使用者綁定目錄：
        | provider | path              | email              |
        | codex    | /home/me/DEV/site | client@example.com |
      Then 目錄綁定應為：
        | provider | path              | email              |
        | claude   | /home/me/DEV/site | me@example.com     |
        | codex    | /home/me/DEV/site | client@example.com |

  Rule: 後置（狀態）- 需要重新登入的帳號也可以被綁定
    # 裁決 Q5：維持可綁定；啟動時照綁定帳號啟動，警告見 launch 與 panel 的 @pending Rule。

    Example: 綁定需要重新登入的帳號
      When 使用者綁定目錄：
        | provider | path         | email            |
        | claude   | /home/me/DEV | work@example.com |
      Then 操作成功

  Rule: 後置（回應）- 成功後回傳新的完整狀態，並更新狀態列、通知面板

    Example: 綁定後狀態列與面板同步
      Given 使用者聚焦的 workspace 路徑為 "/home/me/DEV/site"
      When 使用者綁定目錄：
        | provider | path              | email              |
        | codex    | /home/me/DEV/site | client@example.com |
      Then 回傳的狀態中 "codex" 的目前帳號應為：
        | source | email              | matchedPath       |
        | direct | client@example.com | /home/me/DEV/site |
      And 狀態列應更新
      And 面板應收到 "state.changed" 通知
