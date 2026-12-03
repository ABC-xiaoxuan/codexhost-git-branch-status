import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  activate as activateBackend,
  parseGitBranchRef,
  parseGitStatusEntries,
  parseRemoteWebUrl,
  parseUnifiedDiff,
  WorkspaceGitStatusReader,
} from "../backend/index.mjs";
import { activate as activateWeb } from "../web/index.mjs";

const NULL_DEVICE = process.platform === "win32" ? "NUL" : "/dev/null";
const EXT_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

async function loadJsdom() {
  try {
    return await import("jsdom");
  } catch {
    return await import("../../codex-host/node_modules/jsdom/lib/api.js");
  }
}

function createRepoFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "codexhost-git-ext-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: NULL_DEVICE,
      },
    });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  return { root, git };
}

test("manifest.json adheres to CodexHost manifestVersion 2 contract and settingsSchema", () => {
  const manifest = JSON.parse(readFileSync(join(EXT_ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.id, "git-branch-status");
  assert.equal(manifest.version, "0.4.1");
  assert.equal(manifest.repository, "https://github.com/ABC-xiaoxuan/codexhost-git-branch-status");
  assert.equal(typeof manifest.name.en, "string");
  assert.equal(typeof manifest.name["zh-CN"], "string");
  assert.equal(typeof manifest.description.en, "string");
  assert.equal(typeof manifest.description["zh-CN"], "string");
  assert.equal(manifest.web.entry, "web/index.mjs");
  assert.equal(manifest.web.style, "web/style.css");
  assert.equal(manifest.backend.entry, "backend/index.mjs");
  assert.notEqual(manifest.web.entry, manifest.backend.entry);
  assert.ok(Array.isArray(manifest.settingsSchema) && manifest.settingsSchema.length === 5);
  assert.deepEqual(
    manifest.settingsSchema.map((f) => f.key),
    [
      "pollIntervalSec",
      "showAheadBehindInPill",
      "includeUntracked",
      "followActiveWorktree",
      "compactPill",
    ],
  );
  assert.ok(existsSync(join(EXT_ROOT, manifest.icon)), "icon file must exist");
  const iconBytes = readFileSync(join(EXT_ROOT, manifest.icon));
  assert.deepEqual([...iconBytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(iconBytes.length <= 128 * 1024);
});

test("backend steady-state poll spawns only 1 git process, reuses sandbox, and invalidates on ref/exclude changes", async (t) => {
  const { root, git } = createRepoFixture(t);
  const sandboxRoot = mkdtempSync(join(tmpdir(), "codexhost-git-ext-sbx-"));
  t.after(() => rmSync(sandboxRoot, { recursive: true, force: true }));

  writeFileSync(join(root, "file.txt"), "one\n");
  git("add", ".");
  git("commit", "-m", "initial");

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const reader = new WorkspaceGitStatusReader({ sandboxRoot });
  t.after(() => reader.dispose());

  // Cold read discovers layout, config, ref, and status (4 git spawns; HEAD read directly from disk).
  const cold = await reader.read(root);
  assert.equal(cold.state, "ready");
  assert.equal(cold.branch, "main");
  assert.equal(typeof cold.durationMs, "number");
  assert.ok(reader.gitSpawnCount <= 4, `expected <=4 cold git spawns, got ${reader.gitSpawnCount}`);

  // Expire 2s result cache without changing refs/config: steady-state poll must spawn ONLY 1 git process (`git status`)!
  t.mock.timers.tick(2_100);
  writeFileSync(join(root, "file.txt"), "two\n");
  const beforeSteady = reader.gitSpawnCount;
  const steady = await reader.read(root);
  assert.equal(steady.state, "ready");
  assert.equal(steady.changedFiles, 1);
  assert.equal(
    reader.gitSpawnCount - beforeSteady,
    1,
    "steady-state poll should spawn only 1 git status process",
  );

  // Modifying .git/info/exclude must sync into the persistent sandbox immediately.
  t.mock.timers.tick(2_100);
  writeFileSync(join(root, "ignored.log"), "secret\n");
  writeFileSync(join(root, ".git", "info", "exclude"), "*.log\n");
  const excluded = await reader.read(root);
  assert.equal(excluded.state, "ready");
  assert.equal(excluded.untracked, 0, "updated .git/info/exclude must be reflected in reused sandbox");

  // Switching branch immediately busts the 2s result cache without waiting for TTL or forceRefresh,
  // and readHead() detects branch switches & index changes with ZERO git process spawns.
  const headBeforeSwitch = await reader.readHead(root);
  assert.equal(headBeforeSwitch.state, "ready");
  assert.equal(headBeforeSwitch.branch, "main");
  const spawnsBeforeHeadProbe = reader.gitSpawnCount;
  git("checkout", "-b", "feat/fast");
  const headAfterSwitch = await reader.readHead(root);
  assert.equal(headAfterSwitch.state, "ready");
  assert.equal(headAfterSwitch.branch, "feat/fast");
  assert.notEqual(headAfterSwitch.fingerprint, headBeforeSwitch.fingerprint);
  assert.equal(
    reader.gitSpawnCount,
    spawnsBeforeHeadProbe,
    "readHead() must detect branch switches with ZERO git spawns",
  );
  // Note: do NOT advance Date mock timer — 2s TTL cache must still bust immediately on HEAD change!
  const switched = await reader.read(root);
  assert.equal(switched.state, "ready");
  assert.equal(switched.branch, "feat/fast");
  assert.equal(typeof switched.headFingerprint, "string");
});

test("backend reads files list, worktree, subdir, includeUntracked, operation, upstream/gone, and conflicts", async (t) => {
  const { root, git } = createRepoFixture(t);
  const dataDir = mkdtempSync(join(tmpdir(), "codexhost-git-ext-data-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const handlers = new Map();
  const disposeBackend = await activateBackend({
    extensionId: "git-branch-status",
    extensionDir: EXT_ROOT,
    dataDir,
    readSettings: async () => ({}),
    writeSettings: async (v) => v,
    handle: (method, fn) => handlers.set(method, fn),
  });
  t.after(() => disposeBackend?.());
  const invoke = (params) => handlers.get("gitStatus")(params);

  assert.deepEqual(await invoke({}), { state: "unavailable", reason: "no-directory" });
  assert.deepEqual(await invoke({ cwd: "a\0b" }), { state: "unavailable", reason: "no-directory" });

  let status = await invoke({ cwd: root });
  assert.equal(status.state, "ready");
  assert.equal(status.branch, "main");
  assert.equal(status.head, null);
  assert.equal(status.isWorktree, false);
  assert.equal(status.operation, null);
  assert.deepEqual(status.files, []);

  writeFileSync(join(root, "tracked file.txt"), "one\n");
  mkdirSync(join(root, "packages", "app"), { recursive: true });
  git("add", ".");
  git("commit", "-m", "initial");
  writeFileSync(join(root, "tracked file.txt"), "two\n");
  git("add", "tracked file.txt");
  writeFileSync(join(root, "tracked file.txt"), "three\n");
  writeFileSync(join(root, "untracked.txt"), "x");

  status = await invoke({ cwd: join(root, "packages", "app"), forceRefresh: true });
  assert.equal(status.state, "ready");
  assert.equal(status.relativeCwd, "packages/app");
  assert.equal(status.changedFiles, 2);
  assert.equal(status.staged, 1);
  assert.equal(status.unstaged, 1);
  assert.equal(status.untracked, 1);
  assert.equal(status.includeUntracked, true);
  assert.deepEqual(status.files, [
    { path: "tracked file.txt", code: "MM", kind: "both" },
    { path: "untracked.txt", code: "?", kind: "untracked" },
  ]);

  const noUntracked = await invoke({ cwd: root, includeUntracked: false });
  assert.equal(noUntracked.state, "ready");
  assert.equal(noUntracked.includeUntracked, false);
  assert.equal(noUntracked.changedFiles, 1);
  assert.equal(noUntracked.untracked, 0);
  assert.deepEqual(noUntracked.files, [{ path: "tracked file.txt", code: "MM", kind: "both" }]);

  git("checkout", "--detach");
  status = await invoke({ cwd: root, forceRefresh: true });
  assert.equal(status.state, "ready");
  assert.equal(status.branch, null);
  assert.ok(status.head);
  git("checkout", "main");

  const wtBase = mkdtempSync(join(tmpdir(), "codexhost-git-ext-wt-"));
  t.after(() => rmSync(wtBase, { recursive: true, force: true }));
  const worktree = join(wtBase, "wt");
  git("worktree", "add", "-b", "feature/wt", worktree);
  mkdirSync(join(worktree, "nested"));
  const previousGitDir = process.env.GIT_DIR;
  process.env.GIT_DIR = join(root, "does-not-exist");
  let wtStatus;
  try {
    wtStatus = await invoke({ cwd: join(worktree, "nested"), forceRefresh: true });
  } finally {
    if (previousGitDir === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previousGitDir;
  }
  assert.equal(wtStatus.state, "ready");
  assert.equal(wtStatus.isWorktree, true);
  assert.equal(wtStatus.relativeCwd, "nested");
  assert.equal(wtStatus.branch, "feature/wt");
  assert.equal(wtStatus.root.replaceAll("\\", "/").endsWith("/wt"), true);

  // When main repo stays on main, creating a linked worktree makes auto-follow switch to it;
  // disabling followActiveWorktree or pinning "__main__" inspects main again.
  const mainWithWt = await invoke({ cwd: root, forceRefresh: true, followActiveWorktree: false });
  assert.equal(mainWithWt.state, "ready");
  assert.equal(mainWithWt.branch, "main");
  assert.equal(mainWithWt.isWorktree, false);
  assert.equal(mainWithWt.namedLinkedWorktreeCount, 1);
  assert.equal(mainWithWt.worktrees.length, 2);

  git("reset", "--hard");
  rmSync(join(root, "untracked.txt"), { force: true });
  git("branch", "tracking");
  git("branch", "--set-upstream-to=tracking");
  git("checkout", "-b", "feature-conflict");
  writeFileSync(join(root, "tracked file.txt"), "feature\n");
  git("commit", "-am", "feature");
  git("checkout", "main");
  writeFileSync(join(root, "tracked file.txt"), "main\n");
  git("commit", "-am", "main");

  const ahead = await invoke({ cwd: root, forceRefresh: true, followActiveWorktree: false });
  assert.equal(ahead.state, "ready");
  assert.equal(ahead.upstream, "tracking");
  assert.equal(ahead.ahead, 1);
  assert.equal(ahead.behind, 0);

  git("config", "remote.origin.url", "https://example.invalid/no-network");
  git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("branch", "--set-upstream-to=origin/main");
  git("update-ref", "-d", "refs/remotes/origin/main");
  const gone = await invoke({ cwd: root, forceRefresh: true, followActiveWorktree: false });
  assert.equal(gone.state, "ready");
  assert.equal(gone.upstream, "origin/main");
  assert.equal(gone.ahead, null);
  assert.equal(gone.behind, null);

  assert.throws(() => git("merge", "feature-conflict"));
  const conflict = await invoke({ cwd: root, forceRefresh: true, followActiveWorktree: false });
  assert.equal(conflict.state, "ready");
  assert.equal(conflict.operation, "merge");
  assert.equal(conflict.conflicted, 1);
  assert.equal(conflict.changedFiles, 1);
  assert.deepEqual(conflict.files, [{ path: "tracked file.txt", code: "U", kind: "conflicted" }]);

  const parsed = parseGitStatusEntries(
    "2 R. N... 100644 100644 100644 abc def R100 new name.ts\x001 .M fake\x00? untracked\nu fake\x00u UU N... 100644 100644 100644 100644 h1 h2 h3 conflict file.ts\x00",
    2,
  );
  assert.deepEqual(parsed, {
    changedFiles: 3,
    staged: 1,
    unstaged: 0,
    untracked: 1,
    conflicted: 1,
    files: [
      { path: "conflict file.ts", code: "U", kind: "conflicted" },
      { path: "new name.ts", origPath: "1 .M fake", code: "R", kind: "staged" },
    ],
    filesTruncated: 1,
  });
  assert.deepEqual(
    parseGitBranchRef(
      "refs/heads/feat/sub\0aaa\0origin/feat/sub\0[ahead 9]\nrefs/heads/feat\0bbb\0origin/feat\0[ahead 2, behind 1]\n",
      "feat",
    ),
    { head: "bbb", upstream: "origin/feat", ahead: 2, behind: 1 },
  );
});

test("backend never executes repository filters, includeIf, info/attributes, fsmonitor, or submodule filters", async (t) => {
  const { root, git } = createRepoFixture(t);
  const helperRoot = mkdtempSync(join(tmpdir(), "codexhost-git-ext-sec-"));
  t.after(() => rmSync(helperRoot, { recursive: true, force: true }));
  const marker = join(helperRoot, "filter-executed");
  const markerScript = join(helperRoot, "mark.mjs");
  writeFileSync(
    markerScript,
    `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "executed");`,
  );
  const command = `'${process.execPath.replaceAll("\\", "/")}' '${markerScript.replaceAll("\\", "/")}'`;

  writeFileSync(join(root, "file"), "base\n");
  writeFileSync(join(root, "eq-file"), "base\n");
  writeFileSync(join(root, "process-file"), "base\n");
  writeFileSync(join(root, "info-file"), "base\n");
  writeFileSync(
    join(root, ".gitattributes"),
    "file filter=danger\neq-file filter=danger=x\nprocess-file filter=process-driver\n",
  );
  writeFileSync(join(root, ".git", "info", "attributes"), "info-file filter=info-driver\n");
  git("add", ".");
  git("commit", "-m", "base");

  const include = join(helperRoot, "included-config");
  writeFileSync(
    include,
    [
      `[filter "danger"]`,
      `clean = ${command}`,
      `required = true`,
      `[filter "danger=x"]`,
      `clean = ${command}`,
      `required = true`,
      `[filter "process-driver"]`,
      `process = ${command}`,
      `[filter "info-driver"]`,
      `clean = ${command}`,
      `required = true`,
      `[core]`,
      `fsmonitor = ${command}`,
    ].join("\n"),
  );
  git("config", "include.path", include);
  git("config", "includeIf.onbranch:main.path", include);

  writeFileSync(join(root, "file"), "edit\n");
  writeFileSync(join(root, "eq-file"), "edit\n");
  writeFileSync(join(root, "process-file"), "edit\n");
  writeFileSync(join(root, "info-file"), "edit\n");

  const reader = new WorkspaceGitStatusReader();
  t.after(() => reader.dispose());
  const status = await reader.read(root);
  assert.equal(existsSync(marker), false, "sandboxed status must never run configured filters");
  assert.equal(status.state, "ready");
  assert.equal(status.unstaged, 4);
  assert.equal(status.changedFiles, 4);

  // Negative control: unprotected git status actually invokes the configured filter.
  try {
    git("-c", "core.fsmonitor=false", "status", "--porcelain=v2");
  } catch {
    // Required filter fails after touching marker.
  }
  assert.equal(existsSync(marker), true, "unprotected git status must execute the filter");
  rmSync(marker, { force: true });

  // Submodule isolation.
  const child = createRepoFixture(t);
  writeFileSync(join(child.root, "file"), "child\n");
  child.git("add", ".");
  child.git("commit", "-m", "child");
  const parent = createRepoFixture(t);
  parent.git("-c", "protocol.file.allow=always", "submodule", "add", child.root, "child");
  parent.git("commit", "-am", "submodule");
  const childDir = join(parent.root, "child");
  const childGit = (...args) =>
    execFileSync("git", ["-C", childDir, ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: NULL_DEVICE },
    });
  writeFileSync(join(childDir, ".gitattributes"), "file filter=danger\n");
  childGit("config", "filter.danger.clean", command);
  writeFileSync(join(childDir, "file"), "modified child\n");

  const dirtySubmodule = await reader.read(parent.root, { forceRefresh: true });
  assert.equal(existsSync(marker), false, "parent status must not run child filters");
  assert.equal(dirtySubmodule.state, "ready");
  assert.equal(dirtySubmodule.changedFiles, 0);

  childGit("-c", "filter.danger.clean=", "add", "file");
  childGit(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "filter.danger.clean=",
    "commit",
    "-m",
    "child-2",
  );
  rmSync(marker, { force: true });
  const movedSubmodule = await reader.read(parent.root, { forceRefresh: true });
  assert.equal(existsSync(marker), false, "submodule commit check must not run child filters");
  assert.equal(movedSubmodule.state, "ready");
  assert.equal(movedSubmodule.changedFiles, 1);
  assert.equal(movedSubmodule.unstaged, 1);
});

test("web frontend preserves DOM identity on unchanged refreshes, copies file paths, restores Escape focus, and shows slow-repo hint", async () => {
  const { JSDOM } = await loadJsdom();
  const dom = new JSDOM(
    `<!doctype html><html lang="zh-CN"><body><div data-cx-region="app"><main data-cx-region="conversation"><div data-cx-region="composer-dock"><span id="meter"></span></div></main></div></body></html>`,
    { url: "http://localhost:3000/" },
  );
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevMutationObserver = globalThis.MutationObserver;
  const copiedTexts = [];
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: {
      language: "zh-CN",
      clipboard: {
        async writeText(text) {
          copiedTexts.push(text);
        },
      },
    },
    configurable: true,
  });
  globalThis.MutationObserver = dom.window.MutationObserver;

  try {
    const controller = new AbortController();
    let currentSession = {
      id: "s1",
      title: "Repo A",
      cwd: "/repo/a",
      workspaceId: "ws-a",
      isBlank: false,
      isRemote: false,
      running: false,
    };
    const listeners = new Set();
    const storageListeners = new Set();
    let storedSettings = {
      pollIntervalSec: "10",
      showAheadBehindInPill: true,
      includeUntracked: true,
    };
    let callCount = 0;
    const invoked = [];
    const mounts = new Set();

    const api = {
      id: "git-branch-status",
      apiVersion: 1,
      signal: controller.signal,
      dom: {
        mount(target, position = "append") {
          const parent =
            target === "composer-dock"
              ? document.querySelector('[data-cx-region="conversation"] [data-cx-region="composer-dock"]')
              : null;
          if (!parent) return undefined;
          const container = document.createElement("div");
          container.setAttribute("data-cx-web-ext-mount", "git-branch-status");
          if (position === "prepend") parent.prepend(container);
          else parent.append(container);
          mounts.add(container);
          return {
            container,
            dispose() {
              mounts.delete(container);
              container.remove();
            },
          };
        },
        mark() {},
        unmark() {},
      },
      track() {},
      assets: { url: (p) => p },
      storage: {
        get: async () => ({ ...storedSettings }),
        set: async (v) => v,
        onChange(fn) {
          storageListeners.add(fn);
          return () => storageListeners.delete(fn);
        },
      },
      backend: {
        async invoke(method, params) {
          callCount++;
          invoked.push({ method, params });
          if (params.cwd === "/repo/a") {
            return {
              state: "ready",
              root: "/repo/a",
              relativeCwd: "packages/ui",
              branch: "feat/plugin",
              head: "1234567890abcdef",
              upstream: "origin/feat/plugin",
              ahead: 2,
              behind: 1,
              isWorktree: true,
              operation: "rebase",
              includeUntracked: params.includeUntracked,
              durationMs: callCount === 1 ? 42 : 2_850,
              changedFiles: params.includeUntracked ? 3 : 2,
              staged: 1,
              unstaged: 1,
              untracked: params.includeUntracked ? 1 : 0,
              conflicted: 0,
              files: [
                { path: "src/app.ts", code: "M", kind: "staged" },
                { path: "src/new.ts", origPath: "src/old.ts", code: "R", kind: "staged" },
              ],
              filesTruncated: params.includeUntracked ? 1 : 0,
              checkedAt: new Date(Date.UTC(2026, 10, 27, 6, 0, callCount)).toISOString(),
            };
          }
          return { state: "not-repository" };
        },
      },
      session: {
        getActive: () => (currentSession ? { ...currentSession } : null),
        onChange(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      },
      settings: { registerPage: () => () => {} },
      panels: { register: () => () => {} },
    };

    const dispose = activateWeb(api);
    await new Promise((r) => setTimeout(r, 25));

    const pillBefore = document.querySelector(".cx-git-ext-pill");
    assert.ok(pillBefore, "Git status pill should mount in composer-dock");
    assert.match(pillBefore.textContent, /feat\/plugin/);
    assert.match(pillBefore.textContent, /WT/);
    assert.match(pillBefore.textContent, /REBASING/);
    assert.match(pillBefore.textContent, /↑2 ↓1/);
    assert.match(pillBefore.textContent, /● 3/);

    // Open popover, verify duration, file copy buttons, and DOM stability across refresh.
    pillBefore.click();
    const dialog = document.querySelector(".cx-git-ext-panel");
    assert.ok(dialog);
    assert.match(dialog.textContent, /42ms/);
    const fileListBefore = dialog.querySelector(".cx-git-ext-files");
    const fileCopyButtons = dialog.querySelectorAll(".cx-git-ext-file .cx-git-ext-copy");
    assert.equal(fileCopyButtons.length, 2, "Every changed file item should have a copy button");
    fileCopyButtons[1].click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copiedTexts.at(-1), "src/new.ts");

    // Manual refresh returning identical status except slow durationMs (2850ms):
    // Pill button DOM element identity must be preserved (no unnecessary pill rebuild!),
    // while popover updates to display the slow-repo warning and 2850ms duration.
    dialog.querySelector(".cx-git-ext-refresh").click();
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      document.querySelector(".cx-git-ext-pill"),
      pillBefore,
      "Pill DOM must not be destroyed/rebuilt when visual pill fingerprint is unchanged",
    );
    assert.match(document.querySelector(".cx-git-ext-panel").textContent, /2850ms/);
    assert.ok(
      document.querySelector(".cx-git-ext-hint-warn"),
      "Slow scan (>=2500ms) should display slow-repo warning hint",
    );

    // Another refresh with identical slow-state fingerprint keeps popover list DOM intact in place.
    const fileListSlow = document.querySelector(".cx-git-ext-files");
    document.querySelector(".cx-git-ext-refresh").click();
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      document.querySelector(".cx-git-ext-files"),
      fileListSlow,
      "Popover file list DOM should stay intact in place when only timestamp updates",
    );
    assert.notEqual(fileListBefore, null);

    // Escape closes popover and restores focus to the pill button.
    document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(document.querySelector(".cx-git-ext-panel"), null);
    assert.strictEqual(document.activeElement, pillBefore);

    // Live setting change hides ↑↓ in pill without extra backend call.
    const callsBeforeToggle = invoked.length;
    storedSettings = { ...storedSettings, showAheadBehindInPill: false };
    for (const fn of storageListeners) fn({ ...storedSettings });
    assert.equal(invoked.length, callsBeforeToggle);
    assert.doesNotMatch(document.querySelector(".cx-git-ext-pill").textContent, /↑2/);

    // Clean disposal leaves zero mounted DOM, popovers, or listeners.
    controller.abort();
    dispose?.();
    assert.equal(document.querySelector('[data-cx-web-ext-mount="git-branch-status"]'), null);
    assert.equal(document.querySelector(".cx-git-ext-panel"), null);
    assert.equal(listeners.size, 0);
    assert.equal(storageListeners.size, 0);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
    });
    globalThis.MutationObserver = prevMutationObserver;
    dom.window.close();
  }
});

test("web frontend falls back cleanly on current CodexHost without api.session or composer-dock region", async () => {
  const { JSDOM } = await loadJsdom();
  const dom = new JSDOM(
    `<!doctype html><html lang="zh-CN"><head><base href="./"></head><body>
      <div data-cx-region="app">
        <main data-cx-region="conversation">
          <div data-conversation-content="" data-conversation-session="thread-1">
            <div data-composer-dock><span id="meter"></span></div>
          </div>
        </main>
      </div>
    </body></html>`,
    { url: "http://localhost:3000/" },
  );
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevFetch = globalThis.fetch;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.MutationObserver = dom.window.MutationObserver;

  const sessionMap = {
    "thread-1": { sessionId: "thread-1", cwd: "/repo/legacy-a", running: false, blank: false },
    "thread-2": { sessionId: "thread-2", cwd: "/repo/legacy-b", running: false, blank: false },
    "child-1": { sessionId: "child-1", parentSessionId: "thread-2", cwd: null, running: false, blank: false },
  };
  let fetchCalls = 0;
  let lastFetchSignal = null;
  globalThis.fetch = async (_url, init) => {
    fetchCalls++;
    lastFetchSignal = init?.signal ?? null;
    await new Promise((r) => setTimeout(r, 25));
    const body = JSON.parse(init.body);
    const id = body.payload.args.request.sessionId;
    const item = sessionMap[id];
    const items = item ? [item] : [];
    if (item?.parentSessionId && sessionMap[item.parentSessionId]) {
      items.push(sessionMap[item.parentSessionId]);
    }
    return {
      ok: true,
      async json() {
        return { result: { ok: true, value: { items } } };
      },
    };
  };

  try {
    const controller = new AbortController();
    const api = {
      id: "git-branch-status",
      apiVersion: 1,
      signal: controller.signal,
      dom: {
        mount(target, position = "append") {
          if (typeof target === "string") return undefined;
          const container = document.createElement("div");
          container.setAttribute("data-cx-web-ext-mount", "git-branch-status");
          if (position === "prepend") target.prepend(container);
          else target.append(container);
          return {
            container,
            dispose() {
              container.remove();
            },
          };
        },
        mark() {},
        unmark() {},
      },
      track() {},
      assets: { url: (p) => p },
      storage: { get: async () => ({}), set: async (v) => v, onChange: () => () => {} },
      backend: {
        async invoke(_method, params) {
          return {
            state: "ready",
            root: params.cwd,
            relativeCwd: null,
            branch: params.cwd.endsWith("-a") ? "main" : "dev",
            head: "abcdef1234567",
            upstream: null,
            ahead: null,
            behind: null,
            isWorktree: false,
            operation: null,
            includeUntracked: true,
            durationMs: 18,
            changedFiles: params.cwd.endsWith("-a") ? 2 : 0,
            staged: 1,
            unstaged: 1,
            untracked: 0,
            conflicted: 0,
            files: [],
            filesTruncated: 0,
            checkedAt: "2026-11-27T07:00:00.000Z",
          };
        },
      },
      settings: { registerPage: () => () => {} },
      panels: { register: () => () => {} },
    };

    const dispose = activateWeb(api);
    const app = document.querySelector('[data-cx-region="app"]');
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 4));
      const tick = document.createElement("span");
      tick.textContent = String(i);
      app.append(tick);
    }
    await new Promise((r) => setTimeout(r, 120));

    let pill = document.querySelector(".cx-git-ext-pill");
    assert.ok(pill, "Compat mode must not livelock under concurrent DOM mutations");
    assert.equal(fetchCalls, 1, "Must not spam session/list while lookup is already in flight");
    assert.strictEqual(lastFetchSignal, controller.signal, "Compat session/list fetch must forward api.signal");
    assert.match(pill.textContent, /main/);
    assert.match(pill.textContent, /● 2/);

    document
      .querySelector("[data-conversation-session]")
      .setAttribute("data-conversation-session", "thread-2");
    await new Promise((r) => setTimeout(r, 150));

    pill = document.querySelector(".cx-git-ext-pill");
    assert.ok(pill);
    assert.match(pill.textContent, /dev/);
    assert.doesNotMatch(pill.textContent, /●/);

    // Subagent without its own cwd inherits parent's cwd in compat mode.
    document
      .querySelector("[data-conversation-session]")
      .setAttribute("data-conversation-session", "child-1");
    await new Promise((r) => setTimeout(r, 150));
    pill = document.querySelector(".cx-git-ext-pill");
    assert.ok(pill);
    assert.match(pill.textContent, /dev/);

    // Switching to an unknown/missing session clears the stale pill immediately instead of staying stuck on `dev`.
    document
      .querySelector("[data-conversation-session]")
      .setAttribute("data-conversation-session", "missing-session");
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      document.querySelector(".cx-git-ext-pill"),
      null,
      "Compat mode must clear previous session pill when switching to a session whose lookup returns empty",
    );

    controller.abort();
    dispose?.();
    assert.equal(document.querySelector('[data-cx-web-ext-mount="git-branch-status"]'), null);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
    });
    globalThis.MutationObserver = prevMutationObserver;
    globalThis.fetch = prevFetch;
    dom.window.close();
  }
});

test("backend auto-follows newly active linked worktree, respects manual pin, and returns to main after merge (0 extra spawns in readHead)", async (t) => {
  const { root, git } = createRepoFixture(t);
  writeFileSync(join(root, "app.txt"), "v1\n");
  git("add", ".");
  git("commit", "-m", "init");

  const reader = new WorkspaceGitStatusReader();
  t.after(() => reader.dispose());

  // Initial main read.
  const initial = await reader.read(root);
  assert.equal(initial.state, "ready");
  assert.equal(initial.branch, "main");
  assert.equal(initial.isWorktree, false);
  assert.equal(initial.autoFollowedWorktree, false);
  assert.equal(initial.namedLinkedWorktreeCount, 0);

  // Wait >80ms so the worktree's mtime strictly leads main's commit mtime.
  await new Promise((r) => setTimeout(r, 120));
  const wtBase = mkdtempSync(join(tmpdir(), "codexhost-git-ext-autofollow-"));
  t.after(() => rmSync(wtBase, { recursive: true, force: true }));
  const wtDir = join(wtBase, "Epeius-render-pipeline");
  git("worktree", "add", "-b", "feat/linux-deploy-kit", wtDir);
  writeFileSync(join(wtDir, "deploy.txt"), "new feature\n");

  // Zero-spawn readHead() immediately detects the newly active linked worktree!
  const spawnsBeforeHead = reader.gitSpawnCount;
  const headSnap = await reader.readHead(root, { followActiveWorktree: true });
  assert.equal(reader.gitSpawnCount, spawnsBeforeHead, "readHead() must spawn ZERO git processes");
  assert.equal(headSnap.state, "ready");
  assert.equal(headSnap.branch, "feat/linux-deploy-kit");
  assert.equal(headSnap.isWorktree, true);
  assert.equal(headSnap.autoFollowedWorktree, true);
  assert.equal(headSnap.namedLinkedWorktreeCount, 1);

  // Full read() on main session automatically inspects the active worktree's branch & changed files.
  const followed = await reader.read(root, { followActiveWorktree: true });
  assert.equal(followed.state, "ready");
  assert.equal(followed.branch, "feat/linux-deploy-kit");
  assert.equal(followed.isWorktree, true);
  assert.equal(followed.autoFollowedWorktree, true);
  assert.equal(followed.changedFiles, 1);
  assert.deepEqual(followed.files, [{ path: "deploy.txt", code: "?", kind: "untracked" }]);
  assert.equal(followed.worktrees.length, 2);
  assert.equal(followed.worktrees.find((w) => w.active)?.branch, "feat/linux-deploy-kit");

  // Manual pin to "__main__" stays on main even while worktree is newer.
  const pinnedMain = await reader.read(root, {
    followActiveWorktree: true,
    targetCwd: "__main__",
    forceRefresh: true,
  });
  assert.equal(pinnedMain.branch, "main");
  assert.equal(pinnedMain.isWorktree, false);
  assert.equal(pinnedMain.pinnedWorktree, true);
  assert.equal(pinnedMain.namedLinkedWorktreeCount, 1);

  // Commit in worktree, then fast-forward merge into main -> main becomes newer and auto-follow returns to main!
  execFileSync("git", ["-C", wtDir, "add", "."], {
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: NULL_DEVICE },
  });
  execFileSync("git", ["-C", wtDir, "commit", "-m", "feat deploy"], {
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: NULL_DEVICE },
  });
  await new Promise((r) => setTimeout(r, 120));
  git("merge", "--ff-only", "feat/linux-deploy-kit");

  const afterMerge = await reader.read(root, { followActiveWorktree: true, forceRefresh: true });
  assert.equal(afterMerge.branch, "main");
  assert.equal(afterMerge.isWorktree, false);
  assert.equal(afterMerge.autoFollowedWorktree, false);
  assert.equal(afterMerge.namedLinkedWorktreeCount, 1);

  // Manual pin to the linked worktree path still lets user inspect it on demand!
  const pinnedWt = await reader.read(root, {
    followActiveWorktree: true,
    targetCwd: wtDir,
    forceRefresh: true,
  });
  assert.equal(pinnedWt.branch, "feat/linux-deploy-kit");
  assert.equal(pinnedWt.isWorktree, true);
  assert.equal(pinnedWt.pinnedWorktree, true);

  // When the session itself runs inside a linked worktree, pinning "__main__" must inspect the main repository.
  const wtSessionMain = await reader.read(wtDir, {
    followActiveWorktree: true,
    targetCwd: "__main__",
    forceRefresh: true,
  });
  assert.equal(wtSessionMain.state, "ready");
  assert.equal(wtSessionMain.branch, "main");
  assert.equal(wtSessionMain.isWorktree, false);
  assert.equal(wtSessionMain.pinnedWorktree, true);

  const wtSessionMainHead = await reader.readHead(wtDir, {
    followActiveWorktree: true,
    targetCwd: "__main__",
  });
  assert.equal(wtSessionMainHead.state, "ready");
  assert.equal(wtSessionMainHead.branch, "main");
  assert.equal(wtSessionMainHead.isWorktree, false);
  assert.equal(wtSessionMainHead.pinnedWorktree, true);

  // Unpinning returns to the session's own linked worktree.
  const wtSessionSelf = await reader.read(wtDir, {
    followActiveWorktree: true,
    forceRefresh: true,
  });
  assert.equal(wtSessionSelf.state, "ready");
  assert.equal(wtSessionSelf.branch, "feat/linux-deploy-kit");
  assert.equal(wtSessionSelf.isWorktree, true);
  assert.equal(wtSessionSelf.pinnedWorktree, false);
});

test("web frontend displays +N WT badge and lets user switch between main and linked worktrees in popover", async () => {
  const { JSDOM } = await loadJsdom();
  const dom = new JSDOM(
    `<!doctype html><html lang="zh-CN"><body><div data-cx-region="app"><main data-cx-region="conversation"><div data-cx-region="composer-dock"><span id="meter"></span></div></main></div></body></html>`,
    { url: "http://localhost:3000/" },
  );
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevMutationObserver = globalThis.MutationObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.MutationObserver = dom.window.MutationObserver;

  try {
    const controller = new AbortController();
    const statusRequests = [];
    const api = {
      id: "git-branch-status",
      apiVersion: 1,
      signal: controller.signal,
      dom: {
        mount(target, position = "append") {
          const parent =
            target === "composer-dock"
              ? document.querySelector('[data-cx-region="conversation"] [data-cx-region="composer-dock"]')
              : null;
          if (!parent) return undefined;
          const container = document.createElement("div");
          container.setAttribute("data-cx-web-ext-mount", "git-branch-status");
          if (position === "prepend") parent.prepend(container);
          else parent.append(container);
          return { container, dispose: () => container.remove() };
        },
        mark() {},
        unmark() {},
      },
      track() {},
      assets: { url: (p) => p },
      storage: {
        get: async () => ({
          pollIntervalSec: "0",
          showAheadBehindInPill: true,
          includeUntracked: true,
          followActiveWorktree: true,
        }),
        set: async (v) => v,
        onChange: () => () => {},
      },
      backend: {
        async invoke(method, params) {
          if (method !== "gitStatus") return { state: "unavailable", reason: "git-failed" };
          statusRequests.push(params);
          const viewingWt = params.targetCwd === "/repo/Epeius-render-pipeline";
          return {
            state: "ready",
            root: viewingWt ? "/repo/Epeius-render-pipeline" : "/repo/Epeius",
            sessionRoot: "/repo/Epeius",
            relativeCwd: null,
            branch: viewingWt ? "feat/linux-deploy-kit" : "main",
            head: "e6cb4514e558",
            upstream: null,
            ahead: null,
            behind: null,
            isWorktree: viewingWt,
            autoFollowedWorktree: false,
            pinnedWorktree: Boolean(params.targetCwd),
            namedLinkedWorktreeCount: 2,
            worktrees: [
              {
                path: "/repo/Epeius",
                name: "Epeius",
                branch: "main",
                head: null,
                operation: null,
                isMain: true,
                isTemp: false,
                locked: false,
                active: !viewingWt,
              },
              {
                path: "/repo/Epeius-render-pipeline",
                name: "Epeius-render-pipeline",
                branch: "feat/linux-deploy-kit",
                head: null,
                operation: null,
                isMain: false,
                isTemp: false,
                locked: false,
                active: viewingWt,
              },
            ],
            operation: null,
            includeUntracked: true,
            durationMs: 25,
            headFingerprint: viewingWt ? "wt" : "main",
            changedFiles: viewingWt ? 1 : 0,
            staged: 0,
            unstaged: viewingWt ? 1 : 0,
            untracked: 0,
            conflicted: 0,
            files: viewingWt ? [{ path: "deploy.sh", code: "M", kind: "unstaged" }] : [],
            filesTruncated: 0,
            checkedAt: "2026-11-28T13:30:00.000Z",
          };
        },
      },
      session: {
        getActive: () => ({
          id: "s-epeius",
          title: "Epeius",
          cwd: "/repo/Epeius",
          workspaceId: "ws-1",
          isBlank: false,
          isRemote: false,
          running: false,
        }),
        onChange: () => () => {},
      },
      settings: { registerPage: () => () => {} },
      panels: { register: () => () => {} },
    };

    const dispose = activateWeb(api);
    await new Promise((r) => setTimeout(r, 30));

    let pill = document.querySelector(".cx-git-ext-pill");
    assert.ok(pill);
    assert.match(pill.textContent, /main/);
    assert.match(pill.textContent, /\+2 WT/);

    // Open popover, verify Worktrees switcher lists both main and feat/linux-deploy-kit, click to switch!
    pill.click();
    const wtButtons = document.querySelectorAll(".cx-git-ext-wt-btn");
    assert.equal(wtButtons.length, 2);
    assert.match(wtButtons[1].textContent, /feat\/linux-deploy-kit/);
    wtButtons[1].click();
    await new Promise((r) => setTimeout(r, 30));

    pill = document.querySelector(".cx-git-ext-pill");
    assert.match(pill.textContent, /feat\/linux-deploy-kit/);
    assert.match(pill.textContent, /WT/);
    assert.match(pill.textContent, /● 1/);
    assert.equal(statusRequests.at(-1).targetCwd, "/repo/Epeius-render-pipeline");

    // Clicking "恢复自动" clears manual pin and returns to auto mode.
    const autoBtn = document.querySelector(".cx-git-ext-wt-auto-btn");
    assert.ok(autoBtn, "Pinned worktree should offer Auto reset button");
    autoBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(statusRequests.at(-1).targetCwd, undefined);
    assert.match(document.querySelector(".cx-git-ext-pill").textContent, /main/);

    controller.abort();
    dispose?.();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
    });
    globalThis.MutationObserver = prevMutationObserver;
    dom.window.close();
  }
});

test("web frontend fast gitHead probe switches branch within ~2s even when slow gitStatus is backed off", async () => {
  const { JSDOM } = await loadJsdom();
  const dom = new JSDOM(
    `<!doctype html><html lang="zh-CN"><body><div data-cx-region="app"><main data-cx-region="conversation"><div data-cx-region="composer-dock"><span id="meter"></span></div></main></div></body></html>`,
    { url: "http://localhost:3000/" },
  );
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevMutationObserver = globalThis.MutationObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.MutationObserver = dom.window.MutationObserver;

  try {
    const controller = new AbortController();
    let currentBranch = "main";
    let statusCalls = 0;
    let headCalls = 0;
    let releaseSecondStatus;
    const secondStatusGate = new Promise((r) => {
      releaseSecondStatus = r;
    });

    const api = {
      id: "git-branch-status",
      apiVersion: 1,
      signal: controller.signal,
      dom: {
        mount(target, position = "append") {
          const parent =
            target === "composer-dock"
              ? document.querySelector('[data-cx-region="conversation"] [data-cx-region="composer-dock"]')
              : null;
          if (!parent) return undefined;
          const container = document.createElement("div");
          container.setAttribute("data-cx-web-ext-mount", "git-branch-status");
          if (position === "prepend") parent.prepend(container);
          else parent.append(container);
          return { container, dispose: () => container.remove() };
        },
        mark() {},
        unmark() {},
      },
      track() {},
      assets: { url: (p) => p },
      storage: {
        get: async () => ({ pollIntervalSec: "30", showAheadBehindInPill: true, includeUntracked: true }),
        set: async (v) => v,
        onChange: () => () => {},
      },
      backend: {
        async invoke(method, params) {
          if (method === "gitHead") {
            headCalls++;
            return {
              state: "ready",
              branch: currentBranch,
              head: null,
              operation: null,
              isWorktree: false,
              resolvedByFastHead: true,
              fingerprint: `branch|${currentBranch}||`,
            };
          }
          if (method === "gitStatus") {
            statusCalls++;
            if (statusCalls === 2) {
              assert.equal(params.forceRefresh, true);
              await secondStatusGate;
            }
            return {
              state: "ready",
              root: "/repo/slow",
              relativeCwd: null,
              branch: currentBranch,
              head: "abcdef1234567",
              upstream: null,
              ahead: null,
              behind: null,
              isWorktree: false,
              operation: null,
              includeUntracked: true,
              durationMs: 3_500, // Triggers 45s full-status backoff
              headFingerprint: `branch|${currentBranch}||`,
              changedFiles: currentBranch === "main" ? 0 : 1,
              staged: 0,
              unstaged: currentBranch === "main" ? 0 : 1,
              untracked: 0,
              conflicted: 0,
              files: [],
              filesTruncated: 0,
              checkedAt: new Date().toISOString(),
            };
          }
          throw new Error(`Unexpected method: ${method}`);
        },
      },
      session: {
        getActive: () => ({
          id: "s-slow",
          title: "Slow Repo",
          cwd: "/repo/slow",
          workspaceId: "ws-1",
          isBlank: false,
          isRemote: false,
          running: true,
        }),
        onChange: () => () => {},
      },
      settings: { registerPage: () => () => {} },
      panels: { register: () => () => {} },
    };

    const dispose = activateWeb(api);
    await new Promise((r) => setTimeout(r, 30));
    assert.match(document.querySelector(".cx-git-ext-pill").textContent, /main/);
    assert.equal(statusCalls, 1);

    // Switch branch mid-conversation while full gitStatus is backed off to 45s!
    currentBranch = "feat/live-switch";
    // Wait for the 2s gitHead probe to fire (well before 45s backoff!).
    await new Promise((r) => setTimeout(r, 2_250));

    assert.ok(headCalls >= 1, "gitHead probe should have fired within ~2s");
    // Even BEFORE the slow 2nd gitStatus resolves, optimistic pill update already reflects the new branch!
    assert.match(document.querySelector(".cx-git-ext-pill").textContent, /feat\/live-switch/);
    assert.equal(statusCalls, 2, "gitHead branch change must immediately trigger full gitStatus refresh");

    // Release slow 2nd gitStatus and verify changed file count catches up too.
    releaseSecondStatus();
    await new Promise((r) => setTimeout(r, 30));
    assert.match(document.querySelector(".cx-git-ext-pill").textContent, /● 1/);

    controller.abort();
    dispose?.();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
    });
    globalThis.MutationObserver = prevMutationObserver;
    dom.window.close();
  }
});

test("web frontend clears stale worktree pin on deletion, coalesces visibilitychange+focus, and shows output-too-large hint", async () => {
  const { JSDOM } = await loadJsdom();
  const dom = new JSDOM(
    `<!doctype html><html lang="zh-CN"><body><div data-cx-region="app"><main data-cx-region="conversation"><div data-cx-region="composer-dock"><span id="meter"></span></div></main></div></body></html>`,
    { url: "http://localhost:3000/" },
  );
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevMutationObserver = globalThis.MutationObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.MutationObserver = dom.window.MutationObserver;

  try {
    const controller = new AbortController();
    let wtExists = true;
    let simulateTooLarge = false;
    const statusRequests = [];
    const api = {
      id: "git-branch-status",
      apiVersion: 1,
      signal: controller.signal,
      dom: {
        mount(target, position = "append") {
          const parent =
            target === "composer-dock"
              ? document.querySelector('[data-cx-region="conversation"] [data-cx-region="composer-dock"]')
              : null;
          if (!parent) return undefined;
          const container = document.createElement("div");
          container.setAttribute("data-cx-web-ext-mount", "git-branch-status");
          if (position === "prepend") parent.prepend(container);
          else parent.append(container);
          return { container, dispose: () => container.remove() };
        },
        mark() {},
        unmark() {},
      },
      track() {},
      assets: { url: (p) => p },
      storage: {
        get: async () => ({
          pollIntervalSec: "0",
          showAheadBehindInPill: true,
          includeUntracked: true,
          followActiveWorktree: true,
        }),
        set: async (v) => v,
        onChange: () => () => {},
      },
      backend: {
        async invoke(method, params) {
          if (method !== "gitStatus") return { state: "unavailable", reason: "git-failed" };
          statusRequests.push(params);
          if (simulateTooLarge) {
            return { state: "unavailable", reason: "output-too-large", durationMs: 300 };
          }
          const viewingWt = wtExists && params.targetCwd === "/repo/demo-wt";
          return {
            state: "ready",
            root: viewingWt ? "/repo/demo-wt" : "/repo/demo",
            sessionRoot: "/repo/demo",
            relativeCwd: null,
            branch: viewingWt ? "feat/wt" : "main",
            head: "abcdef1234567",
            upstream: null,
            ahead: null,
            behind: null,
            isWorktree: viewingWt,
            autoFollowedWorktree: false,
            pinnedWorktree: viewingWt,
            namedLinkedWorktreeCount: wtExists ? 1 : 0,
            worktrees: [
              {
                path: "/repo/demo",
                name: "demo",
                branch: "main",
                head: null,
                operation: null,
                isMain: true,
                isTemp: false,
                locked: false,
                active: !viewingWt,
              },
              ...(wtExists
                ? [
                    {
                      path: "/repo/demo-wt",
                      name: "demo-wt",
                      branch: "feat/wt",
                      head: null,
                      operation: null,
                      isMain: false,
                      isTemp: false,
                      locked: false,
                      active: viewingWt,
                    },
                  ]
                : [
                    {
                      path: "/repo/demo-wt-2",
                      name: "demo-wt-2",
                      branch: "feat/other",
                      head: null,
                      operation: null,
                      isMain: false,
                      isTemp: false,
                      locked: false,
                      active: false,
                    },
                  ]),
            ],
            operation: null,
            includeUntracked: true,
            durationMs: 12,
            headFingerprint: viewingWt ? "wt" : "main",
            changedFiles: 0,
            staged: 0,
            unstaged: 0,
            untracked: 0,
            conflicted: 0,
            files: [],
            filesTruncated: 0,
            checkedAt: "2026-12-03T06:00:00.000Z",
          };
        },
      },
      session: {
        getActive: () => ({
          id: "s-demo",
          title: "Demo",
          cwd: "/repo/demo",
          workspaceId: "ws-1",
          isBlank: false,
          isRemote: false,
          running: false,
        }),
        onChange: () => () => {},
      },
      settings: { registerPage: () => () => {} },
      panels: { register: () => () => {} },
    };

    const dispose = activateWeb(api);
    await new Promise((r) => setTimeout(r, 30));

    // Pin linked worktree via popover.
    document.querySelector(".cx-git-ext-pill").click();
    document.querySelectorAll(".cx-git-ext-wt-btn")[1].click();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(document.querySelector(".cx-git-ext-wt-auto-btn"), "Pinned worktree should show Auto button");

    // Simulate the pinned worktree being deleted: backend returns pinnedWorktree: false ->
    // frontend must clear stale pinnedWorktreeTarget, hide Auto button, and stop sending deleted targetCwd.
    wtExists = false;
    document.querySelector(".cx-git-ext-refresh").click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(
      document.querySelector(".cx-git-ext-wt-auto-btn"),
      null,
      "Stale Auto reset button must disappear once backend reports pinnedWorktree: false",
    );
    document.querySelector(".cx-git-ext-refresh").click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(statusRequests.at(-1).targetCwd, undefined, "Subsequent refresh must not resend deleted targetCwd");

    // Back-to-back visibilitychange (visible) + window.focus should coalesce into a single forced refresh.
    const callsBeforeForeground = statusRequests.length;
    document.dispatchEvent(new dom.window.Event("visibilitychange"));
    window.dispatchEvent(new dom.window.Event("focus"));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(
      statusRequests.length - callsBeforeForeground,
      1,
      "visibilitychange + focus within cooldown must trigger only one forced refresh",
    );

    // output-too-large reason renders dedicated 2 MiB hint in popover.
    simulateTooLarge = true;
    document.querySelector(".cx-git-ext-refresh").click();
    await new Promise((r) => setTimeout(r, 30));
    assert.match(document.querySelector(".cx-git-ext-panel").textContent, /2 MiB/);

    controller.abort();
    dispose?.();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
    });
    globalThis.MutationObserver = prevMutationObserver;
    dom.window.close();
  }
});

test("backend v0.4.0 reads commit summary, stash count, remote URLs, sandboxed diff (no ext-diff/textconv), and recent log", async (t) => {
  // Unit tests for parseRemoteWebUrl security & host templates.
  assert.deepEqual(parseRemoteWebUrl("git@github.com:ABC-xiaoxuan/ch-context.git", "feat/ui"), {
    repoUrl: "https://github.com/ABC-xiaoxuan/ch-context",
    branchUrl: "https://github.com/ABC-xiaoxuan/ch-context/tree/feat/ui",
  });
  assert.deepEqual(parseRemoteWebUrl("https://gitlab.com/org/repo.git", "main"), {
    repoUrl: "https://gitlab.com/org/repo",
    branchUrl: "https://gitlab.com/org/repo/-/tree/main",
  });
  assert.deepEqual(parseRemoteWebUrl("ssh://git@bitbucket.org/team/app.git", "dev"), {
    repoUrl: "https://bitbucket.org/team/app",
    branchUrl: "https://bitbucket.org/team/app/src/dev",
  });
  assert.deepEqual(parseRemoteWebUrl("javascript:alert(1)", "main"), {
    repoUrl: null,
    branchUrl: null,
  });
  assert.deepEqual(parseRemoteWebUrl("https://user:secret@github.com/a/b.git", "main"), {
    repoUrl: null,
    branchUrl: null,
  });
  assert.deepEqual(parseRemoteWebUrl("file:///etc/passwd", "main"), {
    repoUrl: null,
    branchUrl: null,
  });

  // Unit test for parseUnifiedDiff.
  const diffParsed = parseUnifiedDiff(
    "diff --git a/a.txt b/a.txt\nindex 1..2 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n",
  );
  assert.equal(diffParsed.additions, 1);
  assert.equal(diffParsed.deletions, 1);
  assert.equal(diffParsed.binary, false);
  assert.equal(diffParsed.lines.length, 4);

  const { root, git } = createRepoFixture(t);
  const helperRoot = mkdtempSync(join(tmpdir(), "codexhost-git-ext-diffsec-"));
  t.after(() => rmSync(helperRoot, { recursive: true, force: true }));
  const marker = join(helperRoot, "diff-driver-executed");
  const markerScript = join(helperRoot, "mark.mjs");
  writeFileSync(
    markerScript,
    `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "executed");`,
  );
  const command = `'${process.execPath.replaceAll("\\", "/")}' '${markerScript.replaceAll("\\", "/")}'`;

  const handlers = new Map();
  const disposeBackend = await activateBackend({
    extensionId: "git-branch-status",
    extensionDir: EXT_ROOT,
    dataDir: join(helperRoot, "data"),
    readSettings: async () => ({}),
    writeSettings: async (v) => v,
    handle: (method, fn) => handlers.set(method, fn),
  });
  t.after(() => disposeBackend?.());

  // Unborn repo returns empty commits cleanly.
  const unbornLog = await handlers.get("gitLog")({ cwd: root, limit: 5 });
  assert.deepEqual(unbornLog, { state: "ready", commits: [] });

  git("remote", "add", "origin", "git@github.com:ABC-xiaoxuan/demo-repo.git");
  writeFileSync(join(root, "app.txt"), "line1\nline2\n");
  writeFileSync(join(root, ".gitattributes"), "app.txt diff=evil\n");
  git("config", "diff.external", command);
  git("config", "diff.evil.textconv", command);
  git("add", ".");
  git("commit", "-m", "feat: initial release");

  writeFileSync(join(root, "app.txt"), "line1\nline2-stashed\n");
  git("stash", "push", "-m", "wip");

  writeFileSync(join(root, "app.txt"), "line1\nline2-edited\nline3\n");
  writeFileSync(join(root, "new-untracked.txt"), "hello\nworld\n");
  writeFileSync(join(root, "bin.dat"), Buffer.from([0, 1, 2, 3, 0, 255]));

  const status = await handlers.get("gitStatus")({ cwd: root, forceRefresh: true });
  assert.equal(status.state, "ready");
  assert.equal(status.headSubject, "feat: initial release");
  assert.equal(typeof status.headCommitTime, "number");
  assert.equal(status.stashCount, 1);
  assert.equal(status.remoteRepoUrl, "https://github.com/ABC-xiaoxuan/demo-repo");
  assert.equal(status.remoteBranchUrl, "https://github.com/ABC-xiaoxuan/demo-repo/tree/main");

  // Tracked unstaged diff must work without running diff.external or textconv.
  const trackedDiff = await handlers.get("gitDiff")({ cwd: root, path: "app.txt", kind: "unstaged" });
  assert.equal(existsSync(marker), false, "sandboxed gitDiff must never execute diff.external or textconv");
  assert.equal(trackedDiff.state, "ready");
  assert.equal(trackedDiff.additions, 2);
  assert.equal(trackedDiff.deletions, 1);
  assert.equal(trackedDiff.binary, false);

  // Untracked text & binary files.
  const untrackedDiff = await handlers.get("gitDiff")({
    cwd: root,
    path: "new-untracked.txt",
    kind: "untracked",
  });
  assert.equal(untrackedDiff.state, "ready");
  assert.equal(untrackedDiff.additions, 2);
  assert.equal(untrackedDiff.lines[0].text, "+hello");

  const binDiff = await handlers.get("gitDiff")({ cwd: root, path: "bin.dat", kind: "untracked" });
  assert.equal(binDiff.state, "ready");
  assert.equal(binDiff.binary, true);

  // Path traversal rejected.
  const badPath = await handlers.get("gitDiff")({ cwd: root, path: "../escape.txt", kind: "untracked" });
  assert.deepEqual(badPath, { state: "unavailable", reason: "invalid-path" });

  // Recent log returns latest commits.
  const log = await handlers.get("gitLog")({ cwd: root, limit: 5 });
  assert.equal(log.state, "ready");
  assert.equal(log.commits.length, 1);
  assert.equal(log.commits[0].subject, "feat: initial release");
});

test("web frontend v0.4.0 supports stat filtering, copy all paths, inline diff, recent commits, stash/remote links, expand >30 files, and compact tail truncation", async () => {
  const { JSDOM } = await loadJsdom();
  const dom = new JSDOM(
    `<!doctype html><html lang="zh-CN"><body><div data-cx-region="app"><main data-cx-region="conversation"><div data-cx-region="composer-dock"><span id="meter"></span></div></main></div></body></html>`,
    { url: "http://localhost:3000/" },
  );
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevMutationObserver = globalThis.MutationObserver;
  const copiedTexts = [];
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: {
      language: "zh-CN",
      clipboard: {
        async writeText(text) {
          copiedTexts.push(text);
        },
      },
    },
    configurable: true,
  });
  globalThis.MutationObserver = dom.window.MutationObserver;

  try {
    const controller = new AbortController();
    const storageListeners = new Set();
    let storedSettings = {
      pollIntervalSec: "0",
      showAheadBehindInPill: true,
      includeUntracked: true,
      followActiveWorktree: true,
      compactPill: false,
    };
    const manyFiles = [
      { path: "src/staged.ts", code: "M", kind: "staged" },
      { path: "src/both.ts", code: "MM", kind: "both" },
      ...Array.from({ length: 33 }, (_, i) => ({
        path: `src/file-${String(i + 1).padStart(2, "0")}.ts`,
        code: "?",
        kind: "untracked",
      })),
    ];
    let diffInvocations = 0;
    let logInvocations = 0;
    let diffBodyLine = "+newLine()";
    let includeStagedFile = true;

    const api = {
      id: "git-branch-status",
      apiVersion: 1,
      signal: controller.signal,
      dom: {
        mount(target, position = "append") {
          const parent =
            target === "composer-dock"
              ? document.querySelector('[data-cx-region="conversation"] [data-cx-region="composer-dock"]')
              : null;
          if (!parent) return undefined;
          const container = document.createElement("div");
          container.setAttribute("data-cx-web-ext-mount", "git-branch-status");
          if (position === "prepend") parent.prepend(container);
          else parent.append(container);
          return { container, dispose: () => container.remove() };
        },
        mark() {},
        unmark() {},
      },
      track() {},
      assets: { url: (p) => p },
      storage: {
        get: async () => ({ ...storedSettings }),
        set: async (v) => v,
        onChange(fn) {
          storageListeners.add(fn);
          return () => storageListeners.delete(fn);
        },
      },
      backend: {
        async invoke(method, params) {
          if (method === "gitDiff") {
            diffInvocations++;
            return {
              state: "ready",
              path: params.path,
              additions: 2,
              deletions: 1,
              binary: false,
              truncated: false,
              lines: [
                { type: "hunk", text: "@@ -1,2 +1,3 @@" },
                { type: "del", text: "-oldLine()" },
                { type: "add", text: diffBodyLine },
                { type: "add", text: "+extraLine()" },
              ],
            };
          }
          if (method === "gitLog") {
            logInvocations++;
            return {
              state: "ready",
              commits: [
                {
                  hash: "abcdef1234567890",
                  shortHash: "abcdef1",
                  time: Math.floor(Date.now() / 1_000) - 120,
                  author: "Alice",
                  subject: "feat: add diff preview",
                },
              ],
            };
          }
          return {
            state: "ready",
            root: "/repo/big",
            sessionRoot: "/repo/big",
            relativeCwd: null,
            branch: "feature/codexhost-2026-worktree-switcher",
            head: "abcdef1234567890",
            headSubject: "feat: add diff preview",
            headCommitTime: Math.floor(Date.now() / 1_000) - 120,
            upstream: "origin/feature/codexhost-2026-worktree-switcher",
            ahead: 3,
            behind: 0,
            remoteRepoUrl: "https://github.com/ABC-xiaoxuan/demo",
            remoteBranchUrl: "https://github.com/ABC-xiaoxuan/demo/tree/feature/codexhost-2026-worktree-switcher",
            stashCount: 2,
            isWorktree: false,
            autoFollowedWorktree: false,
            pinnedWorktree: false,
            namedLinkedWorktreeCount: 1,
            worktrees: [
              {
                path: "/repo/big",
                name: "big",
                branch: "feature/codexhost-2026-worktree-switcher",
                head: null,
                operation: null,
                isMain: true,
                isTemp: false,
                locked: false,
                active: true,
                activityMs: Date.now() - 60_000,
              },
              {
                path: "/repo/big-wt",
                name: "big-wt",
                branch: "fix/bug",
                head: null,
                operation: null,
                isMain: false,
                isTemp: false,
                locked: false,
                active: false,
                activityMs: Date.now() - 5 * 60_000,
              },
            ],
            operation: null,
            includeUntracked: true,
            durationMs: 22,
            headFingerprint: "fp-1",
            changedFiles: includeStagedFile ? manyFiles.length : manyFiles.length - 1,
            staged: includeStagedFile ? 2 : 1,
            unstaged: 1,
            untracked: 33,
            conflicted: 0,
            files: includeStagedFile ? manyFiles : manyFiles.slice(1),
            filesTruncated: 0,
            checkedAt: "2026-12-03T06:00:00.000Z",
          };
        },
      },
      session: {
        getActive: () => ({
          id: "s-v4",
          title: "Big",
          cwd: "/repo/big",
          workspaceId: "ws-1",
          isBlank: false,
          isRemote: false,
          running: false,
        }),
        onChange: () => () => {},
      },
      settings: { registerPage: () => () => {} },
      panels: { register: () => () => {} },
    };

    const dispose = activateWeb(api);
    await new Promise((r) => setTimeout(r, 30));

    // Long branch name preserves prefix + tail in pill!
    let pill = document.querySelector(".cx-git-ext-pill");
    assert.ok(pill);
    assert.match(pill.textContent, /^feature\/….*switcher/);
    assert.match(pill.textContent, /\+1 WT/);
    assert.match(pill.textContent, /↑3/);

    // Compact mode hides ↑↓ and +1 WT and marks data-compact.
    storedSettings = { ...storedSettings, compactPill: true };
    for (const fn of storageListeners) fn({ ...storedSettings });
    assert.equal(document.querySelector(".cx-git-ext-anchor").dataset.compact, "true");
    pill = document.querySelector(".cx-git-ext-pill");
    assert.doesNotMatch(pill.textContent, /\+1 WT/);
    assert.doesNotMatch(pill.textContent, /↑3/);

    // Open popover: verify stash badge, last commit summary, remote links, and >30 file collapse.
    pill.click();
    const panel = document.querySelector(".cx-git-ext-panel");
    assert.ok(panel);
    assert.match(panel.textContent, /Stash 2/);
    assert.match(panel.textContent, /feat: add diff preview/);
    const extLinks = panel.querySelectorAll(".cx-git-ext-extlink");
    assert.equal(extLinks.length, 2);
    assert.equal(extLinks[0].getAttribute("rel"), "noopener noreferrer");

    assert.equal(panel.querySelectorAll(".cx-git-ext-file-item").length, 30);
    panel.querySelector(".cx-git-ext-expand-btn").click();
    assert.equal(panel.querySelectorAll(".cx-git-ext-file-item").length, 35);

    // Click Staged stat card -> filters to staged + both (2 files).
    const statButtons = panel.querySelectorAll(".cx-git-ext-stat");
    statButtons[0].click();
    assert.equal(panel.querySelectorAll(".cx-git-ext-file-item").length, 2);

    // Copy all filtered paths button copies both paths separated by newline.
    panel.querySelector(".cx-git-ext-copy-all").click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copiedTexts.at(-1), "src/staged.ts\nsrc/both.ts");

    // Clicking a changed file expands inline read-only diff preview.
    assert.equal(diffInvocations, 0);
    panel.querySelector(".cx-git-ext-file-btn").click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(diffInvocations, 1);
    const drawer = panel.querySelector(".cx-git-ext-diff-drawer");
    assert.ok(drawer);
    assert.match(drawer.textContent, /\+2/);
    assert.match(drawer.textContent, /-1/);
    assert.match(drawer.textContent, /\+newLine\(\)/);

    // Expanding recent commits fetches gitLog on demand.
    assert.equal(logInvocations, 0);
    panel.querySelector(".cx-git-ext-log-toggle").click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(logInvocations, 1);
    assert.match(panel.querySelector(".cx-git-ext-commits").textContent, /abcdef1/);

    // Clicking Refresh in popover also refreshes the currently open diff & recent commits in place.
    diffBodyLine = "+updatedLine()";
    panel.querySelector(".cx-git-ext-refresh").click();
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(diffInvocations, 2, "Manual Refresh must re-fetch the currently expanded diff");
    assert.equal(logInvocations, 2, "Manual Refresh must re-fetch expanded recent commits");
    assert.match(panel.querySelector(".cx-git-ext-diff-drawer").textContent, /\+updatedLine\(\)/);

    // If the expanded file disappears on refresh (e.g. reverted/committed), its diff drawer closes cleanly.
    includeStagedFile = false;
    panel.querySelector(".cx-git-ext-refresh").click();
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(panel.querySelector(".cx-git-ext-diff-drawer"), null);

    controller.abort();
    dispose?.();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
    });
    globalThis.MutationObserver = prevMutationObserver;
    dom.window.close();
  }
});
