import { useEffect, useRef, useState } from 'react';
import { IC } from '../icons.jsx';

/** 统计页项目范围方案：存 localStorage（与主题 / 布局同一套客户端偏好机制） */
const STORE_KEY = 'pm.stats.scopes';

function loadSchemes() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((s) => s && s.id && typeof s.name === 'string' && Array.isArray(s.projectIds));
  } catch (_) {
    return [];
  }
}

function persistSchemes(list) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  } catch (_) {
    /* 存不下就只在本次会话有效 */
  }
}

const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/**
 * 统计页「项目范围」多选弹层。
 * value：null = 全部项目，数组 = 选中集合（可为空=未选择）。
 * 方案支持：保存当前勾选、一键应用、重命名、用当前勾选覆盖、删除。
 */
export default function ProjectScope({ projects, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [schemes, setSchemes] = useState(loadSchemes);
  const [q, setQ] = useState('');
  const [naming, setNaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [confirmDel, setConfirmDel] = useState(null);
  const rootRef = useRef(null);

  const allIds = projects.map((p) => p.id);
  const selected = value == null ? allIds : value.filter((id) => allIds.includes(id));
  const selSet = new Set(selected);
  const allChecked = allIds.length > 0 && selected.length === allIds.length;

  const summary = allChecked
    ? '全部项目'
    : selected.length === 0
      ? '未选择'
      : selected.length === 1
        ? (projects.find((p) => p.id === selected[0]) || {}).name || '1 个项目'
        : selected.length + ' 个项目';

  const needle = q.trim().toLowerCase();
  const list = needle ? projects.filter((p) => p.name.toLowerCase().includes(needle)) : projects;

  useEffect(() => {
    persistSchemes(schemes);
  }, [schemes]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function toggleProject(id) {
    onChange(selSet.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  }

  function toggleAll() {
    onChange(allChecked ? [] : allIds.slice());
  }

  function saveScheme() {
    const name = draft.trim();
    if (!name) return;
    setSchemes((prev) => [{ id: newId(), name, projectIds: selected.slice() }, ...prev]);
    setNaming(false);
    setDraft('');
  }

  function applyScheme(s) {
    setConfirmDel(null);
    onChange(s.projectIds.filter((id) => allIds.includes(id)));
  }

  function startEdit(s) {
    setEditingId(s.id);
    setEditName(s.name);
    setConfirmDel(null);
  }

  function commitName(s) {
    const name = editName.trim();
    if (name) setSchemes((prev) => prev.map((x) => (x.id === s.id ? { ...x, name } : x)));
    setEditingId(null);
  }

  function updateMembers(s) {
    setSchemes((prev) => prev.map((x) => (x.id === s.id ? { ...x, projectIds: selected.slice() } : x)));
    setEditingId(null);
  }

  function removeScheme(s) {
    if (confirmDel !== s.id) {
      setConfirmDel(s.id);
      return;
    }
    setSchemes((prev) => prev.filter((x) => x.id !== s.id));
    setConfirmDel(null);
  }

  return (
    <div className="stat-scope" ref={rootRef}>
      <button
        type="button"
        className="scope-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="项目范围"
      >
        <span className="scope-trigger-label">项目范围</span>
        <span className="scope-trigger-val">{summary}</span>
        <span className="scope-trigger-chev">{IC.chevDown}</span>
      </button>

      {open ? (
        <div className="scope-pop" role="dialog" aria-label="项目范围">
          <div className="scope-pop-head">
            <span className="scope-pop-title">选择项目</span>
            <button type="button" className="scope-link" onClick={toggleAll}>
              {allChecked ? '清空' : '全选'}
            </button>
          </div>

          <div className="scope-search">
            {IC.search}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索项目" spellCheck={false} />
          </div>

          <div className="scope-list">
            {list.map((p) => (
              <label className="scope-row" key={p.id}>
                <input type="checkbox" checked={selSet.has(p.id)} onChange={() => toggleProject(p.id)} />
                <span className="scope-row-name">{p.name}</span>
                {p.branch ? <span className="scope-row-branch">{p.branch}</span> : null}
              </label>
            ))}
            {!list.length ? <div className="scope-empty">没有匹配的项目</div> : null}
          </div>

          <div className="scope-sec">
            <span className="scope-sec-title">方案</span>
            {naming ? null : (
              <button type="button" className="scope-link" disabled={!selected.length} onClick={() => setNaming(true)}>
                保存为方案
              </button>
            )}
          </div>

          {naming ? (
            <div className="scope-save">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    saveScheme();
                  }
                }}
                placeholder={'方案名称（' + selected.length + ' 个项目）'}
                spellCheck={false}
                autoFocus
              />
              <button type="button" className="btn sm primary" disabled={!draft.trim()} onClick={saveScheme}>
                保存
              </button>
              <button type="button" className="btn sm" onClick={() => setNaming(false)}>
                取消
              </button>
            </div>
          ) : null}

          <div className="scope-schemes">
            {schemes.length ? (
              schemes.map((s) =>
                editingId === s.id ? (
                  <div className="scope-scheme" key={s.id}>
                    <div className="scope-scheme-edit">
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitName(s);
                          }
                        }}
                        spellCheck={false}
                        autoFocus
                      />
                      <div className="scope-scheme-acts">
                        <button type="button" className="btn sm primary" disabled={!editName.trim()} onClick={() => commitName(s)}>
                          保存名称
                        </button>
                        <button type="button" className="btn sm" onClick={() => updateMembers(s)} title="用当前勾选替换该方案的项目">
                          用当前更新
                        </button>
                        <button type="button" className="btn sm ghost" onClick={() => setEditingId(null)}>
                          取消
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="scope-scheme" key={s.id}>
                    <button type="button" className="scope-scheme-apply" onClick={() => applyScheme(s)} title="应用此方案">
                      <span className="scope-scheme-name">{s.name}</span>
                      <span className="scope-scheme-n">{s.projectIds.length} 个</span>
                    </button>
                    <button type="button" className="scope-icon" onClick={() => startEdit(s)} title="编辑方案">
                      {IC.pencil}
                    </button>
                    <button
                      type="button"
                      className={'scope-icon danger' + (confirmDel === s.id ? ' armed' : '')}
                      onClick={() => removeScheme(s)}
                      onBlur={() => setConfirmDel((v) => (v === s.id ? null : v))}
                      title={confirmDel === s.id ? '再点一次删除' : '删除方案'}
                    >
                      {IC.x}
                    </button>
                  </div>
                )
              )
            ) : (
              <div className="scope-empty">还没有保存的方案</div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
