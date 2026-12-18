import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import ImageLightbox from './components/ImageLightbox.jsx';
import MarkdownText from './components/MarkdownText.jsx';
import { CHG } from './constants.js';
import { fmtAgo, fmtDateTime } from './format.js';
import { IC } from './icons.jsx';
import { keepLineBreaks } from './lib/commit-message.js';
import { highlightLines } from './lib/hlighter.js';
import { PanelClose } from './ui.jsx';

function classifyDiffLine(line) {
  if (line.startsWith('@@')) return 'hunk';
  if (
    line.startsWith('+++') ||
    line.startsWith('---') ||
    line.startsWith('diff ') ||
    line.startsWith('index ') ||
    line.startsWith('new file') ||
    line.startsWith('deleted file') ||
    line.startsWith('similarity ') ||
    line.startsWith('rename ') ||
    line.startsWith('old mode') ||
    line.startsWith('new mode')
  ) {
    return 'meta';
  }
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return '';
}

/** 统一 diff 的行首标记；未跟踪文件是正文原样，没有这一层 */
const SIGNED = /^[+\- ]/;

/**
 * 把 diff 行切成「可高亮的连续片段」。
 *
 * meta / hunk 行（`--- a/x`、`+++ b/x`、`@@ -1,3 +1,4 @@`、`diff --git`）和 `\ No newline` 这类杂行
 * 不参与高亮：它们是 git 的元信息，按源码着色只会串出关键字/字符串的杂色。
 * 它们同时是片段边界 —— 跨 hunk 的语法状态本来就不连续（中间被省略的代码行没给），
 * 整段一次性高亮会让后面的 hunk 把前一个 hunk 的块注释状态带过来。
 */
function codeSegments(lines, untracked) {
  const segs = [];
  let cur = null;
  lines.forEach((line, i) => {
    const kind = untracked ? '' : classifyDiffLine(line);
    const signed = untracked || SIGNED.test(line);
    if (kind === 'meta' || kind === 'hunk' || !signed) {
      cur = null;
      return;
    }
    if (!cur) {
      cur = { at: i, texts: [] };
      segs.push(cur);
    }
    cur.texts.push(untracked ? line : line.slice(1));
  });
  return segs;
}

/**
 * 差异正文 + 代码高亮。
 *
 * 高亮是纯装饰：引擎没加载出来、语言认不出、行数对不上，都只是保持现在的纯文本着色，
 * 绝不挡住 diff 本身。行首的 +/-/空格 单独用 .diff-sign 渲染并保留强色，
 * 行底色（绿/红 tint）也不动 —— 增删对比的读法和高亮前完全一致。
 *
 * 滚动交在外层 .diff-scroll，pre 自己按内容撑到「最长那一行」的宽度：
 * 否则 pre 只有可视宽度那么宽，长行横向滚动后右侧的绿/红底色会断掉。
 */
function DiffText({ text, untracked, path }) {
  const lines = useMemo(() => text.split('\n'), [text]);
  const [hl, setHl] = useState(null);

  useEffect(() => {
    setHl(null);
    const segs = codeSegments(lines, untracked);
    if (!segs.length) return undefined;
    let alive = true;
    Promise.all(segs.map((s) => highlightLines(s.texts.join('\n'), path)))
      .then((parts) => {
        if (!alive || parts.every((p) => !p)) return;
        const rows = new Array(lines.length).fill(null);
        segs.forEach((s, si) => {
          const part = parts[si];
          // 行数对不上说明结果不可信（正常不会发生）：这一段退回纯文本
          if (!part || part.length !== s.texts.length) return;
          s.texts.forEach((_, k) => {
            rows[s.at + k] = part[k];
          });
        });
        setHl(rows);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [lines, untracked, path]);

  return (
    <div className="diff-scroll">
      <pre className="diff-body">
        {lines.map((line, i) => {
          const kind = untracked ? '' : classifyDiffLine(line);
          const code = hl ? hl[i] : null;
          if (code == null) {
            return (
              <span className={'diff-line' + (kind ? ' ' + kind : '')} key={i}>
                {line || ' '}
              </span>
            );
          }
          const sign = untracked ? '' : line.slice(0, 1);
          return (
            <span className={'diff-line' + (kind ? ' ' + kind : '')} key={i}>
              {sign ? <span className="diff-sign">{sign}</span> : null}
              {/* hljs 已转义源码里的 < > &，class 名也来自库内部，无注入面 */}
              <span dangerouslySetInnerHTML={{ __html: code || ' ' }} />
            </span>
          );
        })}
      </pre>
    </div>
  );
}

/**
 * 二进制图片的预览：能取到哪一侧就画哪一侧，两侧并排便于对比。
 * 两侧都取不到（超限 / 读取失败）时退回一句提示，不显示空白。
 */
function DiffImages({ image, path, before, after }) {
  const [zoom, setZoom] = useState(null);
  const sides = [
    { key: 'old', label: before, src: image.old },
    { key: 'new', label: after, src: image.new }
  ].filter((s) => s.src);
  if (!sides.length) {
    const mb = Math.round((image.maxBytes || 0) / 1024 / 1024);
    return <div className="diff-empty">图片过大{mb ? '（超过 ' + mb + 'MB）' : ''}或读取失败，未显示预览</div>;
  }
  // 只有一侧时点明是新增还是删除，避免把「另一侧取不到」误读成对比失败
  const only = image.old ? '（已删除）' : '（新增）';
  return (
    <div className="diff-scroll">
      <div className="diff-image">
        {sides.map((s) => (
          <figure className="dimg" key={s.key}>
            <figcaption>{s.label + (sides.length === 1 ? only : '')}</figcaption>
            <button
              type="button"
              className="dimg-box"
              onClick={() => setZoom({ src: s.src, label: s.label })}
              title="点击放大查看"
            >
              <img src={s.src} alt={path + ' ' + s.label} />
            </button>
          </figure>
        ))}
      </div>
      {zoom ? (
        <ImageLightbox
          src={zoom.src}
          alt={path + ' ' + zoom.label}
          title={path}
          caption={zoom.label}
          onClose={() => setZoom(null)}
        />
      ) : null}
    </div>
  );
}

/** 差异正文：已跟踪 / 提交 → 统一 diff 着色；未跟踪 → 文件正文；图片 → 直接画图；svg 图 + 源码 diff */
function DiffBlock({ state, path }) {
  if (!state || state.loading) {
    return (
      <div className="diff-empty">
        <span className="spinner" />
        正在读取…
      </div>
    );
  }
  if (state.error) return <div className="diff-empty" style={{ color: 'var(--red-text)' }}>{state.error}</div>;
  const d = state.data || {};
  if (d.image) {
    const untracked = !!d.untracked;
    // svg 这类文本图片同时给了 diff / 正文，叠在预览图下面；纯二进制图没有这段
    const text = untracked ? d.content || '' : d.diff || '';
    return (
      <div className="diff-mixed">
        <DiffImages
          image={d.image}
          path={path}
          before={untracked ? '' : d.sha ? '提交前' : 'HEAD'}
          after={untracked ? '未跟踪文件' : d.sha ? '提交后' : '工作区'}
        />
        {text ? (
          <>
            <div className="diff-head">
              {untracked ? '未跟踪文件内容' : d.sha ? 'diff · ' + d.sha.slice(0, 7) : 'diff · HEAD → 工作区'}
              {d.truncated ? <span className="warn"> · 已截断</span> : null}
            </div>
            <DiffText text={text} untracked={untracked} path={path} />
          </>
        ) : null}
      </div>
    );
  }
  if (d.binary) return <div className="diff-empty">二进制文件，不显示内容</div>;
  if (d.directory) return <div className="diff-empty">未跟踪的目录</div>;

  const untracked = !!d.untracked;
  const text = untracked ? d.content || '' : d.diff || '';
  return (
    <>
      <div className="diff-head">
        {untracked ? '未跟踪文件内容' : d.sha ? 'diff · ' + d.sha.slice(0, 7) : 'diff · HEAD → 工作区'}
        {d.truncated ? <span className="warn"> · 已截断</span> : null}
      </div>
      {text ? (
        <DiffText text={text} untracked={untracked} path={path} />
      ) : (
        <div className="diff-empty">（空内容）</div>
      )}
    </>
  );
}

/** 提交正文：读取中 / 读失败 / markdown；正文为空时什么都不渲染，空态文案由调用方给 */
function CommitBody({ state }) {
  if (!state || state.loading) {
    return (
      <div className="diff-empty">
        <span className="spinner" />
        正在读取提交说明…
      </div>
    );
  }
  if (state.error) return <div className="diff-empty" style={{ color: 'var(--red-text)' }}>{state.error}</div>;
  const body = String(state.body || '').trim();
  if (!body) return null;
  return <MarkdownText className="msg-body">{keepLineBreaks(body)}</MarkdownText>;
}

/** 提交说明的元信息行：短 sha（悬停看全）+ 作者 + 提交时间 */
function CommitMeta({ commit }) {
  return (
    <div className="msg-meta">
      <span className="gsha" title={commit.sha}>
        {commit.shortSha}
      </span>
      {commit.author ? <span className="msg-author">{commit.author}</span> : null}
      {commit.committedAt ? <span>{fmtDateTime(commit.committedAt)}</span> : null}
    </div>
  );
}

/** 提交里单个文件的改动量；二进制不显示数字 */
function CommitFileStat({ file }) {
  if (file.binary) {
    return (
      <span className="gstat">
        <span className="bin">二进制</span>
      </span>
    );
  }
  return (
    <span className="gstat">
      {file.added != null ? <span className="add">+{file.added}</span> : null}
      {file.removed != null ? <span className="del">-{file.removed}</span> : null}
    </span>
  );
}

/**
 * 提交里的文件行 + 展开后的 diff。
 * 展开状态由 CommitDetail 统一持有，同一时刻只允许一个文件展开。
 */
function CommitFileRow({ file, open, diff, onToggle }) {
  const st = CHG[file.status] || { label: file.status, cls: '' };
  return (
    <div className="cfile">
      <div
        className={'grow gfile cfile-head' + (open ? ' open' : '')}
        onClick={onToggle}
        role="button"
        tabIndex={0}
        title={file.origPath ? file.origPath + ' → ' + file.path : file.path}
      >
        <span className={'gtw' + (open ? ' open' : '')}>{IC.chev}</span>
        <span className={'st ' + st.cls}>{st.label}</span>
        <span className="gpath">{file.path}</span>
        {file.origPath ? <span className="gren">← {file.origPath}</span> : null}
        <CommitFileStat file={file} />
      </div>
      {open ? (
        <div className="cfile-diff">
          <DiffBlock state={diff} path={file.path} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * 右面板：提交详情。
 * 上半是提交说明（标题 / 元信息 / markdown 正文）与标签区，下半是本次改动的文件清单；
 * 点文件行按需拉取并展开 diff，展开另一个文件时上一个自动收起。
 *
 * 标签区是「这一版的标记」：在这里打标签、删标签（默认只删本地），
 * 中区的徽标只负责看与按版本筛历史 —— 破坏性操作留在详情里，中区点一下就切换视图。
 */
function CommitDetail({ commit, state, projectId, onClose, onCreateTag, onDeleteTag, tagSaving, remotes }) {
  const [openPath, setOpenPath] = useState(null);
  const [diffs, setDiffs] = useState({});
  /** 打标签的内联输入是否展开 */
  const [tagOpen, setTagOpen] = useState(false);
  const [tagName, setTagName] = useState('');
  /** 已点过一次删除的标签名：4 秒内再确认才真的删 */
  const [armTag, setArmTag] = useState(null);
  /** 是否连远程那条一起删：默认不勾，联网且影响协作者 */
  const [alsoRemote, setAlsoRemote] = useState(false);

  const loading = !state || state.loading;
  const body = String((state && state.body) || '').trim();
  const files = (state && state.files) || [];
  const tags = (commit && commit.tags) || [];

  const remoteNames = ((remotes || []).map((r) => r && r.name) || []).filter(Boolean);
  const remote = remoteNames.includes('origin') ? 'origin' : remoteNames[0] || '';
  const vPrefix = /^v\d/.test(String(tagName).trim());

  useEffect(() => {
    if (!armTag) return undefined;
    const t = setTimeout(() => {
      setArmTag(null);
      setAlsoRemote(false);
    }, 4000);
    return () => clearTimeout(t);
  }, [armTag]);

  const toggleFile = (file) => {
    if (openPath === file.path) {
      setOpenPath(null);
      return;
    }
    setOpenPath(file.path);
    const prev = diffs[file.path];
    if (prev && !prev.error) return;
    setDiffs((m) => ({ ...m, [file.path]: { loading: true } }));
    api
      .gitCommitDiff(projectId, commit.sha, file.path)
      .then((res) => setDiffs((m) => ({ ...m, [file.path]: { loading: false, data: res } })))
      .catch((e) => setDiffs((m) => ({ ...m, [file.path]: { loading: false, error: e.message } })));
  };

  async function submitTag(e) {
    e.preventDefault();
    const n = String(tagName).trim();
    if (!n || tagSaving || !onCreateTag) return;
    const ok = await onCreateTag(commit.sha, n);
    if (ok) {
      setTagName('');
      setTagOpen(false);
    }
  }

  return (
    <div className="gview gview-commit">
      <div className="gview-head">
        <span className="gview-src">提交 {commit.shortSha || ''}</span>
        <span className="gview-note">{commit.author || ''}</span>
        <span style={{ marginLeft: 'auto' }} />
        {onCreateTag ? (
          <button
            className={'btn sm icon' + (tagOpen ? ' primary' : '')}
            title="在这个提交上打标签（只创建本地标签，不自动推送）"
            aria-label="打标签"
            onClick={() => setTagOpen((v) => !v)}
          >
            {IC.tag}
          </button>
        ) : null}
        {onClose ? <PanelClose onClick={onClose} /> : null}
      </div>

      <div className="cview-msg">
        <h2 className="msg-title">{commit.subject}</h2>
        <CommitMeta commit={commit} />
        <CommitBody state={state} />
        {!loading && !state.error && !body ? (
          <div className="gview-none">该提交只有标题行，没有正文说明</div>
        ) : null}

        {tags.length || tagOpen ? (
          <div className="ctags">
            {tags.map((t) => (
              <span key={t} className={'tchip solid' + (armTag === t ? ' armed' : '')}>
                {IC.tag}
                {t}
                {onDeleteTag ? (
                  <button
                    className="tchip-x"
                    title={'删除标签 ' + t}
                    aria-label={'删除标签 ' + t}
                    disabled={!!tagSaving}
                    onClick={() => {
                      setArmTag(armTag === t ? null : t);
                      setAlsoRemote(false);
                    }}
                  >
                    {IC.x}
                  </button>
                ) : null}
              </span>
            ))}
            {tagOpen ? (
              <form className="ctag-form" onSubmit={submitTag}>
                <input
                  autoFocus
                  value={tagName}
                  placeholder="v1.5.1"
                  disabled={!!tagSaving}
                  spellCheck={false}
                  onChange={(e) => setTagName(e.target.value)}
                />
                <button className="btn sm primary" type="submit" disabled={!String(tagName).trim() || !!tagSaving}>
                  {tagSaving ? '创建中…' : '创建'}
                </button>
                <button
                  className="btn sm"
                  type="button"
                  disabled={!!tagSaving}
                  onClick={() => {
                    setTagOpen(false);
                    setTagName('');
                  }}
                >
                  取消
                </button>
              </form>
            ) : null}
          </div>
        ) : null}

        {tagOpen && vPrefix ? (
          <div className="ctag-hint">
            以 v 开头的标签推送到 GitHub 会触发发布流水线；这里只创建本地标签，不会自动推送。
          </div>
        ) : null}

        {armTag ? (
          <div className="ctag-confirm">
            <span>
              删除标签 <code>{armTag}</code>
              {alsoRemote && remote ? '（含远程 ' + remote + '）' : ''}？
            </span>
            {remote ? (
              <label className="ctag-remote" title={'勾选后同时执行 git push ' + remote + ' :refs/tags/' + armTag}>
                <input
                  type="checkbox"
                  checked={alsoRemote}
                  disabled={!!tagSaving}
                  onChange={(e) => setAlsoRemote(e.target.checked)}
                />
                同时删除远程标签
              </label>
            ) : null}
            <button
              className="btn sm danger"
              disabled={!!tagSaving}
              onClick={async () => {
                const n = armTag;
                const r = alsoRemote ? remote : '';
                const ok = await onDeleteTag(n, r);
                if (ok) {
                  setArmTag(null);
                  setAlsoRemote(false);
                }
              }}
            >
              {tagSaving ? '删除中…' : '删除'}
            </button>
            <button
              className="btn sm"
              disabled={!!tagSaving}
              onClick={() => {
                setArmTag(null);
                setAlsoRemote(false);
              }}
            >
              取消
            </button>
          </div>
        ) : null}
      </div>

      <div className="cview-files">
        {loading ? (
          <div className="gstate sm">
            <span className="spinner" />
            正在读取文件清单…
          </div>
        ) : state.error ? (
          <div className="gstate sm">{state.error}</div>
        ) : files.length === 0 ? (
          <div className="gstate sm">该提交没有文件改动</div>
        ) : (
          files.map((f) => (
            <CommitFileRow
              key={f.path}
              file={f}
              open={openPath === f.path}
              diff={diffs[f.path]}
              onToggle={() => toggleFile(f)}
            />
          ))
        )}
      </div>
    </div>
  );
}

/**
 * 右面板：分支详情。
 * 行内只放得下一句话，这里给全文、上游与差量、能否安全删除的依据（是否已合并），
 * 以及最近 5 条提交（点开进提交详情）。描述与行内编辑共用同一个保存接口。
 */
function BranchDetail({
  branch,
  currentName,
  dirty,
  switching,
  creating,
  saving,
  deleting,
  commits,
  noteOptional,
  onSaveNote,
  onSwitch,
  onCheckout,
  onDelete,
  onDeleteRemote,
  onOpenCommit,
  onClose
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  /** 删除的两步确认：null | 'local' | 'remote'，4 秒后自动回落 */
  const [armed, setArmed] = useState(null);
  /** 已点确认、请求在途：armed 会被立刻清掉，转圈只能靠这个标志 */
  const [firing, setFiring] = useState(null);
  const ref = useRef(null);

  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  // deleting 从有值回到空 = 这一次删除结束：收掉「删除中…」。
  // 另给 1.5s 的宽限：若到那时 deleting 仍是空的，说明这次请求被并发锁挡掉了（别的入口正在删），
  // 立即收掉假转圈，而不是让它挂到网络超时那么久。
  const wasDeleting = useRef(false);
  useEffect(() => {
    if (deleting) {
      wasDeleting.current = true;
      return;
    }
    if (wasDeleting.current) {
      wasDeleting.current = false;
      setFiring(null);
    }
  }, [deleting]);
  useEffect(() => {
    if (!firing) return undefined;
    const t = setTimeout(() => {
      if (!deleting) setFiring(null);
    }, 1500);
    return () => clearTimeout(t);
  }, [firing, deleting]);

  useEffect(() => {
    if (!editing) return;
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  const name = branch.name;
  /** 远程独有分支的描述按去掉 origin/ 的名字存，与列表行同一口径 */
  const key = branch.base || name;
  const remoteOnly = !!branch.base;
  const isCurrent = !!currentName && currentName === name;
  const note = branch.note || '';
  const busy = switching === name;
  /** 远程独有分支的检出：与切换互斥，按钮转圈 */
  const checking = creating === name;

  function startEdit() {
    setDraft(note);
    setError('');
    setEditing(true);
  }

  async function commit() {
    if (saving) return;
    // 空白折叠与截断由 saveBranchNote 统一处理，这里只判「有没有改」
    const text = draft.trim();
    if (text === note) {
      setEditing(false);
      return;
    }
    const ok = await onSaveNote(key, text);
    if (ok) setEditing(false);
    else setError('保存失败，内容还在，可以再试一次');
  }

  // 只有「非当前、且本地存在」的分支才渲染切换按钮，提示只需覆盖这一种情况
  const switchHint = dirty > 0 ? '工作区有 ' + dirty + ' 个未提交改动，先提交或撤销再切换' : '切换到 ' + name;
  const upstream = branch.upstream || (remoteOnly ? name : null);
  const posText = branch.gone
    ? '上游分支已删除'
    : branch.ahead || branch.behind
      ? '领先 ' + (branch.ahead || 0) + ' · 落后 ' + (branch.behind || 0)
      : '与上游齐平';
  const mergeText = remoteOnly
    ? '本地还没有同名分支'
    : isCurrent
      ? '当前分支'
      : branch.merged
        ? '已合并到当前分支'
        : '未合并到当前分支';
  const list = (commits && commits.commits) || [];

  /**
   * 删除入口的两条路径，与中区右键菜单同一套口径：
   * 本地删除只对非当前分支开放，未合并时第二下走 -D；
   * 远程删除只给「仅远程」与「上游就是自己同名分支」两种，且上游已经没了（gone）时不给 ——
   * 否则 `feat` 跟踪 `origin/main` 时会把主干当成「这个分支的远程」删掉。
   * 当前分支整块不出现删除按钮，只留一句原因（与右键菜单一致）。
   */
  const upstreamKey = branch.upstream || null;
  const ownUpstream = !!upstreamKey && upstreamKey.endsWith('/' + name);
  let remoteKey = null;
  let remoteName = null;
  let remoteBranch = null;
  if (remoteOnly) {
    remoteKey = name;
    remoteName = branch.remote || name.split('/')[0];
    remoteBranch = branch.base || name.slice(remoteName.length + 1);
  } else if (ownUpstream && !branch.gone) {
    remoteKey = upstreamKey;
    remoteBranch = name;
    remoteName = upstreamKey.slice(0, upstreamKey.length - name.length - 1);
  }
  // 后端删除是全局单锁（一次只跑一个），所以按钮的可用性也跟着全局忙闲走，
  // 否则「另一个分支正在删」时这个按钮看着能点、点下去被静默丢掉。
  const globalBusy = !!deleting;
  const merged = !!branch.merged;
  const localLabel =
    firing === 'local'
      ? '删除中…'
      : armed === 'local'
        ? merged
          ? '确认删除分支'
          : '确认强制删除'
        : merged
          ? '删除分支'
          : '删除未合并的分支';
  const remoteLabel =
    firing === 'remote' ? '删除中…' : armed === 'remote' ? '确认删除远程分支' : '删除远程分支 ' + remoteKey;

  return (
    <div className="gview bview">
      <div className="gview-head">
        <span className="gtag">分支</span>
        <span className="gview-path" title={name}>
          {name}
        </span>
        {isCurrent ? <span className="tag">当前</span> : null}
        {remoteOnly ? <span className="tag dim">仅远程</span> : null}
        {onClose ? <PanelClose onClick={onClose} /> : null}
      </div>

      <div className="bview-body">
        <div className="bsec">
          <div className="blabel">
            用途
            <span className="blabel-r">
              <button
                className="btn sm icon"
                title={editing ? '正在编辑' : '编辑用途'}
                aria-label="编辑用途"
                disabled={editing}
                onClick={startEdit}
              >
                {IC.pencil}
              </button>
            </span>
          </div>
          {editing ? (
            <div className="bedit-panel">
              <textarea
                ref={ref}
                rows={2}
                value={draft}
                disabled={!!saving}
                onChange={(e) => setDraft(e.target.value.slice(0, 200))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    commit();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditing(false);
                    setError('');
                  }
                }}
              />
              <div className="bedit-panel-foot">
                <span className={error ? 'berr' : 'bcnt'}>
                  {error || (saving ? '保存中…' : draft.length + '/200')}
                </span>
                <span className="bedit-panel-btns">
                  <button
                    className="btn sm"
                    disabled={!!saving}
                    onClick={() => {
                      setEditing(false);
                      setError('');
                    }}
                  >
                    取消
                  </button>
                  <button className="btn sm primary" disabled={!!saving} onClick={commit}>
                    保存
                  </button>
                </span>
              </div>
            </div>
          ) : note ? (
            <div className="bnote-full" onClick={startEdit} role="button" tabIndex={0} title="点击编辑">
              {note}
            </div>
          ) : noteOptional ? null : (
            <div className="bnote-full is-blank" onClick={startEdit} role="button" tabIndex={0}>
              还没写用途。一句话说明这个分支在做什么、什么时候可以合或删。
            </div>
          )}
          <div className="bnote-foot">只存本机，不随仓库同步 · {note.length}/200</div>
        </div>

        <div className="bsec">
          <div className="blabel">分支信息</div>
          <dl className="bkv">
            <dt>上游</dt>
            <dd>{upstream ? <code>{upstream}</code> : '未跟踪远程'}</dd>
            <dt>位置</dt>
            <dd>{posText}</dd>
            <dt>最近提交</dt>
            <dd>{branch.committedAt ? fmtDateTime(branch.committedAt) : '—'}</dd>
            <dt>合并状态</dt>
            <dd>{mergeText}</dd>
          </dl>
        </div>

        <div className="bsec">
          <div className="blabel">
            最近提交
            <span className="blabel-r">{commits && commits.loading ? '读取中…' : list.length ? list.length + ' 条' : ''}</span>
          </div>
          {commits && commits.error ? (
            <div className="gstate sm">{commits.error}</div>
          ) : commits && commits.loading ? (
            <div className="gstate sm">
              <span className="spinner" />
              正在读取分支历史…
            </div>
          ) : list.length === 0 ? (
            <div className="gstate sm">该分支还没有提交</div>
          ) : (
            list.map((c) => (
              <div className="rcommit" key={c.sha} onClick={() => onOpenCommit(c)} title={c.subject}>
                <span className="gsha">{c.shortSha}</span>
                <span className="gsubj">{c.subject}</span>
                <span className="gtime">{fmtAgo(c.committedAt) || fmtDateTime(c.committedAt)}</span>
              </div>
            ))
          )}
        </div>

        {remoteOnly ? (
          <div className="bsec">
            <button
              className="btn sm primary bswitch-lg"
              disabled={!!creating || !!switching}
              title={'创建本地分支 ' + key + ' 并跟踪 ' + name + '，随后切过去'}
              onClick={() => onCheckout(branch)}
            >
              {checking ? <span className="spinner" /> : null}
              {checking ? '检出中…' : '检出到本地并切换'}
            </button>
            <div className="bnote-foot">会新建本地分支 {key}，上游指向 {name}</div>
          </div>
        ) : null}

        {isCurrent || remoteOnly ? null : (
          <div className="bsec">
            <button
              className="btn sm primary bswitch-lg"
              disabled={dirty > 0 || !!switching}
              title={switchHint}
              onClick={() => onSwitch(name)}
            >
              {busy ? <span className="spinner" /> : null}
              {busy ? '切换中…' : '切换到此分支'}
            </button>
            {dirty > 0 ? (
              <div className="bnote-foot warn">工作区有 {dirty} 个未提交改动，先提交或撤销再切换</div>
            ) : null}
          </div>
        )}

        {isCurrent ? (
          <div className="bsec bdanger">
            <div className="blabel">删除</div>
            <div className="bnote-foot">当前分支不能删除，先切换到其它分支</div>
          </div>
        ) : (
          <div className="bsec bdanger">
            <div className="blabel">删除</div>
            {remoteKey ? (
              <button
                className={'btn sm danger' + (armed === 'remote' ? ' armed' : '')}
                disabled={globalBusy}
                title={
                  firing === 'remote'
                    ? '正在删除远程分支…'
                    : globalBusy
                      ? '另一个分支正在删除，请稍候'
                      : '在远程删除 ' + remoteKey + '：会联网，协作者将看不到这条分支'
                }
                onClick={() => {
                  if (globalBusy) return;
                  if (armed !== 'remote') {
                    setArmed('remote');
                    return;
                  }
                  setArmed(null);
                  setFiring('remote');
                  onDeleteRemote(remoteBranch, remoteName);
                }}
              >
                {firing === 'remote' ? <span className="spinner" /> : null}
                {remoteLabel}
              </button>
            ) : null}
            {remoteOnly ? null : (
              <button
                className={'btn sm danger' + (armed === 'local' ? ' armed' : '')}
                disabled={globalBusy}
                title={
                  firing === 'local'
                    ? '正在删除分支…'
                    : globalBusy
                      ? '另一个分支正在删除，请稍候'
                      : merged
                        ? '删除本地分支 ' + name + '（已合并，提交仍留在当前分支）'
                        : '该分支有未合并到当前分支的提交，需再点一次强制删除'
                }
                onClick={() => {
                  if (globalBusy) return;
                  if (armed !== 'local') {
                    setArmed('local');
                    return;
                  }
                  setArmed(null);
                  setFiring('local');
                  onDelete(name, { force: !merged });
                }}
              >
                {firing === 'local' ? <span className="spinner" /> : null}
                {localLabel}
              </button>
            )}
            <div className="bnote-foot">删除本地分支不会连带删除远程分支，反之亦然</div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 右面板：提交详情或「当前改动」里的单文件 diff。
 * 提交详情包含说明（markdown）与文件清单，单文件 diff 直接在文件行下展开。
 * 未选中时给一句引导；git 不可用时说明原因，避免看起来像「点了没反应」。
 */
export default function ChangeDiff({
  sel,
  content,
  unavailable,
  commitFiles,
  branchCommits,
  branches,
  currentBranch,
  branchDirty,
  branchSwitching,
  branchCreating,
  branchNoteSaving,
  branchDeleting,
  onSaveBranchNote,
  onSwitchBranch,
  onCheckoutBranch,
  onDeleteBranch,
  onDeleteRemoteBranch,
  onOpenCommitBySha,
  tagSaving,
  onCreateTag,
  onDeleteTag,
  remotes,
  projectId,
  onClose
}) {
  if (!sel) {
    return (
      <div className="rp-hintrow">
        <div className="rpanel-hint">
          {unavailable
            ? '无法读取改动：git 不可用、项目不是仓库或读取失败'
            : '点击中间的提交树里的提交或文件，在这里查看提交说明与改动内容'}
        </div>
        {onClose ? <PanelClose onClick={onClose} /> : null}
      </div>
    );
  }

  if (sel.kind === 'branch') {
    if (!sel.branch) {
      return (
        <div className="rp-hintrow">
          <div className="rpanel-hint">这个分支已经不在清单里了，刷新后再看</div>
          {onClose ? <PanelClose onClick={onClose} /> : null}
        </div>
      );
    }
    // 只有一个分支时用途可以不写：空白的用途区不再给填写引导（与中区列表同一口径）
    const localCount = ((branches && branches.local) || []).length;
    const remoteCount = ((branches && branches.remote) || []).length;
    const singleBranch = localCount + remoteCount <= 1;
    return (
      <BranchDetail
        key={sel.name}
        branch={sel.branch}
        currentName={currentBranch}
        dirty={branchDirty || 0}
        switching={branchSwitching}
        creating={branchCreating}
        saving={branchNoteSaving === sel.name || branchNoteSaving === sel.branch.base}
        deleting={branchDeleting}
        commits={branchCommits && branchCommits[sel.name]}
        noteOptional={singleBranch}
        onSaveNote={onSaveBranchNote}
        onSwitch={onSwitchBranch}
        onCheckout={onCheckoutBranch}
        onDelete={onDeleteBranch}
        onDeleteRemote={onDeleteRemoteBranch}
        onOpenCommit={onOpenCommitBySha}
        onClose={onClose}
      />
    );
  }

  if (sel.kind === 'commit-info') {
    return (
      <CommitDetail
        key={sel.sha}
        commit={sel}
        state={(commitFiles && commitFiles[sel.sha]) || null}
        projectId={projectId}
        remotes={remotes}
        tagSaving={tagSaving}
        onCreateTag={onCreateTag}
        onDeleteTag={onDeleteTag}
        onClose={onClose}
      />
    );
  }

  const file = (content && content.file) || {};
  const st = CHG[file.status] || null;

  return (
    <div className="gview">
      <div className="gview-head">
        {st ? <span className={'st ' + st.cls}>{st.label}</span> : null}
        <span className="gview-path" title={file.origPath ? file.origPath + ' → ' + sel.path : sel.path}>
          {sel.path}
        </span>
        {file.origPath ? <span className="gren">← {file.origPath}</span> : null}
        <span className="gview-src">当前改动</span>
        <span className="gstat">
          {file.binary ? (
            <span className="bin">二进制</span>
          ) : (
            <>
              {file.added != null ? <span className="add">+{file.added}</span> : null}
              {file.removed != null ? <span className="del">-{file.removed}</span> : null}
            </>
          )}
        </span>
        <span style={{ marginLeft: 'auto' }} />
        {onClose ? <PanelClose onClick={onClose} /> : null}
      </div>
      <DiffBlock state={content} path={sel.path} />
    </div>
  );
}
