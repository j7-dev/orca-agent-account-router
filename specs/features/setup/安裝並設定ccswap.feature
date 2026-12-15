@command
Feature: 安裝並設定 ccswap
  作為 使用者
  我要 在面板按「自動安裝並設定」（或「把目前的帳號加入 ccswap」）
  以便 沒有 ccswap 時自動裝好，並把 Claude Code 目前登入的帳號加進 ccswap

  # 觸發：panel request `setup.install`（自動設定也會用同一個工作）。立即回傳目前狀態；工作在背景進行，
  # 進度透過 `state.changed` 通知面板。實作：src/setup.ts Setup.install。

  Rule: 前置（狀態）- 同一時間只能有一個設定工作；已有工作在跑時不另開，回傳目前狀態

    Example: 安裝中再按一次
      Given 有設定工作正在進行：
        | kind | title           |
        | add  | 新增 Claude 帳號 |
      When 使用者按「自動安裝並設定」
      Then 回傳的設定工作應為：
        | kind | title           | status  |
        | add  | 新增 Claude 帳號 | running |

  Rule: 前置（狀態）- 面板按鈕：沒有 ccswap 時顯示「自動安裝並設定」；有 ccswap、Claude 已登入但不在 ccswap 時顯示「把目前的帳號加入 ccswap」；設定就緒時整張卡片不顯示

    Scenario Outline: 設定卡片按鈕
      Given 本機有 ccswap 為 "<ccswap>"
      And Claude Code 已登入為 "<loggedIn>"，在 ccswap 裡為 "<inCcswap>"
      And 設定就緒為 "否"
      When 使用者查看設定卡片
      Then 顯示的按鈕應為 "<button>"

      Examples:
        | ccswap | loggedIn | inCcswap | button                   |
        | 否     | 否       | 否       | 自動安裝並設定           |
        | 是     | 是       | 否       | 把目前的帳號加入 ccswap  |
        | 是     | 否       | 否       | 登入第一個 Claude 帳號   |

  Rule: 後置（狀態）- 安裝順序：有 uv 用 `uv tool install ccswap`；沒有 uv 但有 pipx 先試 `pipx install ccswap`；都不行就用 uv 官方安裝程式裝 uv 再用 uv 裝

    Scenario Outline: 依現有工具選擇安裝方式
      Given 本機沒有 ccswap
      And 本機工具為：
        | uv   | pipx   | curl   | wget   | platform   |
        | <uv> | <pipx> | <curl> | <wget> | <platform> |
      When 使用者按「自動安裝並設定」
      Then 依序執行的安裝指令應為 "<steps>"

      Examples:
        | uv | pipx | curl | wget | platform | steps                                                                                 |
        | 有 | 無   | 無   | 無   | linux    | uv tool install ccswap                                                                |
        | 無 | 有   | 有   | 無   | linux    | pipx install ccswap                                                                   |
        | 無 | 無   | 有   | 無   | linux    | sh -c "curl -LsSf https://astral.sh/uv/install.sh \| sh" → uv tool install ccswap     |
        | 無 | 無   | 無   | 有   | darwin   | sh -c "wget -qO- https://astral.sh/uv/install.sh \| sh" → uv tool install ccswap      |
        | 無 | 無   | 無   | 無   | win32    | powershell -NoProfile -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 \| iex" → uv tool install ccswap |

    Example: pipx 安裝失敗時改用 uv 官方安裝程式
      Given 本機沒有 ccswap
      And 本機工具為：
        | uv | pipx | curl | wget | platform |
        | 無 | 有   | 有   | 無   | linux    |
      And "pipx install ccswap" 會失敗
      When 使用者按「自動安裝並設定」
      Then 依序執行的安裝指令應為 "pipx install ccswap → sh -c \"curl -LsSf https://astral.sh/uv/install.sh | sh\" → uv tool install ccswap"

  Rule: 後置（狀態）- 每個安裝步驟最多 10 分鐘；`uv tool install` 回報 already installed 視為成功；裝好後仍找不到 ccswap 時，問 `uv tool dir --bin` 取得實際位置

    Example: 自訂 UV_TOOL_BIN_DIR 時從 uv 取得 ccswap 位置
      Given 本機沒有 ccswap
      And uv 會把 ccswap 裝到 "/opt/uvbin/ccswap"
      When 使用者按「自動安裝並設定」
      Then 之後使用的 ccswap 應為 "/opt/uvbin/ccswap"

  Rule: 後置（狀態）- 安裝失敗時工作標示失敗並保留紀錄

    Scenario Outline: 安裝失敗訊息
      Given 本機沒有 ccswap
      And <condition>
      When 使用者按「自動安裝並設定」
      Then 設定工作應為：
        | status | message   |
        | failed | <message> |

      Examples:
        | condition                         | message                                   |
        | 沒有 uv、pipx、curl、wget（非 Windows） | 找不到 uv，也無法自動安裝（需要 curl 或 wget） |
        | uv tool install ccswap 失敗       | uv tool install ccswap 失敗               |
        | 安裝指令成功但仍找不到 ccswap     | 安裝 ccswap 失敗，請看下方紀錄            |

  Rule: 後置（狀態）- 有 ccswap 後匯入 Claude Code 目前的登入（`ccswap add`，重複執行會原地更新），並以結果訊息完成工作；此工作不匯入 Codex

    Scenario Outline: 匯入目前登入的結果
      Given 本機有 ccswap 為 "是"
      And Claude Code 狀態為 "<claude>"
      When 使用者按「把目前的帳號加入 ccswap」
      Then 設定工作應為：
        | status   | message   |
        | <status> | <message> |

      Examples:
        | claude                  | status | message                                                            |
        | 找不到                  | done   | ccswap 已安裝；找不到 Claude Code，裝好 Claude Code 後再按「新增帳號」 |
        | 未登入                  | done   | ccswap 已安裝；Claude Code 還沒登入，按「新增帳號」登入第一個帳號     |
        | 已登入 me@example.com   | done   | 完成：ccswap 已安裝，me@example.com 已加入                          |
        | 已登入但 ccswap add 失敗 | failed | ccswap add 失敗：boom                                              |

  Rule: 後置（回應）- 工作紀錄去掉終端機跳脫碼與空行，保留最後 40 行；面板顯示最後 15 行，失敗時預設展開

    Example: 紀錄只保留最後 40 行
      Given 設定工作已輸出 45 行紀錄
      When 使用者在面板查看狀態：
        | workspaceId |
        |             |
      Then 回傳的設定工作紀錄應有 40 行
      And 面板「詳細紀錄」應顯示最後 15 行

  Rule: 後置（狀態）- 工作結束（任何結果）後，worker 清掉登入快取並重讀全部資料，再通知面板

    Example: 安裝完成後帳號出現在面板
      Given 本機沒有 ccswap
      When 使用者按「自動安裝並設定」並完成
      Then 面板應收到 "state.changed" 通知
      And 回傳的設定中 ccswap 不應為空
