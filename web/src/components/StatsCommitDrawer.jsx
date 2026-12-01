import { useState } from 'react';
import { IC } from '../icons.jsx';
import { dayLabel, timeHm } from '../lib/stats-view.js';
import { useActivityCommits } from '../hooks/useActivityCommits.js';
import MarkdownBody from './MarkdownBody.jsx';

/** 按本地自然日分组：日期倒序，同一天内按提交时间倒序 */
function groupByDay(commits) {
  const map = new Map();
  for (const c of commits) {
    const d = c.date || '';
    if (!map.has(d)) map.set(d, []);
    map.get(d).push(c);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, list]) => ({
      date,
      commits: list.sort((x, y) => (y.committedAt || '').localeCompare(x.committedAt || ''))
    }));
}

/**
 * 统计页「提交明细」抽屉：按天分组列出所选时段全部提交，展开查看 Markdown 渲染的提交说明。
 * 只做提交回顾，不展示文件改动。
 */
export default function StatsCommitDrawer({ open, since, until, projectIds, scopeLabel, rangeLabel, onClose }) {
  const { data, loading, error, reload } = useActivityCommits({ open, since, until, projectIds });
  const [expanded, setExpanded] = useState(() => new Set());

  const commits = (data && data.commits) || [];
  const groups = groupByDay(commits);

  function toggle(sha) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(sha)) next.delete(sha);
      else next.add(sha);
      return next;
    });
  }

  let body;
  if (error) {
    body = (
      <div className="scd-state">
        <span>{error}</span>
        <button className="btn sm" onClick={reload}>
          重试
        </button>
      </div>
    );
  } else if (loading && !data) {
    body = (
      <div className="scd-state">
        <span className="spinner" />
        正在读取提交…
      </div>
    );
  } else if (!groups.length) {
    body = <div className="scd-state">这段时段没有提交</div>;
  } else {
    body = (
      <>
        {groups.map((g) => {
          const h = dayLabel(g.date);
          return (
            <section className="scd-day" key={g.date}>
              <div className="scd-dayhd">
                <span className="scd-date">{h.month}</span>
                <span className={'scd-week' + (h.today ? ' today' : '')}>
                  {h.week}
                  {h.today ? ' · 今天' : ''}
                </span>
                <span className="scd-count">{g.commits.length} 次提交</span>
              </div>
              <div className="scd-list">
                {g.commits.map((c) => {
                  const isOpen = expanded.has(c.sha);
                  return (
                    <div className={'scd-cmt' + (isOpen ? ' open' : '')} key={c.sha}>
                      <button
                        className="scd-row"
                        aria-expanded={isOpen}
                        onClick={() => toggle(c.sha)}
                        title={c.subject}
                      >
                        <span className="scd-sha">{c.shortSha}</span>
                        <span className="scd-subj">{c.subject}</span>
                        {c.projectName ? (
                          <span className="scd-proj" title={c.projectName}>
                            {c.projectName}
                          </span>
                        ) : null}
                        <span className="scd-time">{timeHm(c.committedAt)}</span>
                        <span className="scd-chev">{IC.chev}</span>
                      </button>
                      {isOpen ? (
                        <div className="scd-detail">
                          <div className="scd-meta">{c.author || '未知作者'}</div>
                          {c.body && c.body.trim() ? (
                            <MarkdownBody>{c.body}</MarkdownBody>
                          ) : (
                            <div className="scd-empty">无更多说明</div>
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
        {data && data.truncated ? (
          <div className="scd-more">已显示最近 {commits.length} 条，更早的提交未列出</div>
        ) : null}
      </>
    );
  }

  return (
    <div className="scd">
      <div className="scd-hd">
        <div className="scd-hd-main">
          <div className="scd-title">
            <span className="ico">{IC.commit}</span>
            提交明细
          </div>
          <div className="scd-sub">
            {scopeLabel} · {rangeLabel} · 共 <b>{data ? commits.length : '—'}</b> 次提交
          </div>
        </div>
        <button className="btn sm icon rp-x" onClick={onClose} title="关闭">
          {IC.x}
        </button>
      </div>
      <div className="scd-scroll">{body}</div>
    </div>
  );
}
