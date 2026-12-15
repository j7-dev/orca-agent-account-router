# Agent Account Router

**English** · [繁體中文](README.zh-TW.md)

![Agent Account Router](assets/cover.png)

An [Orca](https://github.com/stablyai/orca) plugin that lets each **project, folder and Orca bot** use its own **Claude Code** or **Codex** account. Workers that Orca dispatches (orchestration, automations, child worktrees) keep the account of the workspace that sent them.

Accounts are managed by [ccswap](https://github.com/errhythm/ccswap), a third-party multi-account tool. The plugin installs and sets ccswap up for you.

<img src="docs/panel-current.png" alt="Current view: the focused workspace's Claude Code and Codex accounts, with the picker that binds it" width="340"> <img src="docs/panel-manage.png" alt="Manage view: every Orca bot's binding, the launch log and the order of precedence" width="340">

## What it does

- **Bind an account to a folder, project or bot**, separately for each agent. Binding a project covers all of its worktrees. Binding a bot covers everything that bot dispatches.
- **Rewrites the agent launch.** Before Orca starts an agent anywhere (new tab, new workspace, CLI, automation, orchestration), the plugin works out the account and starts the agent through ccswap:

  | Agent | Orca starts | The plugin starts instead |
  | --- | --- | --- |
  | Claude Code | `claude --model opus` | `ccswap run work@example.com -- --model opus` |
  | Codex | `codex --yolo` | `env -u CODEX_HOME ccswap codex run work@example.com -- --yolo` |

  If you have set Orca's agent command to `ccswap run -- …`, the account is filled in. Commands the plugin does not recognise are left as they are. On Windows the plugin removes `CODEX_HOME` from the environment of a Codex launch instead of using `env -u`.
- **Shows where each account comes from**: in the panel (per agent), in the status bar, and in a log of recent launches.
- **Sets the machine up by itself.** If ccswap is missing it is installed (`uv tool install ccswap`, else `pipx install ccswap`, else uv's official installer first). The Claude Code and Codex logins already on the machine are added to ccswap. More accounts can be signed in from the panel, in a throwaway profile, so the machine's default login is not changed.

### Which account is used

1. A folder or project binding: the longest matching path. An Orca worktree also matches its main repository.
2. Otherwise, the binding of the workspace that dispatched it (up to 3 levels up). If this lookup times out, the launch log says so.
3. Otherwise, the default login, unchanged.

Without the Orca CLI only step 2 is lost; folder and project bindings still apply (paths then come from Orca's workspace list).

If a bound account is no longer in ccswap, or needs signing in again, the agent is still started with that account (it will fail to start, rather than silently using another one). The launch log and the panel show a warning.

### Supported agents

| Agent | Per-folder binding | Where bindings are stored |
| --- | --- | --- |
| Claude Code | ✅ | ccswap's own folder mappings (`ccswap map`), so `ccswap run` in a terminal sees them too |
| Codex | ✅ | The plugin's storage (ccswap has no folder mappings for Codex) |
| Antigravity | ❌ accounts are listed only | ccswap can only switch the machine-wide Antigravity login; it has no per-process run. The plugin enables it automatically if ccswap adds one. |

## Install

1. In Orca, open **Settings → Plugins**, find **Agent Account Router** and install it.
2. Approve its access. It runs as a trusted worker because it starts ccswap. It asks for `workspace:read` (to know which workspace an agent starts in) and `storage:own`.
3. Open the **Agent 帳號** panel. The first-run card shows the setup steps; everything runs on its own.

Requirements: Orca 1.4.248 or later on macOS, Linux or Windows, and Claude Code and/or the Codex CLI. Workspaces on SSH hosts are not handled.

## Using it

- The panel has a **Current / Manage** switch at the top; it opens on **Current**.
- **Current**: only the focused workspace, with each agent's (Claude Code / Codex) account and why it was picked. Pickers bind this folder or the whole project, or the bot itself when the workspace is an Orca bot.
- **Manage → Bots / Projects / Other folders**: one picker per row; choose *(unbound)* to remove a binding (removing a path that has no binding also succeeds). *Other folders* takes any absolute path. Agents without per-folder binding (Antigravity) are rejected.
- **Manage → Accounts**: add an account (opens the sign-in page in your browser), or re-login one whose session expired. A Codex re-login must use the same email. Disabling the plugin stops any setup job in progress.
- Bindings apply to agents started **after** the change. Agents that are already running keep their account.
- If you remove the plugin, Claude Code bindings stay in ccswap (so `ccswap run` in a terminal still uses them; `ccswap unmap <path>` removes one). Codex bindings live in the plugin's storage and go with it.

### Remote workspaces (SSH hosts, paired Orca servers)

The plugin reads the bots, ccswap mappings and DeepSeek rules of the machine it runs on. A workspace
on another host is routed by the plugin installed **on that host**, so install and approve it there
too. When the focused workspace is remote, the panel says so (instead of showing it as unbound),
the status bar reads "帳號：由遠端決定", and launches there are left untouched.

## Privacy and what runs on your machine

- No telemetry. The plugin sends nothing anywhere itself.
- It runs local commands: `ccswap`, `claude auth …`, `codex login`, and the Orca CLI (`orca worktree show`, to learn which workspace dispatched which). Without the Orca CLI, inheriting from the dispatching workspace is unavailable.
- The first-run install downloads ccswap from PyPI and, if needed, uv from astral.sh.
- Signing in opens the provider's own sign-in page (claude.ai or auth.openai.com) in your browser.

## Optional: a `claude` router script

Launches also carry `CLAUDE_ROUTER_ACCOUNT` and `CLAUDE_ROUTER_VIA`. A wrapper script installed as `claude` can honour these. If one reads DeepSeek rules from `~/.config/claude-router/deepseek-{paths,bots}`, the panel shows them too. Without a router script the DeepSeek rules do not apply: launches follow the bindings. Neither is needed.

## Develop

```sh
orca plugin test . --json
orca plugin check . --json
orca plugin validate . --json
npx -p typescript@5 tsc -p . --noEmit
```

Tests never install or change ccswap.

## License

MIT. Not affiliated with Anthropic, OpenAI, Google or the ccswap authors.
