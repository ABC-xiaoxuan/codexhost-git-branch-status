import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const NULL_DEVICE = process.platform === "win32" ? "NUL" : "/dev/null";
const MAX_EXCLUDE_BYTES = 256 * 1024;
const MAX_HEAD_BYTES = 4 * 1024;
const MAX_GITDIR_BYTES = 4 * 1024;
const MAX_WORKTREES = 32;
const MAX_RETURNED_WORKTREES = 16;
const ACTIVE_WORKTREE_WINDOW_MS = 24 * 60 * 60 * 1_000;
const ACTIVE_WORKTREE_MIN_LEAD_MS = 50;
const CACHE_TTL_MS = 2_000;
const MAX_CACHE_ENTRIES = 128;
const MAX_CONCURRENT = 4;
const MAX_CWD_LENGTH = 4_096;
const MAX_RETURNED_FILES = 30;
const GIT_TIMEOUT_MS = 5_000;
const OID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu;

const SAFE_CORE_CONFIG_VALUES = {
  "core.autocrlf": new Set(["true", "false", "input"]),
  "core.eol": new Set(["lf", "crlf", "native"]),
  "core.filemode": new Set(["true", "false"]),
  "core.symlinks": new Set(["true", "false"]),
  "core.ignorecase": new Set(["true", "false"]),
  "core.precomposeunicode": new Set(["true", "false"]),
};
const SAFE_OBJECT_FORMATS = new Set(["sha1", "sha256"]);

const FILE_KIND_PRIORITY = {
  conflicted: 0,
  both: 1,
  staged: 2,
  unstaged: 3,
  untracked: 4,
};

function extractAfterSpaces(record, spaceCount) {
  let pos = -1;
  for (let i = 0; i < spaceCount; i++) {
    pos = record.indexOf(" ", pos + 1);
    if (pos < 0) return null;
  }
  return record.slice(pos + 1);
}

/**
 * Parse `git status --porcelain=v2 -z` without letting arbitrary filenames spoof records.
 * Returns aggregate counts plus a bounded preview list of changed files (zero extra Git calls).
 */
export function parseGitStatusEntries(output, maxFiles = MAX_RETURNED_FILES) {
  const counts = {
    changedFiles: 0,
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflicted: 0,
  };
  const allFiles = [];
  const records = output.split("\0");

  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (!record) continue;
    if (record.startsWith("? ")) {
      counts.changedFiles++;
      counts.untracked++;
      const path = record.slice(2);
      if (path) {
        allFiles.push({ path, code: "?", kind: "untracked" });
      }
    } else if (/^[12u] /u.test(record)) {
      const xy = record.slice(2, 4);
      if (xy.length !== 2) throw new Error("Invalid Git file status");
      counts.changedFiles++;
      let kind;
      let code;
      let path = null;
      let origPath;

      if (record[0] === "u") {
        counts.conflicted++;
        kind = "conflicted";
        code = "U";
        path = extractAfterSpaces(record, 10);
      } else {
        const isStaged = xy[0] !== ".";
        const isUnstaged = xy[1] !== ".";
        if (isStaged) counts.staged++;
        if (isUnstaged) counts.unstaged++;
        kind = isStaged && isUnstaged ? "both" : isStaged ? "staged" : "unstaged";
        code = isStaged && isUnstaged ? xy : isStaged ? xy[0] : xy[1];
        if (record[0] === "1") {
          path = extractAfterSpaces(record, 8);
        } else {
          // Rename/copy (`2`): 9 space-separated header fields before <path>, then NUL + <origPath>.
          path = extractAfterSpaces(record, 9);
          origPath = records[++index];
        }
      }

      if (path) {
        allFiles.push(origPath ? { path, origPath, code, kind } : { path, code, kind });
      }
    } else if (!record.startsWith("# ") && !record.startsWith("! ")) {
      throw new Error("Invalid Git status record");
    }
  }

  allFiles.sort(
    (a, b) =>
      FILE_KIND_PRIORITY[a.kind] - FILE_KIND_PRIORITY[b.kind] || a.path.localeCompare(b.path),
  );
  const limit = Math.max(0, maxFiles);
  const files = allFiles.slice(0, limit);
  const filesTruncated = Math.max(0, allFiles.length - files.length);

  return {
    ...counts,
    files,
    filesTruncated,
  };
}

/** Parse `for-each-ref --format=%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:track)`. */
export function parseGitBranchRef(output, branch) {
  const expectedRef = `refs/heads/${branch}`;
  for (const line of output.split(/\r?\n/u)) {
    if (!line) continue;
    const parts = line.split("\0");
    if (parts[0] !== expectedRef) continue;
    const head = parts[1] || null;
    const upstream = parts[2] || null;
    const track = parts[3] ?? "";
    if (!upstream) return { head, upstream: null, ahead: null, behind: null };
    if (track === "[gone]") return { head, upstream, ahead: null, behind: null };
    if (track === "") return { head, upstream, ahead: 0, behind: 0 };
    const match = /^\[(?:ahead (\d+)(?:, behind (\d+))?|behind (\d+))\]$/u.exec(track);
    if (!match) throw new Error("Invalid Git upstream tracking status");
    return {
      head,
      upstream,
      ahead: match[1] !== undefined ? Number(match[1]) : 0,
      behind:
        match[2] !== undefined ? Number(match[2]) : match[3] !== undefined ? Number(match[3]) : 0,
    };
  }
  return { head: null, upstream: null, ahead: null, behind: null };
}

function gitEnvironment(extra = {}) {
  // Strip any inherited GIT_* variables from the Host process environment.
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_")),
    ),
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
    LANGUAGE: "C",
    ...extra,
  };
}

function exitCode(error) {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

function isTimeoutError(error) {
  if (!error || typeof error !== "object") return false;
  return error.killed === true || error.signal === "SIGTERM" || error.code === "ETIMEDOUT";
}

function isMaxBufferError(error) {
  if (!error || typeof error !== "object") return false;
  return error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
}

async function pathExists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function fileStamp(target) {
  try {
    const info = await stat(target);
    return `${info.mtimeMs}:${info.size}`;
  } catch {
    return "absent";
  }
}

async function fileMtimeMs(target) {
  try {
    const info = await stat(target);
    return info.mtimeMs;
  } catch {
    return 0;
  }
}

function isInsideDir(childCanon, parentCanon) {
  if (!childCanon || !parentCanon) return false;
  if (childCanon === parentCanon) return true;
  const prefix = parentCanon.endsWith(sep) ? parentCanon : `${parentCanon}${sep}`;
  return childCanon.startsWith(prefix);
}

async function readWorktreeRootFromGitdir(wtGitDir) {
  const gitdirFile = join(wtGitDir, "gitdir");
  try {
    const info = await lstat(gitdirFile);
    if (!info.isFile() || info.size > MAX_GITDIR_BYTES) return null;
    const raw = (await readFile(gitdirFile, "utf8")).trim();
    if (!raw || raw.includes("\0") || raw.includes("\n")) return null;
    const gitFilePath = resolve(wtGitDir, raw);
    const wtRoot = dirname(gitFilePath);
    if (!(await pathExists(wtRoot))) return null;
    return wtRoot;
  } catch {
    return null;
  }
}

/** Detect in-progress repository operation (rebase / merge / cherry-pick / revert / bisect / am) using pure stat checks. */
async function detectGitOperation(gitDir) {
  const [rebaseMerge, rebaseApply, mergeHead, cherryPickHead, revertHead, bisectLog] =
    await Promise.all([
      pathExists(join(gitDir, "rebase-merge")),
      pathExists(join(gitDir, "rebase-apply")),
      pathExists(join(gitDir, "MERGE_HEAD")),
      pathExists(join(gitDir, "CHERRY_PICK_HEAD")),
      pathExists(join(gitDir, "REVERT_HEAD")),
      pathExists(join(gitDir, "BISECT_LOG")),
    ]);
  if (rebaseMerge) return "rebase";
  if (rebaseApply) {
    const applying = await pathExists(join(gitDir, "rebase-apply", "applying"));
    return applying ? "am" : "rebase";
  }
  if (mergeHead) return "merge";
  if (cherryPickHead) return "cherry-pick";
  if (revertHead) return "revert";
  if (bisectLog) return "bisect";
  return null;
}

async function normalizeCanonicalPath(target) {
  const resolved = await realpath(target).catch(() => resolve(target));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Fast-path pure-file HEAD parser: avoids spawning `git symbolic-ref` / `git rev-parse HEAD`
 * on every steady-state poll. Returns `null` when HEAD has an unusual format so caller falls back to git.
 */
async function readHeadFileFast(gitDir) {
  const headPath = join(gitDir, "HEAD");
  try {
    const info = await lstat(headPath);
    if (!info.isFile() || info.size > MAX_HEAD_BYTES) return null;
    const raw = (await readFile(headPath, "utf8")).trim();
    if (raw.startsWith("ref:")) {
      const refName = raw.slice(4).trim();
      if (refName.startsWith("refs/heads/")) {
        const branch = refName.slice("refs/heads/".length);
        if (branch.length > 0 && !branch.includes("\0") && !branch.includes("\n")) {
          return { kind: "branch", branch };
        }
      }
      return null;
    }
    if (OID_PATTERN.test(raw)) {
      return { kind: "detached", head: raw.toLowerCase() };
    }
    return null;
  } catch {
    return null;
  }
}

function buildSanitizedSandboxConfig(rawConfigOutput) {
  const safeCore = new Map();
  let objectFormat = "sha1";
  for (const entry of rawConfigOutput.split("\0")) {
    if (!entry) continue;
    const newline = entry.indexOf("\n");
    if (newline < 0) continue;
    const key = entry.slice(0, newline).toLowerCase();
    const value = entry.slice(newline + 1).toLowerCase();
    if (key === "extensions.objectformat") {
      if (SAFE_OBJECT_FORMATS.has(value)) objectFormat = value;
      continue;
    }
    if (SAFE_CORE_CONFIG_VALUES[key]?.has(value)) {
      safeCore.set(key.slice(5), value);
    }
  }
  const coreLines = [
    `repositoryformatversion = ${objectFormat === "sha256" ? "1" : "0"}`,
    "bare = false",
    "fsmonitor = false",
    ...[...safeCore.entries()].map(([key, value]) => `${key} = ${value}`),
  ];
  return [
    "[core]",
    ...coreLines.map((line) => `\t${line}`),
    ...(objectFormat === "sha256" ? ["[extensions]", "\tobjectformat = sha256"] : []),
    "",
  ].join("\n");
}

function pruneMap(map, maxSize) {
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export class WorkspaceGitStatusReader {
  #cache = new Map();
  #layoutCache = new Map();
  #configCache = new Map();
  #refCache = new Map();
  #sandboxCache = new Map();
  #sandboxLocks = new Map();
  #activeControllers = new Set();
  #sandboxRoot;
  #ephemeralSandboxRoot = null;
  #ephemeralSandboxPromise = null;
  #active = 0;
  #disposed = false;
  gitSpawnCount = 0;

  constructor(options = {}) {
    this.#sandboxRoot =
      typeof options?.sandboxRoot === "string" && options.sandboxRoot.length > 0
        ? options.sandboxRoot
        : null;
  }

  clear() {
    this.#cache.clear();
    this.#layoutCache.clear();
    this.#configCache.clear();
    this.#refCache.clear();
    this.#sandboxCache.clear();
  }

  async dispose() {
    this.#disposed = true;
    for (const controller of this.#activeControllers) {
      controller.abort();
    }
    this.#activeControllers.clear();
    this.clear();
    if (this.#ephemeralSandboxRoot) {
      const root = this.#ephemeralSandboxRoot;
      this.#ephemeralSandboxRoot = null;
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  #runGit(args, envExtra = {}) {
    this.gitSpawnCount++;
    const controller = new AbortController();
    this.#activeControllers.add(controller);
    return exec(
      "git",
      ["--no-pager", "--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
      {
        env: gitEnvironment(envExtra),
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        signal: controller.signal,
      },
    ).finally(() => {
      this.#activeControllers.delete(controller);
    });
  }

  async #ensureSandboxRoot() {
    if (this.#sandboxRoot) {
      await mkdir(this.#sandboxRoot, { recursive: true });
      return this.#sandboxRoot;
    }
    if (this.#ephemeralSandboxRoot) return this.#ephemeralSandboxRoot;
    if (!this.#ephemeralSandboxPromise) {
      this.#ephemeralSandboxPromise = mkdtemp(join(tmpdir(), "codexhost-git-ext-pool-")).then(
        (dir) => {
          this.#ephemeralSandboxRoot = dir;
          return dir;
        },
      );
    }
    return this.#ephemeralSandboxPromise;
  }

  async #withSandboxLock(key, task) {
    const previous = this.#sandboxLocks.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolveLock) => {
      release = resolveLock;
    });
    const chained = previous.then(() => gate);
    this.#sandboxLocks.set(key, chained);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.#sandboxLocks.get(key) === chained) {
        this.#sandboxLocks.delete(key);
      }
    }
  }

  async read(cwd, options = {}) {
    if (this.#disposed) return { state: "unavailable", reason: "git-failed" };
    let directory;
    try {
      directory = await realpath(cwd);
    } catch {
      return { state: "unavailable", reason: "no-directory" };
    }
    const forceRefresh = options?.forceRefresh === true;
    const includeUntracked = options?.includeUntracked !== false;
    const followActiveWorktree = options?.followActiveWorktree !== false;
    const targetCwd =
      typeof options?.targetCwd === "string" && options.targetCwd.length > 0
        ? options.targetCwd
        : null;
    const cacheKey = `${directory}\0${includeUntracked ? "1" : "0"}\0${followActiveWorktree ? "1" : "0"}\0${targetCwd ?? ""}`;
    const cached = this.#cache.get(cacheKey);
    // Coalesce concurrent requests; automatically bust the short TTL cache if .git/HEAD or worktrees changed on disk.
    if (cached) {
      if (cached.expires === Infinity) return cached.value;
      if (!forceRefresh && cached.expires > Date.now()) {
        if (cached.gitDir && cached.commonDir) {
          const [fastHead, headStamp, worktreesStamp] = await Promise.all([
            readHeadFileFast(cached.gitDir),
            fileStamp(join(cached.gitDir, "HEAD")),
            fileStamp(join(cached.commonDir, "worktrees")),
          ]);
          const sig = `${fastHead?.kind ?? "fallback"}:${fastHead?.branch ?? fastHead?.head ?? ""}:${headStamp}:${worktreesStamp}`;
          if (sig === cached.headSig) {
            return cached.value;
          }
        } else {
          return cached.value;
        }
      }
    }
    if (this.#active >= MAX_CONCURRENT) return { state: "unavailable", reason: "git-failed" };

    this.#active++;
    const entry = {
      expires: Infinity,
      gitDir: null,
      commonDir: null,
      headSig: null,
      value: Promise.resolve({ state: "unavailable", reason: "git-failed" }),
    };
    entry.value = this.#inspect(
      directory,
      { includeUntracked, forceRefresh, followActiveWorktree, targetCwd },
      entry,
    ).finally(() => {
      this.#active--;
      entry.expires = Date.now() + CACHE_TTL_MS;
    });
    this.#cache.delete(cacheKey);
    this.#cache.set(cacheKey, entry);
    if (this.#cache.size > MAX_CACHE_ENTRIES) {
      for (const [key, item] of this.#cache) {
        if (item.expires !== Infinity) {
          this.#cache.delete(key);
          break;
        }
      }
    }
    return entry.value;
  }

  async #resolveLayout(cwd, forceRefresh) {
    if (!forceRefresh) {
      const cached = this.#layoutCache.get(cwd);
      if (cached) {
        // Cheap stat check ensures the repo/worktree still exists before skipping rev-parse.
        if (await pathExists(join(cached.gitDir, "HEAD"))) {
          return cached;
        }
        this.#layoutCache.delete(cwd);
      }
    }
    const { stdout: revOut } = await this.#runGit([
      "-C",
      cwd,
      "rev-parse",
      "--show-toplevel",
      "--absolute-git-dir",
      "--git-common-dir",
      "--is-inside-work-tree",
    ]);
    const lines = revOut.trimEnd().split(/\r?\n/u);
    const [root, gitDir, rawCommonDir, insideWorkTree] = lines;
    if (!root || !gitDir || !rawCommonDir || insideWorkTree !== "true") {
      return null;
    }
    const commonDir = resolve(cwd, rawCommonDir);
    const [canonGitDir, canonCommonDir, canonRoot] = await Promise.all([
      normalizeCanonicalPath(gitDir),
      normalizeCanonicalPath(commonDir),
      realpath(root).catch(() => resolve(root)),
    ]);
    const isWorktree = canonGitDir !== canonCommonDir;
    const rawRelCwd = relative(canonRoot, cwd).replaceAll("\\", "/");
    const relativeCwd =
      rawRelCwd && !rawRelCwd.startsWith("..") && rawRelCwd !== "." ? rawRelCwd : null;
    const layout = {
      root,
      gitDir,
      commonDir,
      canonGitDir,
      isWorktree,
      relativeCwd,
    };
    this.#layoutCache.delete(cwd);
    this.#layoutCache.set(cwd, layout);
    pruneMap(this.#layoutCache, MAX_CACHE_ENTRIES);
    return layout;
  }

  async #resolveSanitizedConfig(cwd, gitDir, commonDir, forceRefresh) {
    const [commonStamp, worktreeStamp] = await Promise.all([
      fileStamp(join(commonDir, "config")),
      fileStamp(join(gitDir, "config.worktree")),
    ]);
    const stamp = `${commonStamp}|${worktreeStamp}`;
    const cacheKey = `${commonDir}\0${gitDir}`;
    const cached = this.#configCache.get(cacheKey);
    if (!forceRefresh && cached && cached.stamp === stamp) {
      return cached.body;
    }
    const rawSafeConfig = await this.#runGit([
      "-C",
      cwd,
      "config",
      "--null",
      "--get-regexp",
      "^(core\\.(autocrlf|eol|filemode|symlinks|ignorecase|precomposeunicode)|extensions\\.objectformat)$",
    ])
      .then(({ stdout }) => stdout)
      .catch((error) => {
        if (exitCode(error) === 1) return "";
        throw error;
      });
    const body = buildSanitizedSandboxConfig(rawSafeConfig);
    this.#configCache.delete(cacheKey);
    this.#configCache.set(cacheKey, { stamp, body });
    pruneMap(this.#configCache, MAX_CACHE_ENTRIES);
    return body;
  }

  async #resolveBranchRefInfo(cwd, gitDir, commonDir, branch, forceRefresh) {
    const cacheKey = `${commonDir}\0${branch}`;
    const previous = this.#refCache.get(cacheKey);
    const upstream = previous?.info?.upstream;
    const refParts = branch.split("/");
    const upstreamParts = upstream ? upstream.split("/") : null;

    const stamps = await Promise.all([
      fileStamp(join(gitDir, "HEAD")),
      fileStamp(join(commonDir, "refs", "heads", ...refParts)),
      fileStamp(join(commonDir, "packed-refs")),
      fileStamp(join(commonDir, "config")),
      fileStamp(join(gitDir, "config.worktree")),
      upstreamParts ? fileStamp(join(commonDir, "refs", "remotes", ...upstreamParts)) : "none",
      upstreamParts ? fileStamp(join(commonDir, "refs", "heads", ...upstreamParts)) : "none",
    ]);
    const stamp = stamps.join("|");
    if (!forceRefresh && previous && previous.stamp === stamp) {
      return previous.info;
    }

    const { stdout: refOut } = await this.#runGit([
      "-C",
      cwd,
      "for-each-ref",
      "--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:track)",
      `refs/heads/${branch}`,
    ]);
    const info = parseGitBranchRef(refOut, branch);
    // Recompute stamp with discovered upstream so subsequent updates to that tracking ref invalidate cleanly.
    const nextUpstreamParts = info.upstream ? info.upstream.split("/") : null;
    const finalStamps =
      info.upstream && info.upstream !== upstream
        ? [
            stamps[0],
            stamps[1],
            stamps[2],
            stamps[3],
            stamps[4],
            await fileStamp(join(commonDir, "refs", "remotes", ...nextUpstreamParts)),
            await fileStamp(join(commonDir, "refs", "heads", ...nextUpstreamParts)),
          ]
        : stamps;
    this.#refCache.delete(cacheKey);
    this.#refCache.set(cacheKey, { stamp: finalStamps.join("|"), info });
    pruneMap(this.#refCache, MAX_CACHE_ENTRIES);
    return info;
  }

  /**
   * Zero-spawn fast snapshot of HEAD, operation state, and ref/index mtime fingerprint.
   * Holds no persistent OS file handles (safe for `git worktree remove` on Windows).
   */
  async #readHeadFingerprint(gitDir, commonDir) {
    const [fastHead, headStamp, indexStamp, packedRefsStamp, operation] = await Promise.all([
      readHeadFileFast(gitDir),
      fileStamp(join(gitDir, "HEAD")),
      fileStamp(join(gitDir, "index")),
      fileStamp(join(commonDir, "packed-refs")),
      detectGitOperation(gitDir),
    ]);
    let branch = null;
    let head = null;
    let branchRefStamp = "none";
    if (fastHead?.kind === "branch") {
      branch = fastHead.branch;
      branchRefStamp = await fileStamp(join(commonDir, "refs", "heads", ...branch.split("/")));
    } else if (fastHead?.kind === "detached") {
      head = fastHead.head;
    }
    const fingerprint = [
      fastHead?.kind ?? "fallback",
      branch ?? "",
      head ?? "",
      operation ?? "",
      headStamp,
      branchRefStamp,
      packedRefsStamp,
      indexStamp,
    ].join("|");
    return {
      fastHead,
      branch,
      head,
      operation,
      headStamp,
      fingerprint,
    };
  }

  /**
   * Pure-fs discovery of the main working tree and all existing linked worktrees under
   * `<commonDir>/worktrees` (zero `git` subprocesses, zero persistent file handles).
   */
  async #scanWorktrees(sessionLayout) {
    const { commonDir } = sessionLayout;
    const [canonCommonDir, canonTmpDir] = await Promise.all([
      normalizeCanonicalPath(commonDir),
      normalizeCanonicalPath(tmpdir()),
    ]);

    const readOneEntry = async (wtPath, wtGitDir, isMain, isTemp) => {
      const [fastHead, operation, headMtime, indexMtime, locked, canonPath, canonGitDir] =
        await Promise.all([
          readHeadFileFast(wtGitDir),
          detectGitOperation(wtGitDir),
          fileMtimeMs(join(wtGitDir, "HEAD")),
          fileMtimeMs(join(wtGitDir, "index")),
          isMain ? Promise.resolve(false) : pathExists(join(wtGitDir, "locked")),
          normalizeCanonicalPath(wtPath),
          normalizeCanonicalPath(wtGitDir),
        ]);
      const branch = fastHead?.kind === "branch" ? fastHead.branch : null;
      const head = fastHead?.kind === "detached" ? fastHead.head : null;
      const branchRefMtime = branch
        ? await fileMtimeMs(join(commonDir, "refs", "heads", ...branch.split("/")))
        : 0;
      const activityMs = Math.max(headMtime, indexMtime, branchRefMtime);
      return {
        path: wtPath,
        canonPath,
        gitDir: wtGitDir,
        canonGitDir,
        name: basename(wtPath) || wtPath,
        branch,
        head,
        operation,
        locked,
        isMain,
        isTemp,
        activityMs,
      };
    };

    let mainEntry = null;
    if (!sessionLayout.isWorktree) {
      mainEntry = await readOneEntry(sessionLayout.root, sessionLayout.gitDir, true, false);
    } else if (basename(commonDir).toLowerCase() === ".git") {
      const candidateMainRoot = dirname(commonDir);
      if (await pathExists(join(candidateMainRoot, ".git"))) {
        mainEntry = await readOneEntry(candidateMainRoot, commonDir, true, false);
      }
    }
    const mainInTmp = mainEntry ? isInsideDir(mainEntry.canonPath, canonTmpDir) : false;

    const worktreesDir = join(commonDir, "worktrees");
    let dirEntries = [];
    try {
      dirEntries = (await readdir(worktreesDir, { withFileTypes: true }))
        .filter((item) => item.isDirectory())
        .slice(0, MAX_WORKTREES);
    } catch {
      dirEntries = [];
    }

    const linkedRaw = await Promise.all(
      dirEntries.map(async (item) => {
        const wtGitDir = join(worktreesDir, item.name);
        const wtRoot = await readWorktreeRootFromGitdir(wtGitDir);
        if (!wtRoot) return null;
        const canonWtRoot = await normalizeCanonicalPath(wtRoot);
        const isTemp = !mainInTmp && isInsideDir(canonWtRoot, canonTmpDir);
        return readOneEntry(wtRoot, wtGitDir, false, isTemp);
      }),
    );

    const linkedWorktrees = linkedRaw.filter(Boolean).sort((a, b) => {
      const rank = (w) => (w.branch !== null ? (w.isTemp ? 1 : 0) : 2);
      return (
        rank(a) - rank(b) ||
        b.activityMs - a.activityMs ||
        (a.branch ?? a.name).localeCompare(b.branch ?? b.name)
      );
    });

    const allWorktrees = mainEntry ? [mainEntry, ...linkedWorktrees] : linkedWorktrees;
    const namedNonTempCount = linkedWorktrees.filter((w) => w.branch !== null && !w.isTemp).length;
    const namedLinkedWorktreeCount =
      namedNonTempCount > 0
        ? namedNonTempCount
        : linkedWorktrees.filter((w) => w.branch !== null).length;
    const worktreesStamp = await fileStamp(worktreesDir);

    return {
      mainEntry,
      linkedWorktrees,
      allWorktrees,
      namedLinkedWorktreeCount,
      canonCommonDir,
      worktreesStamp,
    };
  }

  async #resolveTargetWorktree(sessionLayout, scan, { followActiveWorktree, targetCwd }) {
    if (targetCwd === "__main__") {
      if (sessionLayout.isWorktree && scan.mainEntry) {
        return {
          targetLayout: {
            root: scan.mainEntry.path,
            gitDir: scan.mainEntry.gitDir,
            commonDir: sessionLayout.commonDir,
            canonGitDir: scan.mainEntry.canonGitDir,
            isWorktree: false,
            relativeCwd: null,
          },
          autoFollowedWorktree: false,
          pinnedWorktree: true,
        };
      }
      return { targetLayout: sessionLayout, autoFollowedWorktree: false, pinnedWorktree: true };
    }
    if (targetCwd) {
      const canonTarget = await normalizeCanonicalPath(targetCwd);
      const matched = scan.allWorktrees.find((w) => w.canonPath === canonTarget);
      if (matched) {
        if (matched.canonGitDir === sessionLayout.canonGitDir) {
          return { targetLayout: sessionLayout, autoFollowedWorktree: false, pinnedWorktree: true };
        }
        return {
          targetLayout: {
            root: matched.path,
            gitDir: matched.gitDir,
            commonDir: sessionLayout.commonDir,
            canonGitDir: matched.canonGitDir,
            isWorktree: !matched.isMain,
            relativeCwd: null,
          },
          autoFollowedWorktree: false,
          pinnedWorktree: true,
        };
      }
    }

    // Auto-follow a linked worktree when the session is in the main repo and a real named-branch
    // worktree has strictly newer Git activity than the main working tree.
    if (followActiveWorktree && !sessionLayout.isWorktree && scan.linkedWorktrees.length > 0) {
      const mainActivityMs = scan.mainEntry?.activityMs ?? 0;
      const mainBranch = scan.mainEntry?.branch ?? null;
      const now = Date.now();
      let best = null;
      for (const wt of scan.linkedWorktrees) {
        if (wt.isTemp || wt.branch === null || wt.branch === mainBranch) continue;
        if (wt.activityMs <= mainActivityMs + ACTIVE_WORKTREE_MIN_LEAD_MS) continue;
        if (now - wt.activityMs > ACTIVE_WORKTREE_WINDOW_MS) continue;
        if (!best || wt.activityMs > best.activityMs) best = wt;
      }
      if (best) {
        return {
          targetLayout: {
            root: best.path,
            gitDir: best.gitDir,
            commonDir: sessionLayout.commonDir,
            canonGitDir: best.canonGitDir,
            isWorktree: true,
            relativeCwd: null,
          },
          autoFollowedWorktree: true,
          pinnedWorktree: false,
        };
      }
    }

    return { targetLayout: sessionLayout, autoFollowedWorktree: false, pinnedWorktree: false };
  }

  #formatWorktreesPayload(scan, targetLayout) {
    return scan.allWorktrees.slice(0, MAX_RETURNED_WORKTREES).map((w) => ({
      path: w.path,
      name: w.name,
      branch: w.branch,
      head: w.head ? w.head.slice(0, 10) : null,
      operation: w.operation,
      isMain: w.isMain,
      isTemp: w.isTemp,
      locked: w.locked,
      active: w.canonGitDir === targetLayout.canonGitDir,
    }));
  }

  #buildWorktreeFingerprint(scan, targetLayout, autoFollowedWorktree) {
    const items = scan.allWorktrees
      .slice(0, MAX_RETURNED_WORKTREES)
      .map(
        (w) =>
          `${w.canonGitDir}:${w.branch ?? w.head ?? ""}:${w.operation ?? ""}:${Math.floor(w.activityMs / 1_000)}`,
      )
      .join(",");
    return `${targetLayout.canonGitDir}|${autoFollowedWorktree ? "1" : "0"}|${scan.namedLinkedWorktreeCount}|${items}`;
  }

  /**
   * Lightweight branch/HEAD/operation/worktrees probe spawning ZERO git processes in steady state.
   * Detects `git checkout`, `git switch`, `git commit`, `git merge`, and `git worktree add/checkout`
   * within ~2 seconds even when full `git status` is backed off on a large Windows repo.
   */
  async readHead(cwd, options = {}) {
    if (this.#disposed) return { state: "unavailable", reason: "git-failed" };
    let directory;
    try {
      directory = await realpath(cwd);
    } catch {
      return { state: "unavailable", reason: "no-directory" };
    }
    const followActiveWorktree = options?.followActiveWorktree !== false;
    const targetCwd =
      typeof options?.targetCwd === "string" && options.targetCwd.length > 0
        ? options.targetCwd
        : null;
    try {
      const sessionLayout = await this.#resolveLayout(directory, false);
      if (!sessionLayout) return { state: "not-repository" };
      const scan = await this.#scanWorktrees(sessionLayout);
      const { targetLayout, autoFollowedWorktree, pinnedWorktree } =
        await this.#resolveTargetWorktree(sessionLayout, scan, { followActiveWorktree, targetCwd });
      const snap = await this.#readHeadFingerprint(targetLayout.gitDir, targetLayout.commonDir);
      const wtFp = this.#buildWorktreeFingerprint(scan, targetLayout, autoFollowedWorktree);
      return {
        state: "ready",
        root: targetLayout.root,
        sessionRoot: sessionLayout.root,
        branch: snap.branch,
        head: snap.head,
        operation: snap.operation,
        isWorktree: targetLayout.isWorktree,
        autoFollowedWorktree,
        pinnedWorktree,
        namedLinkedWorktreeCount: scan.namedLinkedWorktreeCount,
        worktrees: this.#formatWorktreesPayload(scan, targetLayout),
        resolvedByFastHead: snap.fastHead !== null,
        fingerprint: `${snap.fingerprint}#${wtFp}`,
      };
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        error.code === 128 &&
        typeof error.stderr === "string" &&
        error.stderr.includes("not a git repository")
      ) {
        this.#layoutCache.delete(directory);
        return { state: "not-repository" };
      }
      return { state: "unavailable", reason: "git-failed" };
    }
  }

  async #inspect(
    cwd,
    { includeUntracked, forceRefresh, followActiveWorktree = true, targetCwd = null },
    cacheEntry = null,
  ) {
    const startedAt = performance.now();
    try {
      const sessionLayout = await this.#resolveLayout(cwd, forceRefresh);
      if (!sessionLayout) return { state: "not-repository" };
      const scan = await this.#scanWorktrees(sessionLayout);
      const { targetLayout, autoFollowedWorktree, pinnedWorktree } =
        await this.#resolveTargetWorktree(sessionLayout, scan, { followActiveWorktree, targetCwd });
      const { root, gitDir, commonDir, canonGitDir, isWorktree, relativeCwd } = targetLayout;
      const gitCwd = targetLayout.canonGitDir === sessionLayout.canonGitDir ? cwd : root;

      // Read HEAD/operation/ref/index stamps directly from disk (0 git processes in the common case).
      const [headSnap, configBody] = await Promise.all([
        this.#readHeadFingerprint(gitDir, commonDir),
        this.#resolveSanitizedConfig(gitCwd, gitDir, commonDir, forceRefresh),
      ]);
      const { fastHead, operation, headStamp } = headSnap;
      const wtFp = this.#buildWorktreeFingerprint(scan, targetLayout, autoFollowedWorktree);
      const headFingerprint = `${headSnap.fingerprint}#${wtFp}`;
      if (cacheEntry) {
        cacheEntry.gitDir = gitDir;
        cacheEntry.commonDir = commonDir;
        cacheEntry.headSig = `${fastHead?.kind ?? "fallback"}:${fastHead?.branch ?? fastHead?.head ?? ""}:${headStamp}:${scan.worktreesStamp}`;
      }

      let branch;
      let refInfo;
      if (fastHead?.kind === "branch") {
        branch = fastHead.branch;
        refInfo = await this.#resolveBranchRefInfo(gitCwd, gitDir, commonDir, branch, forceRefresh);
      } else if (fastHead?.kind === "detached") {
        branch = null;
        refInfo = { head: fastHead.head, upstream: null, ahead: null, behind: null };
      } else {
        // Fallback for unusual HEAD formats.
        branch = await this.#runGit(["-C", gitCwd, "symbolic-ref", "--quiet", "--short", "HEAD"])
          .then(({ stdout }) => stdout.replace(/[\r\n]+$/u, "") || null)
          .catch((error) => {
            if (exitCode(error) === 1) return null;
            throw error;
          });
        if (branch !== null) {
          refInfo = await this.#resolveBranchRefInfo(
            gitCwd,
            gitDir,
            commonDir,
            branch,
            forceRefresh,
          );
        } else {
          const head = await this.#runGit(["-C", gitCwd, "rev-parse", "--verify", "--quiet", "HEAD"])
            .then(({ stdout }) => stdout.replace(/[\r\n]+$/u, "") || null)
            .catch((error) => {
              if (exitCode(error) === 1) return null;
              throw error;
            });
          refInfo = { head, upstream: null, ahead: null, behind: null };
        }
      }
      if (branch === null && refInfo.head === null) throw new Error("Missing Git HEAD");

      // Phase 2: run `git status` against a persistent per-repo sandbox GIT_DIR whose config is
      // strictly allowlisted (zero filters, includes, or hooks), eliminating TOCTOU races and
      // avoiding repeated mkdtemp/rm churn in %TEMP%.
      const statusDetail = await this.#readSandboxedStatus(
        canonGitDir,
        root,
        gitDir,
        commonDir,
        refInfo.head,
        configBody,
        includeUntracked,
      );
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      return {
        state: "ready",
        root,
        sessionRoot: sessionLayout.root,
        relativeCwd,
        branch,
        head: refInfo.head,
        upstream: refInfo.upstream,
        ahead: refInfo.ahead,
        behind: refInfo.behind,
        isWorktree,
        autoFollowedWorktree,
        pinnedWorktree,
        namedLinkedWorktreeCount: scan.namedLinkedWorktreeCount,
        worktrees: this.#formatWorktreesPayload(scan, targetLayout),
        operation,
        includeUntracked,
        durationMs,
        headFingerprint,
        ...statusDetail,
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      if (isTimeoutError(error)) {
        return { state: "unavailable", reason: "timeout", durationMs };
      }
      if (isMaxBufferError(error)) {
        return { state: "unavailable", reason: "output-too-large", durationMs };
      }
      if (
        error &&
        typeof error === "object" &&
        error.code === 128 &&
        typeof error.stderr === "string" &&
        error.stderr.includes("not a git repository")
      ) {
        this.#layoutCache.delete(cwd);
        return { state: "not-repository" };
      }
      return { state: "unavailable", reason: "git-failed", durationMs };
    }
  }

  async #readSandboxedStatus(
    canonGitDir,
    root,
    gitDir,
    commonDir,
    head,
    configBody,
    includeUntracked,
  ) {
    const sandboxKey = createHash("sha256").update(canonGitDir).digest("hex").slice(0, 24);
    return this.#withSandboxLock(sandboxKey, async () => {
      const sandboxRoot = await this.#ensureSandboxRoot();
      const sandbox = join(sandboxRoot, sandboxKey);
      let state = this.#sandboxCache.get(sandboxKey);

      if (!state || !(await pathExists(join(sandbox, "info")))) {
        await Promise.all([
          mkdir(join(sandbox, "refs"), { recursive: true }),
          mkdir(join(sandbox, "info"), { recursive: true }),
        ]);
        state = { headContent: null, configBody: null, excludeStamp: null };
        this.#sandboxCache.delete(sandboxKey);
        this.#sandboxCache.set(sandboxKey, state);
        pruneMap(this.#sandboxCache, MAX_CACHE_ENTRIES);
      }

      const headContent = head ? `${head}\n` : "ref: refs/heads/codexhost-unborn\n";
      const writes = [];
      if (state.headContent !== headContent) {
        writes.push(
          writeFile(join(sandbox, "HEAD"), headContent, "utf8").then(() => {
            state.headContent = headContent;
          }),
        );
      }
      if (state.configBody !== configBody) {
        writes.push(
          writeFile(join(sandbox, "config"), configBody, "utf8").then(() => {
            state.configBody = configBody;
          }),
        );
      }

      // Sync optional repo-local info/exclude only when mtime/size changes.
      const excludeSrc = join(commonDir, "info", "exclude");
      const excludeDst = join(sandbox, "info", "exclude");
      let nextExcludeStamp = "absent";
      let copyExclude = false;
      try {
        const stats = await lstat(excludeSrc);
        if (stats.isFile() && stats.size <= MAX_EXCLUDE_BYTES) {
          nextExcludeStamp = `${stats.mtimeMs}:${stats.size}`;
          copyExclude = true;
        }
      } catch {
        // Optional exclude file absent.
      }
      if (state.excludeStamp !== nextExcludeStamp) {
        if (copyExclude) {
          writes.push(
            copyFile(excludeSrc, excludeDst).then(() => {
              state.excludeStamp = nextExcludeStamp;
            }),
          );
        } else {
          writes.push(
            rm(excludeDst, { force: true }).then(() => {
              state.excludeStamp = "absent";
            }),
          );
        }
      }

      if (writes.length > 0) await Promise.all(writes);

      const { stdout } = await this.#runGit(
        [
          "status",
          "--porcelain=v2",
          "-z",
          `--untracked-files=${includeUntracked ? "all" : "no"}`,
          // Submodule subprocesses have their own config/filter scope. Report recorded
          // commit changes only, never recurse into their dirty files.
          "--ignore-submodules=dirty",
        ],
        {
          GIT_DIR: sandbox,
          GIT_WORK_TREE: root,
          GIT_INDEX_FILE: join(gitDir, "index"),
          GIT_OBJECT_DIRECTORY: join(commonDir, "objects"),
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: NULL_DEVICE,
          GIT_ATTR_NOSYSTEM: "1",
          GIT_ALLOW_PROTOCOL: "",
        },
      );
      return parseGitStatusEntries(stdout);
    });
  }
}

export async function activate(ctx) {
  const sandboxRoot =
    ctx && typeof ctx.dataDir === "string" && ctx.dataDir.length > 0
      ? join(ctx.dataDir, "sandboxes")
      : undefined;
  const reader = new WorkspaceGitStatusReader({ sandboxRoot });

  ctx.handle("gitStatus", async (params) => {
    const cwd =
      params && typeof params === "object" && typeof params.cwd === "string" ? params.cwd : "";
    const forceRefresh = params && typeof params === "object" && params.forceRefresh === true;
    const includeUntracked =
      params && typeof params === "object" && typeof params.includeUntracked === "boolean"
        ? params.includeUntracked
        : true;
    const followActiveWorktree =
      params && typeof params === "object" && typeof params.followActiveWorktree === "boolean"
        ? params.followActiveWorktree
        : true;
    const targetCwd =
      params && typeof params === "object" && typeof params.targetCwd === "string"
        ? params.targetCwd
        : "";
    if (!cwd || cwd.length > MAX_CWD_LENGTH || cwd.includes("\0")) {
      return { state: "unavailable", reason: "no-directory" };
    }
    if (targetCwd.length > MAX_CWD_LENGTH || targetCwd.includes("\0")) {
      return { state: "unavailable", reason: "no-directory" };
    }
    return reader.read(cwd, {
      forceRefresh,
      includeUntracked,
      followActiveWorktree,
      targetCwd: targetCwd || null,
    });
  });

  ctx.handle("gitHead", async (params) => {
    const cwd =
      params && typeof params === "object" && typeof params.cwd === "string" ? params.cwd : "";
    const followActiveWorktree =
      params && typeof params === "object" && typeof params.followActiveWorktree === "boolean"
        ? params.followActiveWorktree
        : true;
    const targetCwd =
      params && typeof params === "object" && typeof params.targetCwd === "string"
        ? params.targetCwd
        : "";
    if (!cwd || cwd.length > MAX_CWD_LENGTH || cwd.includes("\0")) {
      return { state: "unavailable", reason: "no-directory" };
    }
    if (targetCwd.length > MAX_CWD_LENGTH || targetCwd.includes("\0")) {
      return { state: "unavailable", reason: "no-directory" };
    }
    return reader.readHead(cwd, {
      followActiveWorktree,
      targetCwd: targetCwd || null,
    });
  });

  return () => reader.dispose();
}
