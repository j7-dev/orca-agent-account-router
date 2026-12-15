@command
Feature: 取消設定工作
  作為 使用者
  我要 取消進行中的安裝或登入工作
  以便 不想等待或登入錯帳號時中止

  # 觸發：panel request `job.cancel`。

  Rule: 前置（狀態）- 沒有進行中的工作時什麼都不做，照樣回傳狀態

    Example: 沒有工作可取消
      Given 沒有進行中的設定工作
      When 使用者取消設定工作
      Then 操作成功
      And 回傳的設定工作應為空

  Rule: 後置（狀態）- 結束子程序，工作標示為已取消，並刪除暫時設定資料夾

    Example: 取消登入
      Given 新增 Claude 帳號的工作進行中，暫時資料夾為 "/tmp/agent-account-router-abc"
      When 使用者取消設定工作
      Then 設定工作應為：
        | status    | message |
        | cancelled | 已取消  |
      And 登入程序應已結束
      And 暫時資料夾 "/tmp/agent-account-router-abc" 不應存在
