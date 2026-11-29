import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal } from '../ui.jsx';

/**
 * 修改记录 · 添加到 .gitignore 弹窗。
 * 有既有 .gitignore 时只列既有文件（最近的在前，按需求「已存在的优先」）；
 * 一个都没有时列出可新建的目录，由用户自己选位置（项目根 → 文件所在目录）。
 */
export default function GitIgnoreModal({ project, file, onClose, onDone }) {
  const [data, setData] = useState(null);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    api.gitIgnoreTargets(project.id, file.path).then(
      (res) => {
        if (!alive) return;
        setData(res);
        const list = res.existing.length ? res.existing : res.create;
        setTarget(list.length ? list[0].path : '');
      },
      (e) => {
        if (alive) setErr(e.message || '读取 .gitignore 失败');
      }
    );
    return () => {
      alive = false;
    };
  }, [project.id, file.path]);

  const creating = !!data && data.existing.length === 0;
  const options = data ? (creating ? data.create : data.existing) : [];
  const chosen = options.find((o) => o.path === target) || null;

  async function submit(e) {
    e.preventDefault();
    if (busy || !chosen) return;
    setBusy(true);
    setErr('');
    try {
      const res = await api.gitAddIgnore(project.id, file.path, chosen.path);
      onDone(res);
    } catch (e2) {
      setErr(e2.message || '写入失败');
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <h2>添加到 .gitignore</h2>
        <p className="sub">
          {project.name} · {file.path}
        </p>

        {err ? (
          <p className="sub" style={{ color: 'var(--red-text)' }}>
            {err}
          </p>
        ) : null}

        {!data && !err ? (
          <div className="gstate">
            <span className="spinner" />
            正在查找 .gitignore…
          </div>
        ) : null}

        {data && options.length ? (
          <div className="field">
            <label>{creating ? '未找到 .gitignore，选择新建位置' : '选择要写入的 .gitignore（最近的在前）'}</label>
            <div className="ignite-list">
              {options.map((o) => (
                <label key={o.path} className={'ignite-item' + (target === o.path ? ' on' : '')}>
                  <input
                    type="radio"
                    name="gitignore-target"
                    value={o.path}
                    checked={target === o.path}
                    disabled={busy}
                    onChange={() => setTarget(o.path)}
                  />
                  <span className="ignite-main">
                    <span className="ignite-path">{o.path}</span>
                    <span className="ignite-rule">
                      {creating ? '新建，写入 ' : '写入 '}
                      {o.rule}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <div className="hintline">规则相对该 .gitignore 所在目录书写，换行追加到文件末尾</div>
          </div>
        ) : null}

        {data && !options.length ? <p className="sub">没有可写入的位置。</p> : null}

        <div className="mfoot">
          <button type="button" className="btn sm" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn sm primary" disabled={busy || !chosen}>
            {busy ? '写入中…' : creating ? '新建并写入' : '添加到 .gitignore'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
