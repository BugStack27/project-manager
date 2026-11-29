import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal } from '../ui.jsx';

/**
 * 归档到分组：归档前先问一句「这批归到哪一组」。
 *
 * 分组是自由批次名，不绑定版本号 —— `1.4.0`、`2026-11 迭代`、`登录模块` 都行，也可以不归组。
 * 默认选中最近用过的分组（同一个批次通常连着归档两次），没有历史就落在「不归入分组」，
 * 不替用户假设发布方式，也不去猜 git 标签或 package.json 的 version。
 * 同项目内分组名唯一：填一个已有的名字会直接归进那一组，不会长出两个同名分组。
 */
export default function ArchiveDialog({ projectId, rids, onClose, onConfirm, notify }) {
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState([]);
  const [mode, setMode] = useState('none');
  const [pickedId, setPickedId] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const count = Array.isArray(rids) ? rids.length : 0;

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.archiveSuggestions(projectId);
        if (!alive) return;
        const list = res.groups || [];
        setGroups(list);
        if (list.length) {
          setMode('existing');
          setPickedId(list[0].id);
        } else {
          setMode('none');
        }
      } catch (e) {
        if (alive) notify(e.message, 'warn');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId, notify]);

  async function submit() {
    if (busy) return;
    const picked = groups.find((g) => g.id === pickedId);
    const payload = {
      rids,
      groupId: mode === 'existing' ? pickedId || null : null,
      groupName: mode === 'new' ? name.trim() : null,
      note: mode === 'new' ? note.trim() : null
    };
    if (mode === 'existing' && !picked) {
      notify('先选一个已有分组', 'warn');
      return;
    }
    if (mode === 'new' && !payload.groupName) {
      notify('分组名不能为空；不想分组就选「不归入分组」', 'warn');
      return;
    }
    setBusy(true);
    try {
      await onConfirm(payload);
      onClose();
    } catch (e) {
      // 失败留在弹窗里：选好的分组还在，改一下就能重试
      notify(e.message, 'warn');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={busy ? () => {} : onClose}>
      <h2>归档到分组</h2>
      <p className="archreq-hint">
        {count} 条需求将一起移出列表，归入同一个分组；之后可在「已归档」里按分组回顾。
      </p>

      {loading ? (
        <div className="backup-state">正在读取分组…</div>
      ) : (
        <div className="arv-form">
          <div className="arv-label">选择分组</div>

          {groups.length ? (
            <div className="arv-opts">
              {groups.map((g) => (
                <label
                  className={'arv-opt' + (mode === 'existing' && pickedId === g.id ? ' on' : '')}
                  key={g.id}
                >
                  <input
                    type="radio"
                    name="arv-mode"
                    checked={mode === 'existing' && pickedId === g.id}
                    onChange={() => {
                      setMode('existing');
                      setPickedId(g.id);
                    }}
                  />
                  <span className="arw-ver mono">{g.name || '未命名分组'}</span>
                  <span className="arv-sub">已有 · {g.count} 条</span>
                </label>
              ))}
            </div>
          ) : null}

          <label className={'arv-opt' + (mode === 'new' ? ' on' : '')}>
            <input
              type="radio"
              name="arv-mode"
              checked={mode === 'new'}
              onChange={() => setMode('new')}
            />
            <span className="arv-sub">新建分组</span>
            <input
              className="arv-input mono"
              value={name}
              placeholder="1.4.0 / 11 月迭代 / 登录模块"
              maxLength={40}
              onFocus={() => setMode('new')}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {mode === 'new' ? (
            <div className="arv-tip">分组名自由填写，之后在「已归档」里按它归堆</div>
          ) : null}

          <label className={'arv-opt' + (mode === 'none' ? ' on' : '')}>
            <input
              type="radio"
              name="arv-mode"
              checked={mode === 'none'}
              onChange={() => setMode('none')}
            />
            <span className="arv-sub">不归入分组</span>
          </label>

          {mode === 'new' ? (
            <>
              <div className="arv-label">分组备注（可选）</div>
              <input
                className="arv-input"
                value={note}
                placeholder="这批需求做了什么，回顾时一眼能看懂"
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            </>
          ) : null}
        </div>
      )}

      <div className="mfoot">
        <button className="btn" onClick={onClose} disabled={busy}>
          取消
        </button>
        <button className="btn primary" onClick={submit} disabled={busy || loading}>
          {busy ? '归档中…' : '归档 ' + count + ' 条'}
        </button>
      </div>
    </Modal>
  );
}
