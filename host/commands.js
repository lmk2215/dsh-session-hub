import { formatTime } from './utils.js';

function parseFirstToken(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return { head: '', rest: '' };
  const idx = trimmed.search(/\s/);
  if (idx < 0) return { head: trimmed, rest: '' };
  return {
    head: trimmed.slice(0, idx),
    rest: trimmed.slice(idx).trim(),
  };
}

function statusText(status) {
  switch (status) {
    case 'running':
      return '运行中';
    case 'idle':
      return '空闲';
    case 'input-required':
      return '待人工审批/输入';
    case 'cold':
      return '休眠';
    default:
      return status;
  }
}

function renderHelp() {
  return [
    '### `/hub` 跨会话中枢快捷命令',
    '- `/hub` 或 `/hub status` — 查看当前项目文件夹内的主导会话与分支 Bot 拓扑',
    '- `/hub master` — 将当前会话设为本项目主导会话',
    '- `/hub alias <别称> [职责]` — 为当前会话绑定 Bot 别称（例：`/hub alias 前端bot 负责UI与样式`）',
    '- `/hub spawn <别称> [任务]` — 在当前项目新建分支 Bot 会话，并可选立即派发任务',
    '- `/hub fork <别称> [任务]` — 从当前会话历史上下文 Fork 出分支 Bot，并可选立即派发任务',
    '- `/hub send <别称|ID|master> <消息>` — 跨会话发送消息给指定会话',
    '- `/hub broadcast <消息>` — 向同项目所有分支会话群发通知',
    '- `/hub cancel <别称|ID>` — 远程中止指定分支的当前轮次',
    '- `/hub log` — 查看当前项目最近 10 条跨会话通信流水',
  ].join('\n');
}

/**
 * Register the `/hub` slash command on `ctx.commands`.
 */
export function registerHubCommands(ctx, hub) {
  const commands = ctx.get?.('commands') ?? ctx.commands;
  if (!commands || typeof commands.register !== 'function') return () => {};

  const dispose = commands.register({
    name: 'hub',
    description: '查看或控制当前项目文件夹的跨会话拓扑（设为主导、绑别称、拉起分支、跨会话发消息/广播）',
    input: {
      hint: 'status | master | alias <名> | spawn <名> [任务] | send <目标> <消息> | broadcast <消息> | log',
      attachments: false,
    },
    async handler({ agent, rawInput, signal }) {
      const { head, rest } = parseFirstToken(rawInput);
      const sub = (head || 'status').toLowerCase();

      try {
        if (sub === 'help' || sub === '?') {
          return { kind: 'success', text: renderHelp() };
        }

        if (sub === 'status' || sub === 'list' || sub === 'ls') {
          const data = await hub.listSessions({ callerAgent: agent, signal });
          const lines = [
            `### 会话中枢拓扑（${data.projectCwd}）`,
            `- 当前会话：\`${agent.id}\``,
            `- 项目主导：${data.masterSessionId ? `\`${data.masterSessionId}\`` : '未指定（输入 `/hub master` 将本会话设为主导）'}`,
            '',
          ];
          if (data.sessions.length === 0) {
            lines.push('当前项目暂无可见会话。');
          } else {
            for (const s of data.sessions) {
              const roleIcon = s.role === 'master' ? '👑 主导' : s.role === 'branch' ? '🤖 分支' : '💬 会话';
              const selfMark = s.isSelf ? ' [当前]' : '';
              lines.push(
                `- ${roleIcon}${selfMark} **${s.alias || s.title || s.sessionId}** (\`${s.sessionId}\`) — ${statusText(s.status)}${s.purpose ? ` · ${s.purpose}` : ''}`,
              );
            }
          }
          return { kind: 'success', text: lines.join('\n') };
        }

        if (sub === 'master') {
          const alias = rest || '主控';
          const res = await hub.registerRole({
            callerAgent: agent,
            role: 'master',
            alias,
            signal,
          });
          return {
            kind: 'success',
            text: `已将当前会话 (\`${res.sessionId}\`) 设为项目主导会话，别称：**${res.record.alias}**。`,
          };
        }

        if (sub === 'alias' || sub === 'name') {
          const parsed = parseFirstToken(rest);
          if (!parsed.head) {
            return { kind: 'error', text: '用法：`/hub alias <别称> [职责说明]`，例如 `/hub alias 测试bot 负责自动化测试`' };
          }
          const res = await hub.registerRole({
            callerAgent: agent,
            alias: parsed.head,
            ...(parsed.rest ? { purpose: parsed.rest } : {}),
            signal,
          });
          return {
            kind: 'success',
            text: `已为当前会话 (\`${res.sessionId}\`) 绑定别称：**${res.record.alias}**${res.record.purpose ? `（职责：${res.record.purpose}）` : ''}。`,
          };
        }

        if (sub === 'spawn' || sub === 'fork') {
          const parsed = parseFirstToken(rest);
          if (!parsed.head) {
            return { kind: 'error', text: `用法：\`/hub ${sub} <分支别称> [首条任务指令]\`` };
          }
          const res = await hub.spawnBranch({
            callerAgent: agent,
            alias: parsed.head,
            mode: sub === 'fork' ? 'fork' : 'fresh',
            initialTask: parsed.rest,
            signal,
          });
          return {
            kind: 'success',
            text: [
              `已创建分支 Bot **${res.alias}** (\`${res.sessionId}\`，模式：\`${res.actualMode}\`)`,
              ...(res.fallbackReason ? [`提示：${res.fallbackReason}`] : []),
              res.dispatched ? `已同步派发首条任务并开启自动回传。` : `未附带首条任务，可稍后用 \`/hub send ${res.alias} <消息>\` 通知它。`,
            ].join('\n'),
          };
        }

        if (sub === 'send' || sub === 'msg') {
          const parsed = parseFirstToken(rest);
          if (!parsed.head || !parsed.rest) {
            return { kind: 'error', text: '用法：`/hub send <别称|session_id|master> <消息内容>`' };
          }
          const res = await hub.sendMessage({
            callerAgent: agent,
            target: parsed.head,
            message: parsed.rest,
            delivery: 'steer',
            signal,
          });
          return {
            kind: 'success',
            text: `已发送给 **${res.toAlias || res.toTitle || res.toSessionId}** (\`${res.toSessionId}\`)，自动回传：${res.autoReportArmed ? '开启' : '关闭'}。`,
          };
        }

        if (sub === 'broadcast' || sub === 'bc') {
          if (!rest) {
            return { kind: 'error', text: '用法：`/hub broadcast <要群发给项目分支的消息>`' };
          }
          const res = await hub.broadcast({
            callerAgent: agent,
            message: rest,
            scope: 'branches',
            signal,
          });
          return {
            kind: 'success',
            text: `项目广播完成：成功 **${res.delivered}/${res.total}**${res.note ? `（${res.note}）` : ''}。`,
          };
        }

        if (sub === 'cancel' || sub === 'stop') {
          if (!rest) {
            return { kind: 'error', text: '用法：`/hub cancel <分支别称|session_id>`' };
          }
          const res = await hub.cancelSession({
            callerAgent: agent,
            target: rest,
            signal,
          });
          return { kind: 'success', text: `已中止 **${res.alias}** (\`${res.sessionId}\`)：${res.note}` };
        }

        if (sub === 'log' || sub === 'logs') {
          const info = hub.resolveAgentProject(agent);
          const logs = hub.store.listMessages({ projectKey: info.projectKey, limit: 10 });
          if (logs.length === 0) {
            return { kind: 'success', text: '当前项目暂无跨会话通信记录。' };
          }
          const lines = ['### 最近跨会话通信记录', ''];
          for (const item of logs) {
            lines.push(
              `- \`${formatTime(item.timestamp)}\` [${item.kind}] **${item.fromAlias || item.fromSessionId}** → **${item.toAlias || item.toSessionId}**：${item.preview}`,
            );
          }
          return { kind: 'success', text: lines.join('\n') };
        }

        return {
          kind: 'error',
          text: `未知子命令 \`${sub}\`。输入 \`/hub help\` 查看可用指令。`,
        };
      } catch (err) {
        return {
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        };
      }
    },
  });

  return typeof dispose === 'function' ? dispose : () => {};
}
