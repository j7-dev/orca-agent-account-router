@command @rule-library
Feature: 啟動指令改寫格式
  作為 Orca（啟動 agent 前）
  我要 把 agent 的啟動指令改成透過 ccswap 以指定帳號啟動
  以便 該 agent 程序只用這個帳號，不動電腦的預設登入

  # 規則庫：src/command.ts wrapCommand / shellWord。由 launch/啟動agent前改寫指令.feature 呼叫。
  # 以下 ccswap 路徑皆為 /home/u/.local/bin/ccswap（Windows 例外另列）。

  Background:
    Given ccswap 位於 "/home/u/.local/bin/ccswap"

  Rule: 前置（參數）- 看不懂的指令不改寫（環境變數前綴、其他包裝程式、名稱只是相似、ccswap run 缺 `--`、claude 形式的指令拿來當 codex）

    Scenario Outline: 不認得的指令格式回傳不改寫
      When 以帳號 "<email>" 改寫 "<provider>" 指令 "<command>"
      Then 改寫結果應為「不改寫」

      Examples:
        | provider | command                | email   |
        | claude   | FOO=1 claude           | a@x.com |
        | claude   | ds --model x           | a@x.com |
        | claude   | claudette              | a@x.com |
        | claude   | ccswap run 2 --resume  | a@x.com |
        | codex    | codexx                 | a@x.com |
        | codex    | ccswap run -- x        | c@x.com |

  Rule: 後置（回應）- Claude：CLI 本身開頭的指令改成 `<ccswap> run <帳號> -- <原參數>`

    Scenario Outline: 改寫 Claude 指令
      When 以帳號 "a@x.com" 改寫 "claude" 指令 "<command>"
      Then 改寫結果應為 "<result>"

      Examples:
        | command                       | result                                                       |
        | claude                        | /home/u/.local/bin/ccswap run a@x.com --                     |
        | claude --model opus "fix it"  | /home/u/.local/bin/ccswap run a@x.com -- --model opus "fix it" |
        | /usr/local/bin/claude -c      | /home/u/.local/bin/ccswap run a@x.com -- -c                  |

  Rule: 後置（回應）- 指令已是 `ccswap [sub] run [帳號] --` 形式（Orca 的 agent 指令覆寫）時，保留原 ccswap 路徑並換成解析出的帳號

    Scenario Outline: 補上或換掉 ccswap run 的帳號
      When 以帳號 "<email>" 改寫 "<provider>" 指令 "<command>"
      Then 改寫結果應為 "<result>"

      Examples:
        | provider | command                                                    | email   | result                                                                   |
        | claude   | ccswap run -- --permission-mode bypassPermissions --model opus | a@x.com | ccswap run a@x.com -- --permission-mode bypassPermissions --model opus |
        | claude   | ccswap run 2 -- --resume                                   | b@x.com | ccswap run b@x.com -- --resume                                           |
        | claude   | /opt/ccswap run                                            | b@x.com | /opt/ccswap run b@x.com --                                               |
        | codex    | ccswap codex run 1 -- --yolo                               | c@x.com | env -u CODEX_HOME ccswap codex run c@x.com -- --yolo                     |
        | codex    | env -u CODEX_HOME ccswap codex run -- --yolo               | c@x.com | env -u CODEX_HOME ccswap codex run c@x.com -- --yolo                     |

  Rule: 後置（回應）- Codex（POSIX）：改成 `env -u CODEX_HOME <ccswap> codex run <帳號> -- …`，因為 ccswap codex run 拒絕繼承來的 CODEX_HOME

    Scenario Outline: 改寫 Codex 指令
      When 以帳號 "c@x.com" 改寫 "codex" 指令 "<command>"
      Then 改寫結果應為 "<result>"

      Examples:
        | command                       | result                                                                         |
        | codex                         | env -u CODEX_HOME /home/u/.local/bin/ccswap codex run c@x.com --                |
        | codex --yolo -m gpt-5 "do it" | env -u CODEX_HOME /home/u/.local/bin/ccswap codex run c@x.com -- --yolo -m gpt-5 "do it" |

  Rule: 後置（回應）- Antigravity：`agy` 或 `antigravity` 開頭都改成 `<ccswap> agy run <帳號> -- …`（僅在 ccswap 支援 agy run 時才會被呼叫）

    Scenario Outline: 改寫 Antigravity 指令
      When 以帳號 "g@x.com" 改寫 "agy" 指令 "<command>"
      Then 改寫結果應為 "<result>"

      Examples:
        | command     | result                                              |
        | agy chat    | /home/u/.local/bin/ccswap agy run g@x.com -- chat   |
        | antigravity | /home/u/.local/bin/ccswap agy run g@x.com --        |

  Rule: 後置（回應）- POSIX：需要引號的路徑與帳號以單引號包起來

    Scenario Outline: POSIX 引號
      When 以 POSIX 規則引用 "<word>"
      Then 結果應為 "<quoted>"

      Examples:
        | word           | quoted              |
        | /a b/ccswap    | '/a b/ccswap'       |
        | o'neil@x.com   | 'o'\''neil@x.com'   |

    Example: ccswap 路徑含空白時改寫結果加引號
      Given ccswap 位於 "/a b/ccswap"
      When 以帳號 "a@x.com" 改寫 "claude" 指令 "claude"
      Then 改寫結果應為 "'/a b/ccswap' run a@x.com --"

  Rule: 後置（回應）- Windows：不加 `env -u`，路徑保留反斜線，需要引號時用雙引號（cmd.exe 與 PowerShell 都讀得懂）
    # 裁決 Q9：指令格式不變（Windows 不加 env -u）；CODEX_HOME 改由 hook 從環境變數移除（見 啟動agent前改寫指令.feature 對應 Rule，v0.4.0 實作）。

    Scenario Outline: Windows 改寫
      Given ccswap 位於 "C:\Users\me\.local\bin\ccswap.exe"
      When 以帳號 "a@x.com" 依 Windows 規則改寫 "<provider>" 指令 "<command>"
      Then 改寫結果應為 "<result>"

      Examples:
        | provider | command                  | result                                                    |
        | claude   | claude --model opus      | C:\Users\me\.local\bin\ccswap.exe run a@x.com -- --model opus |
        | claude   | C:\tools\claude.exe -c   | C:\Users\me\.local\bin\ccswap.exe run a@x.com -- -c       |
        | codex    | codex.cmd                | C:\Users\me\.local\bin\ccswap.exe codex run a@x.com --    |

    Scenario Outline: Windows 引號
      When 以 Windows 規則引用 "<word>"
      Then 結果應為 "<quoted>"

      Examples:
        | word                                 | quoted                                |
        | C:\Users\me\.local\bin\ccswap.exe    | C:\Users\me\.local\bin\ccswap.exe     |
        | C:\Program Files\ccswap.exe          | "C:\Program Files\ccswap.exe"         |
