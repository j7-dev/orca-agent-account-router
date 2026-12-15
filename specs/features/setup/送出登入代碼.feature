@command
Feature: 送出登入代碼
  作為 使用者
  我要 把登入頁顯示的代碼貼回面板
  以便 瀏覽器無法回呼 CLI 時（例如遠端桌面、瀏覽器在別台）仍能完成登入

  # 觸發：panel request `job.code`。代碼寫進登入子程序的 stdin。

  Rule: 前置（參數）- 代碼去掉空白後不可為空，且長度不超過 2000 字元

    Scenario Outline: 代碼不合法
      When 使用者送出登入代碼 "<code>"
      Then 操作失敗，錯誤碼為 "invalid_params"，訊息為 "請貼上登入頁顯示的代碼"

      Examples:
        | code        |
        |             |
        | 　   　     |
        | 2001 個字元 |

  Rule: 前置（狀態）- 必須有進行中、可輸入的登入工作

    Example: 沒有等待中的登入
      Given 沒有進行中的設定工作
      When 使用者送出登入代碼 "abc123"
      Then 操作失敗，錯誤碼為 "conflict"，訊息為 "沒有等待中的登入"

  Rule: 後置（狀態）- 代碼去掉頭尾空白加換行送進登入程序，取消等待代碼狀態並記一行「（已送出代碼）」；面板清空輸入框

    Example: 送出代碼
      Given 新增 Claude 帳號的工作進行中，且等待代碼
      When 使用者送出登入代碼 "  abc123  "
      Then 登入程序應收到 "abc123\n"
      And 設定工作的等待代碼應為 "否"
      And 設定工作紀錄最後一行應為 "（已送出代碼）"
      And 面板的代碼輸入框應為空
