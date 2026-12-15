@command
Feature: 關閉設定工作結果
  作為 使用者
  我要 關閉已結束工作的結果卡片
  以便 面板回到乾淨的狀態

  # 觸發：panel request `job.dismiss`。

  Rule: 前置（狀態）- 工作還在進行時不能關閉（面板只在結束後顯示「關閉」，進行中顯示「取消」）

    Example: 進行中的工作不會被關閉
      Given 新增 Claude 帳號的工作進行中
      When 使用者關閉設定工作結果
      Then 回傳的設定工作應為：
        | status  |
        | running |

  Rule: 後置（狀態）- 已結束的工作被清除並通知面板

    Scenario Outline: 關閉已結束的工作
      Given 設定工作已結束，狀態為 "<status>"
      When 使用者關閉設定工作結果
      Then 回傳的設定工作應為空
      And 面板應收到 "state.changed" 通知

      Examples:
        | status    |
        | done      |
        | failed    |
        | cancelled |
