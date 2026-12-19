import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  aliasLookupKey,
  atomicWriteJsonSync,
  normalizeProjectKey,
  resolveDshHome,
  sanitizeAlias,
  truncateText,
} from './utils.js';

const SCHEMA_VERSION = 1;
const MAX_MESSAGE_LOGS = 300;
const MAX_PENDING_DISPATCHES = 200;

function createEmptyState() {
  return {
    version: SCHEMA_VERSION,
    projects: {},
    messages: [],
  };
}

/**
 * Durable per-project topology and message bus audit store.
 * Persists to `~/.dsh/plugins-data/dsh-session-hub/state.json` (or custom path in tests).
 */
export class HubStore {
  constructor(options = {}) {
    const defaultDir = path.join(resolveDshHome(), 'plugins-data', 'dsh-session-hub');
    this.filePath = options.filePath || path.join(defaultDir, 'state.json');
    this.maxMessageLogs = options.maxMessageLogs || MAX_MESSAGE_LOGS;
    this.state = this.load();
    this.pendingDispatches = new Map();
    this.pairRateBuckets = new Map();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return createEmptyState();
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return createEmptyState();
      return {
        version: SCHEMA_VERSION,
        projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
        messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-this.maxMessageLogs) : [],
      };
    } catch {
      return createEmptyState();
    }
  }

  save() {
    try {
      atomicWriteJsonSync(this.filePath, this.state);
    } catch {
      // Non-fatal in read-only or ephemeral environments
    }
  }

  ensureProject(cwd, workspaceId = undefined) {
    const key = normalizeProjectKey(cwd);
    if (!key) return null;
    if (!this.state.projects[key]) {
      this.state.projects[key] = {
        projectKey: key,
        cwd: path.resolve(cwd),
        workspaceId: workspaceId || null,
        masterSessionId: null,
        sessions: {},
        updatedAt: Date.now(),
      };
    } else {
      const proj = this.state.projects[key];
      if (workspaceId && !proj.workspaceId) proj.workspaceId = workspaceId;
      if (!proj.sessions || typeof proj.sessions !== 'object') proj.sessions = {};
    }
    return this.state.projects[key];
  }

  getProject(cwd) {
    const key = normalizeProjectKey(cwd);
    if (!key) return null;
    return this.state.projects[key] || null;
  }

  getProjectByKey(projectKey) {
    return this.state.projects[projectKey] || null;
  }

  listProjects() {
    return Object.values(this.state.projects).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  /**
   * Locate session metadata across all projects when caller only knows sessionId.
   */
  findSessionRecord(sessionId) {
    if (!sessionId) return null;
    for (const proj of Object.values(this.state.projects)) {
      const rec = proj.sessions?.[sessionId];
      if (rec) {
        return { project: proj, record: rec };
      }
    }
    return null;
  }

  /**
   * Register or update a session's role, alias, purpose, and parent master link.
   */
  upsertSession({
    cwd,
    workspaceId,
    sessionId,
    alias,
    role,
    purpose,
    parentMasterId,
    autoReport,
  }) {
    const proj = this.ensureProject(cwd, workspaceId);
    if (!proj || !sessionId) return null;
    const now = Date.now();
    const existing = proj.sessions[sessionId] || {
      sessionId,
      alias: '',
      role: 'peer',
      purpose: '',
      parentMasterId: null,
      autoReport: true,
      createdAt: now,
      updatedAt: now,
    };

    if (alias !== undefined) {
      const cleaned = sanitizeAlias(alias);
      if (cleaned) {
        const key = aliasLookupKey(cleaned);
        // Ensure uniqueness within project by clearing conflict on other sessions
        for (const [otherId, otherRec] of Object.entries(proj.sessions)) {
          if (otherId !== sessionId && aliasLookupKey(otherRec.alias) === key) {
            otherRec.alias = '';
            otherRec.updatedAt = now;
          }
        }
      }
      existing.alias = cleaned;
    }

    if (role !== undefined && ['master', 'branch', 'peer'].includes(role)) {
      if (role === 'master') {
        // Demote previous master to peer if different
        if (proj.masterSessionId && proj.masterSessionId !== sessionId && proj.sessions[proj.masterSessionId]) {
          if (proj.sessions[proj.masterSessionId].role === 'master') {
            proj.sessions[proj.masterSessionId].role = 'peer';
            proj.sessions[proj.masterSessionId].updatedAt = now;
          }
        }
        proj.masterSessionId = sessionId;
      } else if (proj.masterSessionId === sessionId) {
        proj.masterSessionId = null;
      }
      existing.role = role;
    }

    if (purpose !== undefined) {
      existing.purpose = String(purpose ?? '').trim().slice(0, 240);
    }
    if (parentMasterId !== undefined) {
      existing.parentMasterId = parentMasterId || null;
    }
    if (typeof autoReport === 'boolean') {
      existing.autoReport = autoReport;
    }

    existing.updatedAt = now;
    proj.sessions[sessionId] = existing;
    proj.updatedAt = now;
    this.save();
    return { project: proj, record: existing };
  }

  /**
   * Ensure a project has a master session (set caller as master if none is set yet).
   */
  ensureMasterIfUnset(cwd, sessionId, workspaceId) {
    const proj = this.ensureProject(cwd, workspaceId);
    if (!proj || !sessionId) return null;
    if (!proj.masterSessionId) {
      return this.upsertSession({
        cwd,
        workspaceId,
        sessionId,
        role: 'master',
        alias: proj.sessions[sessionId]?.alias || '主控',
      });
    }
    return { project: proj, record: proj.sessions[proj.masterSessionId] || null };
  }

  /**
   * Remove a stale or deleted session from topology records.
   */
  removeSession(cwd, sessionId) {
    const proj = this.getProject(cwd);
    if (!proj || !proj.sessions[sessionId]) return false;
    delete proj.sessions[sessionId];
    if (proj.masterSessionId === sessionId) {
      proj.masterSessionId = null;
    }
    proj.updatedAt = Date.now();
    this.save();
    return true;
  }

  /**
   * Resolve a target string (alias, "master", or sessionId) inside a project.
   */
  resolveAliasInProject(cwd, target) {
    const proj = this.getProject(cwd);
    if (!proj) return null;
    const raw = String(target ?? '').trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (lower === 'master' || lower === '主控' || lower === '主导' || lower === '主会话') {
      return proj.masterSessionId || null;
    }
    if (proj.sessions[raw]) return raw;
    for (const [sid, rec] of Object.entries(proj.sessions)) {
      if (rec.alias && aliasLookupKey(rec.alias) === lower) {
        return sid;
      }
    }
    return null;
  }

  /**
   * Track an outgoing dispatch awaiting auto-report back to the sender.
   */
  trackPendingDispatch({
    fromSessionId,
    toSessionId,
    projectKey,
    taskPreview,
    baselineSeq,
    messageId,
  }) {
    const dispatch = {
      dispatchId: crypto.randomUUID(),
      fromSessionId,
      toSessionId,
      projectKey,
      taskPreview: truncateText(taskPreview, 200),
      baselineSeq: Number.isInteger(baselineSeq) ? baselineSeq : -1,
      messageId: messageId || '',
      dispatchedAt: Date.now(),
      seenRunning: false,
      notified: false,
    };
    this.pendingDispatches.set(toSessionId, dispatch);
    // Bound in-memory map size
    if (this.pendingDispatches.size > MAX_PENDING_DISPATCHES) {
      const oldestKey = this.pendingDispatches.keys().next().value;
      if (oldestKey) this.pendingDispatches.delete(oldestKey);
    }
    return dispatch;
  }

  getPendingDispatch(toSessionId) {
    return this.pendingDispatches.get(toSessionId) || null;
  }

  clearPendingDispatch(toSessionId) {
    this.pendingDispatches.delete(toSessionId);
  }

  /**
   * Sliding-window anti-loop rate limiter per ordered session pair.
   */
  checkAndRecordRateLimit(fromSessionId, toSessionId, maxPerWindow, windowMs) {
    const now = Date.now();
    const pairKey = `${fromSessionId}->${toSessionId}`;
    const list = this.pairRateBuckets.get(pairKey) || [];
    const cutoff = now - windowMs;
    const recent = list.filter((ts) => ts >= cutoff);
    if (recent.length >= maxPerWindow) {
      this.pairRateBuckets.set(pairKey, recent);
      return {
        allowed: false,
        count: recent.length,
        retryAfterMs: Math.max(1000, recent[0] + windowMs - now),
      };
    }
    recent.push(now);
    this.pairRateBuckets.set(pairKey, recent);
    return { allowed: true, count: recent.length, retryAfterMs: 0 };
  }

  /**
   * Append an entry to the cross-session message audit log.
   */
  recordMessage({
    projectKey,
    kind,
    fromSessionId,
    fromAlias,
    toSessionId,
    toAlias,
    delivery,
    preview,
    messageId,
    status = 'delivered',
    error = '',
  }) {
    const entry = {
      id: messageId || crypto.randomUUID(),
      timestamp: Date.now(),
      projectKey: projectKey || '',
      kind: kind || 'dispatch',
      fromSessionId: String(fromSessionId || ''),
      fromAlias: String(fromAlias || ''),
      toSessionId: String(toSessionId || ''),
      toAlias: String(toAlias || ''),
      delivery: delivery || 'steer',
      preview: truncateText(preview, 280),
      status,
      ...(error ? { error: String(error).slice(0, 240) } : {}),
    };
    this.state.messages.push(entry);
    if (this.state.messages.length > this.maxMessageLogs) {
      this.state.messages.splice(0, this.state.messages.length - this.maxMessageLogs);
    }
    this.save();
    return entry;
  }

  listMessages({ projectKey = '', sessionId = '', limit = 40 } = {}) {
    let items = this.state.messages;
    if (projectKey) {
      items = items.filter((m) => m.projectKey === projectKey);
    }
    if (sessionId) {
      items = items.filter((m) => m.fromSessionId === sessionId || m.toSessionId === sessionId);
    }
    const capped = Math.max(1, Math.min(200, Number(limit) || 40));
    return items.slice(-capped).reverse();
  }
}
