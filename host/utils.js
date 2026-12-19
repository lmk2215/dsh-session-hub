import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Normalize a project directory path into a stable cross-platform key.
 * On Windows, lower-cases drive letters and path segments and uses backslashes.
 */
export function normalizeProjectKey(cwd) {
  if (typeof cwd !== 'string') return '';
  const trimmed = cwd.trim();
  if (!trimmed) return '';
  const resolved = path.resolve(trimmed).replace(/[\\/]+$/, '');
  if (process.platform === 'win32') {
    // Preserve drive root like "d:\" while stripping trailing slash on subpaths
    const winRoot = /^[a-zA-Z]:$/.test(resolved) ? `${resolved}\\` : resolved;
    return winRoot.toLowerCase();
  }
  return resolved || '/';
}

/**
 * Resolve DSH home directory respecting DSH_HOME environment variable.
 */
export function resolveDshHome() {
  if (process.env.DSH_HOME && process.env.DSH_HOME.trim()) {
    return path.resolve(process.env.DSH_HOME.trim());
  }
  return path.join(os.homedir(), '.dsh');
}

/**
 * Recursively freeze a cloned plain JSON object so it satisfies DSH immutable message contracts.
 */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

/**
 * Build a DSH-compliant frozen UserMessage with native `agent-message` relay attribution.
 * Matches `@deepseek-ai/dsh-llm`'s `createUserMessage` and `@deepseek-ai/dsh-tool-session-control`.
 */
export function createRelayUserMessage({ senderSessionId, prefix, text }) {
  const content = [];
  if (prefix) {
    content.push({ type: 'text', text: prefix });
  }
  content.push({ type: 'text', text });

  return deepFreeze(
    structuredClone({
      id: crypto.randomUUID(),
      role: 'user',
      content,
      source: {
        kind: 'agent-message',
        form: 'relay',
        senderSessionId: String(senderSessionId),
      },
    }),
  );
}

/**
 * Extract plain readable text from a DSH message's content blocks.
 */
export function extractContentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text);
    } else if (block.type === 'image') {
      parts.push('[图片附件]');
    } else if (block.type === 'file') {
      parts.push(`[文件附件${block.name ? `: ${block.name}` : ''}]`);
    }
  }
  return parts.join('').trim();
}

/**
 * Truncate text cleanly by UTF-16 code units with an omission indicator.
 */
export function truncateText(text, maxChars = 1600) {
  const str = String(text ?? '').trim();
  if (str.length <= maxChars) return str;
  const head = Math.max(80, Math.floor(maxChars * 0.72));
  const tail = Math.max(40, maxChars - head - 32);
  return `${str.slice(0, head)}\n...[已省略 ${str.length - head - tail} 字]...\n${str.slice(str.length - tail)}`;
}

/**
 * Normalize an alias string for storage and case-insensitive lookup.
 */
export function sanitizeAlias(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .slice(0, 48);
}

export function aliasLookupKey(alias) {
  return sanitizeAlias(alias).toLowerCase();
}

/**
 * Race an async promise against an AbortSignal without aborting the underlying shared work.
 */
export async function untilAborted(operation, signal) {
  if (!signal) return operation;
  signal.throwIfAborted();
  let onAbort;
  const abortPromise = new Promise((_resolve, reject) => {
    onAbort = () => reject(signal.reason ?? new Error('Operation aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([operation, abortPromise]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Atomic JSON write using temp file + rename with retry fallback for Windows AV/locks.
 */
export function atomicWriteJsonSync(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.copyFileSync(tmpPath, filePath);
    } finally {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

/**
 * Format timestamp as readable local time string (YYYY-MM-DD HH:mm:ss).
 */
export function formatTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '-';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
