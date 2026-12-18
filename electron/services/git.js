'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const MAX_OUT = 512 * 1024; // 单次 diff / 正文返回上限
const MAX_BUFFER = 8 * 1024 * 1024; // 交给 execFile 的 stdout 缓冲上限
const COMMIT_LIMIT_MAX = 200;
const REMOTE_COMMIT_LIMIT = 50; // 远程独有提交的展示上限
const FETCH_TIMEOUT = 15000; // 静默抓取：超过就放弃，不阻塞界面
const NET_TIMEOUT = 60000; // 用户主动的拉取 / 推送：允许网络慢
const COMMIT_TIMEOUT = 60000; // 提交可能跑 pre-commit / commit-msg 钩子，给得比一般命令宽

/** 带 code / status 的异常，供 api 层映射 HTTP 响应 */
function fail(message, code, status) {
  const e = new Error(message);
  e.code = code;
  e.status = status || 400;
  throw e;
}

function trim(text) {
  const s = String(text || '');
  if (s.length <= MAX_OUT) return { text: s, truncated: false };
  return { text: s.slice(0, MAX_OUT), truncated: true };
}

/** 超时后杀整棵进程树：git pull 会派生 git-remote-https / ssh，只杀父进程会留下孤儿 */
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch (_) {
    /* 已经退出就算了 */
  }
}

/**
 * 不带 shell 执行 git（参数数组 + cwd），返回 { code, stdout, stderr }。
 * 找不到 git 可执行程序时返回 { unavailable: true }；opts.timeout 到期返回 { timedOut: true }。
 * opts: { timeout?: ms, env?: object }；env 合并到默认环境之上（默认已关掉凭据提示）
 */
function runGit(cwd, args, opts) {
  const o = opts || {};
  // 兜底关掉所有交互式凭据提示：GUI 里没有 tty，交互式提示会把子进程挂死。
  // GIT_TERMINAL_PROMPT 只管 git 内建的账号密码提示；Windows 上真正会弹窗的是
  // Git Credential Manager（它不看这个变量，只认 GCM_INTERACTIVE），
  // 不关掉的话后台每轮 fetch 都会弹出一个登录框。
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    ...(o.env || {})
  };
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (val) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve(val);
    };

    const child = execFile(
      'git',
      // -c credential.interactive=false 是 GCM 2.x 的等价开关：只允许用已存好的凭据，
      // 拿不到就直接失败，别弹窗。两类开关都带上，换一台机器也不会漏。
      ['-c', 'credential.interactive=false', ...args],
      { cwd, windowsHide: true, maxBuffer: MAX_BUFFER, encoding: 'utf8', env },
      (err, stdout, stderr) => {
        if (err && (err.code === 'ENOENT' || err.errno === -4058)) {
          return finish({ unavailable: true, code: null, stdout: '', stderr: '' });
        }
        if (err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          return finish({ unavailable: false, code: 0, stdout: String(stdout || ''), stderr: '', overflow: true });
        }
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        finish({ unavailable: false, code, stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );

    if (o.timeout > 0) {
      timer = setTimeout(() => {
        killTree(child);
        finish({ unavailable: false, code: null, timedOut: true, stdout: '', stderr: '' });
      }, o.timeout);
    }
  });
}

/** git 报错取一行人话：优先 fatal/error 那行，去掉前缀，截断到 300 字 */
function briefError(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pick = lines.find((l) => /^(fatal|error):/i.test(l)) || lines[0] || '';
  const s = pick.replace(/^(fatal|error):\s*/i, '');
  return s.length > 300 ? s.slice(0, 300) + '…' : s;
}

/** 从 git 输出里取出第一条命中 re 的行（去掉 fatal/error/hint 前缀）；用于判定错误类型并展示关键那一行 */
function gitLine(text, re) {
  const line = String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => re.test(s));
  return line ? line.replace(/^(fatal|error|hint):\s*/i, '').replace(/\s+/g, ' ') : '';
}

/**
 * 凭据失效的报错特征。本应用不弹交互式登录（见 runGit 的 env），
 * 所以「需要登录」会以这些文案失败；识别出来是为了给界面一个专门的提示，
 * 而不是让用户以为仓库坏了 / 网络断了。
 */
const AUTH_RE =
  /authentication failed|could not read username|could not read password|invalid username or password|invalid credentials|terminal prompts disabled|cannot prompt because user interactivity has been disabled|unable to get password from user|permission denied|support for password authentication was removed|host key verification failed|returned error: 40[13]/i;

function authError(text) {
  return AUTH_RE.test(String(text || ''));
}

/**
 * 项目目录是否可用：目录被移动 / 删除后 spawn 会报 ENOENT，会被 runGit 当成「没装 git」。
 * 所以探测仓库之前必须先单独判一次目录，否则「路径失效」会伪装成「git 不可用」。
 */
function dirUsable(cwd) {
  try {
    return fs.statSync(cwd).isDirectory();
  } catch (_) {
    return false;
  }
}

/**
 * 仓库探测 + 路径前缀，一次 spawn 拿两个值。
 *
 * `rev-parse` 支持一次带多个 query，输出顺序与参数顺序一致：
 *   仓库根 → `true\n\n`；子目录 → `true\nweb/\n`；非仓库 → 非 0 退出。
 *
 * 为什么合并：这两个值都是「项目级常量」，但进一次修改记录页原本要各跑三次
 * （提交 / 改动 / 远程三个接口各来一遍探测，提交和改动再各来一遍前缀）。
 * 而本机起一个 git 进程就要 ~180ms —— 合并后每个接口少一次进程，
 * 三个接口就是半秒级，且完全没有正确性代价（同一份输出、同一个退出码语义）。
 */
async function probe(cwd, opts) {
  if (!dirUsable(cwd)) return { repo: false, missing: true, unavailable: false, prefix: '' };
  const r = await runGit(cwd, ['rev-parse', '--is-inside-work-tree', '--show-prefix'], opts);
  if (r.unavailable) return { repo: false, unavailable: true, prefix: '' };
  if (r.timedOut) return { repo: false, unavailable: false, timedOut: true, prefix: '' };
  if (r.code !== 0) return { repo: false, unavailable: false, prefix: '' };
  const [inside, prefix] = r.stdout.split('\n');
  return {
    repo: String(inside || '').trim() === 'true',
    unavailable: false,
    prefix: String(prefix || '').trim()
  };
}

/** 仓库探测：{ repo, unavailable, timedOut }；只要布尔值的调用方用这个 */
async function isRepo(cwd, opts) {
  const p = await probe(cwd, opts);
  return { repo: p.repo, unavailable: p.unavailable, timedOut: p.timedOut };
}

async function branch(cwd, opts) {
  const r = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], opts);
  if (r.code !== 0) return null; // 空仓库没有 HEAD
  const name = r.stdout.trim();
  return name === 'HEAD' ? null : name; // 游离 HEAD
}

/* ── 分支：清单 / 单分支提交 / 切换 ───────────────────────────── */

const BRANCH_MAX = 200;
const BRANCH_NOTE_FMT = [
  '%(refname)',
  '%(refname:short)',
  '%(objectname)',
  '%(objectname:short)',
  '%(committerdate:iso-strict)',
  '%(contents:subject)',
  '%(upstream:short)',
  '%(upstream:track)',
  '%(HEAD)'
].join('\x1f');

/**
 * 分支名校验：只放行常规 ref 字符。
 * 必须以 - 开头拦掉 —— 否则 `checkout --orphan` 这类值会被当成 git 选项。
 */
function assertBranchName(raw) {
  const name = String(raw || '').trim();
  if (!name || name.length > 200) fail('分支名不合法', 'bad_branch', 400);
  if (name.startsWith('-') || name.startsWith('/') || name.includes('..')) {
    fail('分支名不合法：' + name.slice(0, 60), 'bad_branch', 400);
  }
  if (/[\s~^:?*\[\\\x00-\x1f]/.test(name) || name.endsWith('/') || name.endsWith('.') || name.endsWith('.lock')) {
    fail('分支名不合法：' + name.slice(0, 60), 'bad_branch', 400);
  }
  return name;
}

/**
 * tag 名校验：与分支名同一套 ref 规则，错误码单独给 `bad_tag`，
 * 界面据此把提示落在标签输入框上而不是分支弹窗里。
 */
function assertTagName(raw) {
  try {
    return assertBranchName(raw);
  } catch (e) {
    if (e && e.code === 'bad_branch') fail('标签名不合法：' + String(raw || '').slice(0, 60), 'bad_tag', 400);
    throw e;
  }
}

/** `%(upstream:track)` 的文本 → 差量；空 = 已齐平，[gone] = 上游被删 */
function parseTrack(text) {
  const s = String(text || '');
  if (!s) return { ahead: 0, behind: 0, gone: false };
  if (/gone/i.test(s)) return { ahead: 0, behind: 0, gone: true };
  const a = /ahead (\d+)/i.exec(s);
  const b = /behind (\d+)/i.exec(s);
  return { ahead: a ? parseInt(a[1], 10) || 0 : 0, behind: b ? parseInt(b[1], 10) || 0 : 0, gone: false };
}

/**
 * 分支清单：本地分支 + 只在远程存在的分支。
 *
 * 正常三次 git 进程（并行起）：一次 for-each-ref 拿全所有 ref 的 tip / 时间 / 标题 / 上游 / 差量
 * （`%(upstream:track)` 已经算好 "[ahead 2, behind 1]"，不必逐分支 rev-list），
 * 一次 `--merged=HEAD` 判断能否安全删除，一次 `git remote` 给远程名（用于把 `origin/x`
 * 切成 remote + base）。只有游离 HEAD 才多问一次 `--short`。
 * 十几个分支若逐个 ahead/behind + merge-base，要多花 20 多个进程。
 */
async function branches(cwd, opts) {
  const o = opts || {};
  // 不要再多跑一次 rev-parse 问当前分支：%(HEAD) 会在当前分支上输出 "*"，
  // 一个 ref 都没有星号就说明 HEAD 游离（或空仓库）—— 这一省是每个项目 180ms。
  const [r, merged, rmt] = await Promise.all([
    runGit(cwd, ['for-each-ref', '--sort=-committerdate', '--format=' + BRANCH_NOTE_FMT, 'refs/heads', 'refs/remotes'], o),
    runGit(cwd, ['for-each-ref', '--merged=HEAD', '--format=%(refname)', 'refs/heads']),
    // 远程名清单：`refs/remotes` 的 short 形式是 `<remote>/<branch>`，而 remote 名本身可以含 `/`，
    // 只按第一个斜杠切会把 `foo/bar` 切成 `foo` + `bar/...`。与上面两次并行起，几乎不加延迟。
    runGit(cwd, ['remote'])
  ]);
  const knownRemotes = String(rmt.stdout || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);

  // 空仓库没有 HEAD：--merged=HEAD 会失败，按「没有任何分支已合并」处理
  const mergedSet = new Set(
    merged.code === 0
      ? merged.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : []
  );
  let current = null;

  const local = [];
  const remote = [];
  const records = String(r.stdout || '').split(/\r?\n/).filter(Boolean);

  for (const line of records) {
    const p = line.split('\x1f');
    const full = p[0] || '';
    const short = p[1] || '';
    // 本地与远程分支共用的提交字段
    const tip = {
      sha: p[2] || '',
      shortSha: p[3] || '',
      committedAt: p[4] || '',
      subject: p[5] || ''
    };
    if (full.startsWith('refs/heads/')) {
      if (String(p[8] || '').trim() === '*') current = short;
      local.push({
        name: short,
        ...tip,
        upstream: p[6] || null,
        ...parseTrack(p[7]),
        merged: mergedSet.has(full)
      });
    } else if (full.startsWith('refs/remotes/')) {
      // `refs/remotes/origin/HEAD` 是符号引用，`%(refname:short)` 会把它缩成 "origin"，
      // 判断必须用全名，不能看 short，否则会凭空多出一个叫 origin 的分支
      if (/\/HEAD$/.test(full)) continue;
      const cut = short.indexOf('/');
      // 远程名取最长前缀命中：`foo/bar/feat` 可能属于远程 `foo` 或 `foo/bar`，清单里有权威答案
      const remoteName =
        knownRemotes.filter((x) => short.startsWith(x + '/')).sort((a, b) => b.length - a.length)[0] ||
        (cut > 0 ? short.slice(0, cut) : short);
      remote.push({
        name: short,
        // 删除要拼 `push <remote> --delete <base>`，远程名单独给出来，别让前端自己切
        remote: remoteName,
        base: short.startsWith(remoteName + '/') ? short.slice(remoteName.length + 1) : short,
        ...tip
      });
    }
  }

  const localNames = new Set(local.map((b) => b.name));
  // 已经有本地分支的远程同名分支不再单列：同一件事两行只会让人更乱
  const remoteOnly = remote.filter((b) => !localNames.has(b.base));

  // 本地 ref 里没有星号 = HEAD 不在任何分支上。空仓库同样没有星号，
  // 但它连本地 ref 都没有 —— 那种情况不必再问一次 HEAD，headShort 留 null 即可。
  let headShort = null;
  if (!current && local.length) {
    const hs = await runGit(cwd, ['rev-parse', '--short', 'HEAD']);
    headShort = hs.code === 0 ? hs.stdout.trim() : null;
  }

  return {
    current,
    headShort,
    local: local.slice(0, BRANCH_MAX),
    remote: remoteOnly.slice(0, BRANCH_MAX),
    truncated: local.length > BRANCH_MAX || remoteOnly.length > BRANCH_MAX
  };
}

/** 某个分支最近几条提交：右面板分支详情按需拉，不在清单里预取（那会是 N 个进程） */
async function branchCommits(cwd, name, opts) {
  const o = opts || {};
  const ref = assertBranchName(name);
  const limit = Math.min(Math.max(parseInt(o.limit, 10) || 5, 1), 50);
  // 末尾的 -- 把 ref 与路径分开，避免同名文件被当成分支
  const r = await runGit(cwd, ['log', '-n', String(limit), ...LOG_FMT_ARGS, ref, '--']);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.code !== 0) fail('读取分支历史失败：' + (briefError(r.stderr) || ref), 'branch_not_found', 404);
  return { branch: ref, commits: parseLog(r.stdout) };
}

/**
 * 切换到本地分支。
 * 工作区脏时直接拒绝，不做 stash —— 与 pull 的口径一致：应用不制造第二个「改动去哪了」的状态。
 * 判定用整仓 status（不带 pathspec）：切换影响整个工作区，不能按项目子目录判断。
 */
async function checkoutBranch(cwd, name, opts) {
  const ref = assertBranchName(name);
  const exists = await runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/' + ref]);
  if (exists.code !== 0) fail('本地没有分支 ' + ref, 'branch_not_found', 404);

  const st = await runGit(cwd, ['status', '--porcelain', '-z']);
  if (st.code !== 0) fail('读取工作区状态失败：' + (briefError(st.stderr) || '未知原因'), 'checkout_failed', 409);
  if (String(st.stdout || '').trim()) {
    fail('工作区有未提交改动，先提交或撤销再切换分支', 'dirty_worktree', 409);
  }

  const r = await runGit(cwd, ['checkout', ref], { ...(opts || {}), timeout: 30000 });
  if (r.timedOut) fail('切换分支超时，仓库可能被其它进程占用', 'checkout_failed', 504);
  if (r.code !== 0) {
    const why = briefError(r.stderr);
    if (/would be overwritten|local changes|untracked working tree/i.test(why)) {
      fail('工作区有未提交改动，先提交或撤销再切换分支', 'dirty_worktree', 409);
    }
    if (/did not match any file\(s\) known|not a valid object name/i.test(why)) {
      fail('本地没有分支 ' + ref, 'branch_not_found', 404);
    }
    fail(why || '切换分支失败', 'checkout_failed', 409);
  }
  return { branch: ref };
}

/**
 * 新建分支并切过去（`switch -c`）。
 *
 * 不做脏工作区拦截：git 会把未提交改动原样带到新分支上（不丢数据），
 * 与拉取 / 切换「不 stash、不自动提交」同一口径；起点与脏文件冲突时 git 自己会拒绝，如实转成 409。
 *
 * 两种起点：
 * - 本地分支：显式 `--no-track`，否则 `branch.autoSetupMerge` 会把新分支挂到同名的 `origin/x` 上，造成误跟踪；
 * - 远程分支：`--track <remote>/<base>` 建立上游 —— 即界面上的「检出到本地」。
 */
async function createBranch(cwd, name, opts) {
  const o = opts || {};
  const ref = assertBranchName(name);
  const start = o.start ? assertBranchName(o.start) : '';
  const wantRemote = o.remote ? assertRemoteName(o.remote) : '';
  const base = o.base ? assertBranchName(o.base) : '';
  // 只给远程不给分支名 = 调用方写错了：静默退化成「从 HEAD 建分支」会让用户以为检出了远程分支
  if (wantRemote && !base) fail('从远程检出需要指定分支名', 'bad_branch', 400);

  const exists = await runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/' + ref]);
  if (exists.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (exists.code === 0) fail('本地已经有分支 ' + ref, 'branch_exists', 409);

  let trackRef = '';
  if (wantRemote && base) {
    const known = await remoteNames(cwd);
    const remote = matchRemote(known.list, wantRemote);
    if (!remote) fail('没有名为 ' + wantRemote + ' 的远程仓库', 'remote_not_found', 404);
    trackRef = remote + '/' + base;
    const has = await runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/remotes/' + trackRef]);
    if (has.code !== 0) fail('远程分支 ' + trackRef + ' 不存在，刷新后再试', 'branch_not_found', 404);
  } else if (start) {
    const has = await runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/' + start]);
    if (has.code !== 0) fail('本地没有分支 ' + start, 'branch_not_found', 404);
  }

  const args = ['switch', '-c', ref];
  if (trackRef) args.push('--track', trackRef);
  else {
    args.push('--no-track');
    if (start) args.push(start);
  }

  const r = await runGit(cwd, args, { timeout: 30000 });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) fail('新建分支超时，仓库可能被其它进程占用', 'checkout_failed', 504);
  if (r.code !== 0) {
    const raw = (r.stderr || '') + '\n' + (r.stdout || '');
    if (/already exists/i.test(raw)) fail('本地已经有分支 ' + ref, 'branch_exists', 409);
    if (/would be overwritten|Please commit your changes or stash|Your local changes/i.test(raw)) {
      fail('工作区有未提交改动，与新分支的起点冲突，先提交或撤销再新建', 'dirty_worktree', 409);
    }
    if (/not a valid object name|did not match any file\(s\) known|invalid reference/i.test(raw)) {
      fail('起点分支不存在：' + (trackRef || start || 'HEAD'), 'branch_not_found', 404);
    }
    if (/not a valid branch name/i.test(raw)) fail('分支名不合法：' + ref.slice(0, 60), 'bad_branch', 400);
    fail('新建分支失败：' + (briefError(raw) || '未知错误'), 'checkout_failed', 409);
  }
  return { branch: ref, start: trackRef || start || 'HEAD', tracking: !!trackRef };
}

/**
 * 远程名校验：git 的 remote 名允许含 `/` 与 `.`，但不允许以 `-` 开头
 * （否则会被 push 当成选项）与含空白；空名字直接拒。
 */
function assertRemoteName(raw) {
  const name = String(raw || '').trim();
  if (!name || name.length > 100 || /[\s\x00-\x1f]/.test(name) || name.startsWith('-')) {
    fail('远程名不合法：' + name.slice(0, 60), 'bad_remote', 400);
  }
  return name;
}

/** 仓库里已配置的远程名（读取失败按空表处理，交给调用方给出人话） */
async function remoteNames(cwd) {
  const r = await runGit(cwd, ['remote']);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  return {
    ok: r.code === 0,
    list: String(r.stdout || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  };
}

/** Windows / macOS 默认大小写不敏感：git 会把 MAIN 和 main 当成同一条 ref */
const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin';

/**
 * 把用户给的分支名还原成真实存在的那条 ref（不存在返回 null）。
 *
 * 为什么必须做：大小写不敏感的文件系统上 `git branch -d MAIN` 能删掉 `main`，
 * 但 git 不认为 MAIN 是「被检出的分支」，于是绕过了它自带的当前分支判断与 worktree 保护 ——
 * 一个大小写不同的名字就能把 HEAD 删成 unborn，或删掉别的工作区正在用的分支。
 * 所有删除路径都先经过这里换成规范名，之后的判断与命令都用规范名。
 */
async function resolveLocalRef(cwd, name) {
  const r = await runGit(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  const list = String(r.stdout || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.includes(name)) return name;
  if (CASE_INSENSITIVE_FS) return list.find((x) => x.toLowerCase() === name.toLowerCase()) || null;
  return null;
}

/** 远程名归一：先精确命中，大小写不敏感平台再退一步（远程名同样会撞上 NTFS 的大小写折叠） */
function matchRemote(list, name) {
  if (list.includes(name)) return name;
  if (CASE_INSENSITIVE_FS) return list.find((x) => x.toLowerCase() === name.toLowerCase()) || null;
  return null;
}

/**
 * 分支是否「合过」：`git branch -d` 的判据是合入 HEAD 或合入上游，这里照抄同一口径。
 * 只在删除失败、且报错文案认不出来时兜底（本地化 git 的文案不在我们的正则覆盖面内）。
 */
async function branchMergedSomewhere(cwd, ref) {
  const head = await runGit(cwd, ['merge-base', '--is-ancestor', 'refs/heads/' + ref, 'HEAD']);
  if (head.code === 0) return true;
  const up = await runGit(cwd, ['rev-parse', '--abbrev-ref', ref + '@{u}']);
  if (up.code !== 0) return false;
  const r2 = await runGit(cwd, ['merge-base', '--is-ancestor', 'refs/heads/' + ref, up.stdout.trim()]);
  return r2.code === 0;
}

/**
 * 删除本地分支。
 * 默认 `-d`：git 自己判定「是否已合并到当前 HEAD / 上游」，未合并就拒绝 —— 这是安全删；
 * force 才用 `-D`，丢提交的责任交给界面上的二次确认。
 * 当前分支提前拦掉：git 也会拒，但它的报错是「无法删除被检出的分支」，
 * 不如直接给用户一句能照做的「先切换」。
 */
async function deleteBranch(cwd, name, opts) {
  const o = opts || {};
  const raw = assertBranchName(name);
  // 先换成规范名：大小写变体不能绕过当前分支 / worktree 保护（见 resolveLocalRef）
  const ref = await resolveLocalRef(cwd, raw);
  if (!ref) fail('本地没有分支 ' + raw, 'branch_not_found', 404);

  const current = await branch(cwd);
  if (current && current === ref) fail('不能删除当前分支，请先切换到其它分支', 'current_branch', 409);

  const r = await runGit(cwd, ['branch', o.force ? '-D' : '-d', ref], { timeout: 30000 });
  if (r.timedOut) fail('删除分支超时，仓库可能被其它进程占用', 'delete_failed', 504);
  if (r.code !== 0) {
    const why = briefError(r.stderr) || briefError(r.stdout);
    // 分支被另一个 worktree 检出：git 会拒绝，说明白是哪一种情况
    if (/checked out at|used by worktree/i.test(why)) {
      fail('分支 ' + ref + ' 正在另一个工作区被检出，无法删除', 'delete_failed', 409);
    }
    // 文案认不出时反过来问 git：哪都没合过，就是「未合并」这一种情况
    if (/not fully merged/i.test(why) || !(await branchMergedSomewhere(cwd, ref))) {
      fail('分支 ' + ref + ' 还有未合并到当前分支的提交，确认后可强制删除', 'not_merged', 409);
    }
    fail('删除分支失败：' + (why || '未知错误'), 'delete_failed', 409);
  }
  return { name: ref, forced: !!o.force };
}

/**
 * 删除远程分支：`git push --delete <remote> <branch>`，会联网。
 * 只删这一条 ref —— 不碰同名本地分支，也不顺手删其它远程。
 * 远程名先按 `git remote` 名单核对：名字打错时 git 的报错是「'xxx' does not appear to be
 * a git repository」，容易让人以为网络坏了。
 */
async function deleteRemoteBranch(cwd, remote, name) {
  const rawRemote = assertRemoteName(remote);
  const ref = assertBranchName(name);

  const { ok, list } = await remoteNames(cwd);
  if (!ok) fail('读取远程列表失败', 'delete_failed', 409);
  const rmt = matchRemote(list, rawRemote);
  if (!rmt) {
    // 远程名本身可以含 `/`（git 允许），而界面按第一段切过 —— 这里尝试按最长前缀拼回去
    const joined = list
      .filter((x) => (rawRemote + '/' + ref).startsWith(x + '/'))
      .sort((a, b) => b.length - a.length)[0];
    if (!joined) fail('仓库没有名为 ' + rawRemote + ' 的远程', 'remote_not_found', 404);
    return deleteRemoteBranch(cwd, joined, (rawRemote + '/' + ref).slice(joined.length + 1));
  }

  const r = await runGit(cwd, ['push', '--delete', rmt, ref], { timeout: NET_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) {
    fail('删除远程分支超时（' + NET_TIMEOUT / 1000 + ' 秒），请检查网络或手动执行 git push --delete', 'delete_timeout', 504);
  }
  if (r.code !== 0) {
    const raw = r.stderr || r.stdout;
    // 鉴权先判：没登录时任何「不存在」的文案都可能是假的
    const auth = gitLine(raw, AUTH_RE);
    if (auth) fail('删除远程分支需要登录远程仓库：' + auth, 'auth_failed', 409);
    if (/remote ref does not exist|unable to delete|no such ref|does not match any/i.test(raw)) {
      fail('远程 ' + rmt + ' 上没有分支 ' + ref + '，可能已被删除（刷新后再看）', 'remote_not_found', 404);
    }
    fail('删除远程分支失败：' + (briefError(raw) || '未知错误'), 'delete_failed', 409);
  }
  return { remote: rmt, name: ref };
}

/** 当前目录相对仓库根的路径前缀；项目本身是仓库根时返回空串 */
async function repoPrefix(cwd) {
  const r = await runGit(cwd, ['rev-parse', '--show-prefix']);
  return r.code === 0 ? r.stdout.trim() : '';
}

/** 仓库根相对路径 → 项目相对路径；不在项目内返回 null */
function stripPrefix(prefix, p) {
  if (!prefix) return p;
  const head = p.slice(0, prefix.length);
  // Windows 文件系统大小写不敏感，git 前缀与 status 路径的大小写可能不一致
  const inside = process.platform === 'win32' ? head.toLowerCase() === prefix.toLowerCase() : head === prefix;
  return inside ? p.slice(prefix.length) : null;
}

const COMMIT_FMT = '%H%x1f%h%x1f%s%x1f%an%x1f%ae%x1f%aI%x1f%D%x1e';
/** 提交列表共用的输出格式参数（本地历史与远程独有提交必须同一口径） */
const LOG_FMT_ARGS = ['--date=iso-strict', '--pretty=format:' + COMMIT_FMT];
/**
 * 带增删行数的提交格式：记录仍以 \x1e 开头，末尾多一个 \x1f —— 增删行数落在第 8 段，
 * parseCommit 只读前 7 段，两个格式可以共用同一份解析。
 */
const COMMIT_STAT_FMT = '%x1e' + COMMIT_FMT.replace(/%x1e$/, '') + '%x1f';
/** 列表 + 每条提交的增删行数（与 LOG_FMT_ARGS 同一口径，只多 --numstat） */
const LOG_STAT_ARGS = ['--date=iso-strict', '--pretty=format:' + COMMIT_STAT_FMT, '--numstat'];

/**
 * `%D` 的引用装饰 → 分类。
 *
 * tag 必须单独成类：界面上它是独立徽标，点它还要按版本筛历史；
 * 其余（`HEAD -> x`、分支、远程分支）保持原顺序留在 refs 里，既有渲染逻辑不受影响。
 * `%D` 里 tag 的写法是 `tag: v1.5.0`，其余不带前缀。
 */
function splitRefs(raw) {
  const refs = String(raw || '')
    .split(', ')
    .map((s) => s.trim())
    .filter(Boolean);
  const tags = [];
  for (const r of refs) {
    const m = /^tag:\s*(.+)$/.exec(r);
    if (m) tags.push(m[1]);
  }
  return { refs, tags };
}

function parseCommit(raw) {
  const p = raw.split('\x1f');
  const { refs, tags } = splitRefs(p[6]);
  return {
    sha: p[0] || '',
    shortSha: p[1] || '',
    subject: p[2] || '',
    author: p[3] || '',
    authorEmail: p[4] || '',
    committedAt: p[5] || '',
    refs,
    tags
  };
}

/** 按记录分隔符 \x1e 切出每条提交的原始文本（去掉记录前的换行与空段） */
function splitRecords(stdout) {
  return String(stdout || '')
    .split('\x1e')
    .map((s) => s.replace(/^\r?\n/, ''))
    .filter(Boolean);
}

/** 解析 `--pretty=format:COMMIT_FMT` 的输出（记录以 \x1e 分隔） */
function parseLog(stdout) {
  return splitRecords(stdout).map(parseCommit);
}

/** numstat 文本 → 增删行数合计；二进制文件为 `-\t-`，不计行数 */
function sumNumstat(text) {
  let added = 0;
  let removed = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
    if (!m) continue;
    if (m[1] !== '-') added += Number(m[1]);
    if (m[2] !== '-') removed += Number(m[2]);
  }
  return { added, removed };
}

/** 解析 `--pretty=format:COMMIT_STAT_FMT --numstat`：每条提交再带上 added / removed */
function parseLogStats(stdout) {
  return splitRecords(stdout).map((body) => {
    const s = sumNumstat(body.split('\x1f')[7]);
    return { ...parseCommit(body), added: s.added, removed: s.removed };
  });
}

/**
 * 解析 `--pretty=format:%x1e%cI --numstat`：按提交日期（本地自然日）汇总提交数与增删行数。
 * 二进制文件 numstat 为 `-\t-`，不计行数；`{a => b}` 的重命名路径不影响前缀解析。
 */
function parseActivity(stdout) {
  const byDate = new Map();
  for (const record of String(stdout || '').split('\x1e')) {
    const lines = record.split('\n');
    const iso = (lines.shift() || '').trim();
    if (!iso) continue;
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) continue;
    const date =
      at.getFullYear() + '-' + String(at.getMonth() + 1).padStart(2, '0') + '-' + String(at.getDate()).padStart(2, '0');
    let day = byDate.get(date);
    if (!day) {
      day = { date, commits: 0, added: 0, removed: 0 };
      byDate.set(date, day);
    }
    day.commits += 1;
    const s = sumNumstat(lines.join('\n'));
    day.added += s.added;
    day.removed += s.removed;
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

const STATS_TIMEOUT = 30 * 1000;

/**
 * 区间内的提交活动：提交数 + 新增/删除行数，按本地自然日返回稀疏数组。
 * 合并提交与二进制文件不计入；项目在仓库子目录时只统计目录内文件。
 * stdout 超出缓冲时仍解析已有部分，并标记 truncated。
 */
async function activity(cwd, range) {
  const args = [
    'log',
    '--no-merges',
    '--since=' + range.since + ' 00:00:00',
    '--until=' + range.until + ' 23:59:59',
    '--date=iso-strict',
    '--pretty=format:%x1e%cI',
    '--numstat'
  ];
  // 只在子目录项目加路径过滤；仓库根不加，避免 -- . 触发历史简化。
  // range.prefix 由调用方从 probe() 带进来（统计页逐项目跑，省一个进程更划算）
  const prefix = range.prefix !== undefined ? range.prefix : await repoPrefix(cwd);
  if (prefix) args.push('--', '.');
  const r = await runGit(cwd, args, { timeout: STATS_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) fail('统计提交活动超时（' + STATS_TIMEOUT / 1000 + ' 秒）', 'stats_timeout', 504);
  // 空仓库 / 无提交：git log 退出码非 0，按空活动处理
  if (r.code !== 0) return { days: [], truncated: false };
  return { days: parseActivity(r.stdout), truncated: !!r.overflow };
}

/** 明细条数的默认值与硬上限：真正的业务上限由领域层传入，这里只挡住失控的超大请求 */
const ACTIVITY_COMMIT_DEFAULT = 500;
const ACTIVITY_COMMIT_HARD_MAX = 2000;
/** 明细只取标题与正文：不跑 --numstat，避免为「看了什么」再算一遍文件改动 */
const ACTIVITY_COMMIT_FMT = '%x1e%H%x1f%h%x1f%s%x1f%an%x1f%ae%x1f%cI%x1f%b';

/** 解析 ACTIVITY_COMMIT_FMT：正文作为最后一段，可能含换行；本地自然日 date 与 parseActivity 同口径 */
function parseActivityCommits(stdout) {
  return String(stdout || '')
    .split('\x1e')
    .map((s) => s.replace(/^\r?\n/, ''))
    .filter(Boolean)
    .map((rec) => {
      const p = rec.split('\x1f');
      const iso = p[5] || '';
      const at = new Date(iso);
      const date = Number.isNaN(at.getTime())
        ? ''
        : at.getFullYear() +
          '-' +
          String(at.getMonth() + 1).padStart(2, '0') +
          '-' +
          String(at.getDate()).padStart(2, '0');
      return {
        sha: p[0] || '',
        shortSha: p[1] || '',
        subject: p[2] || '',
        author: p[3] || '',
        authorEmail: p[4] || '',
        committedAt: iso,
        date,
        body: p.slice(6).join('\x1f').replace(/\s+$/, '')
      };
    });
}

/**
 * 区间内的提交明细（标题 + 正文），按提交时间倒序，用于统计页的「提交明细」抽屉。
 * 与 activity() 同口径：非合并提交、子目录项目只含目录内文件；只取说明不取文件改动。
 * limit 封顶 ACTIVITY_COMMIT_LIMIT，多取一条用于判断 truncated。
 */
async function activityCommits(cwd, range) {
  const limit = Math.min(
    Math.max(parseInt(range.limit, 10) || ACTIVITY_COMMIT_DEFAULT, 1),
    ACTIVITY_COMMIT_HARD_MAX
  );
  const args = [
    'log',
    '--no-merges',
    '--since=' + range.since + ' 00:00:00',
    '--until=' + range.until + ' 23:59:59',
    '-n',
    String(limit + 1),
    '--date=iso-strict',
    '--pretty=format:' + ACTIVITY_COMMIT_FMT
  ];
  const prefix = range.prefix !== undefined ? range.prefix : await repoPrefix(cwd);
  if (prefix) args.push('--', '.');
  const r = await runGit(cwd, args, { timeout: STATS_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) fail('读取提交明细超时（' + STATS_TIMEOUT / 1000 + ' 秒）', 'stats_timeout', 504);
  // 空仓库 / 无提交：git log 退出码非 0，按空列表处理
  if (r.code !== 0) return { commits: [], truncated: false };
  const all = parseActivityCommits(r.stdout);
  return { commits: all.slice(0, limit), truncated: all.length > limit || !!r.overflow };
}

/**
 * 提交增删行数的进程内缓存：key = prefix | sha。
 *
 * 只缓存「不可变的事实」：一条提交的增删行数在它创建之后就固定了（改写历史会生成新 sha）。
 * 所以这份缓存永远不需要失效判据，也不存在过期 —— 这是它比「缓存整个列表」安全的地方。
 *
 * 为什么不连列表一起缓存：列表里还有 `%D` 的 refs 装饰（分支 / 标签）。那些是会变的
 * （在同一个提交上打 tag，HEAD 并不动），缓存住就会让新标签在列表里迟迟不出现。
 * 标题、作者、refs 这类便宜又易变的东西每次从 plain log 现取（71ms），
 * 贵的只有 -numstat 那 350ms 的 diff 计算。
 */
const STAT_CACHE_MAX = 3000;
const statCache = new Map();

function statKey(prefix, sha) {
  return prefix + '\u0000' + sha;
}

/**
 * 提交历史；limit 封顶 200，多取一条用于判断 hasMore。
 * 默认带 --numstat，每条提交附上自己的增删行数（提交行要显示）；
 * 搜索只看标题，传 numstat: false 省掉逐提交 diff 的开销。
 * 合并提交与二进制文件不计行数。
 *
 * 两步走：先 plain log 拿列表（71ms），再按 sha 查缓存决定要不要跑 numstat（414ms）。
 * 全部命中时整页 71ms，冷路径也只多一次 71ms 的 plain log —— 换来 refs 永远新鲜。
 */
async function commits(cwd, opts) {
  const o = opts || {};
  const limit = Math.min(Math.max(parseInt(o.limit, 10) || 30, 1), COMMIT_LIMIT_MAX);
  const skip = Math.max(parseInt(o.skip, 10) || 0, 0);
  const withStats = o.numstat !== false;
  // 按 tag 看历史：ref 必须真实存在，拼参数前先校验，避免把任意 ref 表达式带进 git
  const ref = o.ref ? await requireTag(cwd, o.ref) : '';

  // 只在子目录项目加路径过滤；仓库根不加，避免 -- . 触发历史简化。
  // opts.prefix 由调用方从 probe() 带进来，带进来了就不再单独跑一次 rev-parse。
  const prefix = o.prefix !== undefined ? o.prefix : await repoPrefix(cwd);
  const pathArgs = prefix ? ['--', '.'] : [];
  const window = ['-n', String(limit + 1), '--skip=' + skip];
  const refArgs = ref ? [ref] : [];

  const r = await runGit(cwd, ['log', ...window, ...LOG_FMT_ARGS, ...refArgs, ...pathArgs]);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  // 空仓库 / 无提交：git log 退出码非 0，按空列表处理
  if (r.code !== 0) return { commits: [], hasMore: false };

  const records = parseLog(r.stdout);
  const hasMore = records.length > limit;
  const list = records.slice(0, limit);
  if (!withStats) return { commits: list, hasMore };

  // 有一条没缓存过就整批重算：git 没有「只对指定提交算 numstat」的批处理形式，
  // 逐条 git show 会是 N 个进程，比整批还慢。
  if (list.some((c) => !statCache.has(statKey(prefix, c.sha)))) {
    const rs = await runGit(cwd, ['log', ...window, ...LOG_STAT_ARGS, ...refArgs, ...pathArgs]);
    if (rs.code === 0) {
      for (const c of parseLogStats(rs.stdout)) {
        statCache.set(statKey(prefix, c.sha), { added: c.added, removed: c.removed });
        if (statCache.size > STAT_CACHE_MAX) statCache.delete(statCache.keys().next().value);
      }
    }
  }

  const commits = list.map((c) => {
    const s = statCache.get(statKey(prefix, c.sha));
    // 拿不到行数就给 null 而不是 0：与 changes() 里「别让 +0 骗人」同一口径
    return s ? { ...c, added: s.added, removed: s.removed } : { ...c, added: null, removed: null };
  });
  return { commits, hasMore };
}

/** 上游分支全名（如 `origin/main`）；没有上游 / 游离 HEAD 返回 null */
async function upstreamRef(cwd) {
  const r = await runGit(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (r.code !== 0) return null;
  const name = r.stdout.trim();
  return name || null;
}

/**
 * 远程追踪位置：上游分支名、ahead/behind、上游 sha，以及「远程有、本地没有」的提交。
 * 只读本地已知的跟踪引用，不联网；要拿最新位置得先 fetchRemote()。
 * opts.prefix 由调用方从 probe() 带进来，带进来了就不再多跑一次 rev-parse。
 */
async function remoteStatus(cwd, opts) {
  const o = opts || {};
  const limit = Math.min(Math.max(parseInt(o.limit, 10) || REMOTE_COMMIT_LIMIT, 1), COMMIT_LIMIT_MAX);

  // 上游名、位置计数、上游 sha、路径前缀四件事互不依赖，一起起进程。
  // 没有上游时 rev-list / rev-parse 会自己失败，正好拿它们的退出码当判据 ——
  // 不必先串行问一次 @{u} 再决定要不要继续（那一次就白等 180ms）。
  const [upstream, cnt, sha, prefix] = await Promise.all([
    upstreamRef(cwd),
    runGit(cwd, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']),
    runGit(cwd, ['rev-parse', '@{u}']),
    o.prefix !== undefined ? Promise.resolve(o.prefix) : repoPrefix(cwd)
  ]);
  if (!upstream) {
    return { hasUpstream: false, upstream: null, remoteName: null, ahead: 0, behind: 0, sha: null, commits: [], truncated: false };
  }

  const remoteName = upstream.split('/')[0];
  // 空仓库（没有 HEAD）或上游引用损坏：位置未知，按 0/0 处理
  if (cnt.code !== 0) {
    return { hasUpstream: true, upstream, remoteName, ahead: 0, behind: 0, sha: null, commits: [], truncated: false };
  }

  const nums = cnt.stdout.trim().split(/\s+/);
  const ahead = parseInt(nums[0], 10) || 0;
  const behind = parseInt(nums[1], 10) || 0;

  let list = [];
  if (behind > 0) {
    // 与本地历史同一口径：远程独有的提交也要在树上显示自己的改动量
    const args = ['log', '-n', String(Math.min(behind, limit)), ...LOG_STAT_ARGS, '@{u}', '--not', 'HEAD'];
    if (prefix) args.push('--', '.');
    const lg = await runGit(cwd, args);
    if (lg.code === 0) list = parseLogStats(lg.stdout);
  }

  return {
    hasUpstream: true,
    upstream,
    remoteName,
    ahead,
    behind,
    sha: sha.code === 0 ? sha.stdout.trim() : null,
    commits: list,
    truncated: behind > limit
  };
}

/** 仓库路径去掉首尾斜杠与 .git 后缀，用于拼网页地址 */
function cleanRepoPath(p) {
  return String(p || '')
    .replace(/^\/+/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
}

/**
 * 远程地址 → 能在浏览器里打开的网页地址；本地路径 / file:// 等无法浏览时返回 null。
 * 覆盖：https/http、ssh://、git://、以及 scp 简写 git@host:path。
 */
function remoteWebUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return null;
  // 本地路径没有网页可开：Windows 盘符、相对路径、UNC 共享
  if (/^[a-zA-Z]:[\\/]/.test(url) || /^[.~\\/]/.test(url)) return null;

  // scp 简写没有 scheme，单独处理（本地路径不含冒号，不会误判）
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const m = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(url);
    return m ? 'https://' + m[1] + '/' + cleanRepoPath(m[2]) : null;
  }

  let u;
  try {
    u = new URL(url);
  } catch (_) {
    return null;
  }
  if (u.protocol === 'http:' || u.protocol === 'https:') {
    // 去掉 user:token@，凭据不该出现在浏览器地址栏与历史里
    return u.protocol + '//' + u.host + '/' + cleanRepoPath(u.pathname);
  }
  if (u.protocol === 'ssh:' || u.protocol === 'git:') {
    return 'https://' + u.hostname + '/' + cleanRepoPath(u.pathname);
  }
  return null;
}

/** 所有远程仓库：名称 + 地址 + 可浏览的网页地址（无法浏览为 null） */
async function remotes(cwd) {
  const r = await runGit(cwd, ['remote', '-v']);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.code !== 0) return { remotes: [] };

  const map = new Map();
  for (const line of r.stdout.split('\n')) {
    const m = /^(\S+)\s+(\S*)\s+\((fetch|push)\)\s*$/.exec(line.trim());
    if (!m) continue;
    const cur = map.get(m[1]) || { name: m[1], fetchUrl: null, pushUrl: null };
    if (m[3] === 'fetch') cur.fetchUrl = m[2];
    else cur.pushUrl = m[2];
    map.set(m[1], cur);
  }

  return {
    remotes: [...map.values()].map((x) => {
      const url = x.fetchUrl || x.pushUrl || '';
      return { name: x.name, url, web: remoteWebUrl(url) };
    })
  };
}

/** 静默抓取远程：失败不抛错，调用方降级用本地已知的跟踪引用 */
async function fetchRemote(cwd) {
  const r = await runGit(cwd, ['fetch', '--prune', '--no-tags', '--quiet'], { timeout: FETCH_TIMEOUT });
  if (r.unavailable) return { ok: false, timedOut: false, auth: false, error: '未检测到 git 可执行程序' };
  if (r.timedOut) return { ok: false, timedOut: true, auth: false, error: '抓取远程超时（' + FETCH_TIMEOUT / 1000 + ' 秒）' };
  if (r.code !== 0) {
    const raw = r.stderr || r.stdout;
    return {
      ok: false,
      timedOut: false,
      // 凭据失效单独标出来：界面据此提示「需要登录」，后台也不再把它当成网络抖动
      auth: authError(raw),
      error: briefError(raw) || '抓取远程失败'
    };
  }
  return { ok: true, timedOut: false, auth: false, error: null };
}

/** 拉取 / 推送共用的收尾：重算位置，按同一形状返回（前端据此算「拉/推了几个提交」） */
async function syncResult(cwd, before, r) {
  const after = await remoteStatus(cwd, { limit: 1 });
  return {
    ok: true,
    upstream: before.upstream,
    before: { ahead: before.ahead, behind: before.behind },
    after: { ahead: after.ahead, behind: after.behind },
    summary: briefError(r.stdout) || briefError(r.stderr) || ''
  };
}

/**
 * 快进拉取：工作区有未提交改动、无上游、分叉都直接失败，不做任何兜底操作。
 */
async function pullFastForward(cwd) {
  const st = await runGit(cwd, ['status', '--porcelain=v1', '-z', '--', '.']);
  if (st.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (st.code !== 0) fail('读取工作区状态失败', 'status_failed', 400);
  const dirty = parseStatusZ(st.stdout).length;
  if (dirty > 0) fail('工作区有 ' + dirty + ' 个未提交改动，先提交或暂存再拉取', 'dirty_worktree', 409);

  const before = await remoteStatus(cwd, { limit: 1 });
  if (!before.hasUpstream) fail('当前分支没有上游分支，无法拉取', 'no_upstream', 409);

  const r = await runGit(cwd, ['pull', '--ff-only', '--no-rebase', '--no-tags'], { timeout: NET_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) fail('拉取超时（' + NET_TIMEOUT / 1000 + ' 秒），请检查网络或手动执行 git pull', 'pull_timeout', 504);
  if (r.code !== 0) {
    const raw = r.stderr || r.stdout;
    const msg = briefError(raw) || '未知错误';
    // 凭据失效先判：这种情况下任何「分叉 / 无上游」的文案都不成立，用户该做的是去登录
    if (authError(raw)) fail('拉取需要登录远程仓库：' + msg, 'auth_failed', 409);
    if (/fast-forward|divergent|non-fast-forward/i.test(msg)) {
      fail('本地与远程已分叉，无法快进：' + msg, 'not_fast_forward', 409);
    }
    if (/couldn't find remote ref|no such ref|no tracking information|no upstream/i.test(msg)) {
      fail('远程分支不存在或上游已失效：' + msg, 'no_upstream', 409);
    }
    fail('拉取失败：' + msg, 'pull_failed', 409);
  }

  return syncResult(cwd, before, r);
}

/**
 * 推送当前分支到已配置的上游：只跑无参数 `git push`，不改配置、不推其它分支。
 * 远程有本地没有的提交会被 ref 拒绝，按「先拉取」给提示，不做 force。
 */
async function pushCurrent(cwd) {
  const before = await remoteStatus(cwd, { limit: 1 });
  if (!before.hasUpstream) fail('当前分支没有上游分支，无法推送', 'no_upstream', 409);

  const r = await runGit(cwd, ['push'], { timeout: NET_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) fail('推送超时（' + NET_TIMEOUT / 1000 + ' 秒），请检查网络或手动执行 git push', 'push_timeout', 504);
  if (r.code !== 0) {
    // 拒绝/鉴权的关键信息在 `! [rejected] ... (fetch first)` 这类行上，不在 fatal/error 行
    const raw = r.stderr || r.stdout;
    const rejected = gitLine(raw, /non-fast-forward|fetch first|\[rejected\]/i);
    if (rejected) fail('远程有本地没有的提交，先拉取再推送：' + rejected, 'push_rejected', 409);
    const auth = gitLine(raw, AUTH_RE);
    if (auth) fail('推送需要登录远程仓库：' + auth, 'push_auth', 409);
    fail('推送失败：' + (briefError(raw) || '未知错误'), 'push_failed', 409);
  }

  return syncResult(cwd, before, r);
}

/**
 * 首次推送并建立上游：`push -u <remote> <branch>`。
 * 只服务于「还没有上游」的当前分支（新建分支、本地独有分支）——
 * 有这个入口，新建分支才不是一条死路。不 force、不推其它分支。
 */
async function pushSetUpstream(cwd, opts) {
  const o = opts || {};
  const ref = assertBranchName(o.branch);
  const want = assertRemoteName(o.remote);

  const known = await remoteNames(cwd);
  const remote = matchRemote(known.list, want);
  if (!remote) fail('没有名为 ' + want + ' 的远程仓库', 'remote_not_found', 404);

  // 只看得到 HEAD 的上游，所以只能发布当前分支：推送别的分支时 `-u` 不会建立跟踪，等于骗人。
  // 先判当前分支再判上游：不是当前分支时「已经有上游」这种说法会把人带偏。
  const current = await branch(cwd);
  if (!current || current !== ref) fail('只能发布当前所在的分支', 'not_current_branch', 409);

  const before = await remoteStatus(cwd, { limit: 1 });
  if (before.hasUpstream) fail('当前分支已经有上游分支，直接推送即可', 'has_upstream', 409);

  const r = await runGit(cwd, ['push', '-u', remote, ref], { timeout: NET_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) fail('推送超时（' + NET_TIMEOUT / 1000 + ' 秒），请检查网络或手动执行 git push', 'push_timeout', 504);
  if (r.code !== 0) {
    const raw = r.stderr || r.stdout;
    const rejected = gitLine(raw, /non-fast-forward|fetch first|\[rejected\]/i);
    if (rejected) fail('远程有本地没有的提交，先拉取再推送：' + rejected, 'push_rejected', 409);
    const auth = gitLine(raw, AUTH_RE);
    if (auth) fail('推送需要登录远程仓库：' + auth, 'push_auth', 409);
    if (/does not appear to be a git repository|No such remote|could not read Username/i.test(raw)) {
      fail('远程仓库不可用：' + (briefError(raw) || remote), 'remote_not_found', 404);
    }
    fail('推送失败：' + (briefError(raw) || '未知错误'), 'push_failed', 409);
  }
  return { ok: true, remote, branch: ref, upstream: remote + '/' + ref };
}

/**
 * 提交项目目录内的全部改动：先 `git add -A`（项目范围），再以同样的 pathspec 提交，
 * 让父仓库里项目目录之外的改动不被带进来。提交信息作为单个参数直传，多行不会被拆。
 * 只写本地仓库，不推送。
 */
async function commitAll(cwd, message) {
  const msg = String(message || '').trim();
  if (!msg) fail('提交信息不能为空', 'bad_message', 400);

  const add = await runGit(cwd, ['add', '-A', '--', '.']);
  if (add.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (add.code !== 0) {
    fail('暂存改动失败：' + (briefError(add.stderr) || briefError(add.stdout) || '未知错误'), 'add_failed', 409);
  }

  const r = await runGit(cwd, ['commit', '-m', msg, '--', '.'], { timeout: COMMIT_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) {
    fail('提交超时（' + COMMIT_TIMEOUT / 1000 + ' 秒），可能有钩子阻塞，请手动检查', 'commit_timeout', 504);
  }

  const raw = (r.stderr || '') + '\n' + (r.stdout || '');
  if (r.code !== 0) {
    if (/nothing to commit|no changes added to commit|nothing added to commit/i.test(raw)) {
      fail('没有可提交的改动', 'nothing_to_commit', 409);
    }
    if (/Author identity unknown|Please tell me who you are|unable to auto-detect email address|empty ident name/i.test(raw)) {
      fail('尚未配置 git 用户名或邮箱，请先执行 git config user.name / user.email', 'no_identity', 409);
    }
    fail('提交失败：' + (briefError(raw) || '未知错误'), 'commit_failed', 409);
  }

  const sha = await runGit(cwd, ['rev-parse', 'HEAD']);
  const full = sha.code === 0 ? sha.stdout.trim() : '';
  return { ok: true, sha: full, shortSha: full.slice(0, 7), subject: msg.split(/\r?\n/)[0] };
}

/** 解析 `git status --porcelain=v1 -z`：rename/copy 会追加一个 NUL 分隔的原路径 */
function parseStatusZ(stdout) {
  const parts = String(stdout || '').split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;
    const x = entry[0];
    const y = entry[1];
    const p = entry.slice(3); // 跳过 "XY "
    let origPath = null;
    if (x === 'R' || x === 'C') origPath = parts[++i] || null;
    out.push({ x, y, path: p, origPath });
  }
  return out;
}

/** 项目目录整体未被跟踪时 status 只返回 `prefix/` 一个条目，改用 -uall 展开到文件 */
async function expandUntracked(cwd, prefix, entries) {
  if (!prefix || !entries.some((f) => f.path === prefix)) return entries;
  const r = await runGit(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']);
  return r.code === 0 ? parseStatusZ(r.stdout) : entries;
}

/** rename 的 numstat 路径（`a/{b => c}/d` 或 `a/b => c/d`）还原为新路径 */
function resolveRenamePath(raw) {
  if (!raw.includes('=>')) return raw;
  const brace = raw.match(/\{(.*?)\s*=>\s*(.*?)\}/);
  if (brace) return raw.replace(/\{.*?\}/, brace[2].trim());
  const idx = raw.lastIndexOf('=>');
  return raw.slice(idx + 2).trim();
}

/** 解析 `git diff --numstat HEAD`，返回 path -> { added, removed, binary } */
function parseNumstat(stdout) {
  const map = new Map();
  for (const line of String(stdout || '').split('\n')) {
    if (!line) continue;
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.*)$/);
    if (!m) continue;
    const binary = m[1] === '-' || m[2] === '-';
    const stat = {
      added: binary ? null : Number(m[1]),
      removed: binary ? null : Number(m[2]),
      binary
    };
    map.set(resolveRenamePath(m[3]), stat);
    map.set(m[3], stat); // 同时按原始键兜底
  }
  return map;
}

/** 未跟踪文件按行数折算成「新增」时的上限：文件数或单个体积超限就不数，宁可少显示也不拖慢列表 */
const UNTRACKED_STAT_FILES = 20;
const UNTRACKED_STAT_BYTES = 1024 * 1024;

/** 文本文件行数（末行无换行也算一行）；二进制 / 目录 / 超限 / 读不到返回 null */
async function countFileLines(abs) {
  try {
    const stat = await fs.promises.stat(abs);
    if (!stat.isFile() || stat.size > UNTRACKED_STAT_BYTES) return null;
    const buf = await fs.promises.readFile(abs);
    if (buf.subarray(0, 8000).includes(0)) return null; // 二进制
    if (!buf.length) return 0;
    let lines = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) lines += 1;
    return buf[buf.length - 1] === 10 ? lines : lines + 1;
  } catch (_) {
    return null;
  }
}

/** 给没有 numstat 的未跟踪文件补行数：git diff 看不见未跟踪文件，只能自己数 */
async function fillUntrackedStats(cwd, files) {
  if (!files.length || files.length > UNTRACKED_STAT_FILES) return;
  await Promise.all(
    files.map(async (f) => {
      const abs = resolveInside(cwd, f.path);
      const n = abs ? await countFileLines(abs) : null;
      if (n == null) return;
      f.added = n;
      f.removed = 0;
    })
  );
}

/** 当前工作区改动清单 + 汇总（仅项目目录范围，路径相对项目目录） */
async function changes(cwd, opts) {
  const o = opts || {};
  const [st, ns, prefix] = await Promise.all([
    runGit(cwd, ['status', '--porcelain=v1', '-z', '--', '.']),
    runGit(cwd, ['diff', '--numstat', '--relative', 'HEAD', '--', '.']),
    // opts.prefix 由调用方从 probe() 带进来：prefix 只决定「路径怎么截」，与 status 无关，
    // 让它在并发组里等着一个已知值，比再起一个 rev-parse 便宜 180ms
    o.prefix !== undefined ? Promise.resolve(o.prefix) : repoPrefix(cwd)
  ]);
  if (st.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);

  const stats = ns.code === 0 ? parseNumstat(ns.stdout) : new Map();

  const files = [];
  /** 未跟踪文件没有 numstat：留着等下面数行，别让「+0」骗人 */
  const unstatted = [];
  for (const f of await expandUntracked(cwd, prefix, parseStatusZ(st.stdout))) {
    const p = stripPrefix(prefix, f.path);
    if (!p) continue; // 防御：pathspec 外的条目
    const origPath = f.origPath ? stripPrefix(prefix, f.origPath) : null;
    const s = stats.get(p) || (origPath ? stats.get(origPath) : null) || null;
    const untracked = f.x === '?' && f.y === '?';
    const staged = f.x !== ' ' && f.x !== '?';
    const unstaged = f.y !== ' ' && f.y !== '?';
    const status = untracked ? '??' : f.x !== ' ' ? f.x : f.y;
    const entry = {
      path: p,
      origPath,
      status,
      xy: f.x + f.y,
      staged,
      unstaged,
      untracked,
      added: s ? s.added : null,
      removed: s ? s.removed : null,
      binary: s ? s.binary : false
    };
    files.push(entry);
    if (untracked && !s) unstatted.push(entry);
  }
  await fillUntrackedStats(cwd, unstatted);

  const sum = (key) => files.reduce((n, f) => n + (f[key] || 0), 0);
  const counts = {
    total: files.length,
    staged: files.filter((f) => f.staged).length,
    unstaged: files.filter((f) => f.unstaged).length,
    untracked: files.filter((f) => f.untracked).length,
    added: sum('added'),
    removed: sum('removed')
  };

  return { branch: await branch(cwd), clean: files.length === 0, counts, files };
}

/**
 * 轻量工作区状态：只统计「是否脏 + 条目数」，不取增删行数（比 changes() 少一次子进程）。
 * 供跨项目汇总使用；目录不存在 / 不是目录时按路径失效标记返回，不抛错。
 */
async function statusCount(cwd) {
  if (!dirUsable(cwd)) return { pathMissing: true, isRepo: false, dirty: false, files: 0, sample: [] };

  const [st, prefix] = await Promise.all([
    runGit(cwd, ['status', '--porcelain=v1', '-z', '--', '.']),
    repoPrefix(cwd)
  ]);
  if (st.unavailable) return { unavailable: true };
  if (st.code !== 0) return { isRepo: false, dirty: false, files: 0, sample: [] };

  const entries = (await expandUntracked(cwd, prefix, parseStatusZ(st.stdout)))
    .map((f) => ({ ...f, path: stripPrefix(prefix, f.path) }))
    .filter((f) => f.path);
  // 前两条文件名供总览页直接展示：同一份 porcelain 输出里取，不额外起子进程
  const sample = entries.slice(0, 2).map((f) => ({
    path: f.path,
    code: f.x === '?' && f.y === '?' ? '??' : f.x !== ' ' ? f.x : f.y
  }));
  return { isRepo: true, dirty: entries.length > 0, files: entries.length, sample };
}

/**
 * 项目文件清单（已跟踪 + 未被忽略的未跟踪文件）：给「@ 引用文件」的候选用。
 * 走 ls-files 而不是遍历目录，天然尊重 .gitignore（node_modules / 产物不会冒出来）。
 * 非仓库 / git 不可用 / 超时返回 null，调用方据此回退到目录遍历。
 */
async function lsFiles(cwd, opts) {
  if (!dirUsable(cwd)) return null;
  const r = await runGit(cwd, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], opts);
  if (r.unavailable || r.timedOut || r.code !== 0) return null;
  const out = [];
  for (const p of String(r.stdout || '').split('\0')) {
    if (p) out.push(p);
  }
  return out;
}

/** 相对路径校验：非空、非绝对、不含 `..` */
function assertRelPath(relPath) {
  const p = String(relPath || '').trim();
  if (!p || path.isAbsolute(p) || p.split(/[\\/]/).includes('..')) {
    fail('非法的文件路径', 'bad_path', 400);
  }
  return p;
}

/** 项目相对路径 → 绝对路径；越出项目目录时返回 null（项目根自身也算在内） */
function resolveInside(cwd, relPath) {
  const root = path.resolve(cwd);
  const abs = path.resolve(root, relPath);
  return abs === root || abs.startsWith(root + path.sep) ? abs : null;
}

/** 能按图片预览的扩展名 → MIME；svg 是文本格式，额外保留源码 diff（见 fileDiff / commitFileDiff） */
const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml'
};

/** 单张图片上限：再大就别把 base64 塞进 IPC，界面按「图片过大」提示 */
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

function imageMime(relPath) {
  return IMAGE_MIME[path.extname(String(relPath || '')).toLowerCase()] || null;
}

/** 文本型图片（目前只有 svg）：既给预览图，也给源码 diff —— 藏掉 diff 等于丢功能 */
function isTextImage(relPath) {
  return path.extname(String(relPath || '')).toLowerCase() === '.svg';
}

/** 图片字节 → data URL；空 / 取不到 / 超限返回 null */
function imageDataUrl(buf, mime) {
  if (!Buffer.isBuffer(buf) || !buf.length || buf.length > IMAGE_MAX_BYTES) return null;
  return 'data:' + mime + ';base64,' + buf.toString('base64');
}

/**
 * 读取某个 git 版本的文件原始字节（`HEAD:./x`、`<sha>:./x`）。
 * 不能用 runGit：它按 utf8 解码，图片会被转坏；这里用 buffer 收原始字节。
 */
function readGitBlob(cwd, spec) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'credential.interactive=false', 'show', spec],
      { cwd, windowsHide: true, maxBuffer: IMAGE_MAX_BYTES * 2, encoding: 'buffer', env },
      (err, stdout) => resolve(err ? null : Buffer.isBuffer(stdout) ? stdout : null)
    );
  });
}

/** 工作区里的图片字节；文件不存在 / 超限 / 越界返回 null */
function readLocalImage(cwd, relPath) {
  const abs = resolveInside(cwd, relPath);
  if (!abs) return null;
  try {
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > IMAGE_MAX_BYTES) return null;
    return fs.readFileSync(abs);
  } catch (_) {
    return null;
  }
}

/** 图片 diff 的统一载荷：old / new 为 data URL，取不到的一侧为 null */
function imagePayload(mime, oldBuf, newBuf) {
  return {
    mime,
    old: imageDataUrl(oldBuf, mime),
    new: imageDataUrl(newBuf, mime),
    maxBytes: IMAGE_MAX_BYTES
  };
}

/** 未跟踪文件：没有 diff，直接回文件正文 */
function readUntracked(cwd, relPath) {
  const abs = resolveInside(cwd, relPath);
  if (!abs) fail('非法的文件路径', 'bad_path', 400);

  let stat;
  try {
    stat = fs.statSync(abs);
  } catch (_) {
    fail('文件不存在', 'not_found', 404);
  }
  if (stat.isDirectory()) {
    return { path: relPath, untracked: true, directory: true, binary: false, content: '', truncated: false };
  }

  const buf = fs.readFileSync(abs);
  if (buf.subarray(0, 8000).includes(0)) {
    return { path: relPath, untracked: true, directory: false, binary: true, content: '', truncated: false };
  }
  const t = trim(buf.toString('utf8'));
  return { path: relPath, untracked: true, directory: false, binary: false, content: t.text, truncated: t.truncated };
}

/**
 * 单个文件的改动内容：已跟踪 -> 统一 diff；未跟踪 -> 文件正文。
 * 图片按扩展名单独处理：不给文本 diff，改给 old / new 两份 data URL 供界面直接画图。
 */
async function fileDiff(cwd, relPath, untracked) {
  const p = assertRelPath(relPath);
  const mime = imageMime(p);
  if (untracked) {
    const res = readUntracked(cwd, p);
    if (mime && !res.directory) res.image = imagePayload(mime, null, readLocalImage(cwd, p));
    return res;
  }

  if (mime) {
    const oldBuf = await readGitBlob(cwd, 'HEAD:./' + p);
    const newBuf = readLocalImage(cwd, p);
    const out = {
      path: p,
      untracked: false,
      binary: !isTextImage(p),
      image: imagePayload(mime, oldBuf, newBuf),
      diff: '',
      truncated: false
    };
    if (!out.binary) {
      const r = await runGit(cwd, ['diff', '--no-color', '--relative', 'HEAD', '--', p]);
      if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
      const t = trim(r.stdout);
      out.diff = t.text;
      out.truncated = t.truncated || !!r.overflow;
    }
    return out;
  }

  const r = await runGit(cwd, ['diff', '--no-color', '--relative', 'HEAD', '--', p]);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  const t = trim(r.stdout);
  return { path: p, untracked: false, binary: false, diff: t.text, truncated: t.truncated || !!r.overflow };
}

/**
 * 撤销单个文件的改动，恢复到 HEAD：
 * - 未跟踪（含整个新增目录）：HEAD 里没有它的版本，只能删掉磁盘上的实体；
 * - 其余：先取消暂存（index 回到 HEAD），再从 HEAD 还原工作区；HEAD 里没有的新增路径直接删除。
 * 重命名会连同原路径一起还原，否则「新路径被删、旧路径没回来」会留下一个反向改动。
 */
async function discardChange(cwd, relPath, opts) {
  const p = assertRelPath(relPath);
  if (!resolveInside(cwd, p)) fail('非法的文件路径', 'bad_path', 400);

  const o = opts || {};
  // 整仓 status：限定 pathspec 时 git 不把重命名识别成 R，只报「新增一个文件」，
  // 照着撤就会删掉新名字却找不回旧名字。整仓一次 status 仍是一次进程，代价可接受。
  const [st, prefix] = await Promise.all([
    runGit(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']),
    o.prefix !== undefined ? Promise.resolve(o.prefix) : repoPrefix(cwd)
  ]);
  if (st.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (st.code !== 0) fail('读取文件状态失败：' + briefError(st.stderr), 'discard_failed', 409);

  const entries = parseStatusZ(st.stdout)
    .map((f) => ({
      ...f,
      path: stripPrefix(prefix, f.path),
      origPath: f.origPath ? stripPrefix(prefix, f.origPath) : null
    }))
    .filter((f) => f.path);
  const isDir = p.endsWith('/');
  const entry = entries.find((f) => f.path === p || f.path === p.replace(/\/$/, ''));

  if (!entry) {
    // 整个目录都未跟踪时 status 只给一条 `dir/`：确认目录里没有已跟踪文件后整个删掉
    if (!isDir) fail('该文件没有可撤销的改动', 'nothing_to_discard', 409);
    const target = resolveInside(cwd, p);
    if (!target || !dirUsable(target)) fail('该目录没有可撤销的改动', 'nothing_to_discard', 409);
    const tracked = await runGit(cwd, ['ls-files', '-z', '--', p]);
    if (tracked.stdout.trim()) fail('该目录里还有已跟踪文件，请逐个文件撤销', 'mixed_dir', 409);
    fs.rmSync(target, { recursive: true, force: true });
    return { path: p, untracked: true, deleted: true };
  }

  if (entry.x === '?' && entry.y === '?') {
    const target = resolveInside(cwd, entry.path);
    if (!target) fail('非法的文件路径', 'bad_path', 400);
    fs.rmSync(target, { recursive: true, force: true });
    return { path: p, untracked: true, deleted: true };
  }

  const targets = [entry.path];
  if (entry.origPath) targets.push(entry.origPath);

  // 取消暂存：index 回到 HEAD 后再还原工作区，否则「从 index 还原」只会还原到已暂存的那份内容
  const reset = await runGit(cwd, ['reset', '-q', 'HEAD', '--', ...targets]);
  if (reset.code !== 0) {
    const head = await runGit(cwd, ['rev-parse', '--verify', '-q', 'HEAD']);
    if (head.code !== 0) fail('仓库还没有任何提交，无法撤销到 HEAD', 'no_head', 409);
    fail('撤销失败：' + briefError(reset.stderr), 'discard_failed', 409);
  }

  for (const t of targets) {
    const target = resolveInside(cwd, t);
    if (!target) continue;
    // HEAD:./x 是「相对当前工作目录」的写法，嵌套仓库（项目是仓库子目录）也能对上
    const inHead = await runGit(cwd, ['cat-file', '-e', 'HEAD:./' + t]);
    if (inHead.code === 0) {
      const co = await runGit(cwd, ['checkout', '--', t]);
      if (co.code !== 0) fail('撤销失败：' + briefError(co.stderr), 'discard_failed', 409);
    } else {
      // HEAD 里没有这个路径（新增 / 重命名后的新名字）：还原就是让它从工作区消失
      fs.rmSync(target, { recursive: true, force: true });
    }
  }
  return { path: p, untracked: false, deleted: false };
}

/**
 * 从磁盘删除「当前改动」里的单个条目（不做暂存、不碰其它条目）：
 * - 已跟踪文件删除后在工作区留下一条未提交的删除记录，可用撤销按钮回到 HEAD；
 * - 未跟踪文件删除后直接不可恢复，界面侧由两步确认兜底；
 * - 目录（整个未跟踪目录折叠成的一行）连同其中内容一起删，删前确认目录里没有已跟踪文件，
 *   否则一次点击会带走多条删除记录，且无法用撤销逐条找回。
 */
async function deleteChange(cwd, relPath) {
  const p = assertRelPath(relPath);
  const target = resolveInside(cwd, p);
  if (!target) fail('非法的文件路径', 'bad_path', 400);
  if (!dirUsable(cwd)) fail('项目路径不存在', 'path_missing', 409);
  if (target === path.resolve(cwd)) fail('不能删除项目根目录', 'bad_path', 400);

  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch (_) {
    fail('文件或文件夹不存在或已被删除', 'not_found', 404);
  }
  const isDir = stat.isDirectory();

  if (isDir) {
    const tracked = await runGit(cwd, ['ls-files', '-z', '--', p]);
    if (tracked.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
    if (tracked.code !== 0) fail('删除失败：' + briefError(tracked.stderr), 'delete_failed', 409);
    if (tracked.stdout.trim()) fail('该文件夹里还有已跟踪文件，请逐个删除', 'mixed_dir', 409);
  }

  try {
    fs.rmSync(target, { force: true, recursive: isDir });
  } catch (e) {
    // 文件被其它进程占用（EPERM / EBUSY）不能当内部错误吞掉，给出可读原因
    fail('删除失败：' + briefError(e && e.message), 'delete_failed', 409);
  }
  return { path: p, deleted: true, directory: isDir };
}

const SHA_RE = /^[0-9a-f]{4,40}$/i;

/** 提交哈希校验 */
function assertSha(sha) {
  const s = String(sha || '').trim();
  if (!SHA_RE.test(s)) fail('非法的提交哈希', 'bad_sha', 400);
  return s;
}

/** 解析 `git diff-tree --name-status` 的行；rename/copy 为 `R100\t旧\t新` */
function parseNameStatus(stdout) {
  const list = [];
  for (const line of String(stdout || '').split('\n')) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const kind = (parts[0] || '').trim()[0];
    if (!kind) continue;
    if (kind === 'R' || kind === 'C') {
      list.push({ path: parts[2] || parts[1], origPath: parts[1] || null, status: kind });
    } else {
      list.push({ path: parts[1], origPath: null, status: kind });
    }
  }
  return list;
}

/**
 * 单个提交的文件清单（状态 + 增删行数）与提交正文。
 * `-M` 开启重命名检测；`--first-parent` 让合并提交与第一父提交比较；根提交按全量新增。
 * 正文用 `%b`（不含标题行，标题已在列表里）：标题之外的多行说明只有展开时才看得到，与文件清单一并返回。
 */
async function commitFiles(cwd, sha) {
  const s = assertSha(sha);
  const base = ['show', '--no-color', '--format=', '-M', '--first-parent', '--relative'];

  const [ns, nm, bd] = await Promise.all([
    runGit(cwd, [...base, '--numstat', s, '--', '.']),
    runGit(cwd, [...base, '--name-status', s, '--', '.']),
    runGit(cwd, ['show', '-s', '--no-color', '--format=%b', s])
  ]);
  if (ns.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (ns.code !== 0) fail('提交不存在', 'commit_not_found', 404);

  const stats = parseNumstat(ns.stdout);

  const files = parseNameStatus(nm.stdout).map((e) => {
    const st = stats.get(e.path) || (e.origPath ? stats.get(e.origPath) : null) || null;
    return {
      path: e.path,
      origPath: e.origPath,
      status: e.status,
      added: st ? st.added : null,
      removed: st ? st.removed : null,
      binary: st ? st.binary : false
    };
  });

  // 正文读取失败不影响文件清单：缺正文时前端只是不渲染那块说明
  const body = bd.code === 0 ? String(bd.stdout || '').replace(/\s+$/, '') : '';
  return { sha: s, files, body };
}

/** 单个文件在某次提交里的差异内容；图片同样改给 data URL，两侧分别取自父提交与本次提交 */
async function commitFileDiff(cwd, sha, relPath) {
  const s = assertSha(sha);
  const p = assertRelPath(relPath);

  const mime = imageMime(p);
  if (mime) {
    // 根提交没有父提交、新增 / 删除的文件也只有一侧：取不到的那侧留 null，交给界面画单图
    const [oldBuf, newBuf] = await Promise.all([
      readGitBlob(cwd, s + '^:./' + p),
      readGitBlob(cwd, s + ':./' + p)
    ]);
    const out = {
      sha: s,
      path: p,
      binary: !isTextImage(p),
      image: imagePayload(mime, oldBuf, newBuf),
      diff: '',
      truncated: false
    };
    if (!out.binary) {
      const r = await runGit(cwd, ['show', '--no-color', '--format=', '-M', '--first-parent', '--relative', s, '--', p]);
      if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
      if (r.code !== 0) fail('提交不存在', 'commit_not_found', 404);
      const t = trim(r.stdout);
      out.diff = t.text;
      out.truncated = t.truncated || !!r.overflow;
    }
    return out;
  }

  const r = await runGit(cwd, ['show', '--no-color', '--format=', '-M', '--first-parent', '--relative', s, '--', p]);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.code !== 0) fail('提交不存在', 'commit_not_found', 404);
  const t = trim(r.stdout);
  return { sha: s, path: p, binary: false, diff: t.text, truncated: t.truncated || !!r.overflow };
}

/** 当前 HEAD 的 sha；空仓库 / 游离状态取不到时返回 null */
async function headSha(cwd) {
  const r = await runGit(cwd, ['rev-parse', 'HEAD']);
  return r.code === 0 ? r.stdout.trim() || null : null;
}

/**
 * 落后上游多少个提交：只读本地跟踪引用，不联网（要新鲜数字必须先 fetchRemote）。
 * 一条 rev-list 就能同时判定「有没有上游」：没有 @{u} 时它会直接失败，
 * 省掉一次 rev-parse —— 这个函数每轮检查要对每个项目跑一次，越轻越好。
 * 空仓库（还没有 HEAD）同样按「没有上游」处理，不让它变成一次错误。
 */
async function behindCount(cwd, opts) {
  const r = await runGit(cwd, ['rev-list', '--count', 'HEAD..@{u}'], opts);
  if (r.unavailable) return { unavailable: true, hasUpstream: false, upstream: null, behind: 0 };
  if (r.timedOut) return { hasUpstream: false, upstream: null, behind: 0, timedOut: true };
  if (r.code !== 0) return { hasUpstream: false, upstream: null, behind: 0 };
  const upstream = await upstreamRef(cwd);
  return { hasUpstream: true, upstream, behind: parseInt(r.stdout.trim(), 10) || 0 };
}

/**
 * 文件所在目录到项目根的每一级目录，最近的在前（含项目根本身：空串）。
 * 用于「找 .gitignore」与「没有 .gitignore 时能建在哪」——两者共用同一份祖先目录列表。
 */
function ancestorDirs(relPath) {
  const parts = String(relPath || '').split('/');
  parts.pop(); // 去掉文件名
  const dirs = [];
  for (let i = parts.length; i >= 0; i--) dirs.push(parts.slice(0, i).join('/'));
  return dirs;
}

/** 忽略规则里需要转义的字符：通配符、行首 # / !、行尾空格；反斜杠先转义，避免二次转义 */
function escapeIgnore(rel) {
  let s = String(rel).replace(/\\/g, '\\\\');
  if (/^[#!]/.test(s)) s = '\\' + s;
  s = s.replace(/([*?[\]])/g, '\\$1');
  if (/ +$/.test(s)) s = s.replace(/ +$/, (m) => m.replace(/ /g, '\\ '));
  return s;
}

/** 相对某个 .gitignore 所在目录的规则行：以 / 锚定，避免命中其它同名文件 */
function ignoreRule(dirRel, relPath) {
  const rel = dirRel ? relPath.slice(dirRel.length + 1) : relPath;
  return '/' + escapeIgnore(rel);
}

/**
 * 可写入的 .gitignore 候选：已存在的（最近的优先）与可新建的目录（同样最近的优先）。
 * 只看项目目录内的祖先目录：项目外的 .gitignore 不属于本项目范围，不写入。
 */
function ignoreTargets(cwd, relPath) {
  const p = assertRelPath(relPath);
  const existing = [];
  const create = [];
  for (const d of ancestorDirs(p)) {
    const target = (d ? d + '/' : '') + '.gitignore';
    const abs = resolveInside(cwd, target);
    if (!abs) continue;
    const item = { path: target, dir: d, rule: ignoreRule(d, p) };
    let stat = null;
    try {
      stat = fs.statSync(abs);
    } catch (_) {
      stat = null;
    }
    if (stat && stat.isFile()) existing.push(item);
    // 新建必须落在真实存在的目录里：文件被删后其父目录可能也没了
    else if (d === '' || dirUsable(resolveInside(cwd, d))) create.push(item);
  }
  return { path: p, existing, create };
}

/**
 * 往用户选中的 .gitignore 追加一条忽略规则；规则已存在（含不带 / 的等价写法）时幂等返回。
 * 写入位置必须是被忽略文件的上级目录里的 .gitignore，越界与其它文件名一律拒绝。
 */
function addIgnore(cwd, relPath, targetRel) {
  const p = assertRelPath(relPath);
  const tgt = assertRelPath(targetRel);
  if (path.basename(tgt) !== '.gitignore') fail('只能写入 .gitignore 文件', 'bad_target', 400);
  const dir = tgt.includes('/') ? tgt.slice(0, tgt.lastIndexOf('/')) : '';
  if (!ancestorDirs(p).includes(dir)) fail('目标 .gitignore 不在文件的上级目录内', 'bad_target', 400);
  const abs = resolveInside(cwd, tgt);
  if (!abs) fail('非法的文件路径', 'bad_path', 400);

  const rule = ignoreRule(dir, p);
  let content = '';
  let existed = false;
  try {
    content = fs.readFileSync(abs, 'utf8');
    existed = true;
  } catch (_) {
    content = '';
  }

  const norm = (s) => s.trim().replace(/^\/+/, '');
  const already = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .some((l) => l && norm(l) === norm(rule));
  if (already) return { target: tgt, rule, created: false, already: true };

  // 沿用文件现有换行风格；没有末尾换行时先补一个，避免与最后一行粘在一起
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  let next = content;
  if (next && !next.endsWith('\n')) next += eol;
  next += rule + eol;
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, next, 'utf8');
  return { target: tgt, rule, created: !existed, already: false };
}

/**
 * from..to 之间的提交数。
 * remoteStatus 的 behind 只反映「本地已知的跟踪引用」，拉取前可能已经过期，
 * 所以「这次到底拉下来几个提交」只能拉完用 sha 区间算。
 */
async function countCommits(cwd, from, to) {
  if (!from || !to || from === to) return 0;
  const r = await runGit(cwd, ['rev-list', '--count', from + '..' + to]);
  return r.code === 0 ? parseInt(r.stdout.trim(), 10) || 0 : 0;
}

/* ── 标签：只做轻量标签（tag 指向提交），只创建本地，不自动推送 ── */

/** 存在性校验：只有真实存在的 tag 才能当 ref 拼进 git 参数 */
async function requireTag(cwd, raw) {
  const tag = assertTagName(raw);
  const r = await runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/tags/' + tag]);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.code !== 0) fail('没有标签 ' + tag, 'tag_not_found', 404);
  return tag;
}

/**
 * 在指定提交上打轻量标签：只落本地。
 * 要不要推到远程由用户自己决定 —— 以 `v` 开头的标签推到 GitHub 会触发发布流水线，
 * 界面上的「顺手创建」绝不能替用户按发布按钮。
 */
async function createTag(cwd, name, sha) {
  const tag = assertTagName(name);
  const target = assertSha(sha);

  const exists = await runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/tags/' + tag]);
  if (exists.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (exists.code === 0) fail('已经有标签 ' + tag, 'tag_exists', 409);

  // sha 可能来自界面上的一条历史提交：打标签前确认它仍指向一个提交（不是被 gc 掉的悬空对象）
  const has = await runGit(cwd, ['cat-file', '-e', target + '^{commit}']);
  if (has.code !== 0) fail('提交不存在：' + target, 'commit_not_found', 404);

  const r = await runGit(cwd, ['tag', tag, target]);
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.code !== 0) {
    const why = briefError(r.stderr) || briefError(r.stdout);
    if (/already exists/i.test(why)) fail('已经有标签 ' + tag, 'tag_exists', 409);
    fail('创建标签失败：' + (why || '未知错误'), 'tag_failed', 409);
  }
  return { ok: true, name: tag, sha: target };
}

/** 删除本地标签；远程那条是独立操作，界面各给一个入口 */
async function deleteTag(cwd, name) {
  const tag = await requireTag(cwd, name);
  const r = await runGit(cwd, ['tag', '-d', tag]);
  if (r.code !== 0) fail('删除标签失败：' + (briefError(r.stderr) || '未知错误'), 'tag_failed', 409);
  return { ok: true, name: tag };
}

/** 删除远程标签（会联网）：只删 `<remote>` 上同名的那一条，不碰本地 */
async function deleteRemoteTag(cwd, remote, name) {
  const tag = assertTagName(name);
  const want = assertRemoteName(remote);

  const known = await remoteNames(cwd);
  const rmt = matchRemote(known.list, want);
  if (!rmt) fail('没有名为 ' + want + ' 的远程仓库', 'remote_not_found', 404);

  const r = await runGit(cwd, ['push', rmt, ':refs/tags/' + tag], { timeout: NET_TIMEOUT });
  if (r.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  if (r.timedOut) fail('删除远程标签超时（' + NET_TIMEOUT / 1000 + ' 秒）', 'delete_timeout', 504);
  const raw = (r.stderr || '') + '\n' + (r.stdout || '');
  // 「远程本来就没有这条 ref」不一定算失败：GitHub 回 `remote ref does not exist`，
  // 本地 / 部分服务器只回一句 `remote: warning: deleting a non-existent ref` 并以 0 退出。
  // 两种都要单独判，否则界面会把「本来就不存在」报成「已删除远程标签」。
  if (/remote ref does not exist|deleting a non-existent ref/i.test(raw)) {
    fail('远程没有标签 ' + rmt + '/' + tag, 'tag_not_found', 404);
  }
  if (r.code !== 0) {
    const auth = gitLine(raw, AUTH_RE);
    if (auth) fail('删除远程标签需要登录远程仓库：' + auth, 'auth_failed', 409);
    fail('删除远程标签失败：' + (briefError(raw) || '未知错误'), 'delete_failed', 409);
  }
  return { ok: true, name: tag, remote: rmt };
}

module.exports = {
  probe,
  isRepo,
  branch,
  branches,
  branchCommits,
  checkoutBranch,
  createBranch,
  deleteBranch,
  deleteRemoteBranch,
  assertBranchName,
  assertTagName,
  assertRemoteName,
  headSha,
  countCommits,
  activity,
  activityCommits,
  commits,
  createTag,
  deleteTag,
  deleteRemoteTag,
  changes,
  statusCount,
  lsFiles,
  fileDiff,
  discardChange,
  deleteChange,
  commitFiles,
  commitFileDiff,
  remoteStatus,
  behindCount,
  remotes,
  fetchRemote,
  pullFastForward,
  pushCurrent,
  pushSetUpstream,
  commitAll,
  ignoreTargets,
  addIgnore,
  runGit
};
