import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHubCommands } from './commands.js';
import { resolveConfig, SessionHubService } from './hub-service.js';
import { HubStore } from './hub-store.js';
import { buildHubTools } from './tools.js';
import { installHubWebRoutes } from './web-routes.js';

export const name = 'dsh-session-hub';
export const inject = ['tools', 'sessionController'];

const SKILL_DIR = fileURLToPath(new URL('../skills/session-hub', import.meta.url));
const CONTEXT_NAME = 'dsh-session-hub:identity';
const CONTEXT_ORDER = 9520;

function registerBundledSkill(skCtx) {
  try {
    const skillMdPath = path.join(SKILL_DIR, 'SKILL.md');
    if (!fs.existsSync(skillMdPath)) return () => {};
    const raw = fs.readFileSync(skillMdPath, 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
    let description = '跨会话中枢协作协议：在同项目文件夹内由主导会话分派任务、拉起分支 Bot、广播通知与自动回传结果。';
    if (fm) {
      const m = /description:\s*(.+)/.exec(fm[1]);
      if (m) description = m[1].trim().replace(/^["']|["']$/g, '');
    }
    const content = fm ? raw.slice(fm[0].length).trimStart() : raw;
    return skCtx.skills.register({
      name: 'session-hub',
      description,
      content,
      resourceBase: { kind: 'directory', path: SKILL_DIR },
      source: 'runtime',
    });
  } catch {
    return () => {};
  }
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig);
  const store = new HubStore(rawConfig?.storeFilePath ? { filePath: rawConfig.storeFilePath } : {});
  const hub = new SessionHubService(ctx, store, config);

  // 1. Register the 8 model-facing cross-session orchestration tools
  const tools = buildHubTools(hub);
  ctx.effect(() => {
    const disposers = tools.map((def) => ctx.tools.register(def));
    return () => {
      for (const dispose of disposers) {
        if (typeof dispose === 'function') dispose();
      }
    };
  }, 'dsh-session-hub: tools');

  // 2. Attach Host lifecycle listeners for automatic Bot report-back
  ctx.effect(() => hub.attachListeners(), 'dsh-session-hub: auto-report listeners');

  // 3. Register `/hub` human slash command when commands service is available
  if (typeof ctx.inject === 'function') {
    ctx.inject(['commands'], (cmdCtx) => {
      cmdCtx.effect(() => registerHubCommands(cmdCtx, hub), 'dsh-session-hub: /hub command');
    });

    // 4. Register bundled `session-hub` collaboration protocol skill
    ctx.inject(['skills'], (skCtx) => {
      skCtx.effect(() => registerBundledSkill(skCtx), 'dsh-session-hub: bundled skill');
    });

    // 5. Inject lightweight dynamic identity card into system prompt context
    if (config.injectContextCard) {
      ctx.inject(['systemPrompt'], (spCtx) => {
        spCtx.effect(() => {
          if (typeof spCtx.systemPrompt?.context !== 'function') return () => {};
          return spCtx.systemPrompt.context({
            name: CONTEXT_NAME,
            order: CONTEXT_ORDER,
            required: false,
            interpolate: false,
            text: ({ agent }) => hub.buildDynamicContextCard(agent),
          });
        }, 'dsh-session-hub: dynamic identity context');
      });
    }

    // 6. Expose loopback-only HTTP endpoints for the sidebar Session Hub workbench UI
    if (config.enableWebPanel) {
      installHubWebRoutes(ctx, hub);
    }
  }

  return hub;
}

export { HubStore } from './hub-store.js';
export { SessionHubService, HubError, resolveConfig, DEFAULT_CONFIG } from './hub-service.js';
export { buildHubTools } from './tools.js';
export { registerHubCommands } from './commands.js';
export { installHubWebRoutes, HUB_STATE_ROUTE, HUB_ACTION_ROUTE, verifyLoopbackRequest } from './web-routes.js';

export default {
  name,
  inject,
  apply,
};
