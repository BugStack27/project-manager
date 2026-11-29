import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { fmtDateTime } from '../format.js';
import { IC } from '../icons.jsx';
import { Modal } from '../ui.jsx';
import MarkdownBody from './MarkdownBody.jsx';

/**
 * 已归档需求：左边分组、右边这一组的归档行，主从两栏。
 *
 * 为什么不是手风琴：分组名 + 条数 + 日期区间 + 备注挤在一行里，窗口一窄就互相压，
 * 组一多还要不停展开 / 收起。分栏之后左边只管「有哪些分组」，右边只管「这一组里有什么」，
 * 两边都不抢宽度；行内标题也只吃自己那一行，不再和日期、按钮挤在一起。
 *
 * 数据仍然是按需取，一次只碰一个项目的索引：
 * - 打开：archiveOverview 读该项目 index.json（分组 + 条数 + 时间区间 + 提交数），不打开任何需求文件；
 * - 选中某组：archiveItems 从同一份索引里过滤，零 IO；
 * - 点标题：archiveBody 才读那一条文件，正文就地展开，不用恢复回列表；
 * - 关闭：releaseArchiveCache 把主进程的索引缓存与正文 LRU 一起丢掉。
 */

function fmtDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.getMonth() + 1 + '-' + d.getDate();
}

/** 一条归档需求的展开正文：只有点开时才去主进程取 */
function ArchiveBody({ state }) {
  if (!state || !state.requirement) {
    return state && state.error ? (
      <span className="arw-err">{state.error}</span>
    ) : (
      <span className="arw-loading">读取正文…</span>
    );
  }
  return <MarkdownBody>{state.requirement.body || '（这条需求没有正文）'}</MarkdownBody>;
}

export default function ArchiveModal({ projectId, projectName, onClose, onRestored, notify }) {
  const [ov, setOv] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  /** 选中的分组：分组 id；未分组用 ''；还没选是 null */
  const [sel, setSel] = useState(null);
  const [rows, setRows] = useState({});
  const [bodies, setBodies] = useState({});
  const [shown, setShown] = useState(() => new Set());
  const [busyId, setBusyId] = useState(null);

  async function loadItems(gid) {
    if (!projectId) return;
    try {
      const res = await api.archiveItems(projectId, gid || null, 0, 100);
      setRows((cur) => ({ ...cur, [gid || '']: res }));
    } catch (e) {
      notify(e.message, 'warn');
    }
  }

  /**
   * 读概览并选中一组。prefer 是「恢复后想留在原地」的分组：
   * 只要它还在就继续选它，否则退回最近整理的那一组（默认入口）。
   */
  const load = useCallback(
    async (prefer) => {
      if (!projectId) {
        setError('没有选中的项目，无法读取归档');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api.archiveOverview(projectId);
        setOv(res);
        setRows({});
        const exists = prefer !== undefined && prefer !== null;
        const keep =
          exists && (res.groups.some((g) => g.id === prefer) || (prefer === '' && res.ungrouped > 0));
        const next = keep
          ? prefer
          : res.groups.length
            ? res.groups[0].id
            : res.ungrouped > 0
              ? ''
              : null;
        setSel(next);
        if (next !== null) {
          const list = await api.archiveItems(projectId, next || null, 0, 100);
          setRows({ [next]: list });
        }
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    load();
  }, [load]);

  // 弹窗卸载（关闭）时释放主进程缓存：索引与正文 LRU 都不留
  useEffect(
    () => () => {
      api.releaseArchiveCache().catch(() => {});
    },
    []
  );

  function pick(gid) {
    setSel(gid);
    if (!rows[gid || '']) loadItems(gid);
  }

  async function toggleBody(row) {
    const rid = row.id;
    const willOpen = !shown.has(rid);
    setShown((cur) => {
      const next = new Set(cur);
      if (next.has(rid)) next.delete(rid);
      else next.add(rid);
      return next;
    });
    if (!willOpen || bodies[rid]) return;
    setBodies((cur) => ({ ...cur, [rid]: { loading: true } }));
    try {
      const res = await api.archiveBody(projectId, rid);
      setBodies((cur) => ({ ...cur, [rid]: { requirement: res.requirement } }));
    } catch (e) {
      setBodies((cur) => ({ ...cur, [rid]: { error: e.message } }));
    }
  }

  async function restore(row) {
    if (busyId) return;
    setBusyId(row.id);
    try {
      await api.restoreRequirement(row.id, projectId);
      notify('#' + row.seq + ' 已恢复到「已完成」');
      onRestored();
      await load(sel);
    } catch (e) {
      // 恢复失败时保留这一行：用户能看清是哪条没成功，必要时刷新再试
      notify(e.message, 'warn');
    } finally {
      setBusyId(null);
    }
  }

  const total = ov ? ov.total : 0;
  const groups = ov ? ov.groups : [];
  const ungrouped = ov ? ov.ungrouped : 0;
  const current = groups.find((g) => g.id === sel) || null;
  const showRail = groups.length + (ungrouped ? 1 : 0) > 1;

  function renderRows(gid) {
    const data = rows[gid];
    if (!data) return <div className="arw-loading">读取中…</div>;
    if (!data.items.length) return <div className="arw-empty">这个分组里没有需求了</div>;
    return (
      <>
        {data.items.map((row) => (
          <div className={'arw-row' + (shown.has(row.id) ? ' open' : '')} key={row.id}>
            <div className="arw-line">
              <span className="arw-seq mono">#{row.seq}</span>
              <button className="arw-name" title={row.title} onClick={() => toggleBody(row)}>
                {row.title}
              </button>
              <span className="arw-at" title={'归档于 ' + fmtDateTime(row.archivedAt)}>
                {fmtDay(row.archivedAt)}
              </span>
              <button
                className="btn sm ghost"
                disabled={!!busyId}
                title="恢复到原项目的已完成列表"
                onClick={() => restore(row)}
              >
                {busyId === row.id ? '恢复中…' : '恢复'}
              </button>
            </div>
            <div className="arw-sub">{row.commits ? row.commits + ' 个提交' : '无关联提交'}</div>
            {shown.has(row.id) ? (
              <div className="arw-full">
                <ArchiveBody state={bodies[row.id]} />
              </div>
            ) : null}
          </div>
        ))}
        {data.total > data.items.length ? (
          <div className="arw-loading">
            还有 {data.total - data.items.length} 条未显示（归档过大，已分页）
          </div>
        ) : null}
      </>
    );
  }

  return (
    <Modal wide className="arw-modal" onClose={busyId ? () => {} : onClose}>
      <div className="arw-hd">
        <h2>已归档需求</h2>
        <span className="arw-count">
          共 {total} 条 · {groups.length} 个分组
        </span>
      </div>
      <p className="archreq-hint">
        {(projectName ? '「' + projectName + '」的归档' : '归档') + '按分组整理；点标题看正文，可单条恢复到「已完成」。'}
      </p>

      {loading ? (
        <div className="backup-state">正在读取归档索引…</div>
      ) : error ? (
        <div className="backup-state">
          <span>{error}</span>
          <button className="btn sm" onClick={() => load()}>
            重试
          </button>
        </div>
      ) : total === 0 ? (
        <div className="backup-state">
          还没有归档的需求。在已完成列表里点「归档」才会把需求搬到这里。
        </div>
      ) : (
        <div className={'arw-split' + (showRail ? '' : ' one')}>
          {showRail ? (
            <aside className="arw-rail" aria-label="归档分组">
              {groups.map((g) => (
                <button
                  className={'arw-item' + (sel === g.id ? ' on' : '')}
                  key={g.id}
                  onClick={() => pick(g.id)}
                >
                  <span className="arw-item-main">
                    <span className="arw-item-name mono">{g.name || '未命名分组'}</span>
                    <span className="arw-item-n">{g.count}</span>
                  </span>
                  <span className="arw-item-at">{fmtDay(g.lastAt)} 归档</span>
                </button>
              ))}
              {ungrouped ? (
                <button
                  className={'arw-item' + (sel === '' ? ' on' : '')}
                  onClick={() => pick('')}
                >
                  <span className="arw-item-main">
                    <span className="arw-item-name plain">未分组</span>
                    <span className="arw-item-n">{ungrouped}</span>
                  </span>
                  <span className="arw-item-at">早期归档</span>
                </button>
              ) : null}
            </aside>
          ) : null}

          <section className="arw-pane">
            {sel === null ? (
              <div className="arw-empty">左侧选一个分组</div>
            ) : (
              <>
                <header className="arw-phd">
                  <span className={'arw-ver' + (current ? ' mono' : ' plain')}>
                    {current ? current.name || '未命名分组' : '未分组'}
                  </span>
                  <span className="arw-hmeta">
                    {current ? current.count : ungrouped} 条
                    {current && current.lastAt
                      ? ' · ' + fmtDay(current.firstAt || current.lastAt) + ' 至 ' + fmtDay(current.lastAt)
                      : ''}
                    {current && current.commits ? ' · ' + current.commits + ' 个提交' : ''}
                  </span>
                  {current && current.note ? <p className="arw-note">{current.note}</p> : null}
                </header>
                <div className="arw-rows">{renderRows(sel)}</div>
              </>
            )}
          </section>
        </div>
      )}

      <div className="mfoot split">
        <div className="left">
          <button className="btn" onClick={() => load()} disabled={loading || !!busyId}>
            {IC.refresh}刷新
          </button>
        </div>
        <button className="btn" onClick={onClose} disabled={!!busyId}>
          关闭
        </button>
      </div>
    </Modal>
  );
}
