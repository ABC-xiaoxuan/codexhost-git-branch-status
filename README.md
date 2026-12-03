# Git Branch Status (`git-branch-status`)

CodexHost unified Host extension (`manifestVersion: 2`, `web` + `backend`, zero runtime dependencies) that displays live, read-only Git branch, sync status, operation badges, and changed files below the CH Web composer.

[中文说明](#中文说明)

## Features

- **Live read-only Git pill** in the CH Web composer dock:
  - Current branch name (or detached `HEAD · <sha>`) with middle/tail-preserving truncation for long branch names
  - `WT` badge for linked Git worktrees (highlighted when auto-following an active feature worktree) and `+N WT` count badge when the repo has linked worktrees
  - In-progress operation badge (`REBASING`, `MERGING`, `CHERRY-PICK`, `REVERTING`, `BISECT`, `APPLYING`)
  - Compact upstream tracking counts (`↑N ↓M`) and optional **Compact pill mode** when multiple dock extensions are enabled
  - Changed file indicator (`● N`, highlighted as `! N` on merge conflicts)
- **Accessible detail popover, inline diff preview & linked worktree switcher**:
  - Branch, `HEAD` commit + last commit subject & relative time, `Stash N` badge, repository root (plus relative subdirectory when inside a nested path), upstream tracking ref, and safe HTTPS quick-open links for GitHub/GitLab/Gitee/Bitbucket remotes
  - **Interactive 4-way stats filter** (click Staged / Unstaged / Untracked / Conflicted to filter the changed files list)
  - **Linked worktrees switcher**: automatically discovers sibling linked worktrees via pure `fs/promises` (0 extra `git` spawns) with relative activity timestamps, auto-follows a newly active feature worktree created by an Agent while keeping one-click switching between `Main` and any worktree (plus `Auto` reset and per-worktree path copy)
  - **Changed files preview & on-demand read-only Diff**: displays up to 30 files by default with one-click expand (up to 200), copy-all changed paths button, and click-any-file inline unified diff preview (`+N -M`, syntax-colored lines, copy diff, binary detection, capped at 200 lines / 64 KiB)
  - **Collapsible recent commits**: on-demand last 5 commits with short SHA, subject, relative time, and one-click SHA copy
  - One-click copy for branch name, `HEAD` SHA, repository path, file paths, and diffs
  - Scan duration (`ms`), slow-repo/max-buffer hints, dark theme contrast adaptation, and manual refresh
- **Performance-hardened runtime**:
  - Zero-spawn `gitHead` probe every `2s` detects branch switches (`git checkout` / `git switch`), commits, staging, rebase/merge states, and newly created/updated linked worktrees immediately — even on large Windows repositories where full `git status` is backed off
  - Steady-state polls spawn **only 1 `git status` process** (pure-file `HEAD` parsing, `mtime`-cached layout/config/refs, and persistent per-repo sandboxed `GIT_DIR` under `ctx.dataDir/sandboxes`)
  - Adaptive backoff on slow/timed-out repositories (`20s` / `45s`) and idle tabs (`60s`), pauses when tab is hidden
  - Single throttled `MutationObserver` and fingerprint-diffed DOM updates that preserve focus and scroll position
- **Declarative settings (`settingsSchema`)**:
  - `pollIntervalSec`: `5s` / `10s` / `30s` / manual only
  - `showAheadBehindInPill`: toggle compact `↑/↓` counts in the pill
  - `includeUntracked`: disable in large monorepos to skip untracked file scanning
  - `followActiveWorktree`: auto-follow a linked feature worktree when it has newer local Git activity than the main repository
  - `compactPill`: keep the composer pill narrower by hiding extra badges and tightening long branch truncation
- **Bilingual UI**: automatically adapts to English and Simplified Chinese (`en` / `zh-CN`).

## Security Design (`backend/index.mjs`)

`backend/index.mjs` invokes local `git` via `node:child_process` (`execFile`, never `exec`/shell) strictly in read-only mode with defense-in-depth against untrusted repositories:

1. **No shell, no network, no locks**: uses `execFile("git", ["--no-pager", "--no-optional-locks", "-c", "core.fsmonitor=false", ...])` with stripped inherited `GIT_*` env vars, `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`, `GIT_ALLOW_PROTOCOL=""`, `5s` timeout, `2 MiB` output cap, and concurrency limit (`4`).
2. **Sandboxed `GIT_DIR` for `git status` & `git diff`**: builds a minimal allowlisted `config` (only safe boolean/enum `core.*` & `extensions.objectformat` settings) inside a persistent sandbox directory, passing `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null` (`NUL` on Windows), `GIT_ATTR_NOSYSTEM=1`, `--ignore-submodules=dirty`, and `--no-ext-diff --no-textconv -c diff.external=`. Repository `filter.*` (including driver names containing `=`), `diff.external`, `diff.*.textconv`, `include.path`, `includeIf`, `.git/info/attributes`, `core.fsmonitor`, hooks, and submodule filters can never execute.
3. **Pure filesystem checks where possible**: active operations (`rebase`, `merge`, `cherry-pick`, `revert`, `bisect`, `am`), stash counts, linked worktree discovery, and standard `HEAD` files are read via `fs/promises` without spawning Git.

## Compatibility

- Automatically uses official `WebExtensionApi` `api.session` and the `"composer-dock"` mount region on CodexHost versions that expose them.
- Automatically falls back to `[data-conversation-session]` + same-origin `POST api/session/list` and `[data-composer-dock]` on CodexHost `v0.27.x` / `v0.28.x` builds.

## Installation

1. Install from the **CodexHost Extension Marketplace**, or download `codexhost-git-branch-status-v0.4.0.zip` from [GitHub Releases](https://github.com/ABC-xiaoxuan/codexhost-git-branch-status/releases).
2. In CodexHost Web → **Plugins** (or Desktop → **Settings → Plugins**), import the `.zip` and enable **Git Branch Status**.

## Development

```sh
npm install
npm test
npm run build
```

---

## 中文说明

**Git 分支状态（`git-branch-status`）** 是面向 CodexHost CH Web 的 `manifestVersion: 2` 统一扩展（`web` + `backend`，零运行时依赖），在输入框下方实时展示当前本地会话的只读 Git 状态。

### 核心功能

- **输入框下方轻量胶囊**：显示当前分支（长分支自动中间省略以保留尾部关键名，或分离头 `HEAD · <sha>`）、linked worktree 标识（`WT` / 自动跟随高亮 / `+N WT` 关联数量）、进行中的 Git 操作状态（`REBASING` / `MERGING` / `CHERRY-PICK` / `REVERTING` / `BISECT` / `APPLYING`）、上游领先/落后计数（`↑N ↓M`）及变更文件数（冲突时红色高亮 `! N`），支持多插件共存的「紧凑胶囊模式」。
- **详情浮层、交互筛选、只读 Diff 预览与近期提交**：查看分支、提交 SHA 与最近提交摘要/相对时间、`Stash N` 徽标、仓库根目录、相对子目录、上游跟踪分支与远端仓库/分支安全直达链接；点击四项统计（已暂存 / 未暂存 / 未跟踪 / 冲突）可直接筛选变更文件；支持一键复制全部变更路径、展开超过 30 条文件（最高 200 条）、点击任意变更文件按需展开只读 Diff 预览（红绿高亮 + 行数统计），以及按需折叠查看最近 5 条提交记录；关联 Worktree 列表附带相对活跃时间与一键切换/恢复自动/复制路径。
- **性能与实时响应**：每 `2s` 通过零子进程 `gitHead` 快速探测 `.git/HEAD` / 关联 worktree / stash / 操作状态 / 索引变化（即使在大型 Windows 仓库的 `git status` 降频期间也能在 2 秒内实时切换分支）；稳态完整轮询仅启动 **1 次 `git status`**，Diff 预览与最近提交完全按需触发，支持大仓库自适应退避、闲置降频与后台标签暂停。
- **插件设置项**：支持在插件详情页直接配置自动刷新间隔、胶囊是否显示 `↑/↓`、是否扫描未跟踪文件、是否自动跟随活跃的关联 Worktree，以及是否启用紧凑胶囊模式。
- **只读沙箱安全**：后台仅通过 `execFile("git", ...)`（无 shell）在白名单隔离 `GIT_DIR` 中只读查询，彻底阻断恶意仓库的 `filter.*`、`diff.external`、`textconv`、`includeIf`、`.git/info/attributes`、`core.fsmonitor` 与子模块 filter 执行，绝不触发网络请求。

### 安装方式

1. 在 CodexHost 插件市场搜索安装，或前往 [GitHub Releases](https://github.com/ABC-xiaoxuan/codexhost-git-branch-status/releases) 下载 `codexhost-git-branch-status-v0.4.0.zip`。
2. 在 CH Web「插件」页面导入 `.zip` 并启用 **Git 分支状态**。
