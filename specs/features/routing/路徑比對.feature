@query @rule-library
Feature: 路徑比對
  作為 Orca 與 使用者
  我要 綁定路徑與 workspace 路徑的比對在 Linux / macOS / Windows 上都正確
  以便 綁定在每個平台都生效（回歸保護：Windows 曾因大小寫 / 分隔符不同而全部顯示未綁定）

  # 規則庫：src/resolve.ts normPath / samePath / within / isAbsolutePath / matchMapping。
  # 比對只用正規化後的字串；儲存與顯示一律保留原本的寫法。

  Rule: 前置（參數）- 絕對路徑只接受 POSIX `/…`、Windows 磁碟機 `X:\…` 或 `X:/…`、UNC `\\server\share`

    Scenario Outline: 判斷是否為絕對路徑
      When 判斷路徑 "<path>" 是否為絕對路徑
      Then 結果應為 "<absolute>"

      Examples:
        | path              | absolute |
        | /x                | 是       |
        | C:\x              | 是       |
        | \\server\share    | 是       |
        | x\y               | 否       |
        | relative/path     | 否       |

  Rule: 後置（回應）- Windows 路徑比對不分大小寫、不分 `\` 與 `/`、忽略結尾分隔符；磁碟機根目錄保留結尾 `/`

    Scenario Outline: 正規化 Windows 路徑
      When 正規化路徑 "<path>"
      Then 結果應為 "<normalized>"

      Examples:
        | path                   | normalized        |
        | C:\Users\Me\Work\      | c:/users/me/work  |
        | C:\                    | c:/               |

    Example: 不同寫法的同一個 Windows 路徑視為相同
      When 比較路徑 "C:\Users\me\work" 與 "c:/users/ME/work/"
      Then 結果應為 "相同"

  Rule: 後置（回應）- POSIX 路徑（含 macOS）比對區分大小寫
    # 裁決 Q11：維持（Orca / git 給的路徑寫法一致）；macOS 也區分大小寫，不展開 symlink。

    Example: POSIX 路徑大小寫不同視為不同
      When 比較路徑 "/Home/me" 與 "/home/me"
      Then 結果應為 "不同"

  Rule: 後置（回應）- 「在目錄內」只認該目錄本身或其子路徑，不認名稱前綴相同的兄弟目錄

    Scenario Outline: 判斷路徑是否在目錄內
      When 判斷 "<path>" 是否在 "<dir>" 之內
      Then 結果應為 "<inside>"

      Examples:
        | path                        | dir                      | inside |
        | /home/u/DEV                 | /home/u/DEV              | 是     |
        | /home/u/DEV/x/y             | /home/u/DEV/             | 是     |
        | /home/u/DEV2                | /home/u/DEV              | 否     |
        | C:\Users\me\work\site       | c:\users\me\work         | 是     |
        | D:\x                        | D:\                      | 是     |
        | C:\Users\me\workshop        | C:\Users\me\work         | 否     |

  Rule: 後置（回應）- ccswap 存成小寫的 Windows 綁定仍能套用到原本大小寫的 bot 資料夾

    Example: 小寫的 ccswap 綁定直接綁定 bot 資料夾
      Given 已有以下目錄綁定：
        | provider | path                              | email   |
        | claude   | c:\users\user\.orca\bots\jerry    | a@x.com |
      When 解析 "claude" 帳號：
        | path                              |
        | C:\Users\user\.orca\bots\jerry    |
      Then 解析結果應為：
        | source | email   |
        | direct | a@x.com |

  Rule: 後置（回應）- bot 由路徑判定：位於 `~/.orca/bots/<slug>/…` 之下的路徑屬於該 slug 的 bot

    Scenario Outline: 從路徑取出 bot slug
      Given 使用者家目錄為 "/home/u"
      When 取出路徑 "<path>" 的 bot slug
      Then 結果應為 "<slug>"

      Examples:
        | path                            | slug |
        | /home/u/.orca/bots/pm/projects/x | pm   |
        | /elsewhere/pm                   |      |
