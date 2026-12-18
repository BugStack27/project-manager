'use strict';

const git = require('../git');
const store = require('../store');
const { GIT_COMMIT_LIMIT_MAX } = require('./constants');
const { fail } = require('./errors');
const { assertSha, assertRelPath } = require('./validators');
const { findProject } = require('./lookups');
const { noteRemote, noteAuthError, notePulled, recheck, isRemoteFresh } = require('./remote-check');
const { bump: notifyTaskAvailable } = require('./next-waiter');

/** 分支用途描述上限：一句话够用，超出的内容该进需求或提交正文 */
const BRANCH_NOTE_MAX = 200;

/** 本项目的分支描述记录（db.branchNotes 是全局数组，按 projectId 过滤） */
function branchNoteMap(projectId) {
  const db = store.get();
  const list = Array.isArray(db.branchNotes) ? db.branchNotes : [];
  const map = new Map();
  for (const n of list) {
    if (n && n.projectId === projectId && n.name) map.set(n.name, n);
  }
  return map;
}

/** 把本机描述贴到分支清单上：远程独有分支按去掉 origin/ 后的名字复用同一份描述 */
function withNotes(projectId, data) {
  const map = branchNoteMap(projectId);
  const pick = (key) => {
    const n = map.get(key);
    return n ? { note: n.note, noteUpdatedAt: n.updatedAt || null } : { note: null, noteUpdatedAt: null };
  };
  return {
    ...data,
    local: (data.local || []).map((b) => ({ ...b, ...pick(b.name) })),
    remote: (data.remote || []).map((b) => ({ ...b, ...pick(b.base) }))
  };
}

/** 空仓库 / 非仓库统一形状：界面只认这个，不必各处分情况 */
const EMPTY_BRANCHES = {
  isRepo: false,
  current: null,
  headShort: null,
  local: [],
  remote: [],
  truncated: false
};

/**
 * git 仓库探测：目录失效 → 409 path_missing；无 git → 501。
 * 返回 { repo, prefix } —— prefix 是 probe 同一次 spawn 的副产物，
 * 后面的 git 调用直接用它，不必各自再跑一遍 rev-parse（那一次就是 ~180ms）。
 */
async function probeRepo(p) {
  const pr = await git.probe(p.path);
  // 路径被移动 / 删除时 git 会报 ENOENT，若不加这一步就会被当成「没装 git」，
  // 用户去查环境而不是改路径 —— 所以先给一个专门的失效码。
  if (pr.missing) fail('项目路径不存在：' + p.path + '，请检查目录是否被移动或删除', 'path_missing', 409);
  if (pr.unavailable) fail('未检测到 git 可执行程序', 'git_unavailable', 501);
  return { repo: !!pr.repo, prefix: pr.prefix || '' };
}

/**
 * @param {() => object} [getMethods] 运行时取整张能力表：提交成功后要调
 *   linkRequirementCommit 把 hash 写回需求，避免模块间直接互引（与 mobile 同一模式）
 */
function createChanges(getMethods) {
  return {
    /* ── 修改记录（git：只读 + 快进拉取 + 推送当前分支 + 提交本地改动，后三者是仅有的写操作） ── */

    gitCommits: async ({ id, limit, skip, ref }) => {
      const p = findProject(id);
      const pr = await probeRepo(p);
      if (!pr.repo) {
        return { isRepo: false, branch: null, commits: [], hasMore: false, limit: 0, skip: 0, ref: null };
      }
      const lim = Math.min(Math.max(parseInt(limit, 10) || 30, 1), GIT_COMMIT_LIMIT_MAX);
      const sk = Math.max(parseInt(skip, 10) || 0, 0);
      // 分支名与提交列表互不依赖：并行起进程，不必等 log 跑完再问一次 HEAD
      const [{ commits, hasMore }, branch] = await Promise.all([
        git.commits(p.path, { limit: lim, skip: sk, prefix: pr.prefix, ref }),
        git.branch(p.path)
      ]);
      return { isRepo: true, branch, commits, hasMore, limit: lim, skip: sk, ref: ref || null };
    },

    gitChanges: async ({ id }) => {
      const p = findProject(id);
      const pr = await probeRepo(p);
      if (!pr.repo) {
        return {
          isRepo: false,
          branch: null,
          clean: true,
          counts: { total: 0, staged: 0, unstaged: 0, untracked: 0, added: 0, removed: 0 },
          files: []
        };
      }
      const data = await git.changes(p.path, { prefix: pr.prefix });
      return { isRepo: true, ...data };
    },

    /** 分支清单 + 本机用途描述；GET 语义，不写库 */
    gitBranches: async ({ id }) => {
      const p = findProject(id);
      const pr = await probeRepo(p);
      if (!pr.repo) return { ...EMPTY_BRANCHES };
      return { isRepo: true, ...withNotes(p.id, await git.branches(p.path)) };
    },

    /**
     * 写分支用途描述：空串等于删除该记录。
     * 只落本机库（换机器 / 换人看不到），分支删除后记录保留，同名分支再建时自动复用。
     */
    gitSetBranchNote: async ({ id, name, note }) => {
      const p = findProject(id);
      const branch = git.assertBranchName(name);
      // 描述是单行语义：换行与连续空白压成一个空格，避免列表行被撑成多行
      const text = String(note == null ? '' : note).replace(/\s+/g, ' ').trim().slice(0, BRANCH_NOTE_MAX);
      const db = store.get();
      if (!Array.isArray(db.branchNotes)) db.branchNotes = [];
      const at = new Date().toISOString();
      const i = db.branchNotes.findIndex((x) => x && x.projectId === p.id && x.name === branch);
      if (!text) {
        if (i >= 0) db.branchNotes.splice(i, 1);
      } else if (i >= 0) {
        db.branchNotes[i] = { ...db.branchNotes[i], note: text, updatedAt: at };
      } else {
        db.branchNotes.push({ projectId: p.id, name: branch, note: text, updatedAt: at });
      }
      store.save();
      return { ok: true, name: branch, note: text, updatedAt: text ? at : null };
    },

    /** 某个分支的最近提交（右面板分支详情用，按需拉） */
    gitBranchCommits: async ({ id, name, limit }) => {
      const p = findProject(id);
      const pr = await probeRepo(p);
      if (!pr.repo) return { isRepo: false, branch: String(name || ''), commits: [] };
      return { isRepo: true, ...(await git.branchCommits(p.path, name, { limit })) };
    },

    /**
     * 切到分支：脏工作区直接拒绝（不 stash、不自动提交），成功后唤醒 /next ——
     * 工作区从脏变干净会影响派发，别让项目停在旧的阻断状态上。
     */
    gitCheckout: async ({ id, name }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.checkoutBranch(p.path, name);
      notifyTaskAvailable();
      return { ok: true, ...res };
    },

    /**
     * 新建分支并切过去：`start` 为本地起点分支，或 `remote` + `base` 从远程分支检出（建立上游）。
     * 不唤醒 /next：建分支与切换都不改变工作区脏净，派发判定不该因此抖动。
     */
    gitBranchCreate: async ({ id, name, start, remote, base }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.createBranch(p.path, name, { start, remote, base });
      return { ok: true, ...res };
    },

    /**
     * 删除本地分支：默认安全删（`-d`），force 时强删（`-D`）。
     * 只动本地 ref，不连带删远程分支 —— 两者是独立操作，界面各给一个入口。
     * 本机用途描述记录保留：同名分支重建时复用，与 gitSetBranchNote 的口径一致。
     * 工作区不受影响，所以不唤醒 /next。
     */
    gitDeleteBranch: async ({ id, name, force }) => {
      const p = findProject(id);
      const pr = await probeRepo(p);
      if (!pr.repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.deleteBranch(p.path, name, { force: !!force });
      return { ok: true, ...res };
    },

    /**
     * 删除远程分支（会联网）：只删 `<remote>/<name>` 这一条 ref。
     * 成功后校准一次远程巡检缓存 —— 该分支若正是当前分支的上游，侧栏的落后数
     * 与「上游已删」都得跟着变，不能等下一轮 30s 巡检。
     */
    gitDeleteRemoteBranch: async ({ id, name, remote }) => {
      const p = findProject(id);
      const pr = await probeRepo(p);
      if (!pr.repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.deleteRemoteBranch(p.path, remote, name).catch((e) => {
        // 凭据失效落巡检缓存：顶部的「需要登录」提示条不必等下一轮轮询
        if (e && e.code === 'auth_failed') noteAuthError(p.id, e.message);
        throw e;
      });
      recheck(p);
      return { ok: true, ...res };
    },

    /**
     * 「添加到 .gitignore」的候选：已存在的 .gitignore（最近的优先）与可新建的目录。
     * 只回答「能写进哪个文件、会写成哪一行」，不写文件。
     */
    gitIgnoreTargets: async ({ id, path: relPath }) => {
      const p = findProject(id);
      const pth = assertRelPath(relPath);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      return { isRepo: true, ...git.ignoreTargets(p.path, pth) };
    },

    /** 往用户选中的 .gitignore 追加忽略规则；重复写入幂等，成功即返回本次写入的规则行 */
    gitAddIgnore: async ({ id, path: relPath, target }) => {
      const p = findProject(id);
      const pth = assertRelPath(relPath);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      return { ok: true, ...git.addIgnore(p.path, pth, target) };
    },

    gitDiff: async ({ id, path: relPath, untracked }) => {
      const p = findProject(id);
      const pth = assertRelPath(relPath);
      if (!(await probeRepo(p)).repo) {
        return { isRepo: false, path: pth, untracked: false, binary: false, diff: '', content: '', truncated: false };
      }
      const data = await git.fileDiff(p.path, pth, !!untracked);
      return { isRepo: true, diff: '', content: '', ...data };
    },

    /**
     * 撤销单个文件的改动：未跟踪（含整个新增目录）删除，其余从 HEAD 还原（含取消暂存）。
     * 不可恢复的写操作，界面侧是「再点一次确认」的两步交互。
     */
    gitDiscard: async ({ id, path: relPath }) => {
      const p = findProject(id);
      const pth = assertRelPath(relPath);
      const pr = await probeRepo(p);
      if (!pr.repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.discardChange(p.path, pth, { prefix: pr.prefix });
      // 撤销可能让工作区变干净：唤醒挂起的 /next，别让项目停在 dirty 阻断上
      notifyTaskAvailable();
      return res;
    },

    /**
     * 直接删除「当前改动」里的单个条目（从磁盘移除，不做暂存）：文件整份删除，
     * 未跟踪目录连同内容递归删除（含已跟踪文件的目录会拒绝）。已跟踪文件删除后
     * 可用撤销按钮恢复；未跟踪条目不可恢复，界面侧是两步确认。
     */
    gitDelete: async ({ id, path: relPath }) => {
      const p = findProject(id);
      const pth = assertRelPath(relPath);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.deleteChange(p.path, pth);
      // 未跟踪文件删掉后改动清单可能变干净：同样唤醒挂起的 /next
      notifyTaskAvailable();
      return res;
    },

    gitCommitFiles: async ({ id, sha }) => {
      const p = findProject(id);
      const s = String(sha || '').trim();
      if (!(await probeRepo(p)).repo) return { isRepo: false, sha: s, files: [], body: '' };
      const data = await git.commitFiles(p.path, assertSha(s));
      return { isRepo: true, ...data };
    },

    gitCommitDiff: async ({ id, sha, path: relPath }) => {
      const p = findProject(id);
      const s = assertSha(sha);
      const pth = assertRelPath(relPath);
      if (!(await probeRepo(p)).repo) {
        return { isRepo: false, sha: s, path: pth, binary: false, diff: '', truncated: false };
      }
      const data = await git.commitFileDiff(p.path, s, pth);
      return { isRepo: true, ...data };
    },

    /**
     * 远程追踪位置；fetch=true 时先静默抓取（失败只降级，不抛错）；附带所有远程仓库地址。
     * 后台巡检刚抓过同一个仓库时直接采信它的缓存、不再联网；force 是刷新按钮的入口 ——
     * 手动点下去就说明此刻想要最新数字。两种情况下「落后几个」都取自本地引用，
     * 所以数字与侧栏的灯始终是同一个口径。
     */
    gitRemote: async ({ id, fetch, force }) => {
      const p = findProject(id);
      const empty = {
        isRepo: false,
        hasUpstream: false,
        upstream: null,
        remoteName: null,
        ahead: 0,
        behind: 0,
        sha: null,
        commits: [],
        truncated: false,
        remotes: [],
        fetched: null,
        remoteFresh: false
      };
      const pr = await probeRepo(p);
      if (!pr.repo) return empty;
      const fresh = isRemoteFresh(p.id);
      // 复用巡检缓存时 fetched 仍报 ok：位置确实来自一次成功的抓取，只是不在这次请求里
      const reuse = !!fetch && !force && fresh;
      const fetched = !fetch
        ? null
        : reuse
          ? { ok: true, reused: true, error: null }
          : await git.fetchRemote(p.path);
      const [data, rem] = await Promise.all([
        git.remoteStatus(p.path, { prefix: pr.prefix }),
        git.remotes(p.path)
      ]);
      // 这次抓取的费用已经付过了：结果直接落巡检缓存，侧栏的灯与这里是同一个数字
      if (fetched && fetched.ok && !reuse) noteRemote(p.id, data);
      // 凭据失效也落缓存：下一次 gitSummary 轮询就能把「需要登录」提示条亮出来
      if (fetched && fetched.auth) noteAuthError(p.id, fetched.error);
      // remoteFresh 告诉界面「再发一次 fetch 也只会拿到同一份数据」，让它整段跳过第二次请求
      return { isRepo: true, fetched, remoteFresh: fresh, ...data, remotes: rem.remotes };
    },

    /** 快进拉取：工作区脏 / 无上游 / 分叉都会抛错，不做兜底 */
    gitPull: async ({ id }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.pullFastForward(p.path).catch((e) => {
        if (e && e.code === 'auth_failed') noteAuthError(p.id, e.message);
        throw e;
      });
      // 快进成功 ⇒ 已与上游齐平：立刻把落后数清零，别让灯亮到下一轮巡检
      notePulled(p.id);
      // 拉取可能让工作区变干净（原本被 dirty 挡住的项目重新可派）
      notifyTaskAvailable();
      return res;
    },

    /** 推送当前分支到上游：不 force、不推其它分支 */
    gitPush: async ({ id }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.pushCurrent(p.path).catch((e) => {
        if (e && e.code === 'push_auth') noteAuthError(p.id, e.message);
        throw e;
      });
      // 推送不改落后数，但期间别人可能推了新提交：后台重查一次，不拖慢这次响应
      recheck(p);
      return res;
    },

    /**
     * 首次推送当前分支并建立上游（`push -u`）：新建分支、本地独有分支的出口。
     * 成功后同样后台重查，让信息条立刻从「发布分支」回到常规的 ↑↓ 状态。
     */
    gitPushUpstream: async ({ id, remote, branch }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.pushSetUpstream(p.path, { remote, branch }).catch((e) => {
        if (e && e.code === 'push_auth') noteAuthError(p.id, e.message);
        throw e;
      });
      recheck(p);
      return res;
    },

    /** 在指定提交上打本地标签（不推送）：v* 标签的发布语义留给用户自己决定 */
    gitTagCreate: async ({ id, name, sha }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      return git.createTag(p.path, name, sha);
    },

    /**
     * 删除标签：`remote` 有值表示「连远程一起删」——先删本地再删远程。
     * 两种失败口径分开说：本地标签不存在（只在远程有）不算错，继续删远程；
     * 远程删除失败时本地已经没了，提示必须带上这层中间状态，不能让人以为白点了一次。
     */
    gitTagDelete: async ({ id, name, remote }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      if (!remote) return git.deleteTag(p.path, name);
      try {
        await git.deleteTag(p.path, name);
      } catch (e) {
        // 只在远程存在的标签：本地这一步本就无事可做
        if (!e || e.code !== 'tag_not_found') throw e;
      }
      const res = await git.deleteRemoteTag(p.path, remote, name).catch((e) => {
        if (e && e.code === 'auth_failed') noteAuthError(p.id, e.message);
        if (e && typeof e === 'object') {
          e.message = '本地标签已删除，但远程删除失败：' + (e.message || '未知错误');
        }
        throw e;
      });
      recheck(p);
      return res;
    },

    /**
     * 提交项目目录内全部改动：自动暂存后提交到本地，不推送。
     * 带了 requirementId 且本次确实产生新提交时，顺手把 hash 记到需求上 ——
     * hash 只有这一刻拿得到，漏掉就只能靠人补；关联失败只记日志，不改写提交结果。
     */
    gitCommit: async ({ id, message, requirementId }) => {
      const p = findProject(id);
      if (!(await probeRepo(p)).repo) fail('该项目不是 git 仓库', 'not_repo', 409);
      const res = await git.commitAll(p.path, message);
      if (requirementId && res && res.sha) {
        try {
          const methods = typeof getMethods === 'function' ? getMethods() : null;
          if (methods && typeof methods.linkRequirementCommit === 'function') {
            methods.linkRequirementCommit({
              rid: requirementId,
              projectId: p.id,
              sha: res.sha,
              subject: res.subject
            });
          }
        } catch (e) {
          process.stderr.write('[changes] 关联需求提交失败：' + ((e && e.message) || e) + '\n');
        }
      }
      // 提交后工作区可能变干净：唤醒挂起的 /next，别让项目一直停在 dirty 阻断上
      notifyTaskAvailable();
      return res;
    }
  };
}

module.exports = { createChanges };
