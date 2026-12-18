import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../ui.jsx';

/**
 * 新建分支弹窗：分支名 + 起点（默认当前分支），确认后创建并直接切过去。
 *
 * 前端先做一遍与后端同一套的 ref 校验：边输边给结果，不让人点一次才知道名字不合法。
 * 重名同时看本地与「仅远程」两组 —— 远程已有同名分支时，正解是去远程分组里检出，
 * 而不是再造一条会与它分叉的本地分支，所以这里把话说明白，而不是只报「已存在」。
 * 后端失败（起点与脏文件冲突、权限等）由上层弹 toast，输入与弹窗都留在原地。
 */
function validate(name, branches, current) {
  const n = String(name || '').trim();
  if (!n) return '请填写分支名';
  if (n.length > 200) return '分支名太长';
  if (n.startsWith('-') || n.startsWith('/') || n.includes('..')) return '分支名不能以 - 或 / 开头，也不能包含 ..';
  if (/[\s~^:?*\[\\\x00-\x1f]/.test(n) || n.endsWith('/') || n.endsWith('.') || n.endsWith('.lock')) {
    return '分支名不能包含空格或 ~ ^ : ? * [ \\ 等字符';
  }
  const local = ((branches && branches.local) || []).find((b) => b.name.toLowerCase() === n.toLowerCase());
  if (local) return '本地已经有分支 ' + local.name + (local.name === current ? '（就是当前分支）' : '');
  const remote = ((branches && branches.remote) || []).find((b) => (b.base || b.name).toLowerCase() === n.toLowerCase());
  if (remote) return '远程已有 ' + remote.name + '，用它右侧的「检出到本地」';
  return '';
}

export default function BranchCreateModal({ project, branches, dirty, onClose, onCreate }) {
  const [name, setName] = useState('');
  const [start, setStart] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  const local = (branches && branches.local) || [];
  const current = (branches && branches.current) || '';
  /** 起点默认当前分支；一个本地分支都没有（空仓库）时交给 HEAD 自己 */
  const options = useMemo(
    () => local.map((b) => ({ value: b.name, label: b.name + (b.name === current ? '（当前）' : '') })),
    [local, current]
  );

  useEffect(() => {
    if (inputRef.current) inputRef.current.focus();
  }, []);

  const problem = validate(name, branches, current);
  const canSubmit = !busy && !problem;

  async function submit(e) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    const ok = await onCreate(String(name).trim(), { start: start || current });
    if (!ok) {
      // 失败原因由上层 toast 给出；这里只收掉转圈，输入与弹窗保持原样
      setBusy(false);
      return;
    }
    onClose();
  }

  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <h2>新建分支</h2>
        <p className="sub">{project ? project.name : ''} · 创建后直接切换过去</p>

        <div className="field">
          <label>分支名</label>
          <input
            ref={inputRef}
            value={name}
            disabled={busy}
            placeholder="feature/xxx"
            spellCheck={false}
            onChange={(e) => setName(e.target.value)}
          />
          {name && problem ? (
            <div className="hintline" style={{ color: 'var(--red-text)' }}>
              {problem}
            </div>
          ) : null}
        </div>

        <div className="field">
          <label>起点</label>
          <select value={start || current} disabled={busy} onChange={(e) => setStart(e.target.value)}>
            {options.length ? null : <option value="">当前 HEAD</option>}
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        {dirty > 0 ? (
          <p className="sub" style={{ marginBottom: 10 }}>
            工作区有 {dirty} 个未提交改动，会跟着一起到新分支（git 行为，不会丢失）
          </p>
        ) : null}

        <div className="mfoot">
          <button type="button" className="btn sm" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn sm primary" disabled={!canSubmit}>
            {busy ? '创建中…' : '创建并切换'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
