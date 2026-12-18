/**
 * 侧栏顶层顺序与排列载荷。
 *
 * 顶层是一个混合序列：未分组的项目各自占一个条目，分组也各占一个条目（成员收在组内），
 * 因此分组可以排在两个未分组项目之间，和项目完全同级。
 * 顺序本身由 sidebarOrder 表示（[{ groupId } | { projectId }]），成员关系仍看 project.groupId，
 * 组内顺序看 projects 数组的相对顺序。
 */

/** 把「项目 + 分组 + 顶层顺序」还原成带内容的条目序列 */
export function entriesOf(projects, groups, order) {
  const all = Array.isArray(projects) ? projects : [];
  const groupList = Array.isArray(groups) ? groups : [];
  const groupById = new Map(groupList.map((g) => [g.id, g]));
  const byId = new Map(all.map((p) => [p.id, p]));
  const seen = new Set();
  const out = [];

  (Array.isArray(order) ? order : []).forEach((t) => {
    if (!t || typeof t !== 'object') return;
    if (t.groupId) {
      const g = groupById.get(t.groupId);
      if (!g || seen.has(g.id)) return;
      seen.add(g.id);
      out.push({ kind: 'group', id: g.id, name: g.name, items: groupItems(all, g.id) });
    } else if (t.projectId) {
      const p = byId.get(t.projectId);
      if (!p || p.groupId || seen.has(p.id)) return;
      seen.add(p.id);
      out.push({ kind: 'project', project: p });
    }
  });

  // 兜底：顺序里没出现的分组 / 未分组项目补在末尾（老库、并发新建或恢复快照）
  groupList.forEach((g) => {
    if (seen.has(g.id)) return;
    seen.add(g.id);
    out.push({ kind: 'group', id: g.id, name: g.name, items: groupItems(all, g.id) });
  });
  all.forEach((p) => {
    if (p.groupId || seen.has(p.id)) return;
    seen.add(p.id);
    out.push({ kind: 'project', project: p });
  });
  return out;
}

function groupItems(projects, gid) {
  return projects.filter((p) => (p.groupId || null) === gid);
}

/** 条目序列 → 落库载荷（服务端按 entries 校验并写入顺序与归属） */
export function toPayload(entries) {
  return entries.map((e) =>
    e.kind === 'group' ? { groupId: e.id, ids: e.items.map((p) => p.id) } : { projectId: e.project.id }
  );
}

/** 当前排列的载荷 */

/**
 * 项目移动：
 * - groupId 有值：放进该分组第 index 个位置（组内顺序）；
 * - groupId 为 null：作为未分组项目插到顶层第 index 个条目之前。
 * 同组内向后移动时 index 要扣掉自己；从顶层挪走后插入位置同样要前移一位。
 * 目标不存在时返回 null。
 */
export function moveProjectPayload(projects, groups, order, projectId, groupId, index) {
  const list = entriesOf(projects, groups, order).map((e) =>
    e.kind === 'group'
      ? { kind: 'group', id: e.id, name: e.name, items: e.items.slice() }
      : { kind: 'project', project: e.project }
  );
  const project = (Array.isArray(projects) ? projects : []).find((p) => p.id === projectId);
  if (!project) return null;

  let fromEntry = null;
  let fromIndex = -1;
  let fromPos = -1;
  for (let i = 0; i < list.length; i += 1) {
    const e = list[i];
    if (e.kind === 'group') {
      const at = e.items.findIndex((p) => p.id === projectId);
      if (at >= 0) {
        fromEntry = e;
        fromIndex = at;
        break;
      }
    } else if (e.project.id === projectId) {
      fromEntry = e;
      fromPos = i;
      break;
    }
  }
  if (!fromEntry) return null;

  if (fromEntry.kind === 'group') fromEntry.items.splice(fromIndex, 1);
  else list.splice(fromPos, 1);

  if (groupId) {
    const target = list.find((e) => e.kind === 'group' && e.id === groupId);
    if (!target) return null;
    const at = fromEntry === target && fromIndex >= 0 && fromIndex < index ? index - 1 : index;
    target.items.splice(Math.max(0, Math.min(at, target.items.length)), 0, project);
  } else {
    let at = index;
    // 从顶层挪走后面再插：原位置在落点之前时要前移一位
    if (fromEntry.kind === 'project' && fromPos < index) at -= 1;
    list.splice(Math.max(0, Math.min(at, list.length)), 0, { kind: 'project', project });
  }
  return toPayload(list);
}

/** 同一份排列的两个载荷是否等价：拖回原位时不发请求 */
export function sameArrangement(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((e, i) => {
    const o = b[i];
    if (!o || !!e.groupId !== !!o.groupId) return false;
    if (e.groupId) {
      return (
        e.groupId === o.groupId &&
        e.ids.length === o.ids.length &&
        e.ids.every((id, j) => id === o.ids[j])
      );
    }
    return e.projectId === o.projectId;
  });
}
