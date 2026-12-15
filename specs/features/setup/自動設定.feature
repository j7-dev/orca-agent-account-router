@command @rule-library
Feature: 自動設定
  作為 Orca（啟用 plugin 後）與 使用者（查看面板）
  我要 plugin 自己把機器準備好：缺 ccswap 就裝，已登入的 Claude Code / Codex 帳號自動加進 ccswap
  以便 使用者不必碰終端機

  # 規則庫：src/worker.ts autoSetup + src/setup.ts importCurrentQuietly / importCodexQuietly。
  # 觸發時機：plugin 啟用 15 秒後一次（orca-events/啟用plugin.feature），以及每次面板查看狀態（panel/查看帳號路由狀態.feature）。

  Rule: 前置（狀態）- 有設定工作在跑、在 `orca plugin test` 之下（NODE_TEST_CONTEXT）、或設了關閉開關時，完全不做

    Scenario Outline: 不自動設定的情況
      Given <condition>
      And 本機沒有 ccswap
      When 自動設定被觸發
      Then 不應執行任何安裝或匯入指令

      Examples:
        | condition                                          |
        | 有設定工作正在進行                                 |
        | 環境變數 NODE_TEST_CONTEXT 已設定                  |
        | 環境變數 AGENT_ACCOUNT_ROUTER_NO_AUTOSETUP 已設定  |
        | 環境變數 CLAUDE_ACCOUNT_ROUTER_NO_AUTOSETUP 已設定 |

  Rule: 前置（狀態）- 沒有 ccswap 時，距上次自動安裝嘗試未滿 24 小時就不再嘗試（不論上次成功或失敗）

    Scenario Outline: 一天最多自動安裝一次
      Given 本機沒有 ccswap
      And 上次自動安裝嘗試在 <hoursAgo> 小時前
      When 自動設定被觸發
      Then 開始自動安裝應為 "<install>"

      Examples:
        | hoursAgo | install |
        | 1        | 否      |
        | 23       | 否      |
        | 25       | 是      |
        | 從未     | 是      |

  Rule: 後置（狀態）- 沒有 ccswap 且可嘗試時，先記下嘗試時間，再以「安裝並設定 ccswap」工作自動安裝（面板看得到這個工作）
    # 裁決 Q1：維持全自動，不需事先同意。啟用後自動安裝（會從 PyPI 下載 ccswap，必要時執行 astral.sh 的 curl|sh 安裝程式），
    # 失敗後每天最多自動重試一次；README 揭露即可（README 現已寫明「沒有 ccswap 就自動安裝」）。

    Example: 第一次啟用時自動安裝
      Given 本機沒有 ccswap
      And 上次自動安裝嘗試為 "從未"
      When 自動設定被觸發
      Then 自動安裝嘗試時間應記為現在
      And 應開始設定工作：
        | kind    | title             | status  |
        | install | 安裝並設定 ccswap | running |

  Rule: 後置（狀態）- 有 ccswap 時，Claude Code 預設登入的帳號不在 ccswap 裡就安靜地 `ccswap add`（不建立設定工作）

    Scenario Outline: 安靜匯入 Claude 預設登入
      Given ccswap 已有以下帳號：
        | provider | number | email          | needsRelogin |
        | claude   | 1      | me@example.com | 否           |
      And Claude Code 預設登入為 "<login>"
      When 自動設定被觸發
      Then 執行 "ccswap add" 應為 "<added>"

      Examples:
        | login           | added |
        | new@example.com | 是    |
        | me@example.com  | 否    |
        | 未登入          | 否    |

  Rule: 後置（狀態）- 有 ccswap 時，只有在 ccswap 還沒有任何 Codex 帳號、Codex CLI 存在且 `codex login status` 成功時，才安靜地 `ccswap codex add`
    # 裁決 Q14：維持。Codex 只在 ccswap 沒有任何 Codex 帳號時自動匯入一次；keyring 儲存的登入匯入失敗時安靜略過。

    Scenario Outline: 安靜匯入 Codex 登入
      Given ccswap 的 Codex 帳號數為 <count>
      And Codex CLI 已登入為 "<loggedIn>"
      When 自動設定被觸發
      Then 執行 "ccswap codex add" 應為 "<added>"

      Examples:
        | count | loggedIn | added |
        | 0     | 是       | 是    |
        | 0     | 否       | 否    |
        | 1     | 是       | 否    |

  Rule: 後置（狀態）- 有匯入任何帳號後，清掉登入快取、重讀全部資料並通知面板

    Example: 匯入後面板更新
      Given Claude Code 預設登入為 "new@example.com"，且不在 ccswap 裡
      When 自動設定被觸發
      Then 面板應收到 "state.changed" 通知
      And 回傳的 "claude" 帳號應包含 "new@example.com"
