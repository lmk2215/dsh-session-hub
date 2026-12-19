import { isIP } from 'node:net';

export const HUB_STATE_ROUTE = '/_dsh/dsh-session-hub/state';
export const HUB_ACTION_ROUTE = '/_dsh/dsh-session-hub/action';

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_BODY_BYTES = 128 * 1024;

function parseHostName(host) {
  const text = String(host || '').trim().toLowerCase();
  if (!text) return '';
  if (text === '::1') return text;
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?$/.exec(text);
  if (!match) return null;
  if (match[2] !== undefined) {
    const port = Number(match[2]);
    if (port < 1 || port > 65535) return null;
  }
  const name = match[1];
  if (name.startsWith('[')) {
    return isIP(name.slice(1, -1)) === 6 ? name : null;
  }
  return name;
}

function normalizeRemoteAddress(addr) {
  const text = String(addr || '').trim().toLowerCase();
  if (!text) return '';
  const kind = isIP(text);
  if (kind === 0) return null;
  if (kind === 4) return text;
  if (text.startsWith('::ffff:')) {
    const v4 = text.slice(7);
    if (isIP(v4) === 4) return v4;
  }
  return text;
}

/**
 * Strict loopback + localhost-Host + same-origin gate (prevents LAN access and DNS rebinding / CSRF).
 */
export function verifyLoopbackRequest(req, expectedMethod) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method !== expectedMethod) {
    return { status: 405, error: `method ${method} not allowed; use ${expectedMethod}` };
  }

  const remoteAddr = req?.socket?.remoteAddress || req?.connection?.remoteAddress || '';
  if (remoteAddr) {
    const normalized = normalizeRemoteAddress(remoteAddr);
    if (!normalized || (!LOOPBACK_ADDRESSES.has(normalized) && !LOOPBACK_ADDRESSES.has(remoteAddr.toLowerCase()))) {
      return { status: 403, error: `remote address "${remoteAddr}" is not loopback` };
    }
  }

  const hostHeader = req?.headers?.host;
  if (hostHeader) {
    const host = parseHostName(hostHeader);
    if (!host || (!LOCAL_HOSTNAMES.has(host) && !LOCAL_HOSTNAMES.has(String(hostHeader).toLowerCase()))) {
      return { status: 403, error: `host "${hostHeader}" is not localhost` };
    }
  }

  // For POST mutations, validate Origin if present (must be localhost/127.0.0.1/::1 or app://)
  if (expectedMethod === 'POST') {
    const origin = req?.headers?.origin;
    if (origin && origin !== 'null') {
      try {
        const parsed = new URL(String(origin));
        const h = parsed.hostname.toLowerCase();
        if (!LOCAL_HOSTNAMES.has(h) && !LOCAL_HOSTNAMES.has(`[${h}]`)) {
          return { status: 403, error: `cross-origin POST from "${origin}" rejected` };
        }
      } catch {
        return { status: 403, error: 'invalid Origin header' };
      }
    }
  }

  return null;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export function createHubStateHandler(hub) {
  return async (req, res) => {
    const blocked = verifyLoopbackRequest(req, 'GET');
    if (blocked) {
      sendJson(res, blocked.status, { ok: false, error: blocked.error });
      return;
    }
    try {
      const listed = await hub.listSessions({ includeAllProjects: true, includeArchived: false });
      const groupsMap = new Map();
      for (const s of listed.sessions) {
        const key = s.projectKey || '(未分组目录)';
        if (!groupsMap.has(key)) {
          const projRec = hub.store.getProjectByKey(s.projectKey);
          groupsMap.set(key, {
            projectKey: key,
            cwd: s.cwd || '(未知目录)',
            workspaceId: s.workspaceId || projRec?.workspaceId || null,
            masterSessionId: projRec?.masterSessionId || null,
            sessions: [],
          });
        }
        groupsMap.get(key).sessions.push(s);
      }

      const projects = [...groupsMap.values()].sort((a, b) => {
        const aTop = a.sessions[0]?.updatedAt || 0;
        const bTop = b.sessions[0]?.updatedAt || 0;
        return bTop - aTop;
      });

      const messages = hub.store.listMessages({ limit: 60 });
      const pending = [...hub.store.pendingDispatches.values()].map((d) => ({
        dispatchId: d.dispatchId,
        fromSessionId: d.fromSessionId,
        toSessionId: d.toSessionId,
        taskPreview: d.taskPreview,
        dispatchedAt: d.dispatchedAt,
        seenRunning: Boolean(d.seenRunning),
      }));

      sendJson(res, 200, {
        ok: true,
        now: Date.now(),
        config: {
          defaultAutoReport: hub.config.defaultAutoReport,
          strictProjectScope: hub.config.strictProjectScope,
        },
        projects,
        messages,
        pending,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };
}

export function createHubActionHandler(hub) {
  return async (req, res) => {
    const blocked = verifyLoopbackRequest(req, 'POST');
    if (blocked) {
      sendJson(res, blocked.status, { ok: false, error: blocked.error });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }

    const action = String(body?.action || '').trim();
    try {
      if (action === 'set_role') {
        const sessionId = String(body.sessionId || '').trim();
        const cwd = String(body.cwd || '').trim();
        if (!sessionId || !cwd) {
          sendJson(res, 400, { ok: false, error: 'sessionId 与 cwd 不能为空' });
          return;
        }
        const saved = hub.store.upsertSession({
          cwd,
          workspaceId: body.workspaceId || undefined,
          sessionId,
          role: body.role,
          alias: body.alias,
          purpose: body.purpose,
          autoReport: typeof body.autoReport === 'boolean' ? body.autoReport : undefined,
        });
        if (typeof body.renameTitle === 'string' && body.renameTitle.trim()) {
          const controller = hub.ctx.get?.('sessionController') ?? hub.ctx.sessionController;
          try {
            await controller?.rename?.({ sessionId, title: body.renameTitle.trim() });
          } catch {
            // ignore optional rename failure
          }
        }
        sendJson(res, 200, { ok: true, result: saved.record });
        return;
      }

      if (action === 'send') {
        const target = String(body.target || '').trim();
        const message = String(body.message || '').trim();
        const fromSessionId = String(body.fromSessionId || '').trim();
        const projectCwd = String(body.projectCwd || '').trim();
        const result = await hub.sendMessage({
          senderSessionId: fromSessionId,
          projectCwd,
          target,
          message,
          delivery: body.delivery || 'steer',
          autoReport: typeof body.autoReport === 'boolean' ? body.autoReport : undefined,
          allowCrossProject: Boolean(body.allowCrossProject),
          kind: fromSessionId ? 'dispatch' : 'manual',
        });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (action === 'broadcast') {
        const message = String(body.message || '').trim();
        const fromSessionId = String(body.fromSessionId || '').trim();
        const projectCwd = String(body.projectCwd || '').trim();
        const result = await hub.broadcast({
          senderSessionId: fromSessionId,
          projectCwd,
          message,
          targets: Array.isArray(body.targets) ? body.targets : [],
          scope: body.scope || 'branches',
          delivery: body.delivery || 'steer',
          autoReport: typeof body.autoReport === 'boolean' ? body.autoReport : undefined,
        });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (action === 'spawn') {
        const controller = hub.ctx.get?.('sessionController') ?? hub.ctx.sessionController;
        const fromSessionId = String(body.fromSessionId || '').trim();
        let callerAgent = null;
        if (fromSessionId && controller?.resolveAgent) {
          const found = await controller.resolveAgent(fromSessionId);
          if (!('error' in found)) callerAgent = found.agent;
        }
        if (!callerAgent) {
          // Create a synthetic project descriptor for fresh branch creation when master is cold
          const fakeAgent = {
            id: fromSessionId,
            session: { header: { cwd: String(body.projectCwd || process.cwd()) } },
          };
          const result = await hub.spawnBranch({
            callerAgent: fakeAgent,
            alias: body.alias,
            purpose: body.purpose || '',
            mode: 'fresh',
            title: body.title || '',
            initialTask: body.initialTask || '',
            autoReport: typeof body.autoReport === 'boolean' ? body.autoReport : undefined,
          });
          sendJson(res, 200, { ok: true, result });
          return;
        }
        const result = await hub.spawnBranch({
          callerAgent,
          alias: body.alias,
          purpose: body.purpose || '',
          mode: body.mode || 'fresh',
          title: body.title || '',
          initialTask: body.initialTask || '',
          autoReport: typeof body.autoReport === 'boolean' ? body.autoReport : undefined,
        });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (action === 'cancel') {
        const result = await hub.cancelSession({
          projectCwd: String(body.projectCwd || ''),
          target: String(body.target || ''),
          clearQueue: Boolean(body.clearQueue),
          allowCrossProject: true,
        });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (action === 'read') {
        const result = await hub.readSession({
          projectCwd: String(body.projectCwd || ''),
          target: String(body.target || ''),
          maxMessages: Number(body.maxMessages) || 8,
          allowCrossProject: true,
        });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      sendJson(res, 400, { ok: false, error: `未知操作 action="${action}"` });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };
}

/**
 * Mount local-only state & control HTTP routes onto DSH host webServer.
 */
export function installHubWebRoutes(ctx, hub) {
  if (!ctx || typeof ctx.inject !== 'function') return;
  const stateHandler = createHubStateHandler(hub);
  const actionHandler = createHubActionHandler(hub);

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const d1 = webCtx.webServer.register(
        {
          kind: 'exact',
          path: HUB_STATE_ROUTE,
          handler: (req, res) => stateHandler(req, res),
        },
        'dsh-session-hub: state route',
      );
      const d2 = webCtx.webServer.register(
        {
          kind: 'exact',
          path: HUB_ACTION_ROUTE,
          handler: (req, res) => actionHandler(req, res),
        },
        'dsh-session-hub: action route',
      );
      return () => {
        if (typeof d1 === 'function') d1();
        if (typeof d2 === 'function') d2();
      };
    }, 'dsh-session-hub: web routes');
  });
}
