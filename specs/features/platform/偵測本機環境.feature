@query @rule-library
Feature: 偵測本機環境
  作為 Orca 與 使用者
  我要 plugin 在 Linux / macOS / Windows 上都找得到 ccswap 的資料夾、Orca CLI、ccswap、Claude Code，並讀懂 ccswap 的輸出
  以便 綁定與上下層查詢在每個平台都正確
  （回歸保護：Windows 曾找不到 Orca CLI；macOS / Windows 曾讀錯 ccswap 資料夾而全部顯示未綁定）

  # 規則庫：src/system.ts。所有外部指令都不經過 shell 執行，逾時就結束子程序，不會 reject。

  Rule: 後置（回應）- ccswap 資料夾（mappings.json、sequence.json）與 ccswap 自己的選擇一致：
    Linux（含 WSL）為 `$XDG_DATA_HOME/claude-swap`（XDG_DATA_HOME 須為絕對路徑，`~` 會展開）否則 `~/.local/share/claude-swap`；macOS 與 Windows 為 `~/.claude-swap-backup`

    Scenario Outline: 各平台的 ccswap 資料夾
      Given 使用者家目錄為 "/h"
      When 在平台 "<platform>"、XDG_DATA_HOME 為 "<xdg>" 時取得 ccswap 資料夾
      Then 結果應為 "<dir>"

      Examples:
        | platform | xdg      | dir                        |
        | linux    |          | /h/.local/share/claude-swap |
        | linux    | /data    | /data/claude-swap          |
        | linux    | ~/d      | /h/d/claude-swap           |
        | linux    | relative | /h/.local/share/claude-swap |
        | darwin   |          | /h/.claude-swap-backup     |
        | win32    |          | /h/.claude-swap-backup     |
        | darwin   | /data    | /h/.claude-swap-backup     |

  Rule: 後置（回應）- Orca CLI 候選順序：ORCA_CLI_COMMAND → ORCA_CLI_BIN_DIR → 執行中 Orca 旁的 resources/bin → Orca 註冊位置 → PATH；第一個存在的勝出

    Example: Windows 先找執行中 Orca 旁，再找 LOCALAPPDATA\Programs\Orca
      When 在平台 "win32"、Orca 執行檔為 "/apps/Orca/Orca.exe"、LOCALAPPDATA 為 "/u/AppData/Local" 時列出 Orca CLI 候選
      Then 第一個候選應為 "/apps/Orca/resources/bin/orca.cmd"
      And 候選應包含 "/u/AppData/Local/Programs/Orca/resources/bin/orca.cmd"

    Example: macOS 先找 app bundle 的 Resources/bin
      When 在平台 "darwin"、Orca 執行檔為 "/Applications/Orca.app/Contents/MacOS/Orca"、HOME 為 "/u" 時列出 Orca CLI 候選
      Then 第一個候選應為 "/Applications/Orca.app/Contents/MacOS/../Resources/bin/orca"

    Example: Linux 環境變數優先，其次執行中 AppImage 的 orca-ide
      When 在平台 "linux"、Orca 執行檔為 "/tmp/.mount_OrcaX/orca-ide"、ORCA_CLI_COMMAND 為 "/x/orca-ide" 時列出 Orca CLI 候選
      Then 前兩個候選應依序為：
        | path                                    |
        | /x/orca-ide                             |
        | /tmp/.mount_OrcaX/resources/bin/orca-ide |

  Rule: 後置（回應）- Linux 上絕不使用 PATH 上單純的 `orca`（那是 GNOME 螢幕閱讀器），只認 `orca-ide` 與 Orca 的 linux-orca-cli-shim

    Example: Linux 候選不含單純的 orca
      When 在平台 "linux" 列出 Orca CLI 候選
      Then 候選中除 linux-orca-cli-shim 外不應有以 "/orca" 結尾的路徑

  Rule: 後置（回應）- 都找不到時，Linux 再找其他 Orca 執行中掛載的 AppImage（/tmp/.mount_Orca*/resources/bin/orca-ide）；仍找不到則視為沒有 Orca CLI

    Example: 從其他 AppImage 掛載點找到 Orca CLI
      Given 平台為 "linux"，候選路徑與 PATH 上都沒有 Orca CLI
      And 存在 "/tmp/.mount_OrcaAB12/resources/bin/orca-ide"
      When 尋找 Orca CLI
      Then 結果應為 "/tmp/.mount_OrcaAB12/resources/bin/orca-ide"

  Rule: 後置（回應）- 找指令時 PATH 之外再加 ~/.local/bin、~/.cargo/bin、/opt/homebrew/bin、/usr/local/bin、/usr/bin、/bin；Windows 依序試 .exe、.cmd、無副檔名

    Example: Windows 找到 ccswap.exe
      Given 平台為 "win32"，"C:\Users\me\.local\bin\ccswap.exe" 存在
      When 尋找指令 "ccswap"
      Then 結果應為 "C:\Users\me\.local\bin\ccswap.exe"

  Rule: 後置（回應）- Windows 上 .cmd / .bat（npm shim、orca.cmd）經 cmd.exe 執行，因為 Node 無法直接啟動它們

    Example: 執行 orca.cmd
      Given 平台為 "win32"
      When 執行 "C:\Orca\resources\bin\orca.cmd" 參數 "worktree show --worktree id:w1 --json"
      Then 實際執行的應為 cmd.exe "/d /s /c" 包住整行指令

  Rule: 後置（回應）- Claude Code 優先用原生安裝程式的最新版本（~/.local/share/claude/versions/X.Y.Z，依數字排序），因為 PATH 上的 claude 可能是路由器腳本；沒有才找 PATH

    Example: 選最新的原生版本
      Given "~/.local/share/claude/versions" 內有 "2.0.9"、"2.0.10"、"tmp"
      When 尋找 Claude Code
      Then 結果應為 "~/.local/share/claude/versions/2.0.10"

  Rule: 後置（回應）- plugin 執行的子程序都帶 CLAUDE_ROUTER_INNER=1 與擴充後的 PATH，避免舊式路由器腳本自己挑帳號

    Example: 子程序環境
      When plugin 執行任何外部指令
      Then 子程序環境變數 "CLAUDE_ROUTER_INNER" 應為 "1"

  Rule: 後置（回應）- 解析 `ccswap list --json`：每種 agent 的帳號依編號排序；略過缺 email 或編號的列；usageStatus 為 relogin_required 標示需重新登入；方案取 plan.label 或 planType；不是 JSON 時視為讀不到

    Example: 解析多種 agent 的帳號
      When 解析以下 ccswap list 輸出：
        """
        {"claude":{"accounts":[
          {"number":2,"email":"two@x.com","usageStatus":"relogin_required","plan":{"label":"Ultra"}},
          {"number":1,"email":"one@x.com","usageStatus":"ok","active":true,"plan":{"label":"Max 5x"}},
          {"number":3,"email":"three@x.com","plan":null}]},
         "codex":{"accounts":[{"number":1,"email":"codex@x.com","planType":"pro","active":true},{"email":"no-number@x.com"}]},
         "agy":{"accounts":[],"error":"Native Antigravity switching requires macOS Keychain"}}
        """
      Then 解析出的帳號應為：
        | provider | number | email       | active | needsRelogin | plan   |
        | claude   | 1      | one@x.com   | 是     | 否           | Max 5x |
        | claude   | 2      | two@x.com   | 否     | 是           | Ultra  |
        | claude   | 3      | three@x.com | 否     | 否           |        |
        | codex    | 1      | codex@x.com | 是     | 否           | pro    |

    Example: 不是 JSON
      When 解析以下 ccswap list 輸出：
        """
        not json
        """
      Then 解析結果應為「讀不到」

  Rule: 後置（回應）- 在第一次 `ccswap list` 回來之前，Claude 帳號先從 ccswap 的 sequence.json 讀（不連網，較快）

    Example: 從 sequence.json 讀帳號
      Given ccswap 資料夾的 sequence.json 為：
        """
        {"activeAccountNumber":1,"accounts":{"1":{"email":"me@example.com"},"2":{"email":"work@example.com"}}}
        """
      When 讀取 sequence.json 的帳號
      Then 解析出的帳號應為：
        | provider | number | email            | active |
        | claude   | 1      | me@example.com   | 是     |
        | claude   | 2      | work@example.com | 否     |

  Rule: 後置（回應）- 解析 mappings.json：`{ mappings: { "<路徑>": { email } } }`，略過沒有 email 的列；讀不到或格式錯誤時視為沒有綁定

    Example: 略過壞掉的列
      When 解析 mappings.json 內容 '{"mappings":{"/a":{"email":"a@x"},"/b":{},"/c":null}}'
      Then 解析出的綁定應為：
        | path | email |
        | /a   | a@x   |

  Rule: 後置（回應）- 偵測 ccswap 能否對某 agent 指定單一程序的帳號：Claude 有 ccswap 即支援；Codex / Antigravity 看 `ccswap codex --help` / `ccswap agy --help` 是否列出 run

    Scenario Outline: run 支援度
      Given "ccswap <sub> --help" 的輸出<hasRun>包含 "run"
      When 偵測 ccswap 的 run 支援度
      Then "<provider>" 支援應為 "<supported>"

      Examples:
        | sub   | hasRun | provider | supported |
        | codex | 有     | codex    | 是        |
        | agy   | 沒有   | agy      | 否        |

  Rule: 後置（回應）- DeepSeek 規則檔（~/.config/claude-router/deepseek-paths、deepseek-bots）一行一筆，`#` 之後是註解，空行略過，開頭 `~` 展開為家目錄

    Example: 解析規則檔
      Given 使用者家目錄為 "/home/u"
      When 解析規則檔內容 "# head\n~/w  # note\n\n  /x \n"
      Then 解析出的規則應為：
        | value     |
        | /home/u/w |
        | /x        |

  Rule: 後置（回應）- Orca bot 來自 ~/.orca/bots/<slug>/bot.json，依 slug 排序；名稱取 bot.json 的 name，缺少或格式錯誤時用 slug；沒有 bot.json 的資料夾略過

    Example: 讀取 bot
      Given ~/.orca/bots 內有：
        | slug | bot.json             |
        | pm   | {"name":"PM bot"}    |
        | ui   | 壞掉的 JSON          |
        | tmp  | （沒有 bot.json）    |
      When 讀取 Orca bot
      Then 讀到的 bot 應為：
        | slug | name   |
        | pm   | PM bot |
        | ui   | ui     |
