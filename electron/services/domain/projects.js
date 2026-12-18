'use strict';

const fs = require('fs');
const path = require('path');
const store = require('../store');
const runner = require('../runner');
const projectIcons = require('../project-icon');
const eventLog = require('../event-log');
const { actor } = eventLog;
const { fail } = require('./errors');
const { nowIso } = require('./dates');
const { samePath, rebaseCwd } = require('./paths');
const { findProject } = require('./lookups');
const { projectView, projectExtras } = require('./views');
const { detectKind } = require('../project-detect');
const { bump: notifyTaskAvailable } = require('./next-waiter');
const skillScan = require('../skill-scan');

const EXTRA_CAPS = { links: 20, env: 50, rules: 30 };
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 分组只是组织维度：上限压住侧栏长度，名字限长保证组头不被撑开 */
const GROUP_CAP = 20;
const GROUP_NAME_MAX = 20;

function groupView(g) {
  return { id: g.id, name: g.name };
}

/** 侧栏分组清单：数组顺序只用于兜底，真实顺序看 sidebarOrder */
function groupList() {
  return store.get().projectGroups.map(groupView);
}

/**
 * 顶层顺序归一化：项目与分组在同一条序列里混排，未分组的项目各自占一个条目。
 * 顺序数组只作提示——这里按当前数据清洗（删掉失效 / 重复 / 已归组的条目），
 * 再把没出现过的分组与未分组项目补在末尾，因此增删改都不必逐个维护它。
 * 老库没有顺序时按「未分组项目在前、分组在后」补齐，与加入分组前的界面一致。
 */
function reconcileOrder() {
  const db = store.get();
  const active = db.projects.filter((p) => !p.archived);
  const groupIds = db.projectGroups.map((g) => g.id);
  const groupSet = new Set(groupIds);
  const byId = new Map(active.map((p) => [p.id, p]));
  const ungrouped = active.filter((p) => !p.groupId);
  const seen = new Set();
  const out = [];
  const pushGroup = (id) => {
    if (!groupSet.has(id) || seen.has(id)) return;
    seen.add(id);
    out.push({ groupId: id });
  };
  const pushProject = (p) => {
    if (!p || p.groupId || seen.has(p.id)) return;
    seen.add(p.id);
    out.push({ projectId: p.id });
  };

  const tokens = Array.isArray(db.sidebarOrder) ? db.sidebarOrder : [];
  if (!tokens.length) {
    ungrouped.forEach(pushProject);
    groupIds.forEach(pushGroup);
  } else {
    tokens.forEach((t) => {
      if (!t || typeof t !== 'object') return;
      if (t.groupId) pushGroup(String(t.groupId));
      else if (t.projectId) pushProject(byId.get(String(t.projectId)));
    });
    // 新增但还没排过位置的分组 / 项目补在末尾
    groupIds.forEach(pushGroup);
    ungrouped.forEach(pushProject);
  }
  db.sidebarOrder = out;
  return out;
}

function findGroup(id) {
  const key = String(id || '').trim();
  const g = store.get().projectGroups.find((x) => x.id === key);
  if (!g) fail('分组不存在，可能已被删除', 'group_missing', 404);
  return g;
}

/** 组名去空白、限长、忽略大小写去重；selfId 用于重命名时不跟自己比 */
function normalizeGroupName(raw, selfId) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) fail('分组名不能为空', 'bad_group', 400);
  if (name.length > GROUP_NAME_MAX) fail('分组名最多 ' + GROUP_NAME_MAX + ' 个字符', 'bad_group', 400);
  const low = name.toLowerCase();
  const dup = store.get().projectGroups.find((g) => g.id !== selfId && g.name.toLowerCase() === low);
  if (dup) fail('分组「' + name + '」已存在', 'duplicate_group', 409);
  return name;
}

/**
 * 项目增删改后立刻重扫技能：项目自带的 `<路径>/.agent/skills` 与项目名 / 路径 / 归档状态绑定，
 * 不重扫会让 `/` 候选与 `{UseSkill:项目名/技能名}` 的解析停在旧快照上。
 * 只在名字 / 路径 / 归档状态真的变了才调用 —— 规则、环境变量这类保存不必付这份成本。
 */
function refreshSkills() {
  try {
    const db = store.get();
    const agents = Array.isArray(db.agents) ? db.agents : [];
    skillScan.rescan({ agentDirs: skillScan.agentDirList(agents), agents, projects: db.projects });
  } catch (e) {
    console.error('[projects] 技能重扫失败：' + e.message);
  }
}

/** 条目 id 沿用客户端已有的，新增条目由服务端分配；界面 key 不会因每次保存而重排 */
function keepExtraId(raw, prefix) {
  const id = String(raw || '').trim();
  return id || store.uid(prefix);
}

function normalizeLinks(raw, projectId) {
  const projects = store.get().projects;
  const out = [];
  const seen = new Set();
  (Array.isArray(raw) ? raw : []).forEach((item) => {
    const targetId = String((item && item.projectId) || '').trim();
    if (!targetId) return;
    if (targetId === projectId) fail('不能关联项目自身', 'bad_extras', 400);
    if (seen.has(targetId)) fail('关联已存在', 'duplicate_link', 409);
    if (!projects.some((x) => x.id === targetId)) fail('关联的项目不存在', 'project_missing', 400);
    seen.add(targetId);
    out.push({
      id: keepExtraId(item.id, 'pl'),
      projectId: targetId,
      note: String((item && item.note) || '').trim().slice(0, 300)
    });
  });
  return out.slice(0, EXTRA_CAPS.links);
}

function normalizeEnv(raw) {
  const out = [];
  const seen = new Set();
  (Array.isArray(raw) ? raw : []).forEach((item) => {
    const key = String((item && item.key) || '').trim();
    if (!key) return;
    if (key.length > 64) fail('环境变量名过长（最多 64 字符）：' + key.slice(0, 20) + '…', 'bad_env', 400);
    if (!ENV_KEY_RE.test(key)) fail('环境变量名不合法：' + key, 'bad_env', 400);
    // Windows 环境变量名不区分大小写，同名视为重复
    const low = key.toLowerCase();
    if (seen.has(low)) fail('环境变量名重复：' + key, 'duplicate_env', 409);
    seen.add(low);
    out.push({
      id: keepExtraId(item.id, 'pe'),
      key,
      value: String(item && item.value != null ? item.value : '').trim().slice(0, 1000)
    });
  });
  return out.slice(0, EXTRA_CAPS.env);
}

function normalizeRules(raw) {
  const out = [];
  (Array.isArray(raw) ? raw : []).forEach((item) => {
    const title = String((item && item.title) || '').trim().slice(0, 80);
    const text = String((item && item.body) || '').trim().slice(0, 4000);
    if (!title && !text) return;
    out.push({
      id: keepExtraId(item && item.id, 'pr'),
      title,
      body: text,
      enabled: !(item && item.enabled === false)
    });
  });
  return out.slice(0, EXTRA_CAPS.rules);
}

/** 批量复制的重复判定：标题与正文都相同才算同一条，同名不同内容视为目标项目的本地版本 */
function sameRule(a, b) {
  return (a.title || '') === (b.title || '') && (a.body || '') === (b.body || '');
}

function createProjects() {
  return {
    projects: (params) => {
      const includeArchived = !!(params && params.includeArchived);
      const list = store
        .get()
        .projects.filter((p) => includeArchived || !p.archived)
        .map(projectView);
      // 分组清单跟着项目列表一起下发：侧栏一次请求就够，不必再排一次轮询
      return { projects: list, groups: groupList(), sidebarOrder: reconcileOrder() };
    },

    project: ({ id }) => {
      const p = findProject(id);
      return { project: projectView(p), extras: projectExtras(p) };
    },

    /** 项目真实图标按需取：dataURL 体积远大于普通字段，不跟着项目列表轮询下发 */
    projectIcon: ({ id }) => {
      const p = findProject(id);
      const found = projectIcons.get(p.path, detectKind(p.path));
      return { icon: found ? found.icon : null, mono: found ? found.mono : null };
    },

    createProject: ({ name, path: projectPath, aiScout, autoPull, ignoreGitStats }) => {
      const nm = String(name || '').trim();
      const pth = String(projectPath || '').trim();
      if (!nm) fail('项目名不能为空');
      if (!pth) fail('本地路径不能为空');

      const db = store.get();
      const dup = db.projects.find((p) => !p.archived && p.name.toLowerCase() === nm.toLowerCase());
      if (dup) fail('项目名「' + nm + '」已存在', 'duplicate_name', 409);

      const dupPath = db.projects.find((p) => !p.archived && samePath(p.path, pth));
      if (dupPath) fail('该文件夹已登记为项目「' + dupPath.name + '」', 'duplicate_path', 409);

      const project = {
        id: store.uid('p'),
        name: nm,
        path: pth,
        archived: false,
        aiScout: aiScout !== false,
        /** 启动时自动拉取：true / false 为项目自定义，null 表示跟随全局设置 */
        autoPull: typeof autoPull === 'boolean' ? autoPull : null,
        /** 仅用于定期备份的仓库：统计页不计其提交与增删行，需求统计不受影响 */
        ignoreGitStats: !!ignoreGitStats,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      db.projects.push(project);
      reconcileOrder();
      store.save();
      refreshSkills();
      notifyTaskAvailable();
      eventLog.append({
        type: 'project.created',
        projectId: project.id,
        actor: actor.user(),
        data: { projectName: project.name, name: project.name, path: project.path }
      });
      return { project: projectView(project) };
    },

    updateProject: ({ id, patch }) => {
      const p = findProject(id);
      const body = patch || {};
      const before = {
        name: p.name,
        path: p.path,
        aiScout: p.aiScout !== false,
        autoPull: p.autoPull === undefined ? null : p.autoPull,
        ignoreGitStats: !!p.ignoreGitStats,
        archived: !!p.archived
      };
      /** 本次跟着改目录的命令条数，回给界面做提示 */
      let syncedCommands = 0;

      // 先把 extras 全部规范化：任何一条非法都在改动基础字段之前失败，不留下半改的项目
      let nextExtras = null;
      if (body.extras !== undefined) {
        const ex = body.extras || {};
        nextExtras = {};
        if (ex.links !== undefined) nextExtras.links = normalizeLinks(ex.links, p.id);
        if (ex.env !== undefined) nextExtras.env = normalizeEnv(ex.env);
        if (ex.rules !== undefined) nextExtras.rules = normalizeRules(ex.rules);
      }

      if (body.name !== undefined) {
        const nm = String(body.name).trim();
        if (!nm) fail('项目名不能为空');
        const dup = store
          .get()
          .projects.find((x) => x.id !== p.id && !x.archived && x.name.toLowerCase() === nm.toLowerCase());
        if (dup) fail('项目名「' + nm + '」已存在', 'duplicate_name', 409);
        p.name = nm;
      }
      if (body.path !== undefined) {
        const pth = String(body.path).trim();
        if (!pth) fail('本地路径不能为空');
        // 目录换了就把挂在上面的工作目录一起搬：命令的 cwd 是创建时固化的旧路径，
        // 不同步的话旧目录还在就静默跑旧代码，旧目录删了就启动失败。
        // 只动本项目的命令（两个项目共用同一个父目录是合法配置）；正在运行的也不拦，
        // 进程已经在旧目录里跑着了，改的只是登记值，下次启动才生效。
        if (!samePath(p.path, pth)) {
          const from = p.path;
          store.get().commands.forEach((c) => {
            if (c.projectId !== p.id) return;
            const next = rebaseCwd(c.cwd, from, pth);
            if (!next || next === c.cwd) return;
            c.cwd = next;
            c.updatedAt = nowIso();
            syncedCommands += 1;
          });
        }
        p.path = pth;
      }
      if (body.aiScout !== undefined) p.aiScout = !!body.aiScout;
      // null 是有效值（清除项目自定义、回到跟随全局），所以不能用 !!body.autoPull
      if (body.autoPull !== undefined) {
        p.autoPull = body.autoPull === null ? null : !!body.autoPull;
      }
      if (body.ignoreGitStats !== undefined) p.ignoreGitStats = !!body.ignoreGitStats;
      if (body.archived !== undefined) {
        p.archived = !!body.archived;
        if (p.archived) {
          const running = store.get().commands.filter((c) => c.projectId === p.id && runner.isActive(c));
          if (running.length) fail('该项目有 ' + running.length + ' 条命令正在运行，先停止再归档', 'project_running', 409);
        }
      }
      if (nextExtras) {
        if (!p.extras) p.extras = { links: [], env: [], rules: [] };
        Object.assign(p.extras, nextExtras);
      }
      p.updatedAt = nowIso();
      // 归档 / 恢复 / 改归属都会影响顶层序列，统一按当前数据归一化一次
      reconcileOrder();
      store.save();
      if (before.name !== p.name || before.path !== p.path || before.archived !== !!p.archived) {
        refreshSkills();
      }
      notifyTaskAvailable();
      const changes = [];
      if (before.name !== p.name) changes.push('name');
      if (before.path !== p.path) changes.push('path');
      if (before.aiScout !== (p.aiScout !== false)) changes.push('aiScout');
      if (before.autoPull !== (p.autoPull === undefined ? null : p.autoPull)) changes.push('autoPull');
      if (before.ignoreGitStats !== !!p.ignoreGitStats) changes.push('ignoreGitStats');
      if (body.extras && body.extras.links !== undefined) changes.push('links');
      if (body.extras && body.extras.env !== undefined) changes.push('env');
      if (body.extras && body.extras.rules !== undefined) changes.push('rules');
      eventLog.append({
        type: 'project.updated',
        projectId: p.id,
        actor: actor.user(),
        data: { projectName: p.name, name: p.name, changes, syncedCommands }
      });
      if (before.archived !== !!p.archived) {
        eventLog.append({
          type: p.archived ? 'project.archived' : 'project.restored',
          projectId: p.id,
          actor: actor.user(),
          data: { projectName: p.name, name: p.name }
        });
      }
      return { project: projectView(p), syncedCommands, extras: projectExtras(p) };
    },

    /**
     * 规则批量复制到其他项目：追加写入，标题与正文都相同的条目跳过，目标写满 30 条即停。
     * 一次校验、一次落库：中途失败不会留下只写了一半的目标项目。
     */
    applyRules: ({ sourceProjectId, ruleIds, targetProjectIds }) => {
      const source = findProject(sourceProjectId);
      if (source.archived) fail('源项目已归档：' + source.name, 'project_archived', 400);
      const allRules = ((source.extras && source.extras.rules) || []).filter((r) => r.title || r.body);
      let picked = allRules;
      if (Array.isArray(ruleIds)) {
        const ids = new Set(ruleIds.map((x) => String(x || '')).filter(Boolean));
        picked = allRules.filter((r) => ids.has(r.id));
      }
      if (!picked.length) fail('未选择要应用的规则', 'bad_rules', 400);

      const seen = new Set();
      const targetIds = [];
      (Array.isArray(targetProjectIds) ? targetProjectIds : []).forEach((raw) => {
        const id = String(raw || '').trim();
        if (!id || id === source.id || seen.has(id)) return;
        seen.add(id);
        targetIds.push(id);
      });
      if (!targetIds.length) fail('未选择目标项目', 'bad_targets', 400);

      const db = store.get();
      const targets = targetIds.map((id) => {
        const p = db.projects.find((x) => x.id === id);
        if (!p) fail('目标项目不存在', 'project_missing', 400);
        if (p.archived) fail('目标项目已归档：' + p.name, 'project_archived', 400);
        return p;
      });

      const results = [];
      const events = [];
      let added = 0;
      let skipped = 0;
      targets.forEach((p) => {
        if (!p.extras) p.extras = { links: [], env: [], rules: [] };
        if (!Array.isArray(p.extras.rules)) p.extras.rules = [];
        const rules = p.extras.rules;
        const room = Math.max(0, EXTRA_CAPS.rules - rules.length);
        let addedHere = 0;
        let skippedHere = 0;
        picked.forEach((rule) => {
          if (rules.some((x) => sameRule(x, rule)) || addedHere >= room) {
            skippedHere += 1;
            return;
          }
          rules.push({
            id: store.uid('pr'),
            title: rule.title || '',
            body: rule.body || '',
            enabled: rule.enabled !== false
          });
          addedHere += 1;
        });
        if (addedHere) {
          p.updatedAt = nowIso();
          events.push({
            type: 'project.updated',
            projectId: p.id,
            actor: actor.user(),
            data: { projectName: p.name, name: p.name, changes: ['rules'], appliedFrom: source.name }
          });
        }
        added += addedHere;
        skipped += skippedHere;
        results.push({
          projectId: p.id,
          name: p.name,
          added: addedHere,
          skipped: skippedHere,
          full: rules.length >= EXTRA_CAPS.rules
        });
      });

      if (added) {
        // 先落库再写审计：与 updateProject 同一顺序，save 失败时不留「有事件没数据」的假象
        store.save();
        events.forEach((ev) => eventLog.append(ev));
        notifyTaskAvailable();
      }
      return { source: { id: source.id, name: source.name }, results, added, skipped };
    },

    /**
     * 侧栏排列：顶层序列（未分组项目与分组混排）、组内顺序与归属一次写入。
     * entries 按显示顺序给出 [{ projectId } | { groupId, ids }]；
     * 所有未归档项目必须恰好出现一次、所有分组也必须恰好出现一次（空组给 ids: []）。
     * 数量或集合对不上说明期间有项目 / 分组被增删，拒绝本次写入（界面刷新后重试即可）。
     * 排列不是项目内容变更——不动 updatedAt，也不写审计日志。
     */
    arrangeProjects: ({ entries }) => {
      const db = store.get();
      const list = Array.isArray(entries) ? entries : [];
      const active = db.projects.filter((p) => !p.archived);
      const byId = new Map(active.map((p) => [p.id, p]));
      const seen = new Set();
      const ordered = [];
      const groupOrder = [];
      const order = [];
      const take = (id, gid) => {
        const p = byId.get(id);
        if (!p || seen.has(id)) fail('项目列表已变化，请重试', 'order_conflict', 409);
        seen.add(id);
        p.groupId = gid;
        ordered.push(p);
      };

      list.forEach((raw) => {
        if (!raw || typeof raw !== 'object') fail('排序参数不合法', 'bad_order', 400);
        if (raw.groupId) {
          const g = findGroup(raw.groupId);
          if (groupOrder.some((x) => x.id === g.id)) fail('分组重复出现', 'order_conflict', 409);
          groupOrder.push(g);
          order.push({ groupId: g.id });
          (Array.isArray(raw.ids) ? raw.ids : []).forEach((id) => take(id, g.id));
        } else if (raw.projectId) {
          take(raw.projectId, null);
          order.push({ projectId: raw.projectId });
        } else {
          fail('排序参数不合法', 'bad_order', 400);
        }
      });
      if (groupOrder.length !== db.projectGroups.length) fail('分组列表已变化，请重试', 'order_conflict', 409);
      if (ordered.length !== active.length) fail('项目列表已变化，请重试', 'order_conflict', 409);

      db.projectGroups = groupOrder;
      db.sidebarOrder = order;
      let i = 0;
      db.projects = db.projects.map((p) => (p.archived ? p : ordered[i++]));
      store.save();
      return { projects: ordered.map(projectView), groups: groupList(), sidebarOrder: order };
    },

    createGroup: ({ name, projectIds }) => {
      const db = store.get();
      if (db.projectGroups.length >= GROUP_CAP) fail('分组最多 ' + GROUP_CAP + ' 个', 'bad_group', 400);
      const group = { id: store.uid('pg'), name: normalizeGroupName(name), createdAt: nowIso() };
      // 建组时就能选好成员：与建组一次保存，不出现「组建好了但项目没进去」的半截状态。
      // 选中的项目从原分组移过来（单归属）；期间被归档 / 删除的项目静默跳过。
      const picked = new Set();
      (Array.isArray(projectIds) ? projectIds : []).forEach((id) => {
        const p = db.projects.find((x) => x.id === id && !x.archived);
        if (p) picked.add(p.id);
      });
      // 顶层序列：成员原来的条目位置合并成组条目；没有成员就追加在末尾
      const order = reconcileOrder().slice();
      db.projects.forEach((p) => {
        if (picked.has(p.id)) p.groupId = group.id;
      });
      db.projectGroups.push(group);
      const tokens = [];
      let placed = false;
      order.forEach((t) => {
        if (!(t.projectId && picked.has(t.projectId))) {
          tokens.push(t);
          return;
        }
        if (placed) return;
        placed = true;
        tokens.push({ groupId: group.id });
      });
      if (!placed) tokens.push({ groupId: group.id });
      db.sidebarOrder = tokens;
      store.save();
      return { group: groupView(group), moved: picked.size, sidebarOrder: tokens };
    },

    renameGroup: ({ id, name }) => {
      const g = findGroup(id);
      g.name = normalizeGroupName(name, g.id);
      store.save();
      return { group: groupView(g) };
    },

    /** 删除分组：组内项目回到「未分组」，项目本身与归档状态都不动 */
    deleteGroup: ({ id }) => {
      const g = findGroup(id);
      const db = store.get();
      const order = reconcileOrder().slice();
      const members = db.projects.filter((p) => !p.archived && p.groupId === g.id);
      db.projectGroups = db.projectGroups.filter((x) => x.id !== g.id);
      members.forEach((p) => {
        delete p.groupId;
      });
      // 组条目原地拆成成员的项目条目：删组后项目留在原来的位置，不会整体跳到底部
      const tokens = [];
      order.forEach((t) => {
        if (t.groupId === g.id) members.forEach((p) => tokens.push({ projectId: p.id }));
        else tokens.push(t);
      });
      db.sidebarOrder = tokens;
      store.save();
      return { ok: true, id: g.id, name: g.name, moved: members.length };
    },

    archiveProject: ({ id }) => {
      const p = findProject(id);
      const running = store.get().commands.filter((c) => c.projectId === p.id && runner.isActive(c));
      if (running.length) fail('该项目有 ' + running.length + ' 条命令正在运行，先停止再归档', 'project_running', 409);
      p.archived = true;
      p.updatedAt = nowIso();
      reconcileOrder();
      store.save();
      refreshSkills();
      notifyTaskAvailable();
      eventLog.append({
        type: 'project.archived',
        projectId: p.id,
        actor: actor.user(),
        data: { projectName: p.name, name: p.name }
      });
      return { project: projectView(p) };
    },

    /**
     * 彻底移除项目登记：删掉 db.json 里该项目及其需求、命令，并清理 data/runs 下这些命令的运行日志。
     * 不动项目代码目录（p.path 指向的文件夹原样保留）。
     * 只允许删已归档的项目：未归档的先归档，留一道缓冲，避免列表里误点就没了。
     */
    deleteProject: ({ id }) => {
      const p = findProject(id);
      if (!p.archived) fail('未归档的项目不能删除，请先归档', 'project_not_archived', 409);

      const db = store.get();
      const cmds = db.commands.filter((c) => c.projectId === p.id);
      const running = cmds.filter((c) => runner.isActive(c));
      if (running.length) fail('该项目有 ' + running.length + ' 条命令正在运行，先停止再删除', 'project_running', 409);

      const reqs = db.requirements.filter((r) => r.projectId === p.id);
      const logFiles = [];
      cmds.forEach((c) => {
        (c.runs || []).forEach((r) => {
          if (r.logFile) logFiles.push(String(r.logFile));
        });
      });

      db.projects = db.projects.filter((x) => x.id !== p.id);
      db.requirements = db.requirements.filter((r) => r.projectId !== p.id);
      db.commands = db.commands.filter((c) => c.projectId !== p.id);
      reconcileOrder();
      store.save();
      refreshSkills();
      notifyTaskAvailable();

      // 日志文件在 data/runs 下，是应用自己的数据而非项目代码：顺手清掉，免得留一堆孤儿文件。
      // 只取 basename，避免 db 里的相对路径被拼出目录外；删不掉（已被手动清理）时忽略，不影响删除结果。
      let removedRuns = 0;
      logFiles.forEach((rel) => {
        const name = path.basename(rel);
        if (!name || name === '.' || name === '..') return;
        try {
          fs.unlinkSync(path.join(store.RUNS_DIR, name));
          removedRuns += 1;
        } catch (e) {
          /* 文件不存在或占用：忽略 */
        }
        // 宿主进程留下的运行状态文件（<logId>.state.json）一并清掉
        try {
          fs.unlinkSync(path.join(store.RUNS_DIR, name.replace(/\.log$/, '.state.json')));
        } catch (e) {
          /* 文件不存在：忽略 */
        }
      });

      eventLog.append({
        type: 'project.deleted',
        projectId: p.id,
        actor: actor.user(),
        data: {
          projectName: p.name,
          name: p.name,
          path: p.path,
          removed: { requirements: reqs.length, commands: cmds.length, runs: removedRuns }
        }
      });

      return {
        ok: true,
        id: p.id,
        name: p.name,
        removed: { requirements: reqs.length, commands: cmds.length, runs: removedRuns }
      };
    }
  };
}

module.exports = { createProjects };
