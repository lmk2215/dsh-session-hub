import path from 'node:path';
import {
  createRelayUserMessage,
  extractContentText,
  normalizeProjectKey,
  sanitizeAlias,
  truncateText,
  untilAborted,
} from './utils.js';

export const DEFAULT_CONFIG = Object.freeze({
  defaultAutoReport: true,
  strictProjectScope: true,
  maxPairMessagesPerWindow: 12,
  rateLimitWindowMs: 30_000,
  autoReportDebounceMs: 450,
  maxAutoReportChars: 2400,
  injectContextCard: true,
  enableWebPanel: true,
});

export class HubError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'HubError';
    this.code = code;
    this.details = details;
  }
}

export function resolveConfig(rawConfig = {}) {
  const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  return {
    defaultAutoReport: typeof cfg.defaultAutoReport === 'boolean' ? cfg.defaultAutoReport : DEFAULT_CONFIG.defaultAutoReport,
    strictProjectScope: typeof cfg.strictProjectScope === 'boolean' ? cfg.strictProjectScope : DEFAULT_CONFIG.strictProjectScope,
    maxPairMessagesPerWindow:
      Number.isSafeInteger(cfg.maxPairMessagesPerWindow) && cfg.maxPairMessagesPerWindow >= 1
        ? cfg.maxPairMessagesPerWindow
        : DEFAULT_CONFIG.maxPairMessagesPerWindow,
    rateLimitWindowMs:
      Number.isSafeInteger(cfg.rateLimitWindowMs) && cfg.rateLimitWindowMs >= 1000
        ? cfg.rateLimitWindowMs
        : DEFAULT_CONFIG.rateLimitWindowMs,
    autoReportDebounceMs:
      Number.isSafeInteger(cfg.autoReportDebounceMs) && cfg.autoReportDebounceMs >= 0
        ? cfg.autoReportDebounceMs
        : DEFAULT_CONFIG.autoReportDebounceMs,
    maxAutoReportChars:
      Number.isSafeInteger(cfg.maxAutoReportChars) && cfg.maxAutoReportChars >= 200
        ? cfg.maxAutoReportChars
        : DEFAULT_CONFIG.maxAutoReportChars,
    injectContextCard: typeof cfg.injectContextCard === 'boolean' ? cfg.injectContextCard : DEFAULT_CONFIG.injectContextCard,
    enableWebPanel: typeof cfg.enableWebPanel === 'boolean' ? cfg.enableWebPanel : DEFAULT_CONFIG.enableWebPanel,
  };
}

/**
 * Core orchestration engine for DSH cross-session messaging, branch spawning,
 * project-scoped topology, anti-loop protection, and automatic bot report-back.
 */
export class SessionHubService {
  constructor(ctx, store, config = {}) {
    this.ctx = ctx;
    this.store = store;
    this.config = resolveConfig(config);
    this.debounceTimers = new Map();
    this.pendingPollTimer = null;
    this.disposed = false;
  }

  /**
   * Attach Host lifecycle listeners for automatic report-back and error forwarding.
   * Returns a disposer function.
   */
  attachListeners() {
    const unsubs = [];

    if (typeof this.ctx.on === 'function') {
      const offStatus = this.ctx.on('agent/status', ({ agent, status }) => {
        if (this.disposed || !agent?.id) return;
        this.handleAgentStatusChange(agent, status);
      });
      if (typeof offStatus === 'function') unsubs.push(offStatus);

      const offError = this.ctx.on('agent/error', ({ agent, error }) => {
        if (this.disposed || !agent?.id) return;
        this.handleAgentError(agent, error);
      });
      if (typeof offError === 'function') unsubs.push(offError);
    }

    return () => {
      this.disposed = true;
      for (const timer of this.debounceTimers.values()) clearTimeout(timer);
      this.debounceTimers.clear();
      this.stopPendingPoller();
      for (const off of unsubs) {
        try {
          off();
        } catch {
          // ignore
        }
      }
    };
  }

  // ───────────────────────── Workspace & Session Helpers ─────────────────────────

  getWorkspaceForSession(sessionId, fallbackCwd = '') {
    const registry = this.ctx.get?.('workspaceRegistry') ?? this.ctx.workspaceRegistry;
    if (registry && typeof registry.list === 'function') {
      const workspaces = registry.list() || [];
      const direct = workspaces.find((ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.includes(sessionId));
      if (direct) {
        return { workspaceId: direct.id, cwd: direct.path };
      }
      if (fallbackCwd) {
        const key = normalizeProjectKey(fallbackCwd);
        const byPath = workspaces.find((ws) => normalizeProjectKey(ws.path) === key);
        if (byPath) return { workspaceId: byPath.id, cwd: byPath.path };
      }
    }
    return { workspaceId: undefined, cwd: fallbackCwd || '' };
  }

  isSessionArchived(sessionId) {
    const registry = this.ctx.get?.('workspaceRegistry') ?? this.ctx.workspaceRegistry;
    const archived = registry?.archivedSessionIds;
    return Array.isArray(archived) && archived.includes(sessionId);
  }

  getPendingInputsForSession(sessionId) {
    const gateway = this.ctx.get?.('typertGateway') ?? this.ctx.typertGateway;
    if (!gateway || typeof gateway.getPendingRemoteEvents !== 'function') return [];
    try {
      const events = gateway.getPendingRemoteEvents() || [];
      const kinds = new Set();
      for (const item of events) {
        if (String(item.agentId) !== String(sessionId)) continue;
        kinds.add(
          item.event === 'approval/request'
            ? 'approval'
            : item.event === 'user-questions/request'
              ? 'question'
              : 'other',
        );
      }
      return [...kinds];
    } catch {
      return [];
    }
  }

  /**
   * Determine the caller's project folder (cwd) and workspaceId reliably.
   */
  resolveAgentProject(agent) {
    const sessionId = agent?.id;
    const headerCwd = agent?.session?.header?.cwd || '';
    const ws = sessionId ? this.getWorkspaceForSession(sessionId, headerCwd) : { workspaceId: undefined, cwd: headerCwd };
    const cwd = ws.cwd || headerCwd || process.cwd();
    return {
      sessionId,
      cwd,
      projectKey: normalizeProjectKey(cwd),
      workspaceId: ws.workspaceId,
    };
  }

  getTitleFromSummary(summary) {
    const titleObj = summary?.projections?.values?.title;
    if (typeof titleObj === 'string') return titleObj;
    if (titleObj && typeof titleObj === 'object' && typeof titleObj.title === 'string') {
      return titleObj.title;
    }
    return '';
  }

  getLiveSessionTitle(sessionId) {
    try {
      const liveSession = (this.ctx.get?.('sessions') ?? this.ctx.sessions)?.get?.(sessionId);
      const projections = this.ctx.get?.('sessionProjections') ?? this.ctx.sessionProjections;
      if (liveSession && projections?.getProjections) {
        const snap = projections.getProjections(liveSession, ['title']);
        if (snap && !('error' in snap)) {
          const val = snap.values?.title;
          if (typeof val === 'string') return val;
          if (val && typeof val === 'object' && typeof val.title === 'string') return val.title;
        }
      }
    } catch {
      // ignore
    }
    return '';
  }

  async listRawSessions(signal) {
    const controller = this.ctx.get?.('sessionController') ?? this.ctx.sessionController;
    if (!controller || typeof controller.list !== 'function') {
      throw new HubError('HUB_UNAVAILABLE', '当前 DSH 环境未挂载 sessionController 服务，无法列举会话。');
    }
    const result = await untilAborted(controller.list({}, signal), signal);
    return Array.isArray(result?.items) ? result.items : [];
  }

  /**
   * List visible ordinary sessions enriched with Hub topology metadata.
   */
  async listSessions({ callerAgent = null, projectCwd = '', includeAllProjects = false, includeArchived = false, signal } = {}) {
    const callerInfo = callerAgent ? this.resolveAgentProject(callerAgent) : null;
    const targetCwd = projectCwd || callerInfo?.cwd || '';
    const targetProjectKey = normalizeProjectKey(targetCwd);

    const rawItems = await this.listRawSessions(signal);
    const results = [];

    for (const item of rawItems) {
      if (!item || !item.sessionId) continue;
      // Exclude internal subagent trees from ordinary cross-session hub directory
      if (item.origin === 'subagent') continue;
      const archived = this.isSessionArchived(item.sessionId);
      if (archived && !includeArchived) continue;

      const ws = this.getWorkspaceForSession(item.sessionId, item.cwd || '');
      const itemCwd = ws.cwd || item.cwd || '';
      const itemProjectKey = normalizeProjectKey(itemCwd);

      if (!includeAllProjects && targetProjectKey && itemProjectKey !== targetProjectKey) {
        continue;
      }

      const proj = this.store.getProjectByKey(itemProjectKey);
      const rec = proj?.sessions?.[item.sessionId] || null;
      const liveAgent = (this.ctx.get?.('agents') ?? this.ctx.agents)?.get?.(item.sessionId);
      const pendingInput = this.getPendingInputsForSession(item.sessionId);
      const running = liveAgent ? liveAgent.status === 'running' : Boolean(item.running);
      const active = Boolean(liveAgent || item.agentAvailable);
      const queuedCount = liveAgent?.inbox
        ? (liveAgent.inbox.nextTurn?.length || 0) + (liveAgent.inbox.nextStep?.length || 0)
        : 0;

      let status = 'cold';
      if (pendingInput.length > 0) status = 'input-required';
      else if (running) status = 'running';
      else if (active) status = 'idle';

      const role =
        proj?.masterSessionId === item.sessionId
          ? 'master'
          : rec?.role || (item.origin === 'side' ? 'branch' : 'peer');

      const title = this.getTitleFromSummary(item) || this.getLiveSessionTitle(item.sessionId) || '';

      results.push({
        sessionId: item.sessionId,
        title,
        alias: rec?.alias || '',
        role,
        purpose: rec?.purpose || '',
        parentMasterId: rec?.parentMasterId || item.parentSessionId || null,
        autoReport: rec?.autoReport ?? this.config.defaultAutoReport,
        cwd: itemCwd,
        projectKey: itemProjectKey,
        workspaceId: ws.workspaceId || null,
        origin: item.origin || 'ordinary',
        status,
        running,
        active,
        archived,
        blank: Boolean(item.blank),
        queuedCount,
        pendingInput,
        isSelf: callerInfo ? item.sessionId === callerInfo.sessionId : false,
        updatedAt: item.updatedAt || 0,
      });
    }

    // Sort: master first, then branch, then peer; within same role by updatedAt desc
    const roleRank = { master: 0, branch: 1, peer: 2 };
    results.sort((a, b) => {
      if (a.projectKey === b.projectKey) {
        const ra = roleRank[a.role] ?? 2;
        const rb = roleRank[b.role] ?? 2;
        if (ra !== rb) return ra - rb;
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    const projectRecord = targetProjectKey ? this.store.getProjectByKey(targetProjectKey) : null;
    return {
      projectCwd: targetCwd,
      projectKey: targetProjectKey,
      masterSessionId: projectRecord?.masterSessionId || null,
      sessions: results,
    };
  }

  /**
   * Resolve a target reference (alias / "master" / sessionId / unique title) into a concrete session summary.
   */
  async resolveTarget({ callerAgent, projectCwd = '', target, allowCrossProject = false, signal }) {
    const raw = String(target ?? '').trim();
    if (!raw) {
      throw new HubError('HUB_INVALID_TARGET', '目标会话标识不能为空，请提供 Bot 别称、session_id 或 "master"。');
    }

    const callerInfo = callerAgent ? this.resolveAgentProject(callerAgent) : null;
    const baseCwd = projectCwd || callerInfo?.cwd || '';
    const baseProjectKey = normalizeProjectKey(baseCwd);
    const enforceSameProject = this.config.strictProjectScope && !allowCrossProject && Boolean(baseProjectKey);

    // 1. Resolve project-scoped alias or "master" shortcut first
    const shortcutId = baseCwd ? this.store.resolveAliasInProject(baseCwd, raw) : null;
    const lowerRaw = raw.toLowerCase();
    const isMasterKeyword = ['master', '主控', '主导', '主会话'].includes(lowerRaw);

    if (isMasterKeyword && !shortcutId) {
      // Fall back to caller's recorded parentMasterId if present
      const callerRec = callerInfo?.sessionId ? this.store.findSessionRecord(callerInfo.sessionId)?.record : null;
      if (!callerRec?.parentMasterId) {
        throw new HubError(
          'HUB_NO_MASTER',
          '当前项目尚未设置主导会话。请先在主会话调用 hub_register_role(role="master") 或输入 /hub master 指定主导会话。',
        );
      }
    }

    const candidateId =
      shortcutId ||
      (isMasterKeyword && callerInfo?.sessionId
        ? this.store.findSessionRecord(callerInfo.sessionId)?.record?.parentMasterId
        : null);

    const allSessions = (
      await this.listSessions({
        callerAgent,
        projectCwd: baseCwd,
        includeAllProjects: true,
        includeArchived: true,
        signal,
      })
    ).sessions;

    let matched = null;

    if (candidateId) {
      matched = allSessions.find((s) => s.sessionId === candidateId) || null;
    }

    // 2. Direct sessionId match
    if (!matched) {
      matched = allSessions.find((s) => s.sessionId === raw) || null;
    }

    // 3. Cross-project alias fallback when allowCrossProject is explicitly enabled
    if (!matched && allowCrossProject) {
      const aliasMatches = allSessions.filter((s) => s.alias && s.alias.toLowerCase() === lowerRaw);
      if (aliasMatches.length === 1) {
        matched = aliasMatches[0];
      } else if (aliasMatches.length > 1) {
        throw new HubError(
          'HUB_AMBIGUOUS_TARGET',
          `跨项目存在多个同名别称「${raw}」，请改用精确 session_id：${aliasMatches.map((s) => `${s.sessionId}(${path.basename(s.cwd || '')})`).join('、')}`,
        );
      }
    }

    // 4. Unique title match within current project (or all projects if allowed)
    if (!matched) {
      const pool = enforceSameProject ? allSessions.filter((s) => s.projectKey === baseProjectKey) : allSessions;
      const titleMatches = pool.filter((s) => s.title && s.title.trim().toLowerCase() === lowerRaw);
      if (titleMatches.length === 1) {
        matched = titleMatches[0];
      } else if (titleMatches.length > 1) {
        throw new HubError(
          'HUB_AMBIGUOUS_TARGET',
          `存在多个标题为「${raw}」的会话，请使用 hub_register_role 绑定别称或直接传 session_id。`,
        );
      }
    }

    if (!matched) {
      throw new HubError(
        'HUB_TARGET_NOT_FOUND',
        `未找到目标会话「${raw}」。请先调用 hub_list_sessions 查看当前项目文件夹内的可用会话及别称。`,
      );
    }

    if (matched.archived) {
      throw new HubError(
        'HUB_TARGET_ARCHIVED',
        `目标会话「${matched.alias || matched.title || matched.sessionId}」已归档，请先在侧边栏取消归档后再通信。`,
      );
    }

    if (enforceSameProject && matched.projectKey && matched.projectKey !== baseProjectKey) {
      throw new HubError(
        'HUB_CROSS_PROJECT_BLOCKED',
        `目标会话「${matched.alias || matched.title || matched.sessionId}」位于其他项目文件夹 (${matched.cwd})，当前项目隔离策略阻止跨项目发送。若确需跨项目通知，请显式传入 allow_cross_project: true。`,
      );
    }

    return matched;
  }

  // ───────────────────────── Role & Branch Management ─────────────────────────

  async registerRole({ callerAgent, targetSessionId = '', role, alias, purpose, renameTitle, autoReport, signal }) {
    const callerInfo = this.resolveAgentProject(callerAgent);
    const sid = targetSessionId ? String(targetSessionId).trim() : callerInfo.sessionId;
    if (!sid) {
      throw new HubError('HUB_CONTEXT_MISSING', '无法获取当前会话 ID。');
    }

    let targetCwd = callerInfo.cwd;
    let targetWsId = callerInfo.workspaceId;

    if (sid !== callerInfo.sessionId) {
      const resolved = await this.resolveTarget({
        callerAgent,
        target: sid,
        allowCrossProject: false,
        signal,
      });
      targetCwd = resolved.cwd || callerInfo.cwd;
      targetWsId = resolved.workspaceId || callerInfo.workspaceId;
    }

    const updated = this.store.upsertSession({
      cwd: targetCwd,
      workspaceId: targetWsId,
      sessionId: sid,
      alias,
      role,
      purpose,
      autoReport,
      ...(role === 'branch' && sid !== callerInfo.sessionId ? { parentMasterId: callerInfo.sessionId } : {}),
    });

    let appliedTitle = '';
    if (typeof renameTitle === 'string' && renameTitle.trim()) {
      const controller = this.ctx.get?.('sessionController') ?? this.ctx.sessionController;
      if (controller?.rename) {
        try {
          const renamed = await untilAborted(controller.rename({ sessionId: sid, title: renameTitle.trim() }), signal);
          appliedTitle = renamed?.title || renameTitle.trim();
        } catch {
          // Renaming is best-effort and should not fail role registration
        }
      }
    }

    return {
      sessionId: sid,
      projectCwd: targetCwd,
      masterSessionId: updated.project.masterSessionId,
      record: updated.record,
      ...(appliedTitle ? { title: appliedTitle } : {}),
    };
  }

  /**
   * Spawn a brand-new independent session or fork from current session inside the same project folder.
   */
  async spawnBranch({
    callerAgent,
    alias,
    purpose = '',
    mode = 'fresh',
    title = '',
    initialTask = '',
    contextBrief = '',
    autoReport,
    atSeq,
    fallbackToFresh = true,
    signal,
  }) {
    const controller = this.ctx.get?.('sessionController') ?? this.ctx.sessionController;
    if (!controller) {
      throw new HubError('HUB_UNAVAILABLE', '当前 DSH 环境未挂载 sessionController 服务。');
    }

    const callerInfo = this.resolveAgentProject(callerAgent);
    const cleanedAlias = sanitizeAlias(alias);
    if (!cleanedAlias) {
      throw new HubError('HUB_INVALID_ARGS', '请为新分支会话指定清晰的 Bot 别称（alias），例如 "前端bot"、"测试bot"。');
    }

    // Ensure caller is recorded as project master if project has no master yet
    this.store.ensureMasterIfUnset(callerInfo.cwd, callerInfo.sessionId, callerInfo.workspaceId);

    let newSessionId = null;
    let actualMode = mode === 'fork' ? 'fork' : 'fresh';
    let fallbackReason = '';

    if (actualMode === 'fork') {
      try {
        const forkReq = {
          sessionId: callerInfo.sessionId,
          ...(Number.isSafeInteger(atSeq) && atSeq >= 0 ? { atSeq } : {}),
        };
        const forked = await untilAborted(controller.fork(forkReq), signal);
        newSessionId = forked.sessionId;
      } catch (err) {
        const errCode = err?.code || '';
        const canFallback =
          fallbackToFresh &&
          (errCode === 'session/fork-unavailable' || /no completed turn|fork/i.test(String(err?.message || err)));
        if (!canFallback) {
          throw new HubError('HUB_FORK_FAILED', `Fork 分支会话失败：${err?.message || String(err)}`);
        }
        actualMode = 'fresh';
        fallbackReason = `当前会话尚无已完成的历史轮次可供 Fork，已自动降级为独立新建分支（fresh 模式）。`;
      }
    }

    if (!newSessionId) {
      const createReq = callerInfo.workspaceId
        ? { workspaceId: callerInfo.workspaceId }
        : { cwd: callerInfo.cwd };
      const created = await untilAborted(controller.create(createReq), signal);
      newSessionId = created.sessionId;
    }

    const displayTitle = (typeof title === 'string' && title.trim()) ? title.trim() : `[Bot] ${cleanedAlias}`;
    let appliedTitle = displayTitle;
    if (typeof controller.rename === 'function') {
      try {
        const renamed = await untilAborted(controller.rename({ sessionId: newSessionId, title: displayTitle }), signal);
        if (renamed?.title) appliedTitle = renamed.title;
      } catch {
        // Ignore rename failure if title service is disabled
      }
    }

    const effectiveAutoReport = typeof autoReport === 'boolean' ? autoReport : this.config.defaultAutoReport;
    const saved = this.store.upsertSession({
      cwd: callerInfo.cwd,
      workspaceId: callerInfo.workspaceId,
      sessionId: newSessionId,
      alias: cleanedAlias,
      role: 'branch',
      purpose,
      parentMasterId: callerInfo.sessionId,
      autoReport: effectiveAutoReport,
    });

    let dispatchResult = null;
    const openingParts = [];
    if (purpose) openingParts.push(`【你的分支职责】${purpose}`);
    if (contextBrief && String(contextBrief).trim()) {
      openingParts.push(`【项目背景同步】\n${String(contextBrief).trim()}`);
    }
    if (initialTask && String(initialTask).trim()) {
      openingParts.push(`【首条任务指令】\n${String(initialTask).trim()}`);
    }

    if (openingParts.length > 0) {
      dispatchResult = await this.sendMessage({
        callerAgent,
        target: newSessionId,
        message: openingParts.join('\n\n'),
        delivery: 'steer',
        autoReport: effectiveAutoReport,
        kind: 'dispatch',
        signal,
      });
    }

    return {
      sessionId: newSessionId,
      alias: cleanedAlias,
      title: appliedTitle,
      role: 'branch',
      purpose,
      requestedMode: mode,
      actualMode,
      ...(fallbackReason ? { fallbackReason } : {}),
      projectCwd: callerInfo.cwd,
      masterSessionId: saved.project.masterSessionId,
      autoReport: effectiveAutoReport,
      dispatched: Boolean(dispatchResult),
      ...(dispatchResult ? { messageId: dispatchResult.messageId } : {}),
    };
  }

  // ───────────────────────── Messaging & Broadcast ─────────────────────────

  /**
   * Deliver a message from callerAgent (or manual UI sender) to a target session.
   */
  async sendMessage({
    callerAgent = null,
    senderSessionId = '',
    senderAlias = '',
    projectCwd = '',
    target,
    message,
    delivery = 'steer',
    autoReport,
    allowCrossProject = false,
    kind = '',
    bypassRateLimit = false,
    signal,
  }) {
    const text = String(message ?? '').trim();
    if (!text) {
      throw new HubError('HUB_EMPTY_MESSAGE', '消息内容不能为空。');
    }
    const mode = ['steer', 'followup', 'inject'].includes(delivery) ? delivery : 'steer';

    const callerInfo = callerAgent ? this.resolveAgentProject(callerAgent) : null;
    const fromId = callerInfo?.sessionId || String(senderSessionId || '').trim();
    const baseCwd = projectCwd || callerInfo?.cwd || '';
    const baseProjectKey = normalizeProjectKey(baseCwd);

    const targetSummary = await this.resolveTarget({
      callerAgent,
      projectCwd: baseCwd,
      target,
      allowCrossProject,
      signal,
    });
    const toId = targetSummary.sessionId;

    if (fromId && fromId === toId) {
      throw new HubError('HUB_SELF_MESSAGE', '不能向当前会话自身发送跨会话消息。');
    }

    // Anti-loop rate limiter
    if (!bypassRateLimit && fromId) {
      const rate = this.store.checkAndRecordRateLimit(
        fromId,
        toId,
        this.config.maxPairMessagesPerWindow,
        this.config.rateLimitWindowMs,
      );
      if (!rate.allowed) {
        throw new HubError(
          'HUB_RATE_LIMITED',
          `防环限流触发：${Math.round(this.config.rateLimitWindowMs / 1000)} 秒内已连续向「${targetSummary.alias || toId}」发送 ${rate.count} 条消息，请 ${Math.ceil(rate.retryAfterMs / 1000)} 秒后再试，避免双会话无限乒乓循环。`,
        );
      }
    }

    const controller = this.ctx.get?.('sessionController') ?? this.ctx.sessionController;
    const resolved = await untilAborted(controller.resolveAgent(toId), signal);
    if ('error' in resolved) {
      if (resolved.error?.code === 'session/agent-busy') {
        throw new HubError(
          'HUB_SUBAGENT_OWNED',
          `目标会话 "${toId}" 属于子智能体托管会话，请改用 subagent 通信工具，或改为发送给普通/分支会话。`,
        );
      }
      throw new HubError('HUB_RESOLVE_FAILED', `唤醒目标会话失败：${resolved.error?.message || String(resolved.error)}`);
    }
    signal?.throwIfAborted();

    // Double-check archive state after await
    if (this.isSessionArchived(toId)) {
      throw new HubError('HUB_TARGET_ARCHIVED', `目标会话 "${toId}" 已归档，已中止投递。`);
    }

    const targetAgent = resolved.agent;
    const baselineSeq = Number.isInteger(targetAgent.session?.seq) ? targetAgent.session.seq - 1 : -1;

    // Identify sender metadata & effective message kind
    const senderProj = baseProjectKey ? this.store.getProjectByKey(baseProjectKey) : null;
    const senderRec = fromId ? senderProj?.sessions?.[fromId] || this.store.findSessionRecord(fromId)?.record : null;
    const effectiveSenderAlias =
      senderAlias ||
      senderRec?.alias ||
      (fromId && senderProj?.masterSessionId === fromId ? '主导会话' : '') ||
      (fromId ? this.getLiveSessionTitle(fromId) : '') ||
      (fromId ? '另一会话' : '控制面板');

    const isSenderMaster = Boolean(fromId && senderProj?.masterSessionId === fromId);
    const isTargetMaster = Boolean(targetSummary.role === 'master');

    const effectiveKind =
      kind ||
      (isTargetMaster && fromId ? 'report' : isSenderMaster ? 'dispatch' : 'dispatch');

    // Auto-report default: ON when dispatching to non-master, OFF when reporting back to master or injecting silently
    const shouldAutoReport =
      mode === 'inject' || effectiveKind === 'auto_report'
        ? false
        : typeof autoReport === 'boolean'
          ? autoReport
          : !isTargetMaster && Boolean(fromId) && this.config.defaultAutoReport;

    const senderTag = isSenderMaster
      ? `主导会话「${effectiveSenderAlias}」`
      : `会话「${effectiveSenderAlias}」`;
    const kindLabel =
      effectiveKind === 'broadcast'
        ? '项目广播通知'
        : effectiveKind === 'auto_report'
          ? '分支自动回传'
          : effectiveKind === 'report'
            ? '分支进度汇报'
            : effectiveKind === 'manual'
              ? '人工调度消息'
              : '任务指令';

    const replyTargetHint = isSenderMaster ? 'master' : (senderRec?.alias || fromId);
    let footerHint = '';
    if (effectiveKind !== 'auto_report' && fromId && mode !== 'inject') {
      footerHint = shouldAutoReport
        ? `\n\n[会话中枢提示：你完成本轮回复后，结果将自动回传给${senderTag}；无需再额外重复回报，仅在中途遇到阻塞或需提前请示时调用 hub_send_message(target="${replyTargetHint}", message="...")。]`
        : `\n\n[会话中枢提示：如需回复${senderTag}，可调用 hub_send_message(target="${replyTargetHint}", message="...")。]`;
    }

    const prefix = fromId
      ? `[${kindLabel} · 来自${senderTag} (${fromId})]\n`
      : `[${kindLabel} · 来自会话中枢控制面板]\n`;

    const userMsg = createRelayUserMessage({
      senderSessionId: fromId || 'session-hub-panel',
      prefix,
      text: `${text}${footerHint}`,
    });

    if (mode === 'steer') {
      targetAgent.steer(userMsg);
    } else if (mode === 'followup') {
      targetAgent.followup(userMsg);
    } else {
      targetAgent.inject(userMsg);
    }

    // Arm auto-report tracker if requested
    if (shouldAutoReport && fromId) {
      this.store.trackPendingDispatch({
        fromSessionId: fromId,
        toSessionId: toId,
        projectKey: targetSummary.projectKey || baseProjectKey,
        taskPreview: text,
        baselineSeq,
        messageId: userMsg.id,
      });
      this.ensurePendingPoller();
    }

    const logEntry = this.store.recordMessage({
      projectKey: targetSummary.projectKey || baseProjectKey,
      kind: effectiveKind,
      fromSessionId: fromId || 'panel',
      fromAlias: effectiveSenderAlias,
      toSessionId: toId,
      toAlias: targetSummary.alias || targetSummary.title || toId,
      delivery: mode,
      preview: text,
      messageId: userMsg.id,
      status: 'delivered',
    });

    return {
      ok: true,
      messageId: userMsg.id,
      fromSessionId: fromId || 'panel',
      toSessionId: toId,
      toAlias: targetSummary.alias || '',
      toTitle: targetSummary.title || '',
      delivery: mode,
      autoReportArmed: shouldAutoReport,
      targetStatusAfter: targetAgent.status || 'running',
      logId: logEntry.id,
    };
  }

  /**
   * Broadcast one message to multiple or all branch/peer sessions in the same project folder.
   */
  async broadcast({
    callerAgent = null,
    senderSessionId = '',
    projectCwd = '',
    message,
    targets = [],
    scope = 'branches',
    delivery = 'steer',
    autoReport,
    signal,
  }) {
    const text = String(message ?? '').trim();
    if (!text) {
      throw new HubError('HUB_EMPTY_MESSAGE', '广播消息内容不能为空。');
    }

    const callerInfo = callerAgent ? this.resolveAgentProject(callerAgent) : null;
    const fromId = callerInfo?.sessionId || senderSessionId;
    const baseCwd = projectCwd || callerInfo?.cwd || '';

    let targetIds = [];
    if (Array.isArray(targets) && targets.length > 0) {
      targetIds = [...new Set(targets.map((t) => String(t ?? '').trim()).filter(Boolean))];
    } else {
      const listed = await this.listSessions({
        callerAgent,
        projectCwd: baseCwd,
        includeAllProjects: false,
        includeArchived: false,
        signal,
      });
      let candidates = listed.sessions.filter((s) => s.sessionId !== fromId);
      if (scope === 'branches') {
        const branches = candidates.filter((s) => s.role === 'branch');
        // If no explicit branch has been registered yet, fall back to all peers in the project so broadcast still works intuitively
        candidates = branches.length > 0 ? branches : candidates;
      }
      targetIds = candidates.map((s) => s.sessionId);
    }

    if (targetIds.length === 0) {
      return {
        ok: true,
        total: 0,
        delivered: 0,
        failed: 0,
        results: [],
        note: '当前项目文件夹内没有其他可通知的会话。可先使用 hub_spawn_branch 创建分支 Bot，或打开其他同项目会话。',
      };
    }

    const settled = await Promise.all(
      targetIds.map(async (targetRef) => {
        try {
          const res = await this.sendMessage({
            callerAgent,
            senderSessionId: fromId,
            projectCwd: baseCwd,
            target: targetRef,
            message: text,
            delivery,
            autoReport,
            kind: 'broadcast',
            signal,
          });
          return {
            target: targetRef,
            sessionId: res.toSessionId,
            alias: res.toAlias || res.toTitle || res.toSessionId,
            ok: true,
            messageId: res.messageId,
            autoReportArmed: res.autoReportArmed,
          };
        } catch (err) {
          return {
            target: targetRef,
            ok: false,
            error: err?.message || String(err),
          };
        }
      }),
    );

    const delivered = settled.filter((r) => r.ok).length;
    return {
      ok: delivered > 0,
      total: settled.length,
      delivered,
      failed: settled.length - delivered,
      results: settled,
    };
  }

  // ───────────────────────── Observation, Wait & Cancel ─────────────────────────

  async readSession({ callerAgent = null, projectCwd = '', target, maxMessages = 6, maxCharsPerMessage = 1200, allowCrossProject = false, signal }) {
    const controller = this.ctx.get?.('sessionController') ?? this.ctx.sessionController;
    const summary = await this.resolveTarget({
      callerAgent,
      projectCwd,
      target,
      allowCrossProject,
      signal,
    });

    const limit = Math.max(1, Math.min(30, Number(maxMessages) || 6));
    const state = await untilAborted(controller.state({ sessionId: summary.sessionId }, signal), signal);
    const page = await untilAborted(
      controller.events(
        {
          address: { kind: 'session', sessionId: summary.sessionId },
          maxMessages: limit,
        },
        signal,
      ),
      signal,
    );

    const messages = [];
    for (const rec of page?.records || []) {
      const ev = rec?.event;
      if (!ev) continue;
      if (ev.type !== 'user/message' && ev.type !== 'assistant/message') continue;
      const text = extractContentText(ev.data?.content);
      if (!text) continue;
      messages.push({
        seq: ev.seq,
        role: ev.type === 'user/message' ? 'user' : 'assistant',
        sourceKind: ev.data?.source?.kind || '',
        senderSessionId: ev.data?.source?.senderSessionId || '',
        time: ev.time || 0,
        text: truncateText(text, maxCharsPerMessage),
      });
    }

    return {
      sessionId: summary.sessionId,
      alias: summary.alias,
      title: summary.title,
      role: summary.role,
      purpose: summary.purpose,
      cwd: summary.cwd,
      status:
        state.pendingInput?.length > 0
          ? 'input-required'
          : state.running
            ? 'running'
            : state.active
              ? 'idle'
              : 'cold',
      running: Boolean(state.running),
      active: Boolean(state.active),
      cursor: state.cursor,
      queuedCount: Array.isArray(state.queue) ? state.queue.length : 0,
      pendingInput: state.pendingInput || [],
      messages: messages.slice(-limit),
    };
  }

  async waitSessions({
    callerAgent,
    targets = [],
    mode = 'all',
    timeoutSec = 60,
    maxCharsPerReply = 1600,
    allowCrossProject = false,
    signal,
  }) {
    const controller = this.ctx.get?.('sessionController') ?? this.ctx.sessionController;
    if (!Array.isArray(targets) || targets.length === 0) {
      throw new HubError('HUB_INVALID_ARGS', '请至少提供一个要等待的目标会话（别称或 session_id）。');
    }

    const timeoutMs = Math.max(1000, Math.min(300_000, Math.round((Number(timeoutSec) || 60) * 1000)));
    const resolvedTargets = [];
    for (const ref of targets) {
      resolvedTargets.push(
        await this.resolveTarget({
          callerAgent,
          target: ref,
          allowCrossProject,
          signal,
        }),
      );
    }

    const waitOne = async (summary, waitSignal) => {
      const pending = this.store.getPendingDispatch(summary.sessionId);
      const afterSeq = pending ? pending.baselineSeq : -1;
      const waitRes = await controller.wait(
        {
          sessionId: summary.sessionId,
          timeoutMs,
          afterSeq,
          maxMessages: 3,
        },
        waitSignal,
      );

      const replies = [];
      for (const rec of waitRes?.output?.records || []) {
        const text = extractContentText(rec?.event?.data?.content);
        if (text) replies.push(truncateText(text, maxCharsPerReply));
      }
      // output.records is newest-first in DSH StateController.assistantOutput
      const latestReply = replies[0] || '';

      return {
        sessionId: summary.sessionId,
        alias: summary.alias || summary.title || summary.sessionId,
        reason: waitRes.reason,
        running: Boolean(waitRes.state?.running),
        pendingInput: waitRes.state?.pendingInput || [],
        cursor: waitRes.state?.cursor ?? -1,
        latestReply,
      };
    };

    if (mode === 'any' && resolvedTargets.length > 1) {
      const raceAbort = new AbortController();
      const onParentAbort = () => raceAbort.abort(signal?.reason);
      signal?.addEventListener('abort', onParentAbort, { once: true });
      try {
        const winner = await Promise.any(
          resolvedTargets.map((summary) => waitOne(summary, raceAbort.signal)),
        );
        raceAbort.abort(new Error('any-winner-settled'));
        return { mode: 'any', completed: [winner], results: [winner] };
      } finally {
        signal?.removeEventListener('abort', onParentAbort);
      }
    }

    const results = await Promise.all(
      resolvedTargets.map(async (summary) => {
        try {
          return await waitOne(summary, signal);
        } catch (err) {
          if (signal?.aborted) throw err;
          return {
            sessionId: summary.sessionId,
            alias: summary.alias || summary.title || summary.sessionId,
            reason: 'error',
            error: err?.message || String(err),
            latestReply: '',
          };
        }
      }),
    );

    return {
      mode: 'all',
      results,
    };
  }

  async cancelSession({ callerAgent = null, projectCwd = '', target, clearQueue = false, allowCrossProject = false, signal }) {
    const summary = await this.resolveTarget({
      callerAgent,
      projectCwd,
      target,
      allowCrossProject,
      signal,
    });
    const liveAgent = (this.ctx.get?.('agents') ?? this.ctx.agents)?.get?.(summary.sessionId);
    if (!liveAgent) {
      return {
        ok: true,
        sessionId: summary.sessionId,
        alias: summary.alias || summary.title || summary.sessionId,
        note: '目标会话当前未在运行，无需中止。',
      };
    }

    if (clearQueue && typeof liveAgent.cancel === 'function') {
      liveAgent.cancel({ kind: 'user' }, { keepInbox: false });
    } else {
      const controller = this.ctx.get?.('sessionController') ?? this.ctx.sessionController;
      if (typeof controller?.cancel === 'function') {
        controller.cancel({ sessionId: summary.sessionId });
      } else if (typeof liveAgent.cancel === 'function') {
        liveAgent.cancel({ kind: 'user' }, { keepInbox: true });
      }
    }

    // Clear any pending auto-report so manual cancellation doesn't fire a stale completion notice
    this.store.clearPendingDispatch(summary.sessionId);
    this.cancelDebounceTimer(summary.sessionId);

    return {
      ok: true,
      sessionId: summary.sessionId,
      alias: summary.alias || summary.title || summary.sessionId,
      clearedQueue: Boolean(clearQueue),
      note: '已请求中止该分支会话的当前执行轮次。',
    };
  }

  // ───────────────────────── Automatic Report-Back Engine ─────────────────────────

  handleAgentStatusChange(agent, status) {
    const dispatch = this.store.getPendingDispatch(agent.id);
    if (!dispatch || dispatch.notified) return;

    if (status === 'running') {
      dispatch.seenRunning = true;
      this.cancelDebounceTimer(agent.id);
      return;
    }

    if (status === 'idle') {
      this.scheduleAutoReportCheck(agent.id);
    }
  }

  handleAgentError(agent, error) {
    const dispatch = this.store.getPendingDispatch(agent.id);
    if (!dispatch || dispatch.notified) return;
    dispatch.notified = true;
    this.store.clearPendingDispatch(agent.id);
    this.cancelDebounceTimer(agent.id);
    this.maybeStopPendingPoller();

    const errText = error instanceof Error ? error.message : String(error || '未知错误');
    void this.deliverAutoReport({
      dispatch,
      statusTag: '执行异常',
      body: `分支会话在执行任务时发生错误：${truncateText(errText, 800)}`,
    });
  }

  cancelDebounceTimer(sessionId) {
    const existing = this.debounceTimers.get(sessionId);
    if (existing) {
      clearTimeout(existing);
      this.debounceTimers.delete(sessionId);
    }
  }

  scheduleAutoReportCheck(sessionId) {
    this.cancelDebounceTimer(sessionId);
    const delay = this.config.autoReportDebounceMs;
    const timer = setTimeout(() => {
      this.debounceTimers.delete(sessionId);
      void this.flushAutoReportIfSettled(sessionId);
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
    this.debounceTimers.set(sessionId, timer);
  }

  ensurePendingPoller() {
    if (this.pendingPollTimer || this.disposed) return;
    this.pendingPollTimer = setInterval(() => {
      if (this.disposed) {
        this.stopPendingPoller();
        return;
      }
      if (this.store.pendingDispatches.size === 0) {
        this.stopPendingPoller();
        return;
      }
      for (const [toId, dispatch] of this.store.pendingDispatches.entries()) {
        if (dispatch.notified) continue;
        // 1. Detect stalled human-input gates (approval / user-question) and notify master once
        const pendingInput = this.getPendingInputsForSession(toId);
        if (pendingInput.length > 0 && !dispatch.inputNotified && Date.now() - dispatch.dispatchedAt >= 2000) {
          dispatch.inputNotified = true;
          void this.deliverAutoReport({
            dispatch,
            statusTag: `等待人工处理 (${pendingInput.join('/')})`,
            body: `该分支会话当前停在人工确认环节（${pendingInput.join(' / ')}），请提醒用户切入该分支会话审批或回答后，分支将继续执行。`,
            keepPending: true,
          });
          continue;
        }
        // 2. Expire very old dispatches (> 6 hours) to prevent memory leaks
        if (Date.now() - dispatch.dispatchedAt > 6 * 3600 * 1000) {
          this.store.clearPendingDispatch(toId);
        }
      }
      this.maybeStopPendingPoller();
    }, 2000);
    if (typeof this.pendingPollTimer.unref === 'function') this.pendingPollTimer.unref();
  }

  maybeStopPendingPoller() {
    if (this.store.pendingDispatches.size === 0) {
      this.stopPendingPoller();
    }
  }

  stopPendingPoller() {
    if (this.pendingPollTimer) {
      clearInterval(this.pendingPollTimer);
      this.pendingPollTimer = null;
    }
  }

  async flushAutoReportIfSettled(toSessionId) {
    if (this.disposed) return;
    const dispatch = this.store.getPendingDispatch(toSessionId);
    if (!dispatch || dispatch.notified) return;

    const liveAgent = (this.ctx.get?.('agents') ?? this.ctx.agents)?.get?.(toSessionId);
    if (!liveAgent) return;
    if (liveAgent.status === 'running') return;

    // Wait if there are still queued messages about to wake the branch
    const nextTurnLen = liveAgent.inbox?.nextTurn?.length || 0;
    const nextStepLen = liveAgent.inbox?.nextStep?.length || 0;
    if (nextTurnLen > 0 || nextStepLen > 0) return;

    const latestReply = this.extractAssistantReplyAfter(liveAgent.session, dispatch.baselineSeq);
    if (!latestReply && !dispatch.seenRunning) {
      // Branch has not actually run yet
      return;
    }

    dispatch.notified = true;
    this.store.clearPendingDispatch(toSessionId);
    this.maybeStopPendingPoller();

    const body = latestReply
      ? truncateText(latestReply, this.config.maxAutoReportChars)
      : '（分支会话本轮已结束并恢复空闲，未产生新的文本回复，可调用 hub_read_session 查看详细记录。）';

    await this.deliverAutoReport({
      dispatch,
      statusTag: '任务轮次已完成',
      body,
    });
  }

  extractAssistantReplyAfter(session, baselineSeq) {
    if (!session || typeof session.snapshotEvents !== 'function') return '';
    try {
      const startOffset = Math.max(0, (baselineSeq ?? -1) + 1);
      const events = session.snapshotEvents(startOffset) || [];
      const assistantTexts = [];
      for (const ev of events) {
        if (ev?.type !== 'assistant/message') continue;
        const txt = extractContentText(ev.data?.content);
        if (txt) assistantTexts.push(txt);
      }
      if (assistantTexts.length === 0) return '';
      // Return the final closing assistant response (or merge last 2 short messages)
      return assistantTexts[assistantTexts.length - 1];
    } catch {
      return '';
    }
  }

  async deliverAutoReport({ dispatch, statusTag, body, keepPending = false }) {
    try {
      const proj = this.store.getProjectByKey(dispatch.projectKey);
      const branchRec = proj?.sessions?.[dispatch.toSessionId];
      const branchLabel = branchRec?.alias || this.getLiveSessionTitle(dispatch.toSessionId) || dispatch.toSessionId;

      const reportText = [
        `【分支状态】${statusTag}`,
        `【分支会话】${branchLabel} (${dispatch.toSessionId})`,
        `【原派发任务】${dispatch.taskPreview}`,
        `【最新回复摘要】\n${body}`,
      ].join('\n');

      await this.sendMessage({
        senderSessionId: dispatch.toSessionId,
        senderAlias: branchLabel,
        projectCwd: proj?.cwd || '',
        target: dispatch.fromSessionId,
        message: reportText,
        delivery: 'followup',
        autoReport: false, // NEVER recursively auto-report back to branch
        allowCrossProject: true,
        kind: 'auto_report',
        bypassRateLimit: false,
      });
    } catch (err) {
      if (!keepPending) {
        this.store.clearPendingDispatch(dispatch.toSessionId);
      }
      this.ctx.logger?.warn?.(`[dsh-session-hub] 自动回传失败 (${dispatch.toSessionId} -> ${dispatch.fromSessionId}): ${err?.message || err}`);
    }
  }

  // ───────────────────────── Dynamic Identity Prompt Card ─────────────────────────

  buildDynamicContextCard(agent) {
    if (!agent?.id) return '';
    const info = this.resolveAgentProject(agent);
    const proj = this.store.getProjectByKey(info.projectKey);
    const selfRec = proj?.sessions?.[info.sessionId] || null;
    const isMaster = proj?.masterSessionId === info.sessionId;
    const hasTopology = Boolean(proj && (proj.masterSessionId || Object.keys(proj.sessions || {}).length > 0));

    if (!hasTopology) {
      return [
        `[Session Hub 跨会话中枢] 当前会话 ID: ${info.sessionId}（项目目录: ${path.basename(info.cwd || '') || info.cwd}）。`,
        `需要主导分派任务或通知同项目其他会话时，可使用 hub_list_sessions / hub_spawn_branch / hub_send_message / hub_broadcast。`,
      ].join('\n');
    }

    const masterId = proj.masterSessionId;
    const masterAlias = masterId ? proj.sessions?.[masterId]?.alias || '主控' : '未指定';
    const branches = Object.values(proj.sessions || {})
      .filter((r) => r.sessionId !== info.sessionId && r.sessionId !== masterId)
      .slice(0, 12)
      .map((r) => `${r.alias || r.sessionId}(${r.role}${r.purpose ? `: ${r.purpose.slice(0, 28)}` : ''})`);

    const lines = [
      `[Session Hub 跨会话身份] 当前会话 ID: ${info.sessionId} | 角色: ${isMaster ? '项目主导会话 (master)' : selfRec?.role || 'peer'}${selfRec?.alias ? ` | 别称: ${selfRec.alias}` : ''}`,
    ];
    if (isMaster) {
      lines.push(
        branches.length > 0
          ? `当前项目可调度分支 Bot：${branches.join('；')}。可用 hub_send_message / hub_broadcast / hub_spawn_branch / hub_wait_sessions 协同控制。`
          : `你是本项目主导会话，可用 hub_spawn_branch 拉起独立/Fork 分支 Bot，或用 hub_list_sessions 发现并纳管已有同项目会话。`,
      );
    } else if (masterId) {
      lines.push(
        `本项目主导会话为「${masterAlias}」(${masterId})；如需主动汇报进度、交卷或请求裁决，直接调用 hub_send_message(target="master", message="...")。`,
      );
    }
    return lines.join('\n');
  }
}
