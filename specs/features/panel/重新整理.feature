@command
Feature: 重新整理
  作為 使用者
  我要 按面板的重新整理鈕
  以便 重讀帳號、Claude 登入、ccswap 支援度，並重新向 Orca 查詢所有 workspace 的上下層

  # 觸發：panel request `refresh`（src/worker.ts）。

  Rule: 前置（狀態）- 面板處理中時重新整理鈕停用

    Example: 處理中不能重新整理
      Given 面板處理中為 "是"
      When 使用者查看重新整理鈕
      Then 重新整理鈕停用應為 "是"

  Rule: 後置（狀態）- 立即重讀本機設定、ccswap 帳號清單、各 agent 的 run 支援度、CLI 是否安裝，並清掉 Claude 登入快取

    Example: 在 Orca 外新增的帳號重新整理後出現
      Given 使用者在 Orca 外把 "new@example.com" 加入 ccswap 的 Claude 帳號
      When 使用者按重新整理
      Then 回傳的 "claude" 帳號應包含 "new@example.com"

  Rule: 後置（狀態）- 在背景重新查詢 Orca 列出的每個未封存 workspace 的上下層（一次 4 個），查完存進 storage 並通知面板；掃描中不重複掃描

    Example: 重新整理觸發全量掃描
      Given Orca CLI 列出以下 workspace：
        | id                    | isArchived |
        | repo::/home/me/ws/a   | 否         |
        | repo::/home/me/ws/b   | 是         |
      When 使用者按重新整理
      Then 回傳的健康狀態中掃描中應為 "是"
      And 背景應查詢以下 workspace 的上下層：
        | selector                 |
        | id:repo::/home/me/ws/a   |
      And 掃描結束後面板應收到 "state.changed" 通知
