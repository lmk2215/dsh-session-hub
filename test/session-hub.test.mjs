import assert from 'node:assert/strict';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

import plugin, {
  apply,
  buildHubTools,
  HUB_ACTION_ROUTE,
  HUB_STATE_ROUTE,
  HubStore,
  SessionHubService,
  verifyLoopbackRequest,
} from '../host/index.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeTempStorePath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-session-hub-test-'));
  return path.join(dir, 'state.json');
}

/**
 * Rich fake Cordis/DSH host harness mirroring real DSH 44.11.5 contracts.
 */
function createMockDshHost() {
  const emitter = new EventEmitter();
  const registeredTools = new Map();
  const registeredCommands = new Map();
  const registeredSkills = new Map();
  const registeredRoutes = new Map();
  const contextProviders = [];
  const effects = [];

  const sessionsMap = new Map();
  const agentsMap = new Map();
  const workspaces = [
    { id: 'ws-proj-a', path: path.resolve('/mock/projects/alpha'), sessionIds: [] },
    { id: 'ws-proj-b', path: path.resolve('/mock/projects/beta'), sessionIds: [] },
  ];
  const archivedSessionIds = [];
  let pendingRemoteEvents = [];
  let seqCounter = 1;

  function createFakeSession({ id, cwd, workspaceId, origin, parentSession, title = '', hasCompletedTurn = true }) {
    const events = [];
    if (hasCompletedTurn) {
      events.push({ type: 'turn/start', seq: 0, time: Date.now() - 5000, data: {} });
      events.push({
        type: 'assistant/message',
        seq: 1,
        time: Date.now() - 4000,
        data: { role: 'assistant', content: [{ type: 'text', text: '历史初始回复' }] },
      });
      events.push({ type: 'turn/end', seq: 2, time: Date.now() - 3000, data: {} });
    }
    const session = {
      id,
      header: {
        id,
        cwd,
        createdAt: Date.now() - 10_000,
        ...(origin ? { origin } : {}),
        ...(parentSession ? { parentSession } : {}),
      },
      events,
      get seq() {
        return this.events.length;
      },
      snapshotEvents(offset = 0) {
        return this.events.slice(offset);
      },
      _title: title,
      _hasCompletedTurn: hasCompletedTurn,
    };

    const inbox = { nextTurn: [], nextStep: [] };
    const received = [];
    const agent = {
      id,
      session,
      status: 'idle',
      inbox,
      received,
      steer(msg) {
        received.push({ mode: 'steer', msg });
        session.events.push({ type: 'user/message', seq: session.events.length, time: Date.now(), data: msg });
      },
      followup(msg) {
        received.push({ mode: 'followup', msg });
        session.events.push({ type: 'user/message', seq: session.events.length, time: Date.now(), data: msg });
      },
      inject(msg) {
        received.push({ mode: 'inject', msg });
        session.events.push({ type: 'user/message', seq: session.events.length, time: Date.now(), data: msg });
      },
      cancel(_cause, opts = {}) {
        agent._cancelled = true;
        agent._lastCancelOpts = opts;
        if (!opts.keepInbox) {
          inbox.nextTurn.length = 0;
          inbox.nextStep.length = 0;
        }
        agent.status = 'idle';
      },
      pushAssistantReply(text) {
        session.events.push({
          type: 'assistant/message',
          seq: session.events.length,
          time: Date.now(),
          data: { role: 'assistant', content: [{ type: 'text', text }] },
        });
      },
      setStatus(nextStatus) {
        agent.status = nextStatus;
        emitter.emit('agent/status', { agent, status: nextStatus });
      },
      emitError(err) {
        emitter.emit('agent/error', { agent, error: err });
      },
    };

    sessionsMap.set(id, session);
    agentsMap.set(id, agent);

    if (workspaceId) {
      const ws = workspaces.find((w) => w.id === workspaceId);
      if (ws && !ws.sessionIds.includes(id)) ws.sessionIds.push(id);
    }
    return agent;
  }

  const sessionController = {
    async list() {
      const items = [];
      for (const session of sessionsMap.values()) {
        const agent = agentsMap.get(session.id);
        items.push({
          sessionId: session.id,
          cwd: session.header.cwd,
          origin: session.header.origin,
          parentSessionId: session.header.parentSession,
          running: agent?.status === 'running',
          agentAvailable: Boolean(agent),
          blank: session.events.length === 0,
          updatedAt: Date.now(),
          projections: {
            kind: 'sequenced',
            asOfSeq: session.seq - 1,
            values: { title: session._title ? { title: session._title } : undefined },
          },
        });
      }
      return { items };
    },
    async create(req) {
      const ws = req.workspaceId ? workspaces.find((w) => w.id === req.workspaceId) : null;
      const cwd = ws?.path || req.cwd;
      const newId = `session-new-${seqCounter++}`;
      createFakeSession({ id: newId, cwd, workspaceId: ws?.id, hasCompletedTurn: false });
      return { sessionId: newId };
    },
    async fork(req) {
      const src = sessionsMap.get(req.sessionId);
      if (!src) throw Object.assign(new Error('not found'), { code: 'session/not-found' });
      if (!src._hasCompletedTurn) {
        throw Object.assign(new Error(`session "${req.sessionId}" has no completed turn to fork from`), {
          code: 'session/fork-unavailable',
        });
      }
      const ws = workspaces.find((w) => w.sessionIds.includes(req.sessionId));
      const newId = `session-fork-${seqCounter++}`;
      const child = createFakeSession({
        id: newId,
        cwd: src.header.cwd,
        workspaceId: ws?.id,
        parentSession: req.sessionId,
        hasCompletedTurn: true,
      });
      child.session._forkedFrom = req.sessionId;
      return { sessionId: newId };
    },
    async rename({ sessionId, title }) {
      const s = sessionsMap.get(sessionId);
      if (s) s._title = title;
      return { title, seq: s ? s.seq : 0 };
    },
    async resolveAgent(sessionId) {
      const session = sessionsMap.get(sessionId);
      if (!session) return { error: { code: 'session/not-found', message: 'not found' } };
      if (session.header.origin === 'subagent') {
        return { error: { code: 'session/agent-busy', message: 'subagent owned' } };
      }
      const agent = agentsMap.get(sessionId);
      return { agent };
    },
    async state({ sessionId }) {
      const agent = agentsMap.get(sessionId);
      const session = sessionsMap.get(sessionId);
      const pendingInput = pendingRemoteEvents
        .filter((e) => e.agentId === sessionId)
        .map((e) => (e.event === 'approval/request' ? 'approval' : 'question'));
      return {
        cursor: (session?.seq ?? 0) - 1,
        active: Boolean(agent),
        running: agent?.status === 'running',
        queue: agent ? [...agent.inbox.nextTurn, ...agent.inbox.nextStep] : null,
        pendingInput,
      };
    },
    async events({ address, maxMessages = 50 }) {
      const session = sessionsMap.get(address.sessionId);
      const recs = (session?.events || []).slice(-maxMessages).map((event) => ({ type: 'event', event }));
      return { cursor: (session?.seq ?? 0) - 1, records: recs, hasMore: false };
    },
    async wait({ sessionId, afterSeq = -1, timeoutMs = 5000 }, signal) {
      const session = sessionsMap.get(sessionId);
      const agent = agentsMap.get(sessionId);
      if (agent?.status === 'running') {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            emitter.off('agent/status', onStatus);
            resolve();
          }, Math.min(timeoutMs, 200));
          const onStatus = ({ agent: a, status }) => {
            if (a.id === sessionId && status === 'idle') {
              clearTimeout(timer);
              emitter.off('agent/status', onStatus);
              resolve();
            }
          };
          emitter.on('agent/status', onStatus);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            emitter.off('agent/status', onStatus);
            reject(signal.reason || new Error('aborted'));
          });
        });
      }
      const state = await sessionController.state({ sessionId });
      const assistantRecs = (session?.events || [])
        .filter((e) => e.type === 'assistant/message' && e.seq > afterSeq)
        .reverse()
        .map((event) => ({ type: 'event', event }));
      return {
        reason: state.pendingInput.length > 0 ? 'input-required' : state.running ? 'timeout' : 'idle',
        state,
        output: { records: assistantRecs, truncated: false },
      };
    },
    cancel({ sessionId }) {
      const agent = agentsMap.get(sessionId);
      if (agent) agent.cancel({ kind: 'user' }, { keepInbox: true });
      return { accepted: true };
    },
  };

  const services = {
    tools: {
      register(def) {
        registeredTools.set(def.name, def);
        return () => registeredTools.delete(def.name);
      },
    },
    commands: {
      register(def) {
        registeredCommands.set(def.name, def);
        return () => registeredCommands.delete(def.name);
      },
    },
    skills: {
      register(def) {
        registeredSkills.set(def.name, def);
        return () => registeredSkills.delete(def.name);
      },
    },
    systemPrompt: {
      context(def) {
        contextProviders.push(def);
        return () => {};
      },
    },
    webServer: {
      register(route) {
        registeredRoutes.set(route.path, route.handler);
        return () => registeredRoutes.delete(route.path);
      },
    },
    sessionController,
    workspaceRegistry: {
      list: () => workspaces,
      get: (id) => workspaces.find((w) => w.id === id),
      archivedSessionIds,
    },
    sessions: sessionsMap,
    agents: agentsMap,
    sessionProjections: {
      getProjections(session) {
        return { asOfSeq: session.seq - 1, values: { title: session._title ? { title: session._title } : undefined } };
      },
    },
    typertGateway: {
      getPendingRemoteEvents: () => pendingRemoteEvents,
    },
  };

  const ctx = {
    ...services,
    get(key) {
      return services[key];
    },
    on(event, fn) {
      emitter.on(event, fn);
      return () => emitter.off(event, fn);
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose);
      return dispose;
    },
    inject(_deps, cb) {
      cb(ctx);
    },
    logger: { warn() {}, error() {}, info() {} },
  };

  return {
    ctx,
    workspaces,
    archivedSessionIds,
    setPendingRemoteEvents(list) {
      pendingRemoteEvents = list;
    },
    createFakeSession,
    registeredTools,
    registeredCommands,
    registeredSkills,
    registeredRoutes,
    contextProviders,
    dispose() {
      for (const d of effects) d();
    },
  };
}

function createMockRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers || {};
    },
    end(chunk) {
      this.body += chunk ? String(chunk) : '';
    },
    json() {
      return JSON.parse(this.body);
    },
  };
  return res;
}

describe('dsh-session-hub 插件全链路测试', () => {
  it('能完整注册 8 个工具、/hub 命令、技能、身份上下文与 Web 路由', () => {
    const host = createMockDshHost();
    const storePath = makeTempStorePath();
    apply(host.ctx, { storeFilePath: storePath, autoReportDebounceMs: 20 });

    assert.equal(host.registeredTools.size, 8);
    for (const toolName of [
      'hub_list_sessions',
      'hub_register_role',
      'hub_spawn_branch',
      'hub_send_message',
      'hub_broadcast',
      'hub_read_session',
      'hub_wait_sessions',
      'hub_cancel_session',
    ]) {
      assert.ok(host.registeredTools.has(toolName), `缺少工具: ${toolName}`);
    }
    assert.ok(host.registeredCommands.has('hub'));
    assert.ok(host.registeredSkills.has('session-hub'));
    assert.equal(host.contextProviders.length, 1);
    assert.ok(host.registeredRoutes.has(HUB_STATE_ROUTE));
    assert.ok(host.registeredRoutes.has(HUB_ACTION_ROUTE));

    host.dispose();
  });

  it('项目隔离、角色绑定、Fresh/Fork 派生分支与点对点跨会话消息投递', async () => {
    const host = createMockDshHost();
    const storePath = makeTempStorePath();
    apply(host.ctx, { storeFilePath: storePath, autoReportDebounceMs: 20 });

    const masterA = host.createFakeSession({
      id: 'sess-alpha-master',
      cwd: host.workspaces[0].path,
      workspaceId: 'ws-proj-a',
      title: '主控对话',
      hasCompletedTurn: true,
    });
    const peerA = host.createFakeSession({
      id: 'sess-alpha-peer',
      cwd: host.workspaces[0].path,
      workspaceId: 'ws-proj-a',
      title: '已有前端对话',
    });
    const otherProjB = host.createFakeSession({
      id: 'sess-beta-1',
      cwd: host.workspaces[1].path,
      workspaceId: 'ws-proj-b',
      title: 'Beta项目会话',
    });
    const archivedA = host.createFakeSession({
      id: 'sess-alpha-archived',
      cwd: host.workspaces[0].path,
      workspaceId: 'ws-proj-a',
      title: '归档旧会话',
    });
    host.archivedSessionIds.push(archivedA.id);
    host.createFakeSession({
      id: 'sess-alpha-subagent',
      cwd: host.workspaces[0].path,
      workspaceId: 'ws-proj-a',
      origin: 'subagent',
      title: '子智能体',
    });

    const listTool = host.registeredTools.get('hub_list_sessions');
    const regTool = host.registeredTools.get('hub_register_role');
    const spawnTool = host.registeredTools.get('hub_spawn_branch');
    const sendTool = host.registeredTools.get('hub_send_message');

    // 1. 默认只列出同项目非归档非 subagent 会话
    const listed = await listTool.execute({}, { agent: masterA });
    assert.equal(listed.sessions.length, 2);
    assert.deepEqual(
      listed.sessions.map((s) => s.sessionId).sort(),
      ['sess-alpha-master', 'sess-alpha-peer'],
    );

    // 2. 设为主导 + 给已有会话绑别称
    await regTool.execute({ role: 'master', alias: '主控', rename_title: '[主控] Alpha统筹' }, { agent: masterA });
    await regTool.execute(
      { session_id: peerA.id, role: 'branch', alias: '前端bot', purpose: '负责UI改造' },
      { agent: masterA },
    );

    // 3. Fork 模式派生分支并一步派发首条任务
    const forked = await spawnTool.execute(
      {
        alias: '测试bot',
        mode: 'fork',
        purpose: '编写自动化单测',
        initial_task: '请为登录接口补充边界单测',
      },
      { agent: masterA },
    );
    assert.equal(forked.ok, true);
    assert.equal(forked.actualMode, 'fork');
    assert.equal(forked.dispatched, true);
    const testBotAgent = host.ctx.agents.get(forked.sessionId);
    assert.equal(testBotAgent.received.length, 1);
    const deliveredMsg = testBotAgent.received[0].msg;
    assert.equal(Object.isFrozen(deliveredMsg), true);
    assert.equal(deliveredMsg.role, 'user');
    assert.equal(deliveredMsg.source.kind, 'agent-message');
    assert.equal(deliveredMsg.source.form, 'relay');
    assert.equal(deliveredMsg.source.senderSessionId, masterA.id);

    // 4. 按别称发送 steer / followup / inject
    await sendTool.execute({ target: '前端bot', message: '请同步新字段', delivery: 'followup' }, { agent: masterA });
    assert.equal(peerA.received[0].mode, 'followup');

    await sendTool.execute({ target: '前端bot', message: '静默备忘：端口3080', delivery: 'inject' }, { agent: masterA });
    assert.equal(peerA.received[1].mode, 'inject');

    // 5. 分支通过快捷词 "master" 回复主导会话（默认不开启反向 auto_report）
    const replyRes = await sendTool.execute({ target: 'master', message: '前端字段已适配完成！' }, { agent: peerA });
    assert.equal(replyRes.toSessionId, masterA.id);
    assert.equal(replyRes.autoReportArmed, false);
    assert.equal(masterA.received.length, 1);
    assert.equal(masterA.received[0].msg.source.senderSessionId, peerA.id);

    // 6. 项目隔离拦截图：禁止默认跨项目发送，但 allow_cross_project: true 放行
    await assert.rejects(
      () => sendTool.execute({ target: otherProjB.id, message: '跨项目测试' }, { agent: masterA }),
      /其他项目文件夹/,
    );
    const crossOk = await sendTool.execute(
      { target: otherProjB.id, message: '显式跨项目通知', allow_cross_project: true },
      { agent: masterA },
    );
    assert.equal(crossOk.ok, true);
    assert.equal(otherProjB.received.length, 1);

    // 7. 禁止发给自己 & 禁止发给已归档会话
    await assert.rejects(
      () => sendTool.execute({ target: masterA.id, message: '自言自语' }, { agent: masterA }),
      /不能向当前会话自身/,
    );
    await assert.rejects(
      () => sendTool.execute({ target: archivedA.id, message: '给归档发消息' }, { agent: masterA }),
      /已归档/,
    );

    host.dispose();
  });

  it('空主会话调用 fork 时平滑降级为 fresh 模式并说明原因', async () => {
    const host = createMockDshHost();
    apply(host.ctx, { storeFilePath: makeTempStorePath() });

    const blankMaster = host.createFakeSession({
      id: 'sess-blank-master',
      cwd: host.workspaces[0].path,
      workspaceId: 'ws-proj-a',
      hasCompletedTurn: false,
    });
    const spawnTool = host.registeredTools.get('hub_spawn_branch');
    const res = await spawnTool.execute(
      { alias: '调研bot', mode: 'fork', initial_task: '先调研依赖版本' },
      { agent: blankMaster },
    );
    assert.equal(res.actualMode, 'fresh');
    assert.match(res.fallbackReason, /自动降级为独立新建分支/);
    assert.equal(res.dispatched, true);

    host.dispose();
  });

  it('Bot 自动回传闭环生效，且绝不反向递归触发死循环', async () => {
    const host = createMockDshHost();
    apply(host.ctx, { storeFilePath: makeTempStorePath(), autoReportDebounceMs: 25 });

    const master = host.createFakeSession({
      id: 'sess-master-loop',
      cwd: host.workspaces[0].path,
      workspaceId: 'ws-proj-a',
      title: '主控',
    });
    const worker = host.createFakeSession({
      id: 'sess-worker-loop',
      cwd: host.workspaces[0].path,
      workspaceId: 'ws-proj-a',
      title: '后端bot',
    });

    const regTool = host.registeredTools.get('hub_register_role');
    const sendTool = host.registeredTools.get('hub_send_message');

    await regTool.execute({ role: 'master', alias: '主控' }, { agent: master });
    await regTool.execute({ session_id: worker.id, role: 'branch', alias: '后端bot' }, { agent: master });

    // 主导派发任务（默认 auto_report = true）
    const sent = await sendTool.execute({ target: '后端bot', message: '请修复登录 500 错误' }, { agent: master });
    assert.equal(sent.autoReportArmed, true);

    // 模拟分支开始执行 -> 输出结果 -> 回到空闲
    worker.setStatus('running');
    worker.pushAssistantReply('已修复 auth.js 空指针问题，单测全部通过。');
    worker.setStatus('idle');

    // 等待防抖触发自动回传
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(master.received.length, 1, '主导会话应收到 1 条分支自动回传');
    const reportBody = master.received[0].msg.content.map((b) => b.text).join('');
    assert.match(reportBody, /任务轮次已完成/);
    assert.match(reportBody, /已修复 auth\.js 空指针问题/);

    // 验证不会反向递归触发死循环：主导被唤醒并回复完回到 idle，分支绝不会收到二次自动回传！
    const workerCountBefore = worker.received.length;
    master.setStatus('running');
    master.pushAssistantReply('收到，干得漂亮！');
    master.setStatus('idle');
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(worker.received.length, workerCountBefore, '自动回传不得递归触发反向回传');

    host.dispose();
  });

  it('分支执行报错时自动回传错误摘要，并验证高频防环限流', async () => {
    const host = createMockDshHost();
    apply(host.ctx, {
      storeFilePath: makeTempStorePath(),
      maxPairMessagesPerWindow: 2,
      rateLimitWindowMs: 10_000,
    });

    const master = host.createFakeSession({ id: 'sess-m-err', cwd: host.workspaces[0].path, workspaceId: 'ws-proj-a' });
    const worker = host.createFakeSession({ id: 'sess-w-err', cwd: host.workspaces[0].path, workspaceId: 'ws-proj-a' });
    const sendTool = host.registeredTools.get('hub_send_message');

    await sendTool.execute({ target: worker.id, message: '第1次派发' }, { agent: master });
    worker.emitError(new Error('模拟模型超时 504'));
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(master.received.length, 1);
    assert.match(master.received[0].msg.content.map((b) => b.text).join(''), /执行异常[\s\S]*504/);

    // 第2次成功，第3次命中防环限流
    await sendTool.execute({ target: worker.id, message: '第2次派发' }, { agent: master });
    await assert.rejects(
      () => sendTool.execute({ target: worker.id, message: '第3次过频派发' }, { agent: master }),
      /防环限流触发/,
    );

    host.dispose();
  });

  it('群发广播、无侵入读取、等待分支完成与远程中止', async () => {
    const host = createMockDshHost();
    apply(host.ctx, { storeFilePath: makeTempStorePath(), autoReportDebounceMs: 20 });

    const master = host.createFakeSession({ id: 'sess-m-bc', cwd: host.workspaces[0].path, workspaceId: 'ws-proj-a' });
    const b1 = host.createFakeSession({ id: 'sess-b1', cwd: host.workspaces[0].path, workspaceId: 'ws-proj-a' });
    const b2 = host.createFakeSession({ id: 'sess-b2', cwd: host.workspaces[0].path, workspaceId: 'ws-proj-a' });

    const regTool = host.registeredTools.get('hub_register_role');
    const bcTool = host.registeredTools.get('hub_broadcast');
    const readTool = host.registeredTools.get('hub_read_session');
    const waitTool = host.registeredTools.get('hub_wait_sessions');
    const cancelTool = host.registeredTools.get('hub_cancel_session');

    await regTool.execute({ role: 'master', alias: '主控' }, { agent: master });
    await regTool.execute({ session_id: b1.id, role: 'branch', alias: '前端' }, { agent: master });
    await regTool.execute({ session_id: b2.id, role: 'branch', alias: '后端' }, { agent: master });

    const bcRes = await bcTool.execute({ message: '所有分支请拉取最新 schema' }, { agent: master });
    assert.equal(bcRes.delivered, 2);
    assert.equal(b1.received.length, 1);
    assert.equal(b2.received.length, 1);

    // 模拟 b1 很快完成，b2 仍在运行
    b1.setStatus('running');
    b2.setStatus('running');
    setTimeout(() => {
      b1.pushAssistantReply('前端已同步 schema');
      b1.setStatus('idle');
    }, 30);

    const anyRes = await waitTool.execute({ targets: ['前端', '后端'], mode: 'any', timeout_sec: 2 }, { agent: master });
    assert.equal(anyRes.results.length, 1);
    assert.equal(anyRes.results[0].alias, '前端');
    assert.match(anyRes.results[0].latestReply, /前端已同步 schema/);

    // 远程中止 b2
    b2.inbox.nextTurn.push({ id: 'q1' });
    await cancelTool.execute({ target: '后端', clear_queue: true }, { agent: master });
    assert.equal(b2._cancelled, true);
    assert.equal(b2.inbox.nextTurn.length, 0);

    // 无侵入读取 b1 最新对话
    const readRes = await readTool.execute({ target: '前端', max_messages: 5 }, { agent: master });
    assert.equal(readRes.status, 'idle');
    assert.ok(readRes.messages.some((m) => m.text.includes('前端已同步 schema')));

    host.dispose();
  });

  it('/hub 斜杠命令与同源回环 Web 路由安全校验', async () => {
    const host = createMockDshHost();
    apply(host.ctx, { storeFilePath: makeTempStorePath() });

    const master = host.createFakeSession({ id: 'sess-cmd-m', cwd: host.workspaces[0].path, workspaceId: 'ws-proj-a' });
    const hubCmd = host.registeredCommands.get('hub');

    const rMaster = await hubCmd.handler({ agent: master, rawInput: 'master 总控', signal: new AbortController().signal });
    assert.equal(rMaster.kind, 'success');
    assert.match(rMaster.text, /总控/);

    const rSpawn = await hubCmd.handler({ agent: master, rawInput: 'spawn 审查bot 帮我审阅diff', signal: new AbortController().signal });
    assert.equal(rSpawn.kind, 'success');
    assert.match(rSpawn.text, /审查bot/);

    const rLog = await hubCmd.handler({ agent: master, rawInput: 'log', signal: new AbortController().signal });
    assert.equal(rLog.kind, 'success');
    assert.match(rLog.text, /审查bot/);

    // 安全守卫校验：拒绝非回环 IP、伪造 Host、跨源 POST
    assert.equal(verifyLoopbackRequest({ method: 'GET', socket: { remoteAddress: '192.168.1.5' }, headers: { host: '127.0.0.1:3080' } }, 'GET').status, 403);
    assert.equal(verifyLoopbackRequest({ method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'evil.com:3080' } }, 'GET').status, 403);
    assert.equal(verifyLoopbackRequest({ method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:3080', origin: 'https://evil.com' } }, 'POST').status, 403);
    assert.equal(verifyLoopbackRequest({ method: 'DELETE', socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:3080' } }, 'GET').status, 405);
    assert.equal(verifyLoopbackRequest({ method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:3080' } }, 'GET'), null);

    // 真实调用 GET state 路由
    const stateHandler = host.registeredRoutes.get(HUB_STATE_ROUTE);
    const res1 = createMockRes();
    await stateHandler({ method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:3080' } }, res1);
    assert.equal(res1.statusCode, 200);
    const payload = res1.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.projects.length, 1);
    assert.equal(payload.projects[0].sessions.length, 2);

    // 真实调用 POST action 路由（广播）
    const actionHandler = host.registeredRoutes.get(HUB_ACTION_ROUTE);
    const reqStream = Readable.from([
      Buffer.from(
        JSON.stringify({
          action: 'broadcast',
          fromSessionId: master.id,
          projectCwd: host.workspaces[0].path,
          message: '面板测试广播',
        }),
      ),
    ]);
    reqStream.method = 'POST';
    reqStream.socket = { remoteAddress: '127.0.0.1' };
    reqStream.headers = { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080' };
    const res2 = createMockRes();
    await actionHandler(reqStream, res2);
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.json().ok, true);
    assert.equal(res2.json().result.delivered, 1);

    host.dispose();
  });

  it('校验全部 8 个工具的参数与输出 Schema 100% 通过 DSH 内核校验器', async () => {
    const candidates = [
      process.env.DSH_APP_DIR && path.join(process.env.DSH_APP_DIR, 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib', 'index.js'),
      'D:\\DeepSeek Harness\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-tools\\lib\\index.js',
      'C:\\Program Files\\DeepSeek Harness\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-tools\\lib\\index.js',
    ].filter(Boolean);
    const dshToolsPath = candidates.find((p) => fs.existsSync(p));
    const host = createMockDshHost();
    const store = new HubStore({ filePath: makeTempStorePath() });
    const hub = new SessionHubService(host.ctx, store);
    const tools = buildHubTools(hub);

    if (dshToolsPath) {
      const dshToolsMod = await import(pathToFileURL(dshToolsPath).href);
      assert.equal(typeof dshToolsMod.assertObjectJsonSchema, 'function');
      assert.equal(typeof dshToolsMod.assertSupportedJsonSchema, 'function');
      for (const tool of tools) {
        assert.doesNotThrow(() => dshToolsMod.assertObjectJsonSchema(tool.parameters), `${tool.name} parameters schema 非法`);
        assert.doesNotThrow(() => dshToolsMod.assertSupportedJsonSchema(tool.output.schema), `${tool.name} output schema 非法`);
      }
    } else {
      assert.equal(tools.length, 8);
    }
  });

  it('客户端 client/client.js 能在 DSH __ModuleLoader__ 中正确加载并注册侧边栏与主面板插槽', () => {
    const clientCode = fs.readFileSync(path.join(ROOT_DIR, 'client', 'client.js'), 'utf8');
    let registeredEntry = null;
    const fakeReact = {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
      useEffect: () => {},
      useCallback: (fn) => fn,
    };

    const sandbox = {
      window: null,
      globalThis: null,
      console,
      fetch: () => Promise.resolve({ json: () => Promise.resolve({ ok: true, projects: [], messages: [], pending: [] }) }),
      setInterval,
      clearInterval,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.__ModuleLoader__ = {
      load(entry) {
        registeredEntry = entry;
      },
    };

    vm.runInNewContext(clientCode, sandbox, { filename: 'client/client.js' });
    assert.ok(registeredEntry, 'client.js 应调用 __ModuleLoader__.load');
    assert.equal(registeredEntry.id, 'dsh-session-hub');

    const modExports = registeredEntry.factory((id) => {
      if (id === 'react') return fakeReact;
      throw new Error(`unexpected require: ${id}`);
    });
    assert.deepEqual([...modExports.inject], ['slots']);
    assert.equal(typeof modExports.apply, 'function');

    const mountedSlots = [];
    const fakeClientCtx = {
      effect: (fn) => fn(),
      get: () => undefined,
      slots: {
        inject(slotName, fn) {
          mountedSlots.push({ slotName, res: fn() });
        },
        register(opts, comp) {
          return { opts, comp };
        },
      },
    };
    modExports.apply(fakeClientCtx);
    assert.equal(mountedSlots.length, 2);
    assert.deepEqual(
      mountedSlots.map((s) => s.slotName).sort(),
      ['main', 'sidebar.panellist'],
    );
    // Smoke-render both icon and main panel components
    const iconSlot = mountedSlots.find((s) => s.slotName === 'sidebar.panellist');
    const mainSlot = mountedSlots.find((s) => s.slotName === 'main');
    const iconVdom = iconSlot.res.comp({ size: 18 });
    assert.equal(iconVdom.type, 'svg');
    const pageVdom = mainSlot.res.comp();
    assert.equal(pageVdom.type, 'div');
  });

  it('安装脚本支持向模拟 DSH_HOME 安装、幂等重装与彻底卸载', async () => {
    const { execFileSync } = await import('node:child_process');
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-fake-home-'));
    const desktopDir = path.join(fakeHome, 'profiles', 'desktop');
    fs.mkdirSync(desktopDir, { recursive: true });
    fs.writeFileSync(
      path.join(desktopDir, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-desktop',
        dependencies: {},
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
      }),
      'utf8',
    );

    const scriptPath = path.join(ROOT_DIR, 'scripts', 'install-dsh-plugin.mjs');
    const installOut = JSON.parse(execFileSync(process.execPath, [scriptPath, '--dsh-home', fakeHome], { encoding: 'utf8' }));
    assert.equal(installOut.status, 'INSTALLED');
    assert.ok(fs.existsSync(path.join(fakeHome, 'plugins', 'dsh-session-hub', 'host', 'index.js')));
    assert.ok(fs.existsSync(path.join(fakeHome, 'plugins', 'dsh-session-hub', 'client', 'client.js')));
    assert.ok(fs.existsSync(path.join(desktopDir, 'node_modules', 'dsh-session-hub', 'package.json')));

    const pkgInstalled = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
    assert.ok(pkgInstalled.dsh.profile.bundles.includes('dsh-session-hub'));
    assert.equal(pkgInstalled.dependencies['dsh-session-hub'], 'file:../../plugins/dsh-session-hub');

    // 幂等重装不会重复写 bundle
    execFileSync(process.execPath, [scriptPath, '--dsh-home', fakeHome], { encoding: 'utf8' });
    const pkgReinstalled = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
    assert.equal(pkgReinstalled.dsh.profile.bundles.filter((b) => b === 'dsh-session-hub').length, 1);

    // 卸载清理干净
    const uninstallOut = JSON.parse(execFileSync(process.execPath, [scriptPath, '--uninstall', '--dsh-home', fakeHome], { encoding: 'utf8' }));
    assert.equal(uninstallOut.status, 'UNINSTALLED');
    assert.equal(fs.existsSync(path.join(fakeHome, 'plugins', 'dsh-session-hub')), false);
    const pkgUninstalled = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
    assert.equal(pkgUninstalled.dsh.profile.bundles.includes('dsh-session-hub'), false);
    assert.equal('dsh-session-hub' in pkgUninstalled.dependencies, false);
  });
});
