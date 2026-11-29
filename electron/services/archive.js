'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');

/**
 * 需求归档：已完成的需求从 db.json 搬出来，一条一个 JSON 文件，
 * 放在数据目录的 archive/<项目id>/ 下（与 db.json、backups/、runs/ 同级）。
 *
 * 两层命名各管一件事：
 * - 目录按**项目 id**（p_xxx）分：纯 ASCII、全局唯一、项目改名也不会分裂成两个目录。
 *   代价是目录名读不出项目名，所以每个文件里都冗余存了 projects 的名字与路径。
 * - 文件名按任务编号，补一段任务 id：`<编号>-<任务id>.json`。编号只在项目内唯一，
 *   加 id 是为了即使同名项目、或同一编号被复用过，也不会互相顶掉。
 *
 * ── 懒加载 ────────────────────────────────────────────────────
 * 归档目录不参与启动，也不常驻内存：只有打开「已归档」弹窗时才读，关闭即释放。
 * 每个项目目录里有一份派生索引 index.json（分组元数据 + 每条的行摘要 + maxSeq），
 * 它把「列表要什么」和「正文字段」切开：
 *   - 启动 / 新建需求分编号：只读 index.json 的 maxSeq，最多几 KB；
 *   - 打开弹窗：只读这一个项目的 index.json（约 150 B/条），不打开任何需求文件；
 *   - 展开某组：同一份索引里过滤，零 IO；
 *   - 点开正文：才读那一条文件，并进 LRU（上限 8 条 / 1 MB）；
 *   - 关闭弹窗：索引缓存与 LRU 一起清空。
 * index.json 是**派生数据**，可随时由目录里的单条文件重建（见 buildIndex），
 * 丢了、坏了、落后了都不丢需求 —— 这是敢做「按需释放」的前提。
 */

const FOLDER = 'archive';
/** v1 把归档平铺在 需求/ 下，启动时迁到新结构（见 migrateLegacy） */
const LEGACY_FOLDER = '需求';
const INDEX_FILE = 'index.json';
const INDEX_VERSION = 1;

/** 索引缓存：同一时刻只留一个项目，弹窗关掉就没了 */
const CACHE_MS = 5000;
/** 正文 LRU：条数与总字节双上限，避免一条超长需求把缓存撑爆 */
const BODY_MAX = 8;
const BODY_BYTES = 1024 * 1024;
const PAGE_MAX = 200;

let cache = null;
const bodies = new Map();

function root() {
  if (!store.DATA_DIR) throw new Error('store 尚未 configure()');
  return path.join(store.DATA_DIR, FOLDER);
}

function legacyRoot() {
  if (!store.DATA_DIR) throw new Error('store 尚未 configure()');
  return path.join(store.DATA_DIR, LEGACY_FOLDER);
}

/**
 * 项目在归档里的目录名：就是项目 id。
 * 不用目录名/项目名，是因为它们要么可能带中文，要么改名后会让同一个项目的归档
 * 散落在两个目录里；id 没有这两个问题，也省掉「重名时加后缀」的分支。
 */
function projectKey(project) {
  const id = String((project && project.id) || '');
  return id || 'unknown';
}

function dirOf(pid) {
  return path.join(root(), String(pid || 'unknown'));
}

function indexPath(pid) {
  return path.join(dirOf(pid), INDEX_FILE);
}

function readJson(abs) {
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (_) {
    return null;
  }
}

function fileName(r) {
  const seq = Number(r && r.seq);
  return (Number.isFinite(seq) ? seq : 0) + '-' + String(r.id) + '.json';
}

/** 单条文件 → 索引行。只留列表要用的字段，正文永远不进索引 */
function toItem(name, data) {
  const r = data.requirement;
  return {
    f: name,
    id: r.id,
    seq: Number(r.seq) || 0,
    title: r.title || '',
    gid: (data.group && data.group.id) || null,
    at: data.archivedAt || null,
    cm: Array.isArray(r.commits) ? r.commits.length : 0
  };
}

function emptyIndex() {
  return { version: INDEX_VERSION, maxSeq: 0, groups: [], items: [] };
}

/**
 * 扫一个项目目录重建索引。只读这一个项目，不跨项目；
 * 分组元数据从每条文件里冗余的 group 快照反推，所以索引丢了也能完整还原。
 */
function buildIndex(pid) {
  const index = emptyIndex();
  const d = dirOf(pid);
  if (!fs.existsSync(d)) return index;

  const groups = new Map();
  for (const name of fs.readdirSync(d)) {
    if (!name.endsWith('.json') || name === INDEX_FILE) continue;
    const data = readJson(path.join(d, name));
    if (!data || typeof data.requirement !== 'object') {
      process.stderr.write('[archive] 跳过无法解析的归档文件：' + name + '\n');
      continue;
    }
    const item = toItem(name, data);
    index.items.push(item);
    index.maxSeq = Math.max(index.maxSeq, item.seq);

    const g = data.group;
    if (g && g.id) {
      const at = data.archivedAt || '';
      const cur = groups.get(g.id);
      if (!cur) {
        groups.set(g.id, {
          id: g.id,
          name: g.name || '',
          note: g.note || '',
          createdAt: at,
          updatedAt: at
        });
      } else {
        if (!cur.name && g.name) cur.name = g.name;
        if (!cur.note && g.note) cur.note = g.note;
        if (at && (!cur.createdAt || at < cur.createdAt)) cur.createdAt = at;
        if (at && (!cur.updatedAt || at > cur.updatedAt)) cur.updatedAt = at;
      }
    }
  }
  index.items.sort((a, b) => a.seq - b.seq);
  index.groups = [...groups.values()];
  return index;
}

/** 索引是否还跟目录对得上：文件数 + 文件名集合，不读任何文件内容 */
function matchesDir(pid, index) {
  const d = dirOf(pid);
  if (!fs.existsSync(d)) return index.items.length === 0;
  const files = new Set(fs.readdirSync(d).filter((n) => n.endsWith('.json') && n !== INDEX_FILE));
  if (files.size !== index.items.length) return false;
  return index.items.every((it) => files.has(it.f));
}

function writeIndex(pid, index) {
  const d = dirOf(pid);
  fs.mkdirSync(d, { recursive: true });
  const abs = indexPath(pid);
  const tmp = abs + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(index), 'utf8');
  fs.renameSync(tmp, abs);
}

/** 取某项目的索引：命中缓存 → 读 index.json 并校验 → 对不上就重建（重建后落盘） */
function ensureIndex(pid) {
  const now = Date.now();
  if (cache && cache.pid === pid && now - cache.at < CACHE_MS) return cache.index;

  const d = dirOf(pid);
  if (!fs.existsSync(d)) {
    const empty = emptyIndex();
    cache = { pid, index: empty, at: now };
    return empty;
  }

  let index = readJson(indexPath(pid));
  if (
    !index ||
    index.version !== INDEX_VERSION ||
    !Array.isArray(index.groups) ||
    !Array.isArray(index.items) ||
    !matchesDir(pid, index)
  ) {
    index = buildIndex(pid);
    try {
      writeIndex(pid, index);
    } catch (e) {
      // 索引写不进去不影响本次读取，下次再建
      process.stderr.write('[archive] 写索引失败（' + pid + '）：' + e.message + '\n');
    }
  }
  cache = { pid, index, at: now };
  return index;
}

/** 让下一次读取重建索引（手动改过目录 / 批量写失败后的兜底） */
function invalidate() {
  cache = null;
}

/**
 * 写一批归档文件，再一次性更新索引。
 * 先写文件后改库（调用方负责），一组文件共用一次索引写，避免 20 条归档写 20 次索引。
 * 每条文件都带一份 group 快照：索引重建时靠它还原分组名与发版说明。
 */
function write(reqs, project, group) {
  const pid = projectKey(project);
  const d = dirOf(pid);
  fs.mkdirSync(d, { recursive: true });

  const index = ensureIndex(pid);
  const archivedAt = new Date().toISOString();
  const written = [];

  for (const r of reqs) {
    const name = fileName(r);
    const payload = {
      version: 2,
      archivedAt,
      group: group ? { id: group.id, name: group.name || '', note: group.note || '' } : null,
      project: {
        id: (project && project.id) || r.projectId,
        name: (project && project.name) || '',
        path: (project && project.path) || '',
        dir: pid
      },
      requirement: r
    };
    const abs = path.join(d, name);
    const tmp = abs + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmp, abs);
    } catch (e) {
      for (const w of written) {
        try { fs.unlinkSync(w.abs); } catch (_) {}
      }
      invalidate();
      throw e;
    }
    written.push({ abs, name, item: toItem(name, payload) });
  }

  for (const w of written) {
    index.items = index.items.filter((it) => it.id !== w.item.id);
    index.items.push(w.item);
    index.maxSeq = Math.max(index.maxSeq, w.item.seq);
  }
  index.items.sort((a, b) => a.seq - b.seq);

  if (group) {
    const g = index.groups.find((x) => x.id === group.id);
    if (!g) {
      index.groups.push({
        id: group.id,
        name: group.name || '',
        note: group.note || '',
        createdAt: archivedAt,
        updatedAt: archivedAt
      });
    } else {
      if (group.name && g.name !== group.name) g.name = group.name;
      if (!g.note && group.note) g.note = group.note;
      g.updatedAt = archivedAt;
    }
  }

  writeIndex(pid, index);
  cache = { pid, index, at: Date.now() };
  return written.map((w) => path.posix.join(pid, w.name));
}

/** 删掉若干归档文件与索引行；组里没人了就顺手把组去掉，避免留下空分组 */
function remove(entries) {
  const byPid = new Map();
  for (const e of entries) {
    const list = byPid.get(e.pid) || [];
    list.push(e);
    byPid.set(e.pid, list);
  }
  for (const [pid, list] of byPid) {
    const index = ensureIndex(pid);
    const ids = new Set(list.map((e) => e.id));
    const keep = [];
    for (const item of index.items) {
      if (!ids.has(item.id)) {
        keep.push(item);
        continue;
      }
      try {
        fs.unlinkSync(path.join(dirOf(pid), item.f));
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      bodies.delete(item.id);
    }
    index.items = keep;
    const used = new Set(keep.map((it) => it.gid).filter(Boolean));
    index.groups = index.groups.filter((g) => used.has(g.id));
    writeIndex(pid, index);
    cache = { pid, index, at: Date.now() };
  }
}

/** 某项目已归档需求的最大编号：读索引即可，不再扫全库 */
function maxSeq(pid) {
  return ensureIndex(pid).maxSeq || 0;
}

/**
 * 概览：分组 + 条数 + 归档时间区间 + 提交数。
 * 这些字段全在索引里，所以组视图不需要打开任何需求文件。
 */
function overview(pid) {
  const index = ensureIndex(pid);
  const stat = new Map();
  let ungrouped = 0;
  for (const it of index.items) {
    if (!it.gid) {
      ungrouped += 1;
      continue;
    }
    const s = stat.get(it.gid) || { count: 0, commits: 0, firstAt: null, lastAt: null };
    s.count += 1;
    s.commits += it.cm || 0;
    if (it.at) {
      if (!s.firstAt || it.at < s.firstAt) s.firstAt = it.at;
      if (!s.lastAt || it.at > s.lastAt) s.lastAt = it.at;
    }
    stat.set(it.gid, s);
  }
  const groups = index.groups
    .filter((g) => stat.has(g.id))
    .map((g) => {
      const s = stat.get(g.id);
      return {
        id: g.id,
        name: g.name || '',
        note: g.note || '',
        count: s.count,
        commits: s.commits,
        firstAt: s.firstAt,
        lastAt: s.lastAt
      };
    })
    .sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')));
  return { groups, ungrouped, total: index.items.length, maxSeq: index.maxSeq || 0 };
}

/** 某组（或未分组）的行摘要：按编号升序 —— 回顾一批需求等于顺着开发顺序读 */
function items(pid, gid, opts) {
  const o = opts || {};
  const offset = Math.max(0, Number(o.offset) || 0);
  const limit = Math.min(PAGE_MAX, Math.max(1, Number(o.limit) || 100));
  const index = ensureIndex(pid);
  const all = index.items.filter((it) => (gid ? it.gid === gid : !it.gid));
  return {
    total: all.length,
    offset,
    items: all.slice(offset, offset + limit).map((it) => ({
      id: it.id,
      seq: it.seq,
      title: it.title,
      archivedAt: it.at,
      commits: it.cm
    }))
  };
}

/** 按需求 id 找索引行（恢复、看正文都先走这里，避免扫目录） */
function findItem(pid, rid) {
  const id = String(rid || '');
  if (!id) return null;
  return ensureIndex(pid).items.find((it) => it.id === id) || null;
}

function putBody(rid, data, size) {
  bodies.delete(rid);
  bodies.set(rid, { data, size });
  let bytes = 0;
  for (const v of bodies.values()) bytes += v.size;
  for (const [key, v] of bodies) {
    if (bodies.size <= BODY_MAX && bytes <= BODY_BYTES) break;
    bodies.delete(key);
    bytes -= v.size;
  }
}

/** 读一条归档全文：按需打开单个文件，命中 LRU 就不再落盘 */
function readBody(pid, rid) {
  const hit = bodies.get(rid);
  if (hit) {
    bodies.delete(rid);
    bodies.set(rid, hit);
    return hit.data;
  }
  const item = findItem(pid, rid);
  if (!item) return null;
  const abs = path.join(dirOf(pid), item.f);
  const data = readJson(abs);
  if (!data || typeof data.requirement !== 'object') return null;
  let size = 0;
  try { size = fs.statSync(abs).size; } catch (_) {}
  putBody(rid, data, size);
  return data;
}

/**
 * 解析归档目标分组：给 id 就用现有组，给名字就复用同名组或新建，都不给就是未分组。
 * 同项目内分组名唯一，避免同一批归档分裂成两个组。
 */
function resolveGroup(pid, input) {
  const o = input || {};
  const index = ensureIndex(pid);
  const groupId = String(o.groupId || '').trim();
  if (groupId) return index.groups.find((g) => g.id === groupId) || null;

  const name = String(o.groupName || '').trim().slice(0, 40);
  if (!name) return null;
  const same = index.groups.find((g) => g.name === name);
  if (same) return same;
  return { id: store.uid('g'), name, note: String(o.note || '').trim().slice(0, 200) };
}

/** 关闭弹窗时调用：索引缓存与正文 LRU 一起释放，主进程回到零常驻 */
function release() {
  cache = null;
  bodies.clear();
}

/**
 * 把 v1 的扁平结构 需求/<编号>-<id>.json 迁到 archive/<项目>/，启动时跑一次。
 * 幂等：旧目录不存在就直接返回；单个文件迁移失败留在原地，下轮再试 ——
 * 迁移期间不漏号也不丢文件（索引对不上目录时会自动重建）。
 */
function migrateLegacy() {
  const legacy = legacyRoot();
  if (!fs.existsSync(legacy)) return { moved: 0, remain: 0 };

  const projects = store.get().projects || [];
  let moved = 0;
  let remain = 0;
  for (const name of fs.readdirSync(legacy)) {
    if (!name.endsWith('.json')) continue;
    const abs = path.join(legacy, name);
    const data = readJson(abs);
    if (!data || !data.requirement) {
      remain += 1;
      continue;
    }
    const pid = (data.project && data.project.id) || data.requirement.projectId;
    // 目录名就是项目 id，所以项目即使已被移除，文件照样能按原 id 归位
    const d = dirOf(pid);
    try {
      fs.mkdirSync(d, { recursive: true });
      fs.renameSync(abs, path.join(d, name));
      moved += 1;
    } catch (e) {
      remain += 1;
      process.stderr.write('[archive] 迁移失败（' + name + '）：' + e.message + '\n');
    }
  }
  if (moved) invalidate();
  if (!remain) {
    try {
      fs.rmdirSync(legacy);
    } catch (_) {
      /* 目录里可能还有别的文件：留着不碍事 */
    }
  }
  return { moved, remain };
}

module.exports = {
  FOLDER,
  LEGACY_FOLDER,
  root,
  projectKey,
  write,
  remove,
  maxSeq,
  overview,
  items,
  findItem,
  readBody,
  resolveGroup,
  release,
  invalidate,
  migrateLegacy
};
