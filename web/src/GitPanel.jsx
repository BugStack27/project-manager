import { useEffect, useRef, useState } from 'react';
import { CHG } from './constants.js';
import { fmtAgo, fmtDateTime } from './format.js';
import { IC } from './icons.jsx';

function Stat({ file }) {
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
 * 文件行：状态徽标 + 路径 + 撤销按钮（悬浮该行才出现）+ 增删行数；
 * 点击行在右侧面板显示改动，右键弹文件菜单。
 * 撤销不可恢复（未跟踪文件会被直接删除），所以第一下只把按钮变红，4 秒内再点一次才真的撤。
 */
function FileRow({ file, active, discarding, deleting, onClick, onDiscard, onContextMenu }) {
  const st = CHG[file.status] || { label: file.status, cls: '' };
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  const isDir = file.path.endsWith('/');
  let discardHint = file.untracked
    ? '撤销该修改：删除这个未跟踪' + (isDir ? '文件夹' : '文件') + '（不可恢复）'
    : '撤销该修改：把文件恢复到 HEAD 的内容';
  if (armed) {
    discardHint =
      '再点一次确认撤销' + (file.untracked ? '（' + (isDir ? '文件夹' : '文件') + '会被删除，不可恢复）' : '');
  }
  if (discarding) discardHint = '正在撤销…';
  if (deleting) discardHint = '正在删除' + (isDir ? '文件夹' : '文件') + '…';

  return (
    <div
      className={'grow gfile' + (active ? ' active' : '')}
      onClick={onClick}
      onContextMenu={
        onContextMenu
          ? (e) => {
              e.preventDefault();
              onContextMenu(e, file);
            }
          : undefined
      }
      title={file.origPath ? file.origPath + ' → ' + file.path : file.path}
      role="button"
      tabIndex={0}
    >
      <span className={'st ' + st.cls}>{st.label}</span>
      <span className="gpath">{file.path}</span>
      {file.origPath ? <span className="gren">← {file.origPath}</span> : null}
      {onDiscard ? (
        <button
          className={'gdiscard' + (armed ? ' armed' : '') + (discarding || deleting ? ' busy' : '')}
          disabled={discarding || deleting}
          title={discardHint}
          aria-label="撤销修改"
          onClick={(e) => {
            // 行本身是「打开 diff」的点击区，按钮必须拦住冒泡
            e.stopPropagation();
            if (discarding || deleting) return;
            if (!armed) {
              setArmed(true);
              return;
            }
            setArmed(false);
            onDiscard(file);
          }}
        >
          {discarding || deleting ? <span className="spinner" /> : IC.undo}
        </button>
      ) : null}
      <Stat file={file} />
    </div>
  );
}

const CTX_W = 190;

/**
 * 文件行的右键菜单：「添加到 .gitignore」与「删除文件」。
 * .gitignore 对已跟踪文件置灰 —— 只影响未跟踪文件，点了也不会让改动消失，不如当场说明。
 * 删除是把整个条目从磁盘移除：未跟踪条目不可恢复，所以第一下只变红，4 秒内再点一次才真的删。
 * 未跟踪目录在清单里是单行 `dir/`，删除即连同其中内容一起删，文案与确认态要写明这是文件夹。
 */
function FileContextMenu({ menu, onClose, onIgnore, onDelete }) {
  const ref = useRef(null);
  const tracked = !menu.file.untracked;
  const isDir = menu.file.path.endsWith('/');
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  useEffect(() => {
    const close = () => onClose();
    const onDown = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      close();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [onClose]);

  const left = Math.max(8, Math.min(menu.left, window.innerWidth - CTX_W - 8));
  const top = Math.max(8, Math.min(menu.top, window.innerHeight - (onIgnore && onDelete ? 78 : 44)));

  return (
    <div
      className="pmenu-pop fmenu"
      ref={ref}
      style={{ left, top, width: CTX_W }}
      role="menu"
      onClick={(e) => e.stopPropagation()}
    >
      {onIgnore ? (
        <button
          className="pmenu-item"
          role="menuitem"
          disabled={tracked}
          title={tracked ? '该文件已被 git 跟踪，.gitignore 只对未跟踪文件生效' : '选择 .gitignore 并写入忽略规则'}
          onClick={() => {
            onClose();
            onIgnore(menu.file);
          }}
        >
          <span className="ico">{IC.plus}</span>
          添加到 .gitignore
        </button>
      ) : null}
      {onDelete ? (
        <button
          className={'pmenu-item pmenu-delete' + (armed ? ' armed' : '')}
          role="menuitem"
          title={
            armed
              ? isDir
                ? '再点一次确认删除文件夹（含其中全部内容，不可恢复）'
                : tracked
                  ? '再点一次确认删除（之后可用撤销恢复到 HEAD）'
                  : '再点一次确认删除（不可恢复）'
              : isDir
                ? '把该文件夹连同其中内容从磁盘删除'
                : '把该文件从磁盘直接删除'
          }
          onClick={() => {
            if (!armed) {
              setArmed(true);
              return;
            }
            onClose();
            onDelete(menu.file);
          }}
        >
          <span className="ico">{IC.trash}</span>
          {isDir
            ? armed
              ? '确认删除文件夹（不可恢复）'
              : '删除文件夹'
            : armed
              ? tracked
                ? '确认删除文件'
                : '确认删除（不可恢复）'
              : '删除文件'}
        </button>
      ) : null}
    </div>
  );
}

const BCTX_W = 220;

/**
 * 分支行的右键菜单：本地分支「删除分支」，仅远程分支「删除远程分支」。
 *
 * 删除不可逆（强删丢提交、远程删除影响协作者），所以沿用文件菜单的两步确认：
 * 第一下只把菜单项变红并改写文案，4 秒内再点一次才真的删。
 * 未合并的分支不禁用 —— 第二次点击直接走 -D，文案里写明会丢未合并提交。
 * 当前分支不给入口：用 aria-disabled 而不是 disabled，禁用的按钮在 Chromium 里
 * 收不到鼠标事件，title 提示就永远看不到；这里靠点击时 return 兜住。
 * 确认之后菜单不立刻关：删除期间要能看到转圈并挡住重复点击，请求结束再由这里关闭。
 */
function BranchContextMenu({ menu, onClose, onDelete, onDeleteRemote, onCheckout, deleting }) {
  const ref = useRef(null);
  const [armed, setArmed] = useState(false);
  const { branch, remoteOnly, isCurrent } = menu;
  const merged = !!branch.merged;
  const busy = deleting === branch.name;
  /** 后端删除是全局单锁：别的分支在删时这里也得挡住，否则点击会被静默丢弃 */
  const globalBusy = !!deleting;
  /** 已经点过确认（请求在途）：busy 从真回到假时关闭菜单 */
  const fired = useRef(false);

  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  useEffect(() => {
    if (busy) fired.current = true;
    else if (fired.current) onClose();
  }, [busy, onClose]);

  useEffect(() => {
    const close = () => onClose();
    const onDown = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      close();
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // 全局 Esc 也注册在 window 上：同一节点上 stopPropagation 拦不住已注册的其它监听，
      // 只有捕获阶段 + stopImmediatePropagation 才能保证「按 Esc 只关菜单，不收起右抽屉」
      e.stopImmediatePropagation();
      close();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [onClose]);

  const left = Math.max(8, Math.min(menu.left, window.innerWidth - BCTX_W - 8));
  const top = Math.max(8, Math.min(menu.top, window.innerHeight - 52));

  let label = '删除分支';
  let hint = '删除本地分支 ' + branch.name + '（已合并，提交仍留在当前分支）';
  if (remoteOnly) {
    label = armed ? '确认删除远程分支' : '删除远程分支';
    hint = 'git push ' + branch.remote + ' --delete ' + branch.base + '：会联网，协作者将看不到这条分支';
  } else if (isCurrent) {
    hint = '当前分支不能删除，先切换到其它分支';
  } else if (busy) {
    hint = '正在删除 ' + branch.name + '…';
  } else if (globalBusy) {
    hint = '另一个分支正在删除，请稍候';
  } else if (!merged) {
    label = armed ? '确认强制删除' : '删除未合并的分支';
    hint = armed ? '再点一次确认：该分支上未合并的提交会被丢弃，不可恢复' : '该分支有未合并到当前分支的提交，删除需要强制';
  } else if (armed) {
    label = '确认删除分支';
    hint = '再点一次确认删除本地分支 ' + branch.name;
  }

  return (
    <div className="pmenu-pop fmenu" ref={ref} style={{ left, top, width: BCTX_W }} role="menu" onClick={(e) => e.stopPropagation()}>
      {remoteOnly && onCheckout ? (
        <button
          className="pmenu-item"
          role="menuitem"
          aria-disabled={globalBusy}
          title={'把 ' + branch.name + ' 检出为本地分支（建立上游跟踪）并切过去'}
          onClick={() => {
            if (globalBusy) return;
            onClose();
            onCheckout(branch);
          }}
        >
          <span className="ico">{IC.branch}</span>
          检出到本地
        </button>
      ) : null}
      <button
        className={'pmenu-item pmenu-delete' + (armed ? ' armed' : '')}
        role="menuitem"
        aria-disabled={isCurrent || (globalBusy && !busy)}
        title={hint}
        onClick={() => {
          if (isCurrent || globalBusy) return;
          if (!armed) {
            setArmed(true);
            return;
          }
          if (remoteOnly) onDeleteRemote(branch.base, branch.remote);
          else onDelete(branch.name, { force: !merged });
        }}
      >
        <span className="ico">{busy ? <span className="spinner" /> : IC.trash}</span>
        {label}
      </button>
    </div>
  );
}

/**
 * 分支自身的元信息：差量、已合并、最近提交时间。
 * ahead/behind 只在有上游且非 0 时出现 —— 一排 ↑0↓0 只是噪声。
 */
function BranchMeta({ branch }) {
  return (
    <>
      {branch.merged ? <span className="tag merged">已合并</span> : null}
      {branch.gone ? <span className="tag dim" title="上游分支已被删除">上游已删</span> : null}
      {branch.ahead > 0 ? <span className="track up">↑{branch.ahead}</span> : null}
      {branch.behind > 0 ? <span className="track down">↓{branch.behind}</span> : null}
    </>
  );
}

/**
 * 分支行：名字 + 一句用途 + 行尾元信息（当前 / 已合并 / 差量 / 最近提交）。
 *
 * 中区只负责「看」：用途的补充与修改只发生在右面板，点这一行就打开它。
 * 元信息贴行尾、时间给固定宽度 —— 十几行扫下来，差量与时间要能对着读；
 * 切换是唯一的行内操作，悬停时占用时间那一格，不额外占位。
 */
function BranchRow({ branch, isCurrent, selected, remoteOnly, dirty, switching, checkingOut, singleBranch, onOpen, onSwitch, onCheckout, onContextMenu }) {
  const busy = switching === branch.name;
  const checking = checkingOut === branch.name;
  const when = fmtAgo(branch.committedAt) || fmtDateTime(branch.committedAt);
  const switchHint = remoteOnly
    ? '把 ' + branch.name + ' 检出为本地分支并切过去'
    : isCurrent
      ? '已经是当前分支'
      : dirty > 0
        ? '工作区有 ' + dirty + ' 个未提交改动，先提交或撤销再切换'
        : '切换到 ' + branch.name;

  return (
    <div
      className={
        'grow brow' + (isCurrent ? ' current' : '') + (selected ? ' active' : '') + (branch.note ? '' : ' no-note')
      }
      onClick={() => onOpen(branch)}
      onContextMenu={
        onContextMenu
          ? (e) => {
              e.preventDefault();
              onContextMenu(e, branch);
            }
          : undefined
      }
      role="button"
      tabIndex={0}
      title={branch.subject ? branch.subject : branch.name}
    >
      <span className="bead" />
      <span className="bname" title={branch.name}>
        {branch.name}
      </span>
      {branch.note ? (
        <span className="bnote" title={branch.note}>
          {branch.note}
        </span>
      ) : singleBranch ? null : (
        <span className="bnote bnote-blank" title="还没写用途，点这一行在右侧栏补充">
          未填写用途
        </span>
      )}
      <span className="btail">
        <span className="btags">
          {isCurrent ? <span className="tag">当前</span> : null}
          {remoteOnly ? <span className="tag dim">仅远程</span> : <BranchMeta branch={branch} />}
        </span>
        <span className="bgtime" title={fmtDateTime(branch.committedAt)}>
          {when}
        </span>
      </span>
      {remoteOnly ? (
        <span className="bacts">
          <button
            className="btn sm bswitch"
            disabled={!!switching || !!checkingOut}
            title={switchHint}
            onContextMenu={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (switching || checkingOut) return;
              onCheckout(branch);
            }}
          >
            {checking ? <span className="spinner" /> : null}
            {checking ? '检出中' : '检出'}
          </button>
        </span>
      ) : isCurrent ? null : (
        <span className="bacts">
          <button
            className="btn sm bswitch"
            disabled={dirty > 0 || !!switching}
            title={switchHint}
            onContextMenu={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (dirty > 0 || switching) return;
              onSwitch(branch.name);
            }}
          >
            {busy ? <span className="spinner" /> : null}
            {busy ? '切换中' : '切换'}
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * 修改记录 · 中区：「分支」分组。
 *
 * 标题行只做分组与计数，和「当前改动」「提交历史」保持一致：名字与用途都在展开后的行里，
 * 当前分支置顶并带「当前」徽标，其余按最近提交倒序（填了描述也不置顶，避免顺序抖动）。
 * 未填用途只在标题行统计，不逐行标红：提醒要「总量可见、局部不吵」。
 * 只有一个分支时用途可有可无：行内不出占位、标题不出计数，不做无意义的催促。
 */
function BranchGroup({
  branches,
  currentName,
  dirty,
  open,
  onToggle,
  sel,
  onOpen,
  onSwitch,
  onCheckout,
  switching,
  creating,
  deleting,
  onCreate,
  onDelete,
  onDeleteRemote
}) {
  const [remoteOpen, setRemoteOpen] = useState(false);
  /** 右键菜单：{ branch, remoteOnly, isCurrent, left, top } */
  const [menu, setMenu] = useState(null);
  const data = branches || { local: [], remote: [], headShort: null };
  const local = data.local || [];
  const remote = data.remote || [];
  // 只有一个分支时不需要靠用途区分谁是谁（与 ChangeDiff 右面板同一口径）
  const singleBranch = local.length + remote.length <= 1;
  const unfilled = local.filter((b) => !b.note).length;

  /** 右键不改变选中态：菜单只是行内操作，右面板留给左键 */
  const openMenu = (e, branch, remoteOnly) => {
    setMenu({ branch, remoteOnly, isCurrent: !remoteOnly && branch.name === currentName, left: e.clientX, top: e.clientY });
  };

  // 清单被刷新 / 切了项目：菜单里握着的是旧快照，关掉它，免得拿着旧名字去删
  useEffect(() => {
    setMenu(null);
  }, [branches, currentName]);

  return (
    <>
      <div
        className={'grow grp' + (open ? ' open' : '')}
        onClick={onToggle}
        role="button"
        tabIndex={0}
      >
        <Twisty open={open} />
        <span className="ico">{IC.branch}</span>
        <span className="gtitle">分支</span>
        {!currentName && data.headShort ? (
          <span className="gref" title="HEAD 没有指向任何分支，切换任意分支即可回到正常状态">
            游离 HEAD · {data.headShort}
          </span>
        ) : null}
        {!singleBranch && unfilled > 0 ? (
          <span className="unfilled-hint" title={unfilled + ' 个分支还没有写用途'}>
            {unfilled} 个未填用途
          </span>
        ) : null}
        <span
          className="gn"
          title={remote.length ? '本地 ' + local.length + ' 个 · 仅远程 ' + remote.length + ' 个' : null}
        >
          {local.length}
        </span>
        {/* 新建分支：入口跟着分组标题走，与「当前改动」标题行的按钮同构；拦住冒泡免得顺带折叠 */}
        {onCreate ? (
          <div className="gactions" onClick={(e) => e.stopPropagation()}>
            <span className="ctx-tip" title={creating ? '正在新建分支…' : '新建分支（可指定起点，创建后直接切换）'}>
              <button className="btn sm" disabled={!!creating || !!switching} aria-label="新建分支" onClick={onCreate}>
                {creating ? <span className="spinner" /> : IC.plus}
              </button>
            </span>
          </div>
        ) : null}
      </div>

      {open ? (
        !local.length && !remote.length ? (
          <div className="gstate sm">还没有任何分支</div>
        ) : (
          <>
            {dirty > 0 ? (
              <div className="gdirty-hint">
                {IC.alert}
                工作区有 {dirty} 个未提交改动，切换分支已禁用 — 先提交或撤销
              </div>
            ) : null}
            <div className="gchildren">
              {local.map((b) => (
                <BranchRow
                  key={b.name}
                  branch={b}
                  isCurrent={b.name === currentName}
                  selected={!!sel && sel.kind === 'branch' && sel.name === b.name}
                  remoteOnly={false}
                  dirty={dirty}
                  switching={switching}
                  checkingOut={creating}
                  singleBranch={singleBranch}
                  onOpen={onOpen}
                  onSwitch={onSwitch}
                  onContextMenu={(e, b) => openMenu(e, b, false)}
                />
              ))}
              {remote.length ? (
                <>
                  <div
                    className="grow grp rgrp"
                    onClick={() => setRemoteOpen((v) => !v)}
                    role="button"
                    tabIndex={0}
                    title="只在远程存在、本地还没有同名分支"
                  >
                    <Twisty open={remoteOpen} />
                    <span className="gtitle">远程分支</span>
                    <span className="gn">{remote.length}</span>
                  </div>
                  {remoteOpen ? (
                    <div className="gchildren">
                      {remote.map((b) => (
                        <BranchRow
                          key={b.name}
                          branch={b}
                          isCurrent={false}
                          selected={!!sel && sel.kind === 'branch' && sel.name === b.name}
                          remoteOnly
                          dirty={dirty}
                          switching={switching}
                          checkingOut={creating}
                          singleBranch={singleBranch}
                          onOpen={onOpen}
                          onSwitch={onSwitch}
                          onCheckout={onCheckout}
                          onContextMenu={(e, b) => openMenu(e, b, true)}
                        />
                      ))}
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          </>
        )
      ) : null}
      {menu ? (
        <BranchContextMenu
          key={menu.branch.name}
          menu={menu}
          onClose={() => setMenu(null)}
          onDelete={onDelete}
          onDeleteRemote={onDeleteRemote}
          onCheckout={onCheckout}
          deleting={deleting}
        />
      ) : null}
    </>
  );
}

function Twisty({ open }) {
  return <span className={'gtw' + (open ? ' open' : '')}>{IC.chev}</span>;
}

/**
 * 合计增删行数（「当前改动」标题行 / 每条提交行）：沿用文件行的 `.gstat` 样式，
 * 字重跟随所在行。两边都是 0（纯二进制 / 合并提交 / 远程提交还没取到）时不渲染。
 */
function TotalStat({ added, removed, title }) {
  const a = added || 0;
  const d = removed || 0;
  if (!a && !d) return null;
  return (
    <span className="gstat" title={title}>
      {a ? <span className="add">+{a}</span> : null}
      {d ? <span className="del">-{d}</span> : null}
    </span>
  );
}

/**
 * 提交行：中区只列提交信息，点击后在右面板查看该提交的说明与文件清单。
 * isRemote：该提交只在远程（本地还没有），整行置灰；
 * 引用徽标优先显示上游名（提交恰好是上游头），否则退回 %D 的第一个引用。
 * tag 单独用琥珀色徽标，最多显示两个（多的折成 +N，title 给全量）：
 * 点它就是「按这个版本看历史」，这是回看某次发版内容最直接的入口。
 */
const TAG_SHOW_MAX = 2;

function CommitNode({ commit, isRemote, sel, remoteSha, remoteUpstream, onOpenCommit, onOpenTag, activeTag }) {
  const isRemoteTip = !!remoteSha && commit.sha === remoteSha;
  // tag 已经有自己的徽标了：引用位置跳过 `tag: x`，否则同一个标签会出现两次（琥珀 + 灰）
  const branchRef = commit.refs.find((r) => !/^tag:\s*/i.test(r)) || null;
  const refLabel = isRemoteTip ? remoteUpstream : branchRef;
  const viewing = !!sel && sel.kind === 'commit-info' && sel.sha === commit.sha;
  const tags = commit.tags || [];
  const shown = tags.slice(0, TAG_SHOW_MAX);
  const rest = tags.slice(TAG_SHOW_MAX);
  return (
    <div
      className={'grow gcmt' + (isRemote ? ' remote' : '') + (viewing ? ' active' : '')}
      onClick={() => onOpenCommit(commit.sha)}
      role="button"
      tabIndex={0}
      title={[commit.subject, commit.author, commit.refs.join(' '), fmtDateTime(commit.committedAt)]
        .filter(Boolean)
        .join(' · ')}
    >
      <span className="gsha">{commit.shortSha}</span>
      <span className="gsubj">{commit.subject}</span>
      {/* 这次提交自己的改动量：合并提交、纯二进制提交没有行数，不渲染 */}
      <TotalStat added={commit.added} removed={commit.removed} title="本次提交改动（不含合并提交与二进制文件）" />
      {shown.map((t) => (
        <button
          key={t}
          className={'tchip' + (activeTag === t ? ' on' : '')}
          title={'按标签 ' + t + ' 查看这版提交历史'}
          onClick={(e) => {
            e.stopPropagation();
            if (onOpenTag) onOpenTag(t);
          }}
        >
          {IC.tag}
          {t}
        </button>
      ))}
      {rest.length ? (
        <span className="tchip more" title={rest.join('、')}>
          +{rest.length}
        </span>
      ) : null}
      {refLabel ? <span className={'gref' + (isRemoteTip ? ' remote' : '')}>{refLabel}</span> : null}
      <span className="gtime">{fmtDateTime(commit.committedAt)}</span>
    </div>
  );
}

/**
 * 修改记录 · 中区提交树：`当前改动` 与 `提交历史` 两个组节点，平铺列表 + 缩进连线。
 * 「当前改动」标题行右侧由上层注入操作按钮（提交 / 刷新 / 拉取 / 推送 / 访问远程仓库）。
 * 提交历史里「远程有、本地还没有」的提交置灰列在最前面，用分隔行标出远程头的位置。
 * 点提交 / 文件都由上层切换右面板内容。
 */
export default function GitPanel({
  changes,
  commits,
  remote,
  branches,
  branchSwitching,
  branchCreating,
  branchDeleting,
  onOpenBranch,
  onSwitchBranch,
  onCheckoutRemote,
  onCreateBranch,
  onDeleteBranch,
  onDeleteRemoteBranch,
  tagView,
  onOpenTag,
  onCloseTag,
  onLoadMoreTag,
  hasMore,
  loading,
  loadingMore,
  unavailable,
  error,
  openGroups,
  onToggleGroup,
  sel,
  onOpenCommit,
  onOpenFile,
  onDiscardFile,
  discardingPath,
  onDeleteFile,
  deletingPath,
  onIgnoreFile,
  onLoadMore,
  actions
}) {
  const [menu, setMenu] = useState(null);
  if (loading) {
    return (
      <div className="gstate">
        <span className="spinner" />
        正在读取 git 信息…
      </div>
    );
  }
  if (unavailable) return <div className="gstate">未检测到 git，无法读取提交历史与改动。</div>;
  // 读取失败但还有上次的快照：内容交给上层保留，错误只在上方提示条里出现
  if (error && (!changes || !changes.isRepo)) return <div className="gstate">读取 git 信息失败：{error}</div>;
  if (!changes || !changes.isRepo) return <div className="gstate">该项目不是 git 仓库。</div>;

  const counts = changes.counts || { total: 0 };
  const openWk = !!openGroups.working;
  const openCm = !!openGroups.commits;
  const remoteCommits = remote && remote.hasUpstream ? remote.commits || [] : [];
  const remoteBehind = remote && remote.hasUpstream ? remote.behind || 0 : 0;
  const remoteSha = remote && remote.hasUpstream ? remote.sha : null;
  const remoteUpstream = remote && remote.hasUpstream ? remote.upstream : null;

  const node = (c, isRemote) => (
    <CommitNode
      key={c.sha}
      commit={c}
      isRemote={isRemote}
      sel={sel}
      remoteSha={remoteSha}
      remoteUpstream={remoteUpstream}
      onOpenCommit={onOpenCommit}
      onOpenTag={onOpenTag}
      activeTag={tagView ? tagView.tag : null}
    />
  );

  return (
    <>
      <div className="gtree">
      <div
        className={'grow grp' + (openWk ? ' open' : '')}
        onClick={() => onToggleGroup('working')}
        role="button"
        tabIndex={0}
      >
        <Twisty open={openWk} />
        <span className="ico">{IC.git}</span>
        <span className="gtitle">当前改动</span>
        {/* 有改动才显示合计；工作区干净时整块不出现 */}
        {counts.total > 0 ? (
          <TotalStat
            added={counts.added}
            removed={counts.removed}
            title={'未提交改动合计（' + counts.total + ' 个文件，不含二进制文件）'}
          />
        ) : null}
        <span className="gn">{counts.total}</span>
        {actions ? (
          // 按钮在可点击的整行里，拦住冒泡，免得点按钮顺带折叠分组
          <div className="gactions" onClick={(e) => e.stopPropagation()}>
            {actions}
          </div>
        ) : null}
      </div>

      {openWk ? (
        changes.clean ? (
          <div className="gstate sm">工作区干净，没有未提交的改动</div>
        ) : (
          <div className="gchildren">
            {changes.files.map((f) => (
              <FileRow
                key={f.path + '|' + (f.origPath || '')}
                file={f}
                active={!!sel && sel.kind === 'working' && sel.path === f.path}
                discarding={discardingPath === f.path}
                deleting={deletingPath === f.path}
                onClick={() => onOpenFile(f)}
                onDiscard={onDiscardFile}
                onContextMenu={
                  onIgnoreFile || onDeleteFile
                    ? (e, file) => setMenu({ file, left: e.clientX, top: e.clientY })
                    : undefined
                }
              />
            ))}
          </div>
        )
      ) : null}

      <BranchGroup
        branches={branches}
        currentName={changes.branch || null}
        dirty={counts.total || 0}
        open={!!openGroups.branches}
        onToggle={() => onToggleGroup('branches')}
        sel={sel}
        onOpen={onOpenBranch}
        onSwitch={onSwitchBranch}
        onCheckout={onCheckoutRemote}
        switching={branchSwitching}
        creating={branchCreating}
        deleting={branchDeleting}
        onCreate={onCreateBranch}
        onDelete={onDeleteBranch}
        onDeleteRemote={onDeleteRemoteBranch}
      />

      <div
        className={'grow grp' + (openCm ? ' open' : '')}
        onClick={() => onToggleGroup('commits')}
        role="button"
        tabIndex={0}
      >
        <Twisty open={openCm} />
        <span className="ico">{IC.commit}</span>
        <span className="gtitle">提交历史</span>
        {tagView ? (
          // 筛选态：把「当前分支」换成版本筛选条，点 × 回到分支历史
          <span className="gtagfilter" title={'正在查看标签 ' + tagView.tag + ' 之前的提交'}>
            {IC.tag}
            {tagView.tag}
            <button
              className="gtagfilter-x"
              aria-label="清除版本筛选"
              title="回到当前分支的提交历史"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTag();
              }}
            >
              {IC.x}
            </button>
          </span>
        ) : changes.branch ? (
          <span className="gref">{changes.branch}</span>
        ) : null}
        <span className="gn">{tagView ? tagView.commits.length : commits.length + remoteCommits.length}</span>
      </div>

      {openCm ? (
        tagView ? (
          <>
            {tagView.loading ? (
              <div className="gstate sm">
                <span className="spinner" />
                正在读取 {tagView.tag} 的提交…
              </div>
            ) : tagView.error ? (
              <div className="gstate sm">{tagView.error}</div>
            ) : tagView.commits.length === 0 ? (
              <div className="gstate sm">这个标签之前还没有本项目路径内的提交</div>
            ) : (
              <div className="gchildren">
                {tagView.commits.map((c) => (
                  <CommitNode
                    key={c.sha}
                    commit={c}
                    isRemote={false}
                    sel={sel}
                    remoteSha={null}
                    remoteUpstream={null}
                    onOpenCommit={onOpenCommit}
                    onOpenTag={onOpenTag}
                    activeTag={tagView.tag}
                  />
                ))}
              </div>
            )}
            {!tagView.loading && tagView.hasMore ? (
              <div className="gmore">
                <button className="btn sm" disabled={tagView.loadingMore} onClick={onLoadMoreTag}>
                  {tagView.loadingMore ? '加载中…' : '加载更多'}
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <>
            {commits.length === 0 && remoteCommits.length === 0 ? (
              <div className="gstate sm">还没有任何提交</div>
            ) : (
              <>
                {remoteCommits.length > 0 ? (
                  <>
                    <div className="gchildren">{remoteCommits.map((c) => node(c, true))}</div>
                    <div className="gdivider">
                      <span>
                        远程在此 · {remoteUpstream}
                        {remote.truncated ? ' · 仅显示最近 ' + remoteCommits.length + ' 个' : ''}
                      </span>
                    </div>
                  </>
                ) : remoteBehind > 0 ? (
                  <div className="gstate sm">远程领先 {remoteBehind} 个提交，但都不在本项目路径范围内</div>
                ) : null}

                {commits.length > 0 ? <div className="gchildren">{commits.map((c) => node(c, false))}</div> : null}
              </>
            )}

            {commits.length > 0 && hasMore ? (
              <div className="gmore">
                <button className="btn sm" disabled={loadingMore} onClick={onLoadMore}>
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              </div>
            ) : null}
          </>
        )
      ) : null}
      </div>
      {menu ? (
        <FileContextMenu
          key={menu.file.path}
          menu={menu}
          onClose={() => setMenu(null)}
          onIgnore={onIgnoreFile}
          onDelete={onDeleteFile}
        />
      ) : null}
    </>
  );
}
