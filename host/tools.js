import { formatTime } from './utils.js';

function jsonTextOutput() {
  return {
    schema: { type: 'object' },
    render: (_args, value) => [{ type: 'text', text: String(value?.rendered || JSON.stringify(value, null, 2)) }],
  };
}

function requireCaller(exec, toolName) {
  if (!exec?.agent) {
    throw new Error(`${toolName} 需要在活跃会话上下文中调用（exec.agent 不可用）。`);
  }
  return exec.agent;
}

function statusBadge(status) {
  switch (status) {
    case 'running':
      return '🔵 运行中';
    case 'idle':
      return '🟢 空闲';
    case 'input-required':
      return '🟠 等待人工审批/输入';
    case 'cold':
      return '⚪ 休眠(发消息可自动唤醒)';
    default:
      return status;
  }
}

function roleBadge(role) {
  if (role === 'master') return '👑 主导';
  if (role === 'branch') return '🤖 分支Bot';
  return '💬 普通会话';
}

function renderSessionTable(data) {
  const lines = [
    `项目目录：\`${data.projectCwd || '(全部项目)'}\``,
    `当前主导会话：${data.masterSessionId ? `\`${data.masterSessionId}\`` : '尚未指定（可调用 `hub_register_role(role="master")` 设置）'}`,
    '',
  ];
  if (!data.sessions || data.sessions.length === 0) {
    lines.push('当前范围内暂无可见会话。');
    return lines.join('\n');
  }
  lines.push('| 角色 | 别称 (alias) | 标题 | 状态 | 职责 | 会话 ID |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
  for (const s of data.sessions) {
    const selfMark = s.isSelf ? ' **(当前)**' : '';
    lines.push(
      `| ${roleBadge(s.role)}${selfMark} | ${s.alias || '-'} | ${(s.title || '-').replace(/\|/g, '｜')} | ${statusBadge(s.status)}${s.queuedCount > 0 ? ` (排队${s.queuedCount})` : ''} | ${(s.purpose || '-').replace(/\|/g, '｜')} | \`${s.sessionId}\` |`,
    );
  }
  return lines.join('\n');
}

/**
 * Build the 8 model-facing cross-session orchestration tools.
 */
export function buildHubTools(hub) {
  return [
    // 1. hub_list_sessions
    {
      name: 'hub_list_sessions',
      host: 'independent',
      description:
        '列出当前项目文件夹（默认同工作区/同 cwd）内的所有普通会话与分支 Bot 会话，查看各自的别称(alias)、角色(master/branch/peer)、职责、实时运行状态及 session_id。',
      parameters: {
        type: 'object',
        properties: {
          include_all_projects: {
            type: 'boolean',
            description: '是否同时列出其他项目文件夹的会话，默认 false（仅列出当前项目文件夹）。',
          },
          include_archived: {
            type: 'boolean',
            description: '是否包含已归档会话，默认 false。',
          },
        },
      },
      output: jsonTextOutput(),
      isConcurrencySafe: () => true,
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: args?.include_all_projects ? '查看全部项目会话拓扑' : '查看当前项目会话列表',
        rawInput: args?.include_all_projects ? 'all_projects' : 'current_project',
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_list_sessions');
        const data = await hub.listSessions({
          callerAgent: caller,
          includeAllProjects: Boolean(args?.include_all_projects),
          includeArchived: Boolean(args?.include_archived),
          signal: exec.signal,
        });
        return {
          ok: true,
          ...data,
          rendered: renderSessionTable(data),
        };
      },
    },

    // 2. hub_register_role
    {
      name: 'hub_register_role',
      host: 'independent',
      description:
        '在当前项目文件夹内设置会话角色（设为项目主导 master 或分支 branch）并绑定易记的 Bot 别称（alias）和职责说明；可选同步重命名侧边栏会话标题。',
      parameters: {
        type: 'object',
        properties: {
          session_id: {
            type: 'string',
            description: '要设置的会话 ID（省略则默认设置当前会话）。',
          },
          role: {
            type: 'string',
            enum: ['master', 'branch', 'peer'],
            description: '角色：master（项目主导会话）、branch（分支 Bot 会话）、peer（普通协作会话）。',
          },
          alias: {
            type: 'string',
            description: '会话 Bot 别称（项目内唯一，例如 "主控"、"前端bot"、"测试bot"、"审阅bot"）。',
          },
          purpose: {
            type: 'string',
            description: '该会话的职责分工说明（可选）。',
          },
          rename_title: {
            type: 'string',
            description: '可选：同步修改该会话在 DSH 侧边栏显示的标题。',
          },
          auto_report: {
            type: 'boolean',
            description: '可选：设置该分支默认是否开启任务完成自动回传主导会话。',
          },
        },
      },
      output: jsonTextOutput(),
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: `登记会话角色${args?.alias ? `：${args.alias}` : ''}`,
        rawInput: args?.session_id || 'current',
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_register_role');
        const res = await hub.registerRole({
          callerAgent: caller,
          targetSessionId: args?.session_id || '',
          role: args?.role,
          alias: args?.alias,
          purpose: args?.purpose,
          renameTitle: args?.rename_title,
          autoReport: args?.auto_report,
          signal: exec.signal,
        });
        const rendered = [
          `已更新会话角色配置：`,
          `- 会话 ID：\`${res.sessionId}\``,
          `- 角色：${roleBadge(res.record.role)}`,
          `- 别称：${res.record.alias || '(无)'}`,
          `- 职责：${res.record.purpose || '(无)'}`,
          ...(res.title ? [`- 侧边栏标题已更新为：${res.title}`] : []),
          `- 项目当前主导：\`${res.masterSessionId || '未指定'}\``,
        ].join('\n');
        return { ok: true, ...res, rendered };
      },
    },

    // 3. hub_spawn_branch
    {
      name: 'hub_spawn_branch',
      host: 'independent',
      description:
        '在当前项目文件夹中创建一个新的分支 Bot 会话（出现在侧边栏，用户可随时点击查看和介入），支持 fresh（干净新会话）或 fork（克隆当前会话历史上下文作为起点），并可一步附带首条任务指令直接派发唤醒。',
      parameters: {
        type: 'object',
        properties: {
          alias: {
            type: 'string',
            description: '分支 Bot 别称（必填，例如 "后端bot"、"测试bot"、"文档bot"）。',
          },
          purpose: {
            type: 'string',
            description: '该分支的职责分工描述（例如 "负责重构认证模块并补充单元测试"）。',
          },
          mode: {
            type: 'string',
            enum: ['fresh', 'fork'],
            description: '创建方式：fresh=新建空白独立会话（默认）；fork=从当前会话已完成的历史上下文克隆出分支。',
          },
          title: {
            type: 'string',
            description: '侧边栏显示标题（可选，默认 "[Bot] <alias>"）。',
          },
          context_brief: {
            type: 'string',
            description: '可选：补充同步给新分支的项目背景摘要（在 fresh 模式或 fork 降级时尤为有用）。',
          },
          initial_task: {
            type: 'string',
            description: '可选：创建后立即派发的首条任务指令（填入后会自动唤醒该分支开始干活）。',
          },
          auto_report: {
            type: 'boolean',
            description: '该分支完成本轮任务后是否自动把结果摘要回传给主导会话，默认 true。',
          },
        },
        required: ['alias'],
      },
      output: jsonTextOutput(),
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: `拉起分支 Bot：${args?.alias || ''}`,
        rawInput: args?.mode || 'fresh',
        content: args?.initial_task ? [{ type: 'text', text: String(args.initial_task) }] : undefined,
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_spawn_branch');
        const res = await hub.spawnBranch({
          callerAgent: caller,
          alias: args?.alias,
          purpose: args?.purpose || '',
          mode: args?.mode || 'fresh',
          title: args?.title || '',
          contextBrief: args?.context_brief || '',
          initialTask: args?.initial_task || '',
          autoReport: args?.auto_report,
          signal: exec.signal,
        });
        const lines = [
          `已成功拉起分支 Bot 会话：`,
          `- 别称：**${res.alias}**`,
          `- 标题：${res.title}`,
          `- 会话 ID：\`${res.sessionId}\``,
          `- 创建模式：\`${res.actualMode}\`${res.fallbackReason ? `（${res.fallbackReason}）` : ''}`,
          `- 自动回传主导：${res.autoReport ? '已开启（完成后将自动回报）' : '已关闭'}`,
          `- 初始任务派发：${res.dispatched ? `已投递并唤醒（messageId: \`${res.messageId}\`）` : '暂未派发任务（可稍后调用 hub_send_message）'}`,
        ];
        return { ok: true, ...res, rendered: lines.join('\n') };
      },
    },

    // 4. hub_send_message
    {
      name: 'hub_send_message',
      host: 'independent',
      description:
        '向同项目文件夹的另一个会话发送任务指令或通知消息（类似 Bot 消息投递）。目标可填 Bot 别称(alias)、session_id，或快捷词 "master"（向主导会话汇报）。空闲会话会自动唤醒执行，忙碌会话按 delivery 模式切入或排队。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            description: '目标会话：填 Bot 别称（如 "前端bot"）、精确 session_id，或 "master"（发给项目主导会话）。',
          },
          message: {
            type: 'string',
            description: '要发送的非空消息或任务内容。',
          },
          delivery: {
            type: 'string',
            enum: ['steer', 'followup', 'inject'],
            description: '投递策略：steer=空闲立即唤醒/忙碌时下一步切入（默认）；followup=排到当前轮结束后执行；inject=仅静默注入上下文不唤醒。',
          },
          auto_report: {
            type: 'boolean',
            description: '目标跑完本轮后是否自动回传结果摘要给发送方（主导派发给分支时默认 true，分支汇报给主导时默认 false）。',
          },
          allow_cross_project: {
            type: 'boolean',
            description: '是否允许跨项目文件夹发送（默认 false，仅在用户明确要求通知其他项目时设为 true）。',
          },
        },
        required: ['target', 'message'],
      },
      output: jsonTextOutput(),
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: `跨会话发消息 → ${args?.target || ''}`,
        rawInput: String(args?.target || ''),
        content: [{ type: 'text', text: String(args?.message || '') }],
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_send_message');
        const res = await hub.sendMessage({
          callerAgent: caller,
          target: args?.target,
          message: args?.message,
          delivery: args?.delivery || 'steer',
          autoReport: args?.auto_report,
          allowCrossProject: Boolean(args?.allow_cross_project),
          signal: exec.signal,
        });
        const targetLabel = res.toAlias || res.toTitle || res.toSessionId;
        const rendered = [
          `消息已送达 **${targetLabel}** (\`${res.toSessionId}\`)`,
          `- 投递模式：\`${res.delivery}\` | 消息 ID：\`${res.messageId}\``,
          `- 自动回传：${res.autoReportArmed ? '已挂载（对方本轮完成后将自动回报结果）' : '未开启'}`,
        ].join('\n');
        return { ok: true, ...res, rendered };
      },
    },

    // 5. hub_broadcast
    {
      name: 'hub_broadcast',
      host: 'independent',
      description:
        '向当前项目文件夹下的多个或全部分支 Bot 会话一次性群发通知/指令（例如同步接口变更、下发统一规范或启动并行自查）。',
      parameters: {
        type: 'object',
        properties: {
          message: {
            type: 'string',
            description: '要广播的消息内容。',
          },
          targets: {
            type: 'array',
            items: { type: 'string' },
            description: '可选：指定要接收的别称或 session_id 列表；省略时按 scope 自动群发。',
          },
          scope: {
            type: 'string',
            enum: ['branches', 'all_project'],
            description: '当未指定 targets 时的群发范围：branches=项目下所有分支 Bot（默认，若无显式分支则回退到同项目其他会话）；all_project=同项目全部其他会话。',
          },
          delivery: {
            type: 'string',
            enum: ['steer', 'followup', 'inject'],
            description: '投递策略，默认 steer。',
          },
          auto_report: {
            type: 'boolean',
            description: '是否要求各分支完成后自动回传，默认遵循全局配置（true）。',
          },
        },
        required: ['message'],
      },
      output: jsonTextOutput(),
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: `项目群发广播 (${Array.isArray(args?.targets) && args.targets.length > 0 ? `${args.targets.length}个目标` : args?.scope || 'branches'})`,
        rawInput: args?.scope || 'branches',
        content: [{ type: 'text', text: String(args?.message || '') }],
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_broadcast');
        const res = await hub.broadcast({
          callerAgent: caller,
          message: args?.message,
          targets: args?.targets,
          scope: args?.scope || 'branches',
          delivery: args?.delivery || 'steer',
          autoReport: args?.auto_report,
          signal: exec.signal,
        });
        const lines = [
          `广播完成：共 **${res.total}** 个目标，成功 **${res.delivered}**，失败 **${res.failed}**。`,
        ];
        if (res.note) lines.push(res.note);
        for (const r of res.results || []) {
          if (r.ok) {
            lines.push(`- ✅ **${r.alias}** (\`${r.sessionId}\`) — messageId: \`${r.messageId}\``);
          } else {
            lines.push(`- ❌ \`${r.target}\` — ${r.error}`);
          }
        }
        return { ...res, rendered: lines.join('\n') };
      },
    },

    // 6. hub_read_session
    {
      name: 'hub_read_session',
      host: 'independent',
      description:
        '无侵入读取目标会话的实时运行状态、待审批/提问状态以及最近几条对话内容（不会唤醒休眠会话，也不会打断正在运行的分支）。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            description: '目标会话的别称(alias)、session_id 或 "master"。',
          },
          max_messages: {
            type: 'integer',
            description: '最多读取最近几条用户/助手消息（1~30，默认 6）。',
          },
          allow_cross_project: {
            type: 'boolean',
            description: '是否允许读取其他项目的会话，默认 false。',
          },
        },
        required: ['target'],
      },
      output: jsonTextOutput(),
      isConcurrencySafe: () => true,
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: `查看会话进展：${args?.target || ''}`,
        rawInput: String(args?.target || ''),
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_read_session');
        const res = await hub.readSession({
          callerAgent: caller,
          target: args?.target,
          maxMessages: args?.max_messages ?? 6,
          allowCrossProject: Boolean(args?.allow_cross_project),
          signal: exec.signal,
        });
        const lines = [
          `### 会话快照：${res.alias || res.title || res.sessionId}`,
          `- 会话 ID：\`${res.sessionId}\` | 角色：${roleBadge(res.role)} | 状态：${statusBadge(res.status)}${res.queuedCount > 0 ? ` | 排队：${res.queuedCount}` : ''}`,
          ...(res.pendingInput.length > 0 ? [`- ⚠️ 待人工介入：\`${res.pendingInput.join(', ')}\``] : []),
          '',
        ];
        if (res.messages.length === 0) {
          lines.push('（暂无可读文本对话记录）');
        } else {
          for (const m of res.messages) {
            const who = m.role === 'assistant' ? '🤖 助手' : m.sourceKind === 'agent-message' ? '📨 跨会话消息' : '👤 用户';
            lines.push(`**[#${m.seq} ${who} · ${formatTime(m.time)}]**\n${m.text}\n`);
          }
        }
        return { ok: true, ...res, rendered: lines.join('\n') };
      },
    },

    // 7. hub_wait_sessions
    {
      name: 'hub_wait_sessions',
      host: 'independent',
      description:
        '等待一个或多个分支 Bot 会话完成本轮执行（进入 idle 或遇到需人工审批的 input-required）并直接汇总它们的最新回复。适合主导会话派发完多个并行任务后同步验收。',
      parameters: {
        type: 'object',
        properties: {
          targets: {
            type: 'array',
            items: { type: 'string' },
            description: '要等待的目标会话别称或 session_id 列表。',
          },
          mode: {
            type: 'string',
            enum: ['all', 'any'],
            description: '等待策略：all=等全部目标就绪/超时（默认）；any=任意一个率先完成即返回。',
          },
          timeout_sec: {
            type: 'integer',
            description: '最长等待秒数（1~300，默认 60）。',
          },
          allow_cross_project: {
            type: 'boolean',
            description: '是否允许等待跨项目会话，默认 false。',
          },
        },
        required: ['targets'],
      },
      output: jsonTextOutput(),
      timeoutMs: 310_000,
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: `等待分支完成 (${Array.isArray(args?.targets) ? args.targets.join(', ') : ''})`,
        rawInput: args?.mode || 'all',
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_wait_sessions');
        const res = await hub.waitSessions({
          callerAgent: caller,
          targets: args?.targets || [],
          mode: args?.mode || 'all',
          timeoutSec: args?.timeout_sec ?? 60,
          allowCrossProject: Boolean(args?.allow_cross_project),
          signal: exec.signal,
        });
        const lines = [`等待结果（模式：\`${res.mode}\`）：`, ''];
        for (const r of res.results || []) {
          const reasonLabel =
            r.reason === 'idle'
              ? '✅ 已完成(idle)'
              : r.reason === 'input-required'
                ? `⚠️ 等待人工介入(${(r.pendingInput || []).join('/')})`
                : r.reason === 'timeout'
                  ? '⏳ 等待超时(仍在后台运行)'
                  : `❌ 异常(${r.error || r.reason})`;
          lines.push(`#### ${r.alias} (\`${r.sessionId}\`) — ${reasonLabel}`);
          lines.push(r.latestReply ? r.latestReply : '（本轮暂无新的文本回复）');
          lines.push('');
        }
        return { ok: true, ...res, rendered: lines.join('\n') };
      },
    },

    // 8. hub_cancel_session
    {
      name: 'hub_cancel_session',
      host: 'independent',
      description:
        '远程中止指定分支会话正在进行的本轮执行（方便主导会话及时纠偏、取消跑偏任务），可选清空其待处理队列。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            description: '要中止的目标分支别称(alias)或 session_id。',
          },
          clear_queue: {
            type: 'boolean',
            description: '是否同时清空目标会话收件箱里尚未执行的排队消息，默认 false（仅停当前轮）。',
          },
          allow_cross_project: {
            type: 'boolean',
            description: '是否允许操作跨项目会话，默认 false。',
          },
        },
        required: ['target'],
      },
      output: jsonTextOutput(),
      presentCall: (args) => ({
        card: 'generic',
        kind: 'other',
        title: `中止分支运行：${args?.target || ''}`,
        rawInput: String(args?.target || ''),
      }),
      async execute(args, exec) {
        const caller = requireCaller(exec, 'hub_cancel_session');
        const res = await hub.cancelSession({
          callerAgent: caller,
          target: args?.target,
          clearQueue: Boolean(args?.clear_queue),
          allowCrossProject: Boolean(args?.allow_cross_project),
          signal: exec.signal,
        });
        return {
          ...res,
          rendered: `已向 **${res.alias}** (\`${res.sessionId}\`) 发送中止指令：${res.note}`,
        };
      },
    },
  ];
}
