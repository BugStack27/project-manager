/**
 * 前端原生通道适配层：把原来的 HTTP 请求换成 IPC 调用。
 * 错误形状保持旧约定（err.status / err.code），调用方无需修改。
 */

async function call(method, params) {
  if (typeof window === 'undefined' || !window.pm) {
    throw new Error('原生通道不可用：请通过桌面应用打开，而不是浏览器');
  }
  const res = await window.pm.invoke(method, params || {});
  if (!res || res.ok !== true) {
    const err = new Error((res && res.message) || '调用失败');
    err.status = res && res.status;
    err.code = res && res.code;
    throw err;
  }
  return res.data;
}

export const api = {
  projects: (includeArchived) => call('projects', { includeArchived: !!includeArchived }),
  project: (id) => call('project', { id }),
  /** Android 项目的启动图标（dataURL）：按需取，不进项目列表轮询 */
  projectIcon: (id) => call('projectIcon', { id }),
  createProject: (data) =>
    call('createProject', {
      name: data.name,
      path: data.path,
      aiScout: data.aiScout !== false,
      /** true / false 为项目自定义，null 表示跟随全局的启动自动拉取设置 */
      autoPull: typeof data.autoPull === 'boolean' ? data.autoPull : null
    }),
  updateProject: (id, patch) => call('updateProject', { id, patch }),
  /** 把源项目的规则批量追加到其他项目：ruleIds 为空表示全部规则，重复条目由服务端跳过 */
  applyRules: (sourceProjectId, ruleIds, targetProjectIds) =>
    call('applyRules', {
      sourceProjectId,
      ruleIds: Array.isArray(ruleIds) ? ruleIds : null,
      targetProjectIds: Array.isArray(targetProjectIds) ? targetProjectIds : []
    }),
  /**
   * 侧栏排列：entries 按显示顺序给出顶层条目，
   * [{ projectId } | { groupId, ids }]——未分组项目与分组在同一条序列里混排
   */
  arrangeProjects: (entries) =>
    call('arrangeProjects', { entries: Array.isArray(entries) ? entries : [] }),
  /** 项目分组：新建（可同时选定成员）/ 重命名 / 删除（删除后组内项目回到未分组，不删项目） */
  createGroup: (name, projectIds) =>
    call('createGroup', { name, projectIds: Array.isArray(projectIds) ? projectIds : [] }),
  renameGroup: (id, name) => call('renameGroup', { id, name }),
  deleteGroup: (id) => call('deleteGroup', { id }),
  archiveProject: (id) => call('archiveProject', { id }),
  /** 彻底移除登记：只删项目及其需求 / 命令 / 运行日志，不动磁盘上的代码目录；仅限已归档项目 */
  deleteProject: (id) => call('deleteProject', { id }),
  revealProject: (id) => call('revealProject', { id }),
  ides: (refresh) => call('ides', { refresh: !!refresh }),
  /** 切换某个项目偏好的 IDE（只记选择，不拉起窗口） */
  setProjectIde: (id, ideId) => call('setProjectIde', { id, ideId }),
  openInIde: (id, ideId) => call('openInIde', { id, ideId }),
  openInTerminal: (id) => call('openInTerminal', { id }),
  /** 版本与平台：侧栏品牌区的版本号用（domain 层不引 electron，值由主进程注入） */
  appInfo: () => call('appInfo', {}),

  /** 备份与恢复：列出每日快照与手动安全备份；恢复会覆盖 db.json 并自动重启应用 */
  backups: () => call('backups', {}),
  restoreBackup: (name) => call('restoreBackup', { name }),
  /** 启动自检：数据文件损坏时 corrupted 为 true，界面顶部提示并引导恢复备份 */
  dataStatus: () => call('dataStatus', {}),
  /** 在系统文件管理器中打开数据目录（db.json / backups / runs） */
  revealDataDir: () => call('revealDataDir', {}),

  pickFolder: (initial) => call('pickFolder', { initial: initial || '' }),
  pickScript: (initial) => call('pickScript', { initial: initial || '' }),

  mcpInfo: () => call('mcpInfo', {}),
  /**
   * 重试启动 MCP 服务：返回与 mcpInfo 同形状。
   * url 非空即成功；仍未起来时 error 给 { code, port, message }（端口被占用时 code=EADDRINUSE）。
   */
  mcpRetry: () => call('mcpRetry', {}),
  /** 远程通道状态（只读）：手机端通信开着时才会去起隧道，这里给界面一个失败可重试的出口 */
  tunnelInfo: () => call('tunnelInfo', {}),
  tunnelRetry: () => call('tunnelRetry', {}),
  /** 取接入说明与当前巡检手册版本（对外只暴露版本，不暴露提示词存放位置） */
  scoutPrompt: () => call('scoutPrompt', {}),
  /** 执行 agent 的接入说明（取 worker 手册 → 按手册取单干活） */
  workerPrompt: () => call('workerPrompt', {}),
  /** Agent 注册表：界面按名称展示，复制接入说明时用 AgentID */
  agents: () => call('agents', {}),
  /** client / skillDirs 可选：从「检测到的客户端」一键登记时带上，自定义 Agent 留空 */
  createAgent: (name, client, skillDirs) =>
    call('createAgent', {
      name,
      client: client || null,
      skillDirs: Array.isArray(skillDirs) ? skillDirs : []
    }),
  deleteAgent: (id) => call('deleteAgent', { id }),
  /** 整表替换某个 Agent 的技能目录（只影响扫描范围与展示，不改 AgentID） */
  setAgentSkillDirs: (id, dirs) => call('setAgentSkillDirs', { id, dirs }),
  /** 本机装了哪些客户端（候选列表，不自动建 Agent、不扫技能） */
  clients: () => call('clients', {}),

  /**
   * 手机端通信：设置 + 会话 + 二维码 SVG + PushGo 通道实时状态。
   * 通道连接是进程级资源（与 mcpInfo 同类），不进领域能力表。
   */
  mobileInfo: () => call('mobileInfo', {}),
  /** 只读通道状态：页面级提示条用（判断是否需要重新配对），不触发联网 */
  mobileAlert: () => call('mobileAlert', {}),
  /** 开关 / PushGo 网关；只写这两项，会话用 mobileRotate 换 */
  saveMobileSettings: (patch) => call('saveMobileSettings', { patch }),
  /** 换一套频道 + 密码：旧会话立即作废，手机端需重新扫码 */
  mobileRotate: () => call('mobileRotate', {}),

  /**
   * 本机技能清单（只有被添加的 Agent 的目录会被扫）：输入框 `/` 补全与卡片展示用。
   * 每条技能带 `agents`（归哪些 Agent），只回答「技能在哪」，不回答「会不会」。
   */
  skills: () => call('skills', {}),
  /** 重新扫描各客户端 skills 目录（装了新技能后不用重启） */
  rescanSkills: () => call('rescanSkills', {}),
  /** 单条技能：查不到也返回 found:false，界面据此显示失效态 */
  skill: (id) => call('skill', { id }),

  requirements: (id) => call('requirements', { id }),
  pendingRequirements: (id) => call('pendingRequirements', { id }),
  /** 事件日志查询：projectId / deletedOnly / category / type / actorKind / from / to / before / limit */
  events: (params) => call('events', params || {}),
  /** 全局搜索：项目 / 需求 / 运行日志 / 提交，每组默认返回 5 条 */
  globalSearch: (q, limit) => call('globalSearch', { q, limit }),
  requirementTimeline: (rid, before, limit) => call('requirementTimeline', { rid, before, limit }),
  notificationSettings: () => call('notificationSettings', {}),
  saveNotificationSettings: (patch) => call('saveNotificationSettings', { patch }),
  /** 代码同步设置：autoPullOnLaunch（启动时自动拉取的总开关） */
  gitSettings: () => call('gitSettings', {}),
  saveGitSettings: (patch) => call('saveGitSettings', { patch }),
  /**
   * 立刻跑一轮自动拉取：设置弹窗里的「一键拉取」用。
   * force=true 表示不受「启动自动拉取」总开关拦截；
   * projectIds 传当前有更新的项目，只同步这几个仓库，已是最新的不重复拉。
   */
  autoPullNow: (force, projectIds) => call('autoPullNow', { trigger: 'manual', force: !!force, projectIds }),
  /** 自动拉取状态：running / last（最近一轮结果）/ progress（运行期间的逐项目进度） */
  autoPullStatus: () => call('autoPullStatus', {}),
  /**
   * 远程巡检：后台按间隔 fetch 一轮，把「落后上游多少」放进领域层缓存，
   * gitSummary 只读这份缓存（侧栏的灯不因联网而卡住）。
   * force=true 用于「立即检查」：手动点下去就说明此刻想联网，不受总开关拦截。
   */
  remoteCheckNow: () => call('remoteCheckNow', { trigger: 'manual', force: true }),
  remoteCheckStatus: () => call('remoteCheckStatus', {}),
  /** 启动自动拉取结果：主进程在后台拉完后推 pm:auto-pull */
  onAutoPull: (cb) => (window.pm && window.pm.onAutoPull ? window.pm.onAutoPull(cb) : () => {}),
  createRequirement: (id, data) => call('createRequirement', { id, data }),
  updateRequirement: (rid, patch) => call('updateRequirement', { rid, patch }),
  deleteRequirement: (rid) => call('deleteRequirement', { rid }),
  /**
   * 归档已完成的需求：记录写进数据目录的 archive/<项目id>/ 并从 db.json 移除，
   * 之后列表、计数都不再包含它。一次可归档多条，并归入同一个分组（groupId 或 groupName，
   * 都不给就是「未分组」）。只有 done 可归档，其余状态返回 409 not_archivable。
   */
  archiveRequirements: (rids, group) =>
    call('archiveRequirements', {
      rids: Array.isArray(rids) ? rids : [rids],
      groupId: (group && group.groupId) || null,
      groupName: (group && group.groupName) || null,
      note: (group && group.note) || null
    }),
  /** 已归档概览：只读该项目索引，返回分组与条数（不打开任何需求文件） */
  archiveOverview: (projectId) => call('archiveOverview', { projectId }),
  /** 某个分组的归档行（分页）：groupId 为空即未分组 */
  archiveItems: (projectId, groupId, offset, limit) =>
    call('archiveItems', { projectId, groupId: groupId || null, offset: offset || 0, limit: limit || 100 }),
  /** 一条归档需求的全文：点开才读单个文件 */
  archiveBody: (projectId, rid) => call('archiveBody', { projectId, rid }),
  /** 归档弹窗的现有分组列表（不做版本推断） */
  archiveSuggestions: (projectId) => call('archiveSuggestions', { projectId }),
  /** 关闭已归档弹窗：释放主进程的索引缓存与正文 LRU */
  releaseArchiveCache: () => call('releaseArchiveCache', {}),
  /** 恢复一条已归档需求：写回需求列表并删除归档文件；原项目已移除时 409 project_missing */
  restoreRequirement: (rid, projectId) => call('restoreRequirement', { rid, projectId }),
  /**
   * note 传了（含空串）就整体替换原备注，不传则保留——完成/拒绝时用来覆盖过时的 AI 备注。
   * feedback 用于打回（待审核 → 进行中）与撤销重开（→ 未开始），存独立字段并随 /claim 与详情返回给 agent。
   */
  setRequirementStatus: (rid, status, note, feedback) =>
    call('setRequirementStatus', { rid, status, note, feedback }),
  /**
   * 解锁项目：给进行中的需求签一张一次性通行证，`/next` 下一轮才会把这条任务还给认领人。
   * 不点解锁，任何 agent（含认领人自己）都派不进这个项目 —— 项目锁就是这么生效的。
   */
  unlockRequirement: (rid) => call('unlockRequirement', { rid }),
  /** 收回还没被取走的通行证（误点 / 想让 agent 先别动这个项目） */
  relockRequirement: (rid) => call('relockRequirement', { rid }),
  /**
   * 回答 agent 的提问：写进往返记录并清掉这一条待回答标记，原 agent 下一轮 /next 会读到。
   * `qid` 指定答哪一条；一条需求只挂一条时可以省略。
   */
  answerRequirement: (rid, text, qid) => call('answerRequirement', { rid, text, qid }),

  commands: (id) => call('commands', { id }),
  /** 新增命令时的推荐：识别项目类型（package.json / pom.xml…）并给出常见命令 */
  commandSuggestions: (id) => call('commandSuggestions', { id }),
  createCommand: (id, data) => call('createCommand', { id, data }),
  updateCommand: (cid, patch) => call('updateCommand', { cid, patch }),
  deleteCommand: (cid) => call('deleteCommand', { cid }),
  startCommand: (cid) => call('startCommand', { cid }),
  stopCommand: (cid) => call('stopCommand', { cid }),
  /** 跨项目停掉全部运行中命令：恢复备份被拦截时的「全部停止并重试」用 */
  stopAllCommands: () => call('stopAllCommands', {}),
  commandStatus: (cid) => call('commandStatus', { cid }),
  commandRuns: (cid) => call('commandRuns', { cid }),
  logs: (cid, runId) => call('logs', { cid, runId }),

  gitSummary: () => call('gitSummary', {}),
  /** 跨项目统计：since/until 为 YYYY-MM-DD（本地自然日） */
  gitActivity: (since, until) => call('gitActivity', { since, until }),
  /** 统计页提交明细：区间内提交（按项目聚合）；projectIds 为数组只看这些项目，为空表示全部 */
  gitActivityCommits: (since, until, projectIds) =>
    call('gitActivityCommits', { since, until, projectIds: Array.isArray(projectIds) ? projectIds : null }),
  /** 提交历史；ref 有值时只看该 tag 可达的历史（按版本查看） */
  gitCommits: (id, limit, skip, ref) => call('gitCommits', { id, limit, skip, ref: ref || '' }),
  gitChanges: (id) => call('gitChanges', { id }),
  /** 分支清单（含本机用途描述、上游差量、是否已合并到当前分支） */
  gitBranches: (id) => call('gitBranches', { id }),
  /**
   * 新建分支并切过去：start 为本地起点分支；remote + base 表示从远程分支检出（建立上游跟踪）。
   * 工作区脏不会被拒（git 会把改动带走），只有起点与脏文件冲突时后端才报 dirty_worktree。
   */
  gitBranchCreate: (id, name, opts) =>
    call('gitBranchCreate', {
      id,
      name,
      start: (opts && opts.start) || '',
      remote: (opts && opts.remote) || '',
      base: (opts && opts.base) || ''
    }),
  /** 首次推送当前分支并建立上游（push -u）：只用于还没有上游的分支 */
  gitPushUpstream: (id, remote, branch) => call('gitPushUpstream', { id, remote, branch }),
  /** 在指定提交上打本地标签（不推送） */
  gitTagCreate: (id, name, sha) => call('gitTagCreate', { id, name, sha }),
  /** 删除标签：remote 有值同时删远程那一条（联网） */
  gitTagDelete: (id, name, remote) => call('gitTagDelete', { id, name, remote: remote || '' }),
  /** 删除本地分支；force=true 用 -D 强删（会丢未合并提交，界面侧两步确认） */
  gitDeleteBranch: (id, name, force) => call('gitDeleteBranch', { id, name, force: !!force }),
  /** 删除远程分支（联网）：只删 `<remote>/<name>` 这一条 ref，不碰本地同名分支 */
  gitDeleteRemoteBranch: (id, name, remote) => call('gitDeleteRemoteBranch', { id, name, remote }),
  /** 写分支用途描述；note 为空串等于删除该记录 */
  gitSetBranchNote: (id, name, note) => call('gitSetBranchNote', { id, name, note }),
  /** 某个分支的最近提交（右面板分支详情按需拉） */
  gitBranchCommits: (id, name, limit) => call('gitBranchCommits', { id, name, limit }),
  /** 切换到本地分支：工作区脏会被拒绝（409 dirty_worktree） */
  gitCheckout: (id, name) => call('gitCheckout', { id, name }),
  /**
   * 「添加到 .gitignore」的候选：existing 为已存在的（最近的优先），
   * create 为没有既有文件时可新建的目录；每项都带将要写入的规则行 rule。
   */
  gitIgnoreTargets: (id, path) => call('gitIgnoreTargets', { id, path }),
  /** 往选中的 .gitignore 追加忽略规则；重复写入返回 already: true */
  gitAddIgnore: (id, path, target) => call('gitAddIgnore', { id, path, target }),
  /** fetch=true 先静默抓取；force=true 跳过巡检缓存强制联网（刷新按钮用） */
  gitRemote: (id, fetch, force) => call('gitRemote', { id, fetch: !!fetch, force: !!force }),
  gitPull: (id) => call('gitPull', { id }),
  gitPush: (id) => call('gitPush', { id }),
  /**
   * 自动暂存项目目录内的全部改动后提交到本地（不推送）；
   * requirementId 有值时，提交成功后把新提交的 hash 记到那条需求上
   */
  gitCommit: (id, message, requirementId) => call('gitCommit', { id, message, requirementId }),
  /** 用系统浏览器打开远程仓库地址（只放行 http/https） */
  openUrl: (url) => call('openUrl', { url }),
  gitDiff: (id, path, untracked) => call('gitDiff', { id, path, untracked: !!untracked }),
  /** 撤销单个文件的改动：未跟踪文件直接删除，其余恢复到 HEAD；不可恢复 */
  gitDiscard: (id, path) => call('gitDiscard', { id, path }),
  /** 直接删除「当前改动」里的单个文件（整个文件从磁盘移除）；不可恢复 */
  gitDelete: (id, path) => call('gitDelete', { id, path }),
  gitCommitFiles: (id, sha) => call('gitCommitFiles', { id, sha }),
  gitCommitDiff: (id, sha, path) => call('gitCommitDiff', { id, sha, path }),

  /**
   * 证据坐标的悬停预览：读项目内某个文件的一段内容。
   * 只读、只在项目根内，路径来自需求备注，越界由主进程拒绝。
   */
  fileSnippet: (id, path, line, end, full) => call('fileSnippet', { id, path, line, end, full: !!full }),

  /**
   * 项目文件与目录清单：需求正文「@ 引用文件」的候选补全用。只读、只在项目根内，
   * 返回 { files:[{path, directory}], truncated, source }；密钥 / 依赖目录不在其中。
   */
  projectFiles: (id) => call('projectFiles', { id }),
  /** 目录的一级条目（目录引用悬停卡）：只读、只认项目根内，跳过依赖/版本库目录，限 200 条 */
  projectDir: (id, path) => call('projectDir', { id, path }),
  /** 用系统默认程序打开项目内的一个文件或目录（引用 chip 点击）；越界 / 密钥由主进程拒绝 */
  revealFile: (id, path) => call('revealFile', { id, path }),

  /**
   * 退出询问不是领域方法，走独立的事件通道而不是 call()：
   * 主进程在 before-quit 时推 pm:quit-ask，界面画完用 answerQuit 回 'detach' | 'stop' | 'cancel'。
   */
  onQuitAsk: (cb) => (window.pm && window.pm.onQuitAsk ? window.pm.onQuitAsk(cb) : () => {}),
  answerQuit: (mode) =>
    window.pm && window.pm.answerQuit ? window.pm.answerQuit(mode) : Promise.resolve(),
  /** 通知/审计点击后的统一跳转；浏览器预览下退化为空订阅 */
  onNavigate: (cb) => (window.pm && window.pm.onNavigate ? window.pm.onNavigate(cb) : () => {})
};
