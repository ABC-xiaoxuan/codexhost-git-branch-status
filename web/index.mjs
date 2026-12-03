const DEFAULT_SETTINGS = {
  pollIntervalSec: "10",
  showAheadBehindInPill: true,
  includeUntracked: true,
  followActiveWorktree: true,
  compactPill: false,
};
const VALID_POLL_OPTIONS = new Set(["5", "10", "30", "0"]);
const DOM_OBSERVER_THROTTLE_MS = 80;
const HEAD_PROBE_MS = 2_000;
const HEAD_PROBE_IDLE_MS = 15_000;
const IDLE_THRESHOLD_MS = 5 * 60_000;
const IDLE_POLL_MIN_MS = 60_000;
const MEDIUM_SCAN_MS = 1_500;
const MEDIUM_BACKOFF_MIN_MS = 20_000;
const SLOW_SCAN_MS = 3_000;
const SLOW_BACKOFF_MIN_MS = 45_000;
const SLOW_WARNING_MS = 2_500;
const FOCUS_REFRESH_COOLDOWN_MS = 500;
const DEFAULT_VISIBLE_FILES = 30;
const RECENT_COMMITS_LIMIT = 5;
const SVG_NS = "http://www.w3.org/2000/svg";

const COPY = {
  en: {
    lang: "en",
    details: "Git status",
    unavailable: "Git unavailable",
    branch: "Branch",
    commit: "HEAD",
    root: "Repository",
    subdir: "Subdir",
    upstream: "Upstream",
    sync: "Sync",
    unknown: "Unknown",
    staged: "Staged",
    unstaged: "Unstaged",
    untracked: "Untracked",
    untrackedSkipped: "Skipped (setting disabled)",
    conflicted: "Conflicted",
    changedFilesHeading: (n) => `Changed files (${n})`,
    changedFilesFilteredHeading: (label, shown, total) => `${label} (${shown}/${total})`,
    clearFilter: "All",
    filterTip: "Click to filter changed files",
    copyAllPaths: "Copy all changed file paths",
    showAllFiles: (n) => `Show ${n} more`,
    moreFiles: (n) => `+${n} more changed file${n === 1 ? "" : "s"}`,
    diffLoading: "Loading diff…",
    diffEmpty: "No textual diff to preview.",
    diffBinary: "Binary file — diff preview unavailable.",
    diffFailed: "Unable to load diff preview.",
    diffTruncated: "Preview truncated (capped at 200 lines / 64 KiB).",
    diffToggleTip: "Click to toggle read-only diff preview",
    copyDiff: "Copy diff",
    recentCommits: "Recent commits",
    commitsLoading: "Loading commits…",
    commitsEmpty: "No commits yet.",
    commitsFailed: "Unable to load commit history.",
    openRemoteRepo: "Open repository in browser",
    openRemoteBranch: "Open branch in browser",
    stashBadge: (n) => `Stash ${n}`,
    justNow: "now",
    minutesAgo: (m) => `${m}m`,
    hoursAgo: (h) => `${h}h`,
    daysAgo: (d) => `${d}d`,
    unborn: "No commits yet",
    clean: "Working tree clean",
    changed: (n) => `${n} changed file${n === 1 ? "" : "s"}`,
    localRefs: "Sync counts reflect local tracking refs (no network fetch).",
    slowHint:
      "Large repository detected — auto-refresh slowed down. Tip: disable 'Scan untracked files' in Plugin Details for faster updates.",
    timeout: "Git status scan timed out (>5s). Consider disabling 'Scan untracked files' in Plugin Details.",
    outputTooLarge:
      "Git status output exceeded the 2 MiB safety limit. Disable 'Scan untracked files' in Plugin Details or refine .gitignore.",
    checkedAt: (time, ms) => (typeof ms === "number" ? `Updated ${time} · ${ms}ms` : `Updated ${time}`),
    remote: "Git status is not read directly for remote sessions.",
    failed: "Unable to read Git status for this directory.",
    refresh: "Refresh",
    copy: "Copy",
    copied: "Copied",
    worktree: "Worktree",
    mainWorktree: "Main",
    autoFollowed: "Auto-followed",
    resetAuto: "Auto",
    locked: "Locked",
    tempWorktree: "Temp",
    worktreesHeading: (n) => `Worktrees (${n})`,
    linkedWorktreesTip: (n, names) =>
      names.length > 0 ? `${n} linked worktree${n === 1 ? "" : "s"}: ${names.join(", ")}` : `${n} linked worktrees`,
    ops: {
      rebase: "REBASING",
      merge: "MERGING",
      "cherry-pick": "CHERRY-PICK",
      revert: "REVERTING",
      bisect: "BISECT",
      am: "APPLYING",
    },
  },
  zh: {
    lang: "zh",
    details: "Git 状态",
    unavailable: "Git 不可用",
    branch: "分支",
    commit: "提交",
    root: "仓库目录",
    subdir: "子目录",
    upstream: "上游分支",
    sync: "同步状态",
    unknown: "未知",
    staged: "已暂存",
    unstaged: "未暂存",
    untracked: "未跟踪",
    untrackedSkipped: "已按设置跳过未跟踪扫描",
    conflicted: "冲突",
    changedFilesHeading: (n) => `变更文件（${n}）`,
    changedFilesFilteredHeading: (label, shown, total) => `${label}（${shown}/${total}）`,
    clearFilter: "全部",
    filterTip: "点击按此状态筛选变更文件",
    copyAllPaths: "复制全部变更文件路径",
    showAllFiles: (n) => `展开其余 ${n} 个文件`,
    moreFiles: (n) => `其余 ${n} 个变更文件已折叠`,
    diffLoading: "正在加载 Diff…",
    diffEmpty: "无文本差异可预览。",
    diffBinary: "二进制文件，不支持文本 Diff 预览。",
    diffFailed: "无法加载 Diff 预览。",
    diffTruncated: "预览已截断（上限 200 行 / 64 KiB）。",
    diffToggleTip: "点击展开或收起只读 Diff 预览",
    copyDiff: "复制 Diff",
    recentCommits: "最近提交",
    commitsLoading: "正在加载提交记录…",
    commitsEmpty: "尚无提交记录。",
    commitsFailed: "无法加载提交记录。",
    openRemoteRepo: "在浏览器打开远端仓库",
    openRemoteBranch: "在浏览器打开远端分支",
    stashBadge: (n) => `Stash ${n}`,
    justNow: "刚刚",
    minutesAgo: (m) => `${m}m`,
    hoursAgo: (h) => `${h}h`,
    daysAgo: (d) => `${d}d`,
    unborn: "尚无提交",
    clean: "工作区干净",
    changed: (n) => `${n} 个改动文件`,
    localRefs: "领先/落后计数仅基于本地跟踪引用，不触发网络请求。",
    slowHint: "当前仓库扫描较慢，已自动降低刷新频率；可在插件详情关闭「扫描未跟踪文件」提速。",
    timeout: "Git 状态扫描超时（>5s），建议在插件详情关闭「扫描未跟踪文件」。",
    outputTooLarge: "Git 状态输出超过 2 MiB 安全上限，建议在插件详情关闭「扫描未跟踪文件」或完善 .gitignore。",
    checkedAt: (time, ms) => (typeof ms === "number" ? `更新时间 ${time} · ${ms}ms` : `更新时间 ${time}`),
    remote: "远程会话暂不直接读取本机 Git 状态。",
    failed: "无法读取当前目录的 Git 状态。",
    refresh: "刷新",
    copy: "复制",
    copied: "已复制",
    worktree: "Worktree",
    mainWorktree: "主工作区",
    autoFollowed: "自动跟随",
    resetAuto: "恢复自动",
    locked: "已锁定",
    tempWorktree: "临时",
    worktreesHeading: (n) => `关联 Worktree（${n}）`,
    linkedWorktreesTip: (n, names) =>
      names.length > 0 ? `${n} 个关联 Worktree：${names.join("、")}` : `${n} 个关联 Worktree`,
    ops: {
      rebase: "REBASING",
      merge: "MERGING",
      "cherry-pick": "CHERRY-PICK",
      revert: "REVERTING",
      bisect: "BISECT",
      am: "APPLYING",
    },
  },
};

function getCopy() {
  const lang = (document.documentElement.lang || navigator.language || "en").toLowerCase();
  return lang.startsWith("zh") ? COPY.zh : COPY.en;
}

function normalizeSettings(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const pollRaw =
    typeof obj.pollIntervalSec === "string"
      ? obj.pollIntervalSec
      : DEFAULT_SETTINGS.pollIntervalSec;
  return {
    pollIntervalSec: VALID_POLL_OPTIONS.has(pollRaw) ? pollRaw : DEFAULT_SETTINGS.pollIntervalSec,
    showAheadBehindInPill:
      typeof obj.showAheadBehindInPill === "boolean"
        ? obj.showAheadBehindInPill
        : DEFAULT_SETTINGS.showAheadBehindInPill,
    includeUntracked:
      typeof obj.includeUntracked === "boolean"
        ? obj.includeUntracked
        : DEFAULT_SETTINGS.includeUntracked,
    followActiveWorktree:
      typeof obj.followActiveWorktree === "boolean"
        ? obj.followActiveWorktree
        : DEFAULT_SETTINGS.followActiveWorktree,
    compactPill:
      typeof obj.compactPill === "boolean" ? obj.compactPill : DEFAULT_SETTINGS.compactPill,
  };
}

function formatRelativeCompact(timestampMs, copy) {
  if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs) || timestampMs <= 0) {
    return "";
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1_000));
  if (diffSec < 60) return copy.justNow;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return copy.minutesAgo(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return copy.hoursAgo(hours);
  const days = Math.floor(hours / 24);
  return copy.daysAgo(days);
}

/**
 * Middle-truncate very long branch names while keeping both prefix hint and distinctive tail
 * (e.g. `feature/codexhost-2026-worktree-switcher` -> `feature/…worktree-switcher`).
 */
function formatBranchPillLabel(branch, compact) {
  if (typeof branch !== "string" || !branch) return branch;
  const maxLen = compact ? 18 : 28;
  if (branch.length <= maxLen) return branch;
  const slash = branch.indexOf("/");
  if (slash > 0 && slash <= 8) {
    const prefix = branch.slice(0, slash + 1);
    const tailLen = Math.max(6, maxLen - prefix.length - 1);
    return `${prefix}…${branch.slice(-tailLen)}`;
  }
  const headLen = compact ? 4 : 6;
  const tailLen = Math.max(6, maxLen - headLen - 1);
  return `${branch.slice(0, headLen)}…${branch.slice(-tailLen)}`;
}

function matchesFileFilter(file, filter) {
  if (!filter) return true;
  if (filter === "staged") return file.kind === "staged" || file.kind === "both";
  if (filter === "unstaged") return file.kind === "unstaged" || file.kind === "both";
  if (filter === "untracked") return file.kind === "untracked";
  if (filter === "conflicted") return file.kind === "conflicted";
  return true;
}

function createExternalLinkIcon() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const p1 = document.createElementNS(SVG_NS, "path");
  p1.setAttribute("d", "M9.5 3h3.5v3.5M13 3 7.5 8.5");
  const p2 = document.createElementNS(SVG_NS, "path");
  p2.setAttribute("d", "M6.5 4.25H4A1.25 1.25 0 0 0 2.75 5.5v6.5A1.25 1.25 0 0 0 4 13.25h6.5a1.25 1.25 0 0 0 1.25-1.25V9.5");
  svg.append(p1, p2);
  return svg;
}

function createChevronIcon(expanded) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", expanded ? "M4 6l4 4 4-4" : "M6 4l4 4-4 4");
  svg.append(path);
  return svg;
}

function createBranchIcon() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.35");
  svg.setAttribute("aria-hidden", "true");

  for (const [cx, cy, r] of [
    ["4", "3", "1.5"],
    ["4", "13", "1.5"],
    ["12", "3", "1.5"],
  ]) {
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", cx);
    circle.setAttribute("cy", cy);
    circle.setAttribute("r", r);
    svg.append(circle);
  }
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M4 4.5v7M12 4.5v1A4 4 0 0 1 8 9H4");
  svg.append(path);
  return svg;
}

function createRefreshIcon() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M13.5 8a5.5 5.5 0 1 1-1.4-3.65M13.5 2.5v2.75h-2.75");
  svg.append(path);
  return svg;
}

function createCopyIcon(copied) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (copied) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M3.2 8.4 6.5 11.7 12.8 4.8");
    svg.append(path);
  } else {
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", "5.25");
    rect.setAttribute("y", "5.25");
    rect.setAttribute("width", "7.5");
    rect.setAttribute("height", "7.5");
    rect.setAttribute("rx", "1.4");
    const back = document.createElementNS(SVG_NS, "path");
    back.setAttribute(
      "d",
      "M10.75 5.25V3.9A1.15 1.15 0 0 0 9.6 2.75H3.9A1.15 1.15 0 0 0 2.75 3.9v5.7a1.15 1.15 0 0 0 1.15 1.15h1.35",
    );
    svg.append(rect, back);
  }
  return svg;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for non-HTTPS LAN / embedded webviews.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = typeof document.execCommand === "function" && document.execCommand("copy");
    area.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

function shouldDisplayStatus(status) {
  if (!status || typeof status !== "object") return false;
  if (status.state === "not-repository") return false;
  if (status.state === "unavailable" && status.reason === "no-directory") return false;
  return status.state === "ready" || status.state === "unavailable";
}

function formatSyncCompact(ready) {
  if (!ready || !ready.upstream) return "";
  if (ready.ahead === null || ready.behind === null) return "";
  const parts = [];
  if (ready.ahead > 0) parts.push(`↑${ready.ahead}`);
  if (ready.behind > 0) parts.push(`↓${ready.behind}`);
  return parts.join(" ");
}

function computePillFingerprint(status, settings, copy) {
  const ready = status.state === "ready" ? status : null;
  const rawLabel =
    ready?.branch ?? (ready ? `HEAD · ${(ready.head ?? "").slice(0, 7) || "—"}` : copy.unavailable);
  const displayLabel = ready?.branch ? formatBranchPillLabel(ready.branch, settings.compactPill) : rawLabel;
  const syncText =
    ready && settings.showAheadBehindInPill && !settings.compactPill ? formatSyncCompact(ready) : "";
  const opText = ready?.operation ? (copy.ops[ready.operation] ?? ready.operation.toUpperCase()) : "";
  return JSON.stringify([
    copy.lang,
    status.state,
    status.reason ?? "",
    rawLabel,
    displayLabel,
    Boolean(settings.compactPill),
    Boolean(ready?.isWorktree),
    Boolean(ready?.autoFollowedWorktree),
    settings.compactPill ? 0 : (ready?.namedLinkedWorktreeCount ?? 0),
    opText,
    syncText,
    ready?.changedFiles ?? 0,
    ready?.conflicted ?? 0,
  ]);
}

function computePopoverFingerprint(status, copy, uiState) {
  const ready = status.state === "ready" ? status : null;
  return JSON.stringify([
    copy.lang,
    status.state,
    status.reason ?? "",
    ready?.root ?? "",
    ready?.relativeCwd ?? "",
    ready?.branch ?? "",
    ready?.head ?? "",
    ready?.headSubject ?? "",
    ready?.headCommitTime ?? null,
    ready?.upstream ?? "",
    ready?.ahead ?? null,
    ready?.behind ?? null,
    ready?.remoteRepoUrl ?? "",
    ready?.remoteBranchUrl ?? "",
    ready?.stashCount ?? 0,
    Boolean(ready?.isWorktree),
    Boolean(ready?.autoFollowedWorktree),
    Boolean(ready?.pinnedWorktree),
    uiState.pinnedWorktreeTarget ?? "",
    uiState.activeFileFilter ?? "",
    Boolean(uiState.filesExpanded),
    uiState.expandedDiffPath ?? "",
    uiState.diffState?.key ?? "",
    uiState.diffState?.rev ?? 0,
    Boolean(uiState.diffState?.loading),
    uiState.diffState?.result?.state ?? "",
    uiState.diffState?.result?.lines?.length ?? -1,
    Boolean(uiState.commitsOpen),
    uiState.commitsState?.key ?? "",
    uiState.commitsState?.rev ?? 0,
    Boolean(uiState.commitsState?.loading),
    uiState.commitsState?.result?.state ?? "",
    uiState.commitsState?.result?.commits?.length ?? -1,
    ready?.operation ?? "",
    ready?.includeUntracked !== false,
    (ready?.durationMs ?? 0) >= SLOW_WARNING_MS,
    ready?.changedFiles ?? 0,
    ready?.staged ?? 0,
    ready?.unstaged ?? 0,
    ready?.untracked ?? 0,
    ready?.conflicted ?? 0,
    ready?.filesTruncated ?? 0,
    Array.isArray(ready?.files) ? ready.files : [],
    Array.isArray(ready?.worktrees) ? ready.worktrees : [],
  ]);
}

function positionPopover(anchor, panel) {
  const gap = 8;
  const margin = 12;
  const anchorRect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  let left = anchorRect.left + anchorRect.width / 2 - panelRect.width / 2;
  left = Math.max(margin, Math.min(left, viewportWidth - panelRect.width - margin));

  let top = anchorRect.top - panelRect.height - gap;
  if (top < margin) {
    top = Math.min(anchorRect.bottom + gap, viewportHeight - panelRect.height - margin);
  }
  top = Math.max(margin, top);

  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.style.visibility = "visible";
}

function findMainConversationElement() {
  const region = document.querySelector('[data-cx-region="conversation"]');
  const scope =
    region ?? (document.querySelector('[data-cx-region="app"]') === null ? document : null);
  if (!scope) return null;
  const candidates = scope.querySelectorAll("[data-conversation-session]");
  for (const el of candidates) {
    // Skip embedded/nested conversation cards rendered inside a parent conversation.
    if (el.parentElement?.closest("[data-conversation-session]")) continue;
    return el;
  }
  return null;
}

function mountToComposerDock(api) {
  const byRegion = api.dom.mount("composer-dock", "prepend");
  if (byRegion) return byRegion;
  // Compatibility fallback for CodexHost builds before `data-cx-region="composer-dock"`.
  const region = document.querySelector('[data-cx-region="conversation"]');
  const scope =
    region ?? (document.querySelector('[data-cx-region="app"]') === null ? document : null);
  if (!scope) return undefined;
  const docks = scope.querySelectorAll("[data-composer-dock]");
  let dockEl = null;
  for (const candidate of docks) {
    const owner = candidate.closest("[data-conversation-session]");
    if (owner && owner.parentElement?.closest("[data-conversation-session]")) continue;
    dockEl = candidate;
    break;
  }
  dockEl ??= docks[0] ?? null;
  if (!dockEl) return undefined;
  return api.dom.mount(dockEl, "prepend");
}

function readDomConversationSessionId() {
  const host = findMainConversationElement();
  const raw = host?.getAttribute("data-conversation-session");
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

function resolveSummaryCwd(items, target) {
  if (!target || typeof target !== "object") return null;
  if (typeof target.cwd === "string" && target.cwd.length > 0) return target.cwd;
  const byId = new Map();
  for (const item of items) {
    if (item && typeof item.sessionId === "string") byId.set(item.sessionId, item);
  }
  const visited = new Set([target.sessionId]);
  let parentId = target.parentSessionId ?? target.parentId;
  while (typeof parentId === "string" && parentId.length > 0 && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    if (typeof parent.cwd === "string" && parent.cwd.length > 0) return parent.cwd;
    parentId = parent.parentSessionId ?? parent.parentId;
  }
  return null;
}

async function fetchSessionSummaryCompat(sessionId, signal) {
  if (typeof fetch !== "function") return null;
  const url = new URL("api/session/list", document.baseURI || window.location.href).href;
  const invokeList = async (request) => {
    const response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: `git-ext-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        method: "session/list",
        payload: { args: { request } },
      }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) return null;
    const envelope = await response.json();
    if (!envelope?.result?.ok || !Array.isArray(envelope.result.value?.items)) return null;
    return envelope.result.value.items;
  };
  try {
    let items = await invokeList({ sessionId });
    if (!items) items = await invokeList({});
    if (!items) return null;
    const target =
      items.find((item) => item && item.sessionId === sessionId) ??
      (items.length === 1 ? items[0] : null);
    if (!target) return null;
    return {
      ...target,
      cwd: resolveSummaryCwd(items, target),
    };
  } catch {
    return null;
  }
}

/**
 * Compatibility active-session bridge for CodexHost builds without `api.session`.
 * Shares the extension's single throttled MutationObserver rather than creating a second subtree observer.
 */
function createCompatSessionSource(signal) {
  const listeners = new Set();
  const cache = new Map();
  let current = null;
  let lastSessionId = null;
  let lookupToken = 0;
  let inFlightSessionId = null;
  let stopped = false;

  const emit = (next) => {
    const same =
      current?.id === next?.id &&
      current?.cwd === next?.cwd &&
      current?.isRemote === next?.isRemote &&
      current?.running === next?.running;
    if (same) return;
    current = next;
    for (const listener of [...listeners]) {
      try {
        listener(next ? { ...next } : null);
      } catch {
        // Ignore listener errors in compat bridge.
      }
    }
  };

  const resolveForId = async (sessionId, forceLookup = false) => {
    if (stopped || signal.aborted) return;
    if (!sessionId) {
      inFlightSessionId = null;
      emit(null);
      return;
    }
    if (sessionId.startsWith("web-remote:") || sessionId.startsWith("remote-control:")) {
      inFlightSessionId = null;
      emit({
        id: sessionId,
        title: sessionId,
        cwd: null,
        workspaceId: null,
        isBlank: false,
        isRemote: true,
        running: false,
      });
      return;
    }
    const cached = cache.get(sessionId);
    if (!forceLookup && cached && cached.cwd) {
      emit(cached);
      return;
    }
    if (inFlightSessionId === sessionId) return;
    inFlightSessionId = sessionId;
    const token = ++lookupToken;
    try {
      const summary = await fetchSessionSummaryCompat(sessionId, signal);
      if (stopped || signal.aborted || token !== lookupToken || sessionId !== lastSessionId) return;
      if (!summary) {
        emit(null);
        return;
      }
      const isRemote = summary?.projections?.values?.remoteHost != null;
      const cwd = typeof summary.cwd === "string" && summary.cwd.length > 0 ? summary.cwd : null;
      const resolved = {
        id: sessionId,
        title: sessionId,
        cwd,
        workspaceId: null,
        isBlank: Boolean(summary.blank),
        isRemote,
        running: Boolean(summary.running),
      };
      cache.set(sessionId, resolved);
      if (cache.size > 64) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      emit(resolved);
    } finally {
      if (inFlightSessionId === sessionId) inFlightSessionId = null;
    }
  };

  const syncFromDom = (forceLookup = false) => {
    if (stopped || signal.aborted) return;
    const nextId = readDomConversationSessionId();
    const idChanged = nextId !== lastSessionId;
    lastSessionId = nextId;
    if (idChanged) {
      lookupToken++;
      inFlightSessionId = null;
      if (!nextId) {
        emit(null);
        return;
      }
      const cached = cache.get(nextId);
      if (cached && cached.cwd) {
        emit(cached);
      } else {
        // Clear previous session immediately so a slow or failed lookup never leaves a stale branch pill behind.
        emit(null);
        void resolveForId(nextId, true);
      }
    } else if (nextId && forceLookup && inFlightSessionId !== nextId) {
      void resolveForId(nextId, true);
    } else if (nextId && current?.id !== nextId && inFlightSessionId !== nextId) {
      void resolveForId(nextId, false);
    }
  };

  syncFromDom(true);

  const dispose = () => {
    stopped = true;
    lookupToken++;
    inFlightSessionId = null;
    listeners.clear();
  };

  return {
    getActive: () => (current ? { ...current } : null),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    checkDom: () => syncFromDom(false),
    resync: () => syncFromDom(true),
    dispose,
  };
}

export function activate(api) {
  const hasNativeSession = Boolean(api.session && typeof api.session.getActive === "function");
  const compatSession = hasNativeSession ? null : createCompatSessionSource(api.signal);
  const sessionSource = hasNativeSession ? api.session : compatSession;

  let disposed = false;
  let settings = { ...DEFAULT_SETTINGS };
  let currentSession = sessionSource.getActive();
  let statusState = null; // { sessionId, cwd, value }
  let busy = false;
  let popoverOpen = false;
  let requestToken = 0;
  let activeMount = null;
  let anchorEl = null;
  let pillButtonEl = null;
  let popoverEl = null;
  let popoverCheckedEl = null;
  let popoverRefreshBtnEl = null;
  let lastPillKey = null;
  let lastPopoverKey = null;
  let lastHeadFingerprint = null;
  let pinnedWorktreeTarget = null; // null = auto, "__main__" = session repo, or worktree root path
  let activeFileFilter = null; // null | "staged" | "unstaged" | "untracked" | "conflicted"
  let filesExpanded = false;
  let expandedDiffPath = null;
  let diffState = null; // { key, loading, result }
  let diffRequestToken = 0;
  let commitsOpen = false;
  let commitsState = null; // { key, loading, result }
  let commitsRequestToken = 0;
  let pollTimer = null;
  let headProbeTimer = null;
  let headProbeInFlight = false;
  let domThrottleTimer = null;
  let lastInteractionAt = Date.now();
  let lastInteractionSampleAt = lastInteractionAt;
  let lastForegroundRefreshAt = 0;
  let lastDurationMs = 0;
  let consecutiveTimeouts = 0;
  const copyTimers = new Set();

  const clearCopyTimers = () => {
    for (const id of copyTimers) window.clearTimeout(id);
    copyTimers.clear();
  };

  const clearPollTimer = () => {
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const clearHeadProbeTimer = () => {
    if (headProbeTimer !== null) {
      window.clearTimeout(headProbeTimer);
      headProbeTimer = null;
    }
  };

  const computeEffectivePollMs = () => {
    const sec = Number(settings.pollIntervalSec);
    if (!Number.isFinite(sec) || sec <= 0) return 0;
    let ms = sec * 1_000;
    if (consecutiveTimeouts > 0 || lastDurationMs >= SLOW_SCAN_MS) {
      ms = Math.max(ms, SLOW_BACKOFF_MIN_MS);
    } else if (lastDurationMs >= MEDIUM_SCAN_MS) {
      ms = Math.max(ms, MEDIUM_BACKOFF_MIN_MS);
    }
    if (Date.now() - lastInteractionAt >= IDLE_THRESHOLD_MS) {
      ms = Math.max(ms, IDLE_POLL_MIN_MS);
    }
    return ms;
  };

  const computeHeadProbeMs = () => {
    const sec = Number(settings.pollIntervalSec);
    if (!Number.isFinite(sec) || sec <= 0) return 0;
    if (Date.now() - lastInteractionAt >= IDLE_THRESHOLD_MS) {
      return HEAD_PROBE_IDLE_MS;
    }
    return Math.min(HEAD_PROBE_MS, sec * 1_000);
  };

  const scheduleNextPoll = () => {
    clearPollTimer();
    if (disposed || api.signal.aborted) return;
    if (document.visibilityState === "hidden") return;
    const ms = computeEffectivePollMs();
    if (ms <= 0) return;
    pollTimer = window.setTimeout(() => {
      pollTimer = null;
      if (disposed || api.signal.aborted) return;
      compatSession?.resync();
      void fetchStatus();
    }, ms);
  };

  const scheduleNextHeadProbe = () => {
    clearHeadProbeTimer();
    if (disposed || api.signal.aborted) return;
    if (document.visibilityState === "hidden") return;
    if (!currentSession || currentSession.isRemote || !currentSession.cwd) return;
    const ms = computeHeadProbeMs();
    if (ms <= 0) return;
    headProbeTimer = window.setTimeout(() => {
      headProbeTimer = null;
      void probeHead();
    }, ms);
  };

  const resetPopoverUiState = (clearFilter = true) => {
    if (clearFilter) activeFileFilter = null;
    filesExpanded = false;
    expandedDiffPath = null;
    diffState = null;
    diffRequestToken++;
    commitsOpen = false;
    commitsState = null;
    commitsRequestToken++;
  };

  const closePopover = (restoreFocus = false) => {
    const wasOpen = popoverOpen;
    popoverOpen = false;
    lastPopoverKey = null;
    popoverCheckedEl = null;
    popoverRefreshBtnEl = null;
    resetPopoverUiState(true);
    clearCopyTimers();
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
    if (pillButtonEl) {
      pillButtonEl.setAttribute("aria-expanded", "false");
      if (restoreFocus && wasOpen && pillButtonEl.isConnected) {
        pillButtonEl.focus();
      }
    }
  };

  const unmountPill = () => {
    closePopover(false);
    lastPillKey = null;
    pillButtonEl = null;
    anchorEl = null;
    if (activeMount) {
      activeMount.dispose();
      activeMount = null;
    }
  };

  const createCopyButton = (valueToCopy, copy, labelOverride = null) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cx-git-ext-copy";
    btn.setAttribute("aria-label", labelOverride ?? `${copy.copy}: ${valueToCopy}`);
    btn.title = labelOverride ?? copy.copy;
    btn.append(createCopyIcon(false));
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      void copyText(valueToCopy).then((ok) => {
        if (!ok || disposed || !btn.isConnected) return;
        btn.dataset.copied = "true";
        btn.title = copy.copied;
        btn.replaceChildren(createCopyIcon(true));
        const timer = window.setTimeout(() => {
          copyTimers.delete(timer);
          if (!btn.isConnected) return;
          delete btn.dataset.copied;
          btn.title = labelOverride ?? copy.copy;
          btn.replaceChildren(createCopyIcon(false));
        }, 1_400);
        copyTimers.add(timer);
      });
    });
    return btn;
  };

  const createExternalLink = (href, label) => {
    const link = document.createElement("a");
    link.className = "cx-git-ext-extlink";
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", label);
    link.title = label;
    link.append(createExternalLinkIcon());
    return link;
  };

  const loadFileDiff = async (file, ready) => {
    const session = currentSession;
    if (!session || session.isRemote || !session.cwd) return;
    const key = `${ready.root}:${ready.head ?? ""}:${file.path}:${file.kind}`;
    const token = ++diffRequestToken;
    diffState = { key, rev: token, loading: true, result: null };
    renderPopover();
    try {
      const result = await api.backend.invoke("gitDiff", {
        cwd: session.cwd,
        path: file.path,
        kind: file.kind,
        followActiveWorktree: settings.followActiveWorktree,
        ...(pinnedWorktreeTarget ? { targetCwd: pinnedWorktreeTarget } : {}),
      });
      if (disposed || api.signal.aborted || token !== diffRequestToken) return;
      diffState = {
        key,
        rev: token,
        loading: false,
        result: result && typeof result === "object" ? result : { state: "unavailable", reason: "git-failed" },
      };
    } catch {
      if (disposed || api.signal.aborted || token !== diffRequestToken) return;
      diffState = { key, rev: token, loading: false, result: { state: "unavailable", reason: "git-failed" } };
    }
    if (popoverOpen) renderPopover();
  };

  const loadRecentCommits = async (ready, force = false) => {
    const session = currentSession;
    if (!session || session.isRemote || !session.cwd) return;
    const key = `${ready.root}:${ready.head ?? ""}`;
    if (
      !force &&
      commitsState &&
      commitsState.key === key &&
      !commitsState.loading &&
      commitsState.result?.state === "ready"
    ) {
      return;
    }
    const token = ++commitsRequestToken;
    commitsState = { key, rev: token, loading: true, result: null };
    renderPopover();
    try {
      const result = await api.backend.invoke("gitLog", {
        cwd: session.cwd,
        limit: RECENT_COMMITS_LIMIT,
        followActiveWorktree: settings.followActiveWorktree,
        ...(pinnedWorktreeTarget ? { targetCwd: pinnedWorktreeTarget } : {}),
      });
      if (disposed || api.signal.aborted || token !== commitsRequestToken) return;
      commitsState = {
        key,
        rev: token,
        loading: false,
        result: result && typeof result === "object" ? result : { state: "unavailable", reason: "git-failed" },
      };
    } catch {
      if (disposed || api.signal.aborted || token !== commitsRequestToken) return;
      commitsState = { key, rev: token, loading: false, result: { state: "unavailable", reason: "git-failed" } };
    }
    if (popoverOpen) renderPopover();
  };

  const refreshOpenDetails = () => {
    if (disposed || api.signal.aborted || !popoverOpen) return;
    const ready = statusState?.value?.state === "ready" ? statusState.value : null;
    if (!ready) return;
    if (expandedDiffPath) {
      const files = Array.isArray(ready.files) ? ready.files : [];
      const matched = files.find((f) => f.path === expandedDiffPath);
      if (matched) {
        void loadFileDiff(matched, ready);
      } else {
        expandedDiffPath = null;
        diffState = null;
        diffRequestToken++;
        renderPopover();
      }
    }
    if (commitsOpen && ready.head !== null) {
      void loadRecentCommits(ready, true);
    }
  };

  const updatePopoverFooterInPlace = (status, copy) => {
    if (popoverCheckedEl) {
      const ready = status.state === "ready" ? status : null;
      popoverCheckedEl.textContent = ready
        ? copy.checkedAt(new Date(ready.checkedAt).toLocaleTimeString(), ready.durationMs)
        : "";
    }
    if (popoverRefreshBtnEl) {
      popoverRefreshBtnEl.disabled = busy;
      popoverRefreshBtnEl.setAttribute("aria-busy", String(busy));
    }
  };

  const renderPopover = () => {
    if (!popoverOpen || !anchorEl || !statusState || !shouldDisplayStatus(statusState.value)) {
      closePopover(false);
      return;
    }
    const copy = getCopy();
    const status = statusState.value;
    const ready = status.state === "ready" ? status : null;

    // Auto-clear filter if the filtered category dropped to 0 on refresh.
    if (ready && activeFileFilter) {
      const countsByFilter = {
        staged: ready.staged,
        unstaged: ready.unstaged,
        untracked: ready.untracked,
        conflicted: ready.conflicted,
      };
      if (!countsByFilter[activeFileFilter]) {
        activeFileFilter = null;
      }
    }

    const nextKey = computePopoverFingerprint(status, copy, {
      pinnedWorktreeTarget,
      activeFileFilter,
      filesExpanded,
      expandedDiffPath,
      diffState,
      commitsOpen,
      commitsState,
    });

    // Fast path: popover body unchanged; update only timestamp & busy state in place to keep scroll & focus intact.
    if (popoverEl && popoverEl.isConnected && nextKey === lastPopoverKey) {
      updatePopoverFooterInPlace(status, copy);
      return;
    }
    lastPopoverKey = nextKey;
    clearCopyTimers();

    const label =
      ready?.branch ?? (ready ? `HEAD · ${(ready.head ?? "").slice(0, 7) || "—"}` : copy.unavailable);

    if (!popoverEl) {
      popoverEl = document.createElement("div");
      popoverEl.className = "cx-git-ext-panel";
      popoverEl.setAttribute("role", "dialog");
      popoverEl.style.visibility = "hidden";
      document.body.append(popoverEl);
    }
    popoverEl.setAttribute("aria-label", copy.details);
    popoverEl.replaceChildren();

    const header = document.createElement("div");
    header.className = "cx-git-ext-header";
    const title = document.createElement("span");
    title.className = "cx-git-ext-title";
    title.textContent = copy.details;
    header.append(title);

    if (ready && (ready.isWorktree || ready.operation || ready.conflicted > 0 || ready.stashCount > 0)) {
      const badges = document.createElement("span");
      badges.className = "cx-git-ext-header-badges";
      if (ready.isWorktree) {
        const wt = document.createElement("span");
        wt.className = ready.autoFollowedWorktree
          ? "cx-git-ext-badge cx-git-ext-badge--wt-auto"
          : "cx-git-ext-badge cx-git-ext-badge--wt";
        wt.textContent = ready.autoFollowedWorktree
          ? `${copy.worktree} · ${copy.autoFollowed}`
          : copy.worktree;
        badges.append(wt);
      }
      if (ready.operation) {
        const op = document.createElement("span");
        op.className = "cx-git-ext-badge cx-git-ext-badge--op";
        op.textContent = copy.ops[ready.operation] ?? ready.operation.toUpperCase();
        badges.append(op);
      }
      if (ready.stashCount > 0) {
        const st = document.createElement("span");
        st.className = "cx-git-ext-badge cx-git-ext-badge--stash";
        st.textContent = copy.stashBadge(ready.stashCount);
        badges.append(st);
      }
      if (ready.conflicted > 0) {
        const cf = document.createElement("span");
        cf.className = "cx-git-ext-badge cx-git-ext-badge--conflict";
        cf.textContent = `${copy.conflicted} ${ready.conflicted}`;
        badges.append(cf);
      }
      header.append(badges);
    }
    popoverEl.append(header);

    if (ready) {
      const dl = document.createElement("dl");
      const metaRows = [
        {
          name: copy.branch,
          value: label,
          copyValue: ready.branch ?? ready.head ?? undefined,
          extUrl: ready.remoteBranchUrl || undefined,
          extLabel: copy.openRemoteBranch,
        },
        ...(ready.head
          ? [{ name: copy.commit, value: ready.head.slice(0, 10), copyValue: ready.head, mono: true }]
          : []),
        {
          name: copy.root,
          value: ready.root,
          copyValue: ready.root,
          mono: true,
          extUrl: ready.remoteRepoUrl || undefined,
          extLabel: copy.openRemoteRepo,
        },
        ...(ready.relativeCwd
          ? [{ name: copy.subdir, value: ready.relativeCwd, mono: true }]
          : []),
        { name: copy.upstream, value: ready.upstream ?? "—" },
        ...(ready.upstream
          ? [
              {
                name: copy.sync,
                value:
                  ready.ahead === null || ready.behind === null
                    ? copy.unknown
                    : `↑${ready.ahead} ↓${ready.behind}`,
              },
            ]
          : []),
      ];

      for (const item of metaRows) {
        const row = document.createElement("div");
        const dt = document.createElement("dt");
        dt.textContent = item.name;
        const dd = document.createElement("dd");
        const val = document.createElement("span");
        val.className = item.mono ? "cx-git-ext-value cx-git-ext-value--mono" : "cx-git-ext-value";
        val.textContent = item.value;
        dd.append(val);
        if (item.extUrl) {
          dd.append(createExternalLink(item.extUrl, item.extLabel));
        }
        if (item.copyValue) {
          dd.append(createCopyButton(item.copyValue, copy));
        }
        row.append(dt, dd);
        dl.append(row);
      }
      popoverEl.append(dl);

      if (ready.headSubject) {
        const commitRow = document.createElement("div");
        commitRow.className = "cx-git-ext-last-commit";
        const subj = document.createElement("span");
        subj.className = "cx-git-ext-last-commit-subject";
        subj.textContent = ready.headSubject;
        subj.title = ready.headSubject;
        commitRow.append(subj);
        const relTime =
          typeof ready.headCommitTime === "number"
            ? formatRelativeCompact(ready.headCommitTime * 1_000, copy)
            : "";
        if (relTime) {
          const timeSpan = document.createElement("span");
          timeSpan.className = "cx-git-ext-rel-time";
          timeSpan.textContent = relTime;
          commitRow.append(timeSpan);
        }
        popoverEl.append(commitRow);
      }

      const stats = document.createElement("div");
      stats.className = "cx-git-ext-stats";
      const statDefs = [
        { key: "staged", label: copy.staged, count: ready.staged, value: String(ready.staged) },
        { key: "unstaged", label: copy.unstaged, count: ready.unstaged, value: String(ready.unstaged) },
        {
          key: "untracked",
          label: copy.untracked,
          count: ready.includeUntracked === false ? 0 : ready.untracked,
          value: ready.includeUntracked === false ? "—" : String(ready.untracked),
          title: ready.includeUntracked === false ? copy.untrackedSkipped : undefined,
        },
        {
          key: "conflicted",
          label: copy.conflicted,
          count: ready.conflicted,
          value: String(ready.conflicted),
          conflict: ready.conflicted > 0,
        },
      ];
      for (const s of statDefs) {
        const box = document.createElement("button");
        box.type = "button";
        box.className = s.conflict ? "cx-git-ext-stat cx-git-ext-stat--conflict" : "cx-git-ext-stat";
        const isActive = activeFileFilter === s.key;
        const canFilter = s.count > 0 && Array.isArray(ready.files) && ready.files.length > 0;
        box.disabled = !canFilter && !isActive;
        box.setAttribute("aria-pressed", String(isActive));
        if (isActive) box.dataset.active = "true";
        box.title = s.title ?? (canFilter ? copy.filterTip : "");
        box.addEventListener("click", () => {
          activeFileFilter = activeFileFilter === s.key ? null : s.key;
          filesExpanded = false;
          renderPopover();
        });
        const num = document.createElement("span");
        num.className = "cx-git-ext-stat-num";
        num.textContent = s.value;
        const lbl = document.createElement("span");
        lbl.className = "cx-git-ext-stat-label";
        lbl.textContent = s.label;
        box.append(num, lbl);
        stats.append(box);
      }
      popoverEl.append(stats);

      const worktrees = Array.isArray(ready.worktrees) ? ready.worktrees : [];
      if (worktrees.length > 1) {
        const wtSection = document.createElement("div");
        wtSection.className = "cx-git-ext-worktrees-section";
        const wtHeading = document.createElement("div");
        wtHeading.className = "cx-git-ext-files-heading";
        const wtHeadingLabel = document.createElement("span");
        wtHeadingLabel.textContent = copy.worktreesHeading(worktrees.length);
        wtHeading.append(wtHeadingLabel);

        if (pinnedWorktreeTarget !== null) {
          const autoBtn = document.createElement("button");
          autoBtn.type = "button";
          autoBtn.className = "cx-git-ext-wt-auto-btn";
          autoBtn.textContent = copy.resetAuto;
          autoBtn.addEventListener("click", () => {
            pinnedWorktreeTarget = null;
            lastHeadFingerprint = null;
            resetPopoverUiState(true);
            void fetchStatus({ forceRefresh: true });
          });
          wtHeading.append(autoBtn);
        } else if (ready.autoFollowedWorktree) {
          const autoTag = document.createElement("span");
          autoTag.className = "cx-git-ext-wt-auto-tag";
          autoTag.textContent = copy.autoFollowed;
          wtHeading.append(autoTag);
        }
        wtSection.append(wtHeading);

        const wtList = document.createElement("ul");
        wtList.className = "cx-git-ext-worktrees";
        for (const wt of worktrees) {
          const li = document.createElement("li");
          li.className = "cx-git-ext-wt-row";

          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "cx-git-ext-wt-btn";
          if (wt.active) {
            btn.dataset.active = "true";
            btn.setAttribute("aria-current", "true");
          }
          const wtBranchLabel = wt.branch ?? `HEAD · ${(wt.head ?? "").slice(0, 7) || "—"}`;
          btn.title = `${wtBranchLabel} — ${wt.path}`;

          const mainPart = document.createElement("span");
          mainPart.className = "cx-git-ext-wt-main";
          const dot = document.createElement("span");
          dot.className = "cx-git-ext-wt-dot";
          const brSpan = document.createElement("span");
          brSpan.className = "cx-git-ext-wt-branch";
          brSpan.textContent = wtBranchLabel;
          mainPart.append(dot, brSpan);

          if (wt.isMain) {
            const tag = document.createElement("span");
            tag.className = "cx-git-ext-badge cx-git-ext-badge--wt";
            tag.textContent = copy.mainWorktree;
            mainPart.append(tag);
          } else if (wt.operation) {
            const opTag = document.createElement("span");
            opTag.className = "cx-git-ext-badge cx-git-ext-badge--op";
            opTag.textContent = copy.ops[wt.operation] ?? wt.operation.toUpperCase();
            mainPart.append(opTag);
          } else if (wt.isTemp) {
            const tmpTag = document.createElement("span");
            tmpTag.className = "cx-git-ext-badge cx-git-ext-badge--wt-more";
            tmpTag.textContent = copy.tempWorktree;
            mainPart.append(tmpTag);
          }

          const rightPart = document.createElement("span");
          rightPart.className = "cx-git-ext-wt-meta";
          const dirSpan = document.createElement("span");
          dirSpan.className = "cx-git-ext-wt-dir";
          dirSpan.textContent = wt.name;
          rightPart.append(dirSpan);
          const wtRel = formatRelativeCompact(wt.activityMs, copy);
          if (wtRel) {
            const timeEl = document.createElement("span");
            timeEl.className = "cx-git-ext-rel-time";
            timeEl.textContent = wtRel;
            rightPart.append(timeEl);
          }
          btn.append(mainPart, rightPart);

          btn.addEventListener("click", () => {
            const nextTarget = wt.isMain ? "__main__" : wt.path;
            if (wt.active && pinnedWorktreeTarget === nextTarget) return;
            pinnedWorktreeTarget = nextTarget;
            lastHeadFingerprint = null;
            resetPopoverUiState(true);
            void fetchStatus({ forceRefresh: true });
          });

          li.append(btn, createCopyButton(wt.path, copy));
          wtList.append(li);
        }
        wtSection.append(wtList);
        popoverEl.append(wtSection);
      }

      const allFiles = Array.isArray(ready.files) ? ready.files : [];
      if (allFiles.length > 0) {
        const filteredFiles = activeFileFilter
          ? allFiles.filter((f) => matchesFileFilter(f, activeFileFilter))
          : allFiles;
        const visibleFiles = filesExpanded
          ? filteredFiles
          : filteredFiles.slice(0, DEFAULT_VISIBLE_FILES);
        const hiddenByCollapse = Math.max(0, filteredFiles.length - visibleFiles.length);

        const section = document.createElement("div");
        section.className = "cx-git-ext-files-section";
        const heading = document.createElement("div");
        heading.className = "cx-git-ext-files-heading";
        const headingTitle = document.createElement("span");
        if (activeFileFilter) {
          const filterLabel =
            activeFileFilter === "staged"
              ? copy.staged
              : activeFileFilter === "unstaged"
                ? copy.unstaged
                : activeFileFilter === "untracked"
                  ? copy.untracked
                  : copy.conflicted;
          headingTitle.textContent = copy.changedFilesFilteredHeading(
            filterLabel,
            filteredFiles.length,
            ready.changedFiles,
          );
        } else {
          headingTitle.textContent = copy.changedFilesHeading(ready.changedFiles);
        }
        heading.append(headingTitle);

        const headingActions = document.createElement("span");
        headingActions.className = "cx-git-ext-heading-actions";
        if (activeFileFilter) {
          const clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.className = "cx-git-ext-wt-auto-btn";
          clearBtn.textContent = copy.clearFilter;
          clearBtn.addEventListener("click", () => {
            activeFileFilter = null;
            renderPopover();
          });
          headingActions.append(clearBtn);
        }
        if (filteredFiles.length > 0) {
          const allPathsText = filteredFiles.map((f) => f.path).join("\n");
          const copyAllBtn = createCopyButton(allPathsText, copy, copy.copyAllPaths);
          copyAllBtn.classList.add("cx-git-ext-copy-all");
          headingActions.append(copyAllBtn);
        }
        heading.append(headingActions);
        section.append(heading);

        const list = document.createElement("ul");
        list.className = "cx-git-ext-files";
        for (const file of visibleFiles) {
          const li = document.createElement("li");
          li.className = "cx-git-ext-file-item";

          const row = document.createElement("div");
          row.className = "cx-git-ext-file";
          const isDiffOpen = expandedDiffPath === file.path;
          if (isDiffOpen) row.dataset.expanded = "true";
          row.title = copy.diffToggleTip;

          const code = document.createElement("span");
          code.className = `cx-git-ext-file-code cx-git-ext-file-code--${file.kind || "unstaged"}`;
          code.textContent = file.code;
          const displayPath = file.origPath ? `${file.origPath} → ${file.path}` : file.path;
          const pathBtn = document.createElement("button");
          pathBtn.type = "button";
          pathBtn.className = "cx-git-ext-file-btn";
          pathBtn.setAttribute("aria-expanded", String(isDiffOpen));
          pathBtn.title = `${displayPath} — ${copy.diffToggleTip}`;
          const pathSpan = document.createElement("span");
          pathSpan.className = "cx-git-ext-file-path";
          pathSpan.textContent = displayPath;
          pathBtn.append(code, pathSpan);
          pathBtn.addEventListener("click", () => {
            if (expandedDiffPath === file.path) {
              expandedDiffPath = null;
              diffRequestToken++;
              renderPopover();
              return;
            }
            expandedDiffPath = file.path;
            void loadFileDiff(file, ready);
          });

          row.append(pathBtn, createCopyButton(file.path, copy));
          li.append(row);

          if (isDiffOpen) {
            const drawer = document.createElement("div");
            drawer.className = "cx-git-ext-diff-drawer";
            const expectedKey = `${ready.root}:${ready.head ?? ""}:${file.path}:${file.kind}`;
            if (!diffState || diffState.key !== expectedKey || diffState.loading) {
              const loading = document.createElement("div");
              loading.className = "cx-git-ext-diff-note";
              loading.textContent = copy.diffLoading;
              drawer.append(loading);
            } else if (diffState.result?.state !== "ready") {
              const err = document.createElement("div");
              err.className = "cx-git-ext-diff-note";
              err.textContent = copy.diffFailed;
              drawer.append(err);
            } else if (diffState.result.binary) {
              const bin = document.createElement("div");
              bin.className = "cx-git-ext-diff-note";
              bin.textContent = copy.diffBinary;
              drawer.append(bin);
            } else if (!Array.isArray(diffState.result.lines) || diffState.result.lines.length === 0) {
              const empty = document.createElement("div");
              empty.className = "cx-git-ext-diff-note";
              empty.textContent = copy.diffEmpty;
              drawer.append(empty);
            } else {
              const bar = document.createElement("div");
              bar.className = "cx-git-ext-diff-bar";
              const counts = document.createElement("span");
              counts.className = "cx-git-ext-diff-counts";
              const addSpan = document.createElement("span");
              addSpan.className = "cx-git-ext-diff-add";
              addSpan.textContent = `+${diffState.result.additions ?? 0}`;
              const delSpan = document.createElement("span");
              delSpan.className = "cx-git-ext-diff-del";
              delSpan.textContent = `-${diffState.result.deletions ?? 0}`;
              counts.append(addSpan, delSpan);
              const rawDiffText = diffState.result.lines.map((l) => l.text).join("\n");
              bar.append(counts, createCopyButton(rawDiffText, copy, copy.copyDiff));
              drawer.append(bar);

              const pre = document.createElement("pre");
              pre.className = "cx-git-ext-diff-code";
              for (const line of diffState.result.lines) {
                const lineEl = document.createElement("div");
                lineEl.className = `cx-git-ext-diff-line cx-git-ext-diff-line--${line.type || "ctx"}`;
                lineEl.textContent = line.text;
                pre.append(lineEl);
              }
              drawer.append(pre);

              if (diffState.result.truncated) {
                const trunc = document.createElement("div");
                trunc.className = "cx-git-ext-diff-note";
                trunc.textContent = copy.diffTruncated;
                drawer.append(trunc);
              }
            }
            li.append(drawer);
          }

          list.append(li);
        }
        section.append(list);

        if (hiddenByCollapse > 0) {
          const expandBtn = document.createElement("button");
          expandBtn.type = "button";
          expandBtn.className = "cx-git-ext-expand-btn";
          expandBtn.textContent = copy.showAllFiles(hiddenByCollapse);
          expandBtn.addEventListener("click", () => {
            filesExpanded = true;
            renderPopover();
          });
          section.append(expandBtn);
        }

        if (typeof ready.filesTruncated === "number" && ready.filesTruncated > 0) {
          const more = document.createElement("div");
          more.className = "cx-git-ext-more";
          more.textContent = copy.moreFiles(ready.filesTruncated);
          section.append(more);
        }
        popoverEl.append(section);
      } else {
        const summary = document.createElement("p");
        summary.textContent =
          ready.head === null
            ? copy.unborn
            : ready.changedFiles === 0
              ? copy.clean
              : copy.changed(ready.changedFiles);
        popoverEl.append(summary);
      }

      if (ready.head !== null) {
        const logSection = document.createElement("div");
        logSection.className = "cx-git-ext-log-section";
        const logToggle = document.createElement("button");
        logToggle.type = "button";
        logToggle.className = "cx-git-ext-log-toggle";
        logToggle.setAttribute("aria-expanded", String(commitsOpen));
        logToggle.append(createChevronIcon(commitsOpen), document.createTextNode(copy.recentCommits));
        logToggle.addEventListener("click", () => {
          commitsOpen = !commitsOpen;
          if (commitsOpen) {
            void loadRecentCommits(ready);
          }
          renderPopover();
        });
        logSection.append(logToggle);

        if (commitsOpen) {
          const expectedLogKey = `${ready.root}:${ready.head ?? ""}`;
          if (!commitsState || commitsState.key !== expectedLogKey || commitsState.loading) {
            const loading = document.createElement("div");
            loading.className = "cx-git-ext-diff-note";
            loading.textContent = copy.commitsLoading;
            logSection.append(loading);
          } else if (commitsState.result?.state !== "ready") {
            const err = document.createElement("div");
            err.className = "cx-git-ext-diff-note";
            err.textContent = copy.commitsFailed;
            logSection.append(err);
          } else if (!Array.isArray(commitsState.result.commits) || commitsState.result.commits.length === 0) {
            const empty = document.createElement("div");
            empty.className = "cx-git-ext-diff-note";
            empty.textContent = copy.commitsEmpty;
            logSection.append(empty);
          } else {
            const ul = document.createElement("ul");
            ul.className = "cx-git-ext-commits";
            for (const c of commitsState.result.commits) {
              const li = document.createElement("li");
              li.className = "cx-git-ext-commit-row";
              const sha = document.createElement("span");
              sha.className = "cx-git-ext-commit-sha";
              sha.textContent = c.shortHash;
              const subj = document.createElement("span");
              subj.className = "cx-git-ext-commit-subj";
              subj.textContent = c.subject;
              subj.title = c.author ? `${c.subject} (${c.author})` : c.subject;
              li.append(sha, subj);
              const cTime =
                typeof c.time === "number" ? formatRelativeCompact(c.time * 1_000, copy) : "";
              if (cTime) {
                const tSpan = document.createElement("span");
                tSpan.className = "cx-git-ext-rel-time";
                tSpan.textContent = cTime;
                li.append(tSpan);
              }
              li.append(createCopyButton(c.hash, copy));
              ul.append(li);
            }
            logSection.append(ul);
          }
        }
        popoverEl.append(logSection);
      }

      if (typeof ready.durationMs === "number" && ready.durationMs >= SLOW_WARNING_MS) {
        const slowWarn = document.createElement("div");
        slowWarn.className = "cx-git-ext-hint-warn";
        slowWarn.textContent = copy.slowHint;
        popoverEl.append(slowWarn);
      }

      if (ready.upstream) {
        const refsNote = document.createElement("p");
        refsNote.textContent = copy.localRefs;
        popoverEl.append(refsNote);
      }
    } else {
      const message = document.createElement("p");
      message.textContent =
        status.reason === "remote"
          ? copy.remote
          : status.reason === "timeout"
            ? copy.timeout
            : status.reason === "output-too-large"
              ? copy.outputTooLarge
              : copy.failed;
      popoverEl.append(message);
    }

    const footer = document.createElement("div");
    footer.className = "cx-git-ext-footer";
    const checked = document.createElement("span");
    checked.className = "cx-git-ext-checked";
    popoverCheckedEl = checked;
    footer.append(checked);

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "cx-git-ext-refresh";
    refreshBtn.append(createRefreshIcon(), document.createTextNode(copy.refresh));
    refreshBtn.addEventListener("click", () => {
      void fetchStatus({ forceRefresh: true }).then(() => {
        refreshOpenDetails();
      });
    });
    popoverRefreshBtnEl = refreshBtn;
    footer.append(refreshBtn);
    popoverEl.append(footer);

    updatePopoverFooterInPlace(status, copy);
    positionPopover(anchorEl, popoverEl);
  };

  const render = () => {
    if (disposed || api.signal.aborted) return;
    const status =
      statusState &&
      currentSession &&
      statusState.sessionId === currentSession.id &&
      statusState.cwd === currentSession.cwd
        ? statusState.value
        : null;

    if (!shouldDisplayStatus(status)) {
      unmountPill();
      return;
    }

    if (activeMount && !activeMount.container.isConnected) {
      unmountPill();
    }
    if (!activeMount) {
      const mount = mountToComposerDock(api);
      if (!mount) return;
      activeMount = mount;
      lastPillKey = null;
    }

    const copy = getCopy();
    const nextPillKey = computePillFingerprint(status, settings, copy);

    // Fast path: pill visually identical — skip DOM rebuild to preserve focus/hover and avoid layout thrash.
    if (pillButtonEl && pillButtonEl.isConnected && nextPillKey === lastPillKey) {
      if (popoverOpen) renderPopover();
      return;
    }
    lastPillKey = nextPillKey;

    const ready = status.state === "ready" ? status : null;
    const rawLabel =
      ready?.branch ?? (ready ? `HEAD · ${(ready.head ?? "").slice(0, 7) || "—"}` : copy.unavailable);
    const displayLabel = ready?.branch ? formatBranchPillLabel(ready.branch, settings.compactPill) : rawLabel;
    const syncText =
      ready && settings.showAheadBehindInPill && !settings.compactPill ? formatSyncCompact(ready) : "";
    const opText = ready?.operation ? (copy.ops[ready.operation] ?? ready.operation.toUpperCase()) : "";

    const tooltipParts = [rawLabel];
    if (ready?.isWorktree) {
      tooltipParts.push(
        ready.autoFollowedWorktree ? `${copy.worktree} (${copy.autoFollowed})` : copy.worktree,
      );
    } else if (ready && ready.namedLinkedWorktreeCount > 0) {
      const sampleBranches = Array.isArray(ready.worktrees)
        ? ready.worktrees
            .filter((w) => !w.isMain && !w.isTemp && w.branch)
            .slice(0, 3)
            .map((w) => w.branch)
        : [];
      tooltipParts.push(copy.linkedWorktreesTip(ready.namedLinkedWorktreeCount, sampleBranches));
    }
    if (opText) tooltipParts.push(opText);
    if (syncText) tooltipParts.push(syncText);
    if (ready && ready.changedFiles > 0) tooltipParts.push(copy.changed(ready.changedFiles));
    if (ready && ready.stashCount > 0) tooltipParts.push(copy.stashBadge(ready.stashCount));

    const anchor = document.createElement("span");
    anchor.className = "cx-git-ext-anchor";
    anchor.dataset.composerStat = "codexhost-git-ext";
    if (settings.compactPill) anchor.dataset.compact = "true";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "cx-git-ext-pill";
    button.setAttribute("aria-label", `${copy.details}: ${tooltipParts.join(" · ")}`);
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", String(popoverOpen));
    button.title = tooltipParts.join(" · ");

    button.append(createBranchIcon());
    const labelEl = document.createElement("span");
    labelEl.className = "cx-git-ext-label";
    labelEl.textContent = displayLabel;
    button.append(labelEl);

    if (ready?.isWorktree) {
      const wtEl = document.createElement("span");
      wtEl.className = ready.autoFollowedWorktree
        ? "cx-git-ext-badge cx-git-ext-badge--wt-auto"
        : "cx-git-ext-badge cx-git-ext-badge--wt";
      wtEl.textContent = "WT";
      button.append(wtEl);
    } else if (ready && !settings.compactPill && ready.namedLinkedWorktreeCount > 0) {
      const moreWtEl = document.createElement("span");
      moreWtEl.className = "cx-git-ext-badge cx-git-ext-badge--wt-more";
      moreWtEl.textContent = `+${ready.namedLinkedWorktreeCount} WT`;
      button.append(moreWtEl);
    }

    if (opText) {
      const opEl = document.createElement("span");
      opEl.className = "cx-git-ext-badge cx-git-ext-badge--op";
      opEl.textContent = opText;
      button.append(opEl);
    }

    if (syncText) {
      const syncEl = document.createElement("span");
      syncEl.className = "cx-git-ext-sync";
      syncEl.textContent = syncText;
      button.append(syncEl);
    }

    if (ready && ready.changedFiles > 0) {
      const changesEl = document.createElement("span");
      changesEl.className =
        ready.conflicted > 0
          ? "cx-git-ext-changes cx-git-ext-changes--conflict"
          : "cx-git-ext-changes";
      changesEl.textContent =
        ready.conflicted > 0 ? `! ${ready.changedFiles}` : `● ${ready.changedFiles}`;
      button.append(changesEl);
    }

    button.addEventListener("click", () => {
      popoverOpen = !popoverOpen;
      button.setAttribute("aria-expanded", String(popoverOpen));
      if (popoverOpen) renderPopover();
      else closePopover(false);
    });

    anchor.append(button);
    anchorEl = anchor;
    pillButtonEl = button;
    activeMount.container.replaceChildren(anchor);

    if (popoverOpen) renderPopover();
  };

  const probeHead = async () => {
    if (disposed || api.signal.aborted || document.visibilityState === "hidden") return;
    const session = currentSession;
    if (!session || session.isRemote || !session.cwd) return;
    if (busy || headProbeInFlight) {
      scheduleNextHeadProbe();
      return;
    }
    headProbeInFlight = true;
    const token = requestToken;
    let triggeredFullRefresh = false;
    try {
      const quick = await api.backend.invoke("gitHead", {
        cwd: session.cwd,
        followActiveWorktree: settings.followActiveWorktree,
        ...(pinnedWorktreeTarget ? { targetCwd: pinnedWorktreeTarget } : {}),
      });
      if (
        disposed ||
        api.signal.aborted ||
        token !== requestToken ||
        currentSession?.id !== session.id ||
        currentSession?.cwd !== session.cwd
      ) {
        return;
      }
      if (quick && typeof quick === "object" && quick.state === "ready") {
        const stalePinCleared = pinnedWorktreeTarget !== null && quick.pinnedWorktree === false;
        if (stalePinCleared) {
          pinnedWorktreeTarget = null;
        }
        const currentReady =
          statusState &&
          statusState.sessionId === session.id &&
          statusState.cwd === session.cwd &&
          statusState.value?.state === "ready"
            ? statusState.value
            : null;
        const headVisualChanged =
          Boolean(currentReady) &&
          quick.resolvedByFastHead &&
          (quick.branch !== currentReady.branch ||
            quick.operation !== currentReady.operation ||
            Boolean(quick.isWorktree) !== Boolean(currentReady.isWorktree) ||
            Boolean(quick.autoFollowedWorktree) !== Boolean(currentReady.autoFollowedWorktree) ||
            (quick.namedLinkedWorktreeCount ?? 0) !== (currentReady.namedLinkedWorktreeCount ?? 0) ||
            (quick.branch === null && quick.head && quick.head !== currentReady.head));
        const fingerprintChanged =
          typeof quick.fingerprint === "string" &&
          lastHeadFingerprint !== null &&
          quick.fingerprint !== lastHeadFingerprint;
        if (typeof quick.fingerprint === "string") {
          lastHeadFingerprint = quick.fingerprint;
        }
        if (stalePinCleared || headVisualChanged || fingerprintChanged || !currentReady) {
          if (headVisualChanged && currentReady) {
            // Reflect branch/worktree/operation switch in the pill immediately without waiting for `git status`.
            statusState = {
              sessionId: session.id,
              cwd: session.cwd,
              value: {
                ...currentReady,
                ...(quick.root ? { root: quick.root } : {}),
                branch: quick.branch,
                ...(quick.head ? { head: quick.head } : {}),
                operation: quick.operation,
                isWorktree: Boolean(quick.isWorktree),
                autoFollowedWorktree: Boolean(quick.autoFollowedWorktree),
                namedLinkedWorktreeCount:
                  typeof quick.namedLinkedWorktreeCount === "number"
                    ? quick.namedLinkedWorktreeCount
                    : currentReady.namedLinkedWorktreeCount,
                ...(Array.isArray(quick.worktrees) ? { worktrees: quick.worktrees } : {}),
              },
            };
            render();
          }
          triggeredFullRefresh = true;
          void fetchStatus({ forceRefresh: true });
        }
      } else if (
        quick &&
        typeof quick === "object" &&
        quick.state === "not-repository" &&
        statusState?.value?.state === "ready"
      ) {
        triggeredFullRefresh = true;
        void fetchStatus({ forceRefresh: true });
      }
    } catch {
      // Ignore probe errors (or backends without `gitHead`); full poll loop remains active.
    } finally {
      headProbeInFlight = false;
      if (!disposed && !api.signal.aborted && !triggeredFullRefresh) {
        scheduleNextHeadProbe();
      }
    }
  };

  const fetchStatus = async ({ forceRefresh = false } = {}) => {
    if (disposed || api.signal.aborted) return;
    if (document.visibilityState === "hidden" && !forceRefresh) return;

    const session = currentSession;
    if (!session) {
      clearPollTimer();
      clearHeadProbeTimer();
      lastHeadFingerprint = null;
      statusState = null;
      render();
      return;
    }
    if (session.isRemote) {
      clearPollTimer();
      clearHeadProbeTimer();
      lastHeadFingerprint = null;
      statusState = {
        sessionId: session.id,
        cwd: session.cwd,
        value: { state: "unavailable", reason: "remote" },
      };
      render();
      return;
    }
    if (!session.cwd) {
      clearPollTimer();
      clearHeadProbeTimer();
      lastHeadFingerprint = null;
      statusState = {
        sessionId: session.id,
        cwd: null,
        value: { state: "unavailable", reason: "no-directory" },
      };
      render();
      return;
    }

    const token = ++requestToken;
    busy = true;
    if (popoverOpen && statusState) {
      updatePopoverFooterInPlace(statusState.value, getCopy());
    }

    try {
      const result = await api.backend.invoke("gitStatus", {
        cwd: session.cwd,
        forceRefresh,
        includeUntracked: settings.includeUntracked,
        followActiveWorktree: settings.followActiveWorktree,
        ...(pinnedWorktreeTarget ? { targetCwd: pinnedWorktreeTarget } : {}),
      });
      if (disposed || api.signal.aborted || token !== requestToken) return;
      if (result && typeof result === "object") {
        if (result.state === "ready") {
          lastDurationMs = typeof result.durationMs === "number" ? result.durationMs : 0;
          consecutiveTimeouts = 0;
          if (pinnedWorktreeTarget !== null && result.pinnedWorktree === false) {
            pinnedWorktreeTarget = null;
          }
          if (typeof result.headFingerprint === "string") {
            lastHeadFingerprint = result.headFingerprint;
          }
        } else if (
          result.state === "unavailable" &&
          (result.reason === "timeout" || result.reason === "output-too-large")
        ) {
          lastDurationMs = typeof result.durationMs === "number" ? result.durationMs : 5_000;
          consecutiveTimeouts++;
        }
      }
      statusState = { sessionId: session.id, cwd: session.cwd, value: result };
    } catch {
      if (disposed || api.signal.aborted || token !== requestToken) return;
      if (document.visibilityState !== "hidden") {
        statusState = {
          sessionId: session.id,
          cwd: session.cwd,
          value: { state: "unavailable", reason: "git-failed" },
        };
      }
    } finally {
      if (!disposed && token === requestToken) {
        busy = false;
        render();
        if (statusState && shouldDisplayStatus(statusState.value)) {
          scheduleNextPoll();
          scheduleNextHeadProbe();
        } else {
          clearPollTimer();
          clearHeadProbeTimer();
        }
      }
    }
  };

  const applySettings = (raw) => {
    const previous = settings;
    const next = normalizeSettings(raw);
    settings = next;
    if (previous.pollIntervalSec !== next.pollIntervalSec) {
      scheduleNextPoll();
      scheduleNextHeadProbe();
    }
    if (
      previous.includeUntracked !== next.includeUntracked ||
      previous.followActiveWorktree !== next.followActiveWorktree
    ) {
      lastHeadFingerprint = null;
      void fetchStatus({ forceRefresh: true });
    } else if (
      previous.showAheadBehindInPill !== next.showAheadBehindInPill ||
      previous.compactPill !== next.compactPill
    ) {
      render();
    }
  };

  const onSessionChange = (nextSession) => {
    const previous = currentSession;
    currentSession = nextSession;
    const identityChanged =
      previous?.id !== nextSession?.id ||
      previous?.cwd !== nextSession?.cwd ||
      previous?.isRemote !== nextSession?.isRemote;
    const runningChanged = previous?.running !== nextSession?.running;

    if (identityChanged) {
      requestToken++;
      lastDurationMs = 0;
      consecutiveTimeouts = 0;
      lastHeadFingerprint = null;
      pinnedWorktreeTarget = null;
      clearPollTimer();
      clearHeadProbeTimer();
      closePopover(false);
      statusState = null;
      render();
      void fetchStatus({ forceRefresh: true });
    } else if (runningChanged) {
      void fetchStatus({ forceRefresh: !nextSession?.running });
    }
  };

  const stopSessionWatch = sessionSource.onChange(onSessionChange);
  const stopStorageWatch =
    api.storage && typeof api.storage.onChange === "function"
      ? api.storage.onChange((values) => {
          if (!disposed && !api.signal.aborted) applySettings(values);
        })
      : () => {};

  const recordUserActivity = () => {
    const now = Date.now();
    if (now - lastInteractionSampleAt < 5_000) return;
    const wasIdle = now - lastInteractionAt >= IDLE_THRESHOLD_MS;
    lastInteractionAt = now;
    lastInteractionSampleAt = now;
    if (wasIdle && document.visibilityState !== "hidden") {
      void fetchStatus();
    }
  };

  const onKeyDown = (event) => {
    recordUserActivity();
    if (popoverOpen && event.key === "Escape") {
      event.preventDefault();
      closePopover(true);
    }
  };
  const onPointerDown = (event) => {
    recordUserActivity();
    if (!popoverOpen) return;
    const target = event.target;
    if (anchorEl?.contains(target) || popoverEl?.contains(target)) return;
    closePopover(false);
  };
  const onResizeOrScroll = () => {
    if (popoverOpen && anchorEl && popoverEl) {
      positionPopover(anchorEl, popoverEl);
    }
  };
  const triggerForegroundRefresh = () => {
    const now = Date.now();
    lastInteractionAt = now;
    lastInteractionSampleAt = now;
    if (now - lastForegroundRefreshAt < FOCUS_REFRESH_COOLDOWN_MS) return;
    lastForegroundRefreshAt = now;
    compatSession?.resync();
    void fetchStatus({ forceRefresh: true });
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      clearPollTimer();
      clearHeadProbeTimer();
    } else {
      triggerForegroundRefresh();
    }
  };
  const onFocus = () => {
    triggerForegroundRefresh();
  };

  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("focus", onFocus);
  window.addEventListener("resize", onResizeOrScroll);
  window.addEventListener("scroll", onResizeOrScroll, true);

  // Single merged, throttled MutationObserver serving both dock re-attachment and pre-PR#1302 compat detection.
  const runDomCheck = () => {
    domThrottleTimer = null;
    if (disposed || api.signal.aborted) return;
    compatSession?.checkDom();
    if (statusState && shouldDisplayStatus(statusState.value)) {
      if (!activeMount || !activeMount.container.isConnected) {
        render();
      }
    }
  };
  const scheduleDomCheck = () => {
    if (disposed || api.signal.aborted || domThrottleTimer !== null) return;
    domThrottleTimer = window.setTimeout(runDomCheck, DOM_OBSERVER_THROTTLE_MS);
  };

  const observer = new MutationObserver(scheduleDomCheck);
  const observeRoot = document.querySelector('[data-cx-region="app"]') ?? document.body;
  if (observeRoot) {
    observer.observe(observeRoot, {
      childList: true,
      subtree: true,
      ...(compatSession
        ? { attributes: true, attributeFilter: ["data-conversation-session"] }
        : {}),
    });
  }

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    requestToken++;
    stopSessionWatch();
    stopStorageWatch();
    compatSession?.dispose();
    observer.disconnect();
    if (domThrottleTimer !== null) {
      window.clearTimeout(domThrottleTimer);
      domThrottleTimer = null;
    }
    clearPollTimer();
    clearHeadProbeTimer();
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("resize", onResizeOrScroll);
    window.removeEventListener("scroll", onResizeOrScroll, true);
    unmountPill();
  };

  api.signal.addEventListener("abort", cleanup, { once: true });

  if (api.storage && typeof api.storage.get === "function") {
    void api.storage
      .get()
      .then((values) => {
        if (disposed || api.signal.aborted) return;
        settings = normalizeSettings(values);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!disposed && !api.signal.aborted) void fetchStatus();
      });
  } else {
    void fetchStatus();
  }

  return cleanup;
}
