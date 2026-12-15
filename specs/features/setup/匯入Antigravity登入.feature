@command
Feature: 匯入 Antigravity 登入
  作為 使用者
  我要 先用 agy 登入要加入的帳號，再在面板按「匯入目前的 Antigravity 登入」
  以便 ccswap 記住這個 Antigravity 帳號（目前只能列出，無法依目錄綁定）

  # 觸發：panel request `account.importAgy`。立即回傳目前狀態，工作在背景進行。

  Rule: 前置（狀態）- 沒有 ccswap、有工作進行中或面板處理中時，面板按鈕停用
    # 裁決 Q17：維持。繞過面板直接送 request 時，背景工作的錯誤（unavailable / conflict）不回傳，request 照樣回傳狀態；
    # setup.install 相同。面板已停用按鈕，進行中的工作也看得到。

    Example: 沒有 ccswap 時按鈕停用
      Given 本機沒有 ccswap
      When 使用者查看 "Antigravity" 的帳號分頁
      Then 「匯入目前的 Antigravity 登入」按鈕停用應為 "是"

  Rule: 後置（狀態）- 以 `ccswap agy add` 匯入（最多 60 秒），結果寫在設定工作上

    Scenario Outline: 匯入結果
      Given "ccswap agy add" 的結果為 "<result>"
      When 使用者按「匯入目前的 Antigravity 登入」
      Then 設定工作應為：
        | kind | title                     | status   | message   |
        | add  | 匯入目前的 Antigravity 登入 | <status> | <message> |

      Examples:
        | result                                           | status | message                                                  |
        | 成功                                             | done   | 已加入                                                   |
        | 失敗並輸出 "Native Antigravity switching requires macOS Keychain" | failed | 失敗：Native Antigravity switching requires macOS Keychain |
