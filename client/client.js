// dsh-session-hub — browser half (Session Hub sidebar workbench panel).
// Loaded by @deepseek-ai/dsh-client-modules through window.__ModuleLoader__.load.
(function (root) {
  if (!root || !root.__ModuleLoader__ || typeof root.__ModuleLoader__.load !== 'function') return;

  root.__ModuleLoader__.load({
    id: 'dsh-session-hub',
    factory: function (require) {
      var module = { exports: {} };
      var exports = module.exports;
      Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

      var React = null;
      try {
        React = require('react');
      } catch (_e) {
        React = null;
      }

      var PANEL_ID = 'session-hub';
      var STATE_URL = '/_dsh/dsh-session-hub/state';
      var ACTION_URL = '/_dsh/dsh-session-hub/action';

      var CSS = [
        '.dshhub-page{height:100%;overflow:auto;padding:20px 24px;box-sizing:border-box;color:var(--dsw-alias-label-primary,#e5e7eb);font-size:13px;line-height:1.5;}',
        '.dshhub-wrap{max-width:1180px;margin:0 auto;display:flex;flex-direction:column;gap:16px;}',
        '.dshhub-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));}',
        '.dshhub-title{margin:0;font-size:18px;font-weight:600;display:flex;align-items:center;gap:8px;}',
        '.dshhub-sub{margin:3px 0 0;font-size:12px;color:var(--dsw-alias-label-tertiary,#9ca3af);}',
        '.dshhub-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
        '.dshhub-select,.dshhub-input,.dshhub-textarea{background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04));color:inherit;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.26));border-radius:8px;padding:6px 10px;font:inherit;box-sizing:border-box;}',
        '.dshhub-textarea{width:100%;min-height:76px;resize:vertical;}',
        '.dshhub-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:5px 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.26));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.1));color:inherit;cursor:pointer;font:inherit;font-size:12px;transition:opacity .15s;}',
        '.dshhub-btn:hover{opacity:.88;}',
        '.dshhub-btn:disabled{opacity:.45;cursor:not-allowed;}',
        '.dshhub-btn-primary{background:var(--dsw-alias-brand-primary,#2563eb);border-color:transparent;color:#fff;font-weight:500;}',
        '.dshhub-btn-danger{color:var(--dsw-alias-state-error-primary,#ef4444);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 40%,transparent);}',
        '.dshhub-grid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(300px,1fr);gap:16px;align-items:start;}',
        '@media(max-width:920px){.dshhub-grid{grid-template-columns:1fr;}}',
        '.dshhub-card{background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.06));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:12px;}',
        '.dshhub-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}',
        '.dshhub-card-title{margin:0;font-size:14px;font-weight:600;}',
        '.dshhub-path{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary,#9ca3af);word-break:break-all;}',
        '.dshhub-session-list{display:flex;flex-direction:column;gap:8px;}',
        '.dshhub-session{padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.04));display:flex;flex-direction:column;gap:6px;}',
        '.dshhub-session-master{border-left:3px solid var(--dsw-alias-state-warn-primary,#f59e0b);}',
        '.dshhub-session-branch{border-left:3px solid var(--dsw-alias-brand-primary,#3b82f6);}',
        '.dshhub-row-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}',
        '.dshhub-name-wrap{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}',
        '.dshhub-name{font-weight:600;font-size:13px;}',
        '.dshhub-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:1px 7px;border-radius:999px;background:rgba(128,128,128,.14);}',
        '.dshhub-badge-master{background:rgba(245,158,11,.2);color:#f59e0b;}',
        '.dshhub-badge-branch{background:rgba(59,130,246,.2);color:#60a5fa;}',
        '.dshhub-dot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:0 0 auto;}',
        '.dshhub-dot-running{background:#3b82f6;}',
        '.dshhub-dot-idle{background:#22c55e;}',
        '.dshhub-dot-input{background:#f59e0b;}',
        '.dshhub-dot-cold{background:#9ca3af;}',
        '.dshhub-meta{font-size:11px;color:var(--dsw-alias-label-tertiary,#9ca3af);display:flex;gap:10px;flex-wrap:wrap;}',
        '.dshhub-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;}',
        '.dshhub-edit-row{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;}',
        '.dshhub-field{display:flex;flex-direction:column;gap:4px;}',
        '.dshhub-label{font-size:11px;color:var(--dsw-alias-label-tertiary,#9ca3af);}',
        '.dshhub-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}',
        '.dshhub-notice{padding:8px 11px;border-radius:8px;font-size:12px;}',
        '.dshhub-notice-ok{background:rgba(34,197,94,.14);color:#22c55e;}',
        '.dshhub-notice-err{background:rgba(239,68,68,.15);color:#ef4444;}',
        '.dshhub-log-list{display:flex;flex-direction:column;gap:7px;max-height:360px;overflow:auto;}',
        '.dshhub-log{padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.05));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.14));}',
        '.dshhub-log-head{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:var(--dsw-alias-label-tertiary,#9ca3af);margin-bottom:3px;flex-wrap:wrap;}',
        '.dshhub-log-body{font-size:12px;white-space:pre-wrap;word-break:break-word;}',
        '.dshhub-empty{padding:20px 12px;text-align:center;color:var(--dsw-alias-label-tertiary,#9ca3af);}',
      ].join('');

      function formatClock(ms) {
        if (!ms) return '-';
        try {
          var d = new Date(ms);
          var p = function (n) { return String(n).padStart(2, '0'); };
          return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
        } catch (_e) {
          return '-';
        }
      }

      function shortPath(cwd) {
        if (!cwd) return '未知目录';
        var parts = String(cwd).replace(/[\\/]+$/, '').split(/[\\/]/);
        return parts[parts.length - 1] || cwd;
      }

      function statusMeta(status) {
        if (status === 'running') return { cls: 'dshhub-dot-running', label: '运行中' };
        if (status === 'idle') return { cls: 'dshhub-dot-idle', label: '空闲' };
        if (status === 'input-required') return { cls: 'dshhub-dot-input', label: '待人工审批' };
        return { cls: 'dshhub-dot-cold', label: '休眠' };
      }

      function kindLabel(kind) {
        if (kind === 'dispatch') return '派发';
        if (kind === 'broadcast') return '广播';
        if (kind === 'auto_report') return '自动回传';
        if (kind === 'report') return '汇报';
        if (kind === 'manual') return '面板发送';
        return kind || '消息';
      }

      function HubSidebarIcon(props) {
        if (!React) return null;
        var size = (props && props.size) || 18;
        return React.createElement(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.75,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
            focusable: false,
          },
          React.createElement('circle', { cx: 12, cy: 5, r: 2.5 }),
          React.createElement('circle', { cx: 5, cy: 18, r: 2.5 }),
          React.createElement('circle', { cx: 19, cy: 18, r: 2.5 }),
          React.createElement('path', { d: 'M12 7.5v4.5M12 12l-5.5 4M12 12l5.5 4' })
        );
      }

      function createHubPanel(ctx) {
        return function HubMainPanel() {
          var h = React.createElement;
          var useState = React.useState;
          var useEffect = React.useEffect;
          var useCallback = React.useCallback;

          var stateArr = useState({ loading: true, projects: [], messages: [], pending: [], error: '' });
          var data = stateArr[0];
          var setData = stateArr[1];

          var projArr = useState('');
          var selectedProjectKey = projArr[0];
          var setSelectedProjectKey = projArr[1];

          var noticeArr = useState(null);
          var notice = noticeArr[0];
          var setNotice = noticeArr[1];

          var busyArr = useState(false);
          var busy = busyArr[0];
          var setBusy = busyArr[1];

          var editArr = useState(null);
          var editing = editArr[0];
          var setEditing = editArr[1];

          var sendArr = useState({
            target: '__BROADCAST__',
            delivery: 'steer',
            autoReport: true,
            message: '',
          });
          var sendForm = sendArr[0];
          var setSendForm = sendArr[1];

          var spawnArr = useState({
            alias: '',
            purpose: '',
            mode: 'fresh',
            initialTask: '',
          });
          var spawnForm = spawnArr[0];
          var setSpawnForm = spawnArr[1];

          var loadState = useCallback(function (silent) {
            if (!silent) {
              setData(function (prev) { return Object.assign({}, prev, { loading: true }); });
            }
            return fetch(STATE_URL, { method: 'GET', credentials: 'same-origin' })
              .then(function (r) { return r.json(); })
              .then(function (json) {
                if (!json || !json.ok) {
                  throw new Error((json && json.error) || '加载失败');
                }
                setData({
                  loading: false,
                  projects: Array.isArray(json.projects) ? json.projects : [],
                  messages: Array.isArray(json.messages) ? json.messages : [],
                  pending: Array.isArray(json.pending) ? json.pending : [],
                  error: '',
                });
                setSelectedProjectKey(function (cur) {
                  if (cur && json.projects.some(function (p) { return p.projectKey === cur; })) return cur;
                  return json.projects[0] ? json.projects[0].projectKey : '';
                });
              })
              .catch(function (err) {
                setData(function (prev) {
                  return Object.assign({}, prev, { loading: false, error: err && err.message ? err.message : String(err) });
                });
              });
          }, []);

          useEffect(function () {
            loadState(false);
            var timer = setInterval(function () {
              if (typeof document !== 'undefined' && document.hidden) return;
              loadState(true);
            }, 3500);
            return function () { clearInterval(timer); };
          }, [loadState]);

          var postAction = function (payload, okMsg) {
            setBusy(true);
            setNotice(null);
            return fetch(ACTION_URL, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            })
              .then(function (r) { return r.json(); })
              .then(function (json) {
                if (!json || !json.ok) {
                  throw new Error((json && json.error) || '操作失败');
                }
                if (okMsg) setNotice({ tone: 'ok', text: okMsg });
                return loadState(true).then(function () { return json.result; });
              })
              .catch(function (err) {
                setNotice({ tone: 'err', text: err && err.message ? err.message : String(err) });
              })
              .finally(function () {
                setBusy(false);
              });
          };

          var openSessionInUI = function (sessionId) {
            try {
              var uiWs = ctx.get && ctx.get('uiWorkspace');
              if (uiWs && typeof uiWs.openSession === 'function') {
                uiWs.openSession(sessionId);
                return;
              }
            } catch (_e) {
              // ignore
            }
            setNotice({ tone: 'err', text: '当前界面不支持直接跳转会话，请在左侧栏手动点击：' + sessionId });
          };

          var currentProject = data.projects.find(function (p) { return p.projectKey === selectedProjectKey; }) || data.projects[0] || null;
          var projectSessions = currentProject ? currentProject.sessions : [];
          var masterSession = projectSessions.find(function (s) { return s.role === 'master'; }) || null;
          var projectMessages = currentProject
            ? data.messages.filter(function (m) { return !m.projectKey || m.projectKey === currentProject.projectKey; })
            : data.messages;

          var onDispatchSubmit = function (e) {
            e.preventDefault();
            if (!currentProject || !sendForm.message.trim()) return;
            var fromId = masterSession ? masterSession.sessionId : '';
            if (sendForm.target === '__BROADCAST__') {
              postAction(
                {
                  action: 'broadcast',
                  fromSessionId: fromId,
                  projectCwd: currentProject.cwd,
                  message: sendForm.message.trim(),
                  scope: 'branches',
                  delivery: sendForm.delivery,
                  autoReport: sendForm.autoReport,
                },
                '已向当前项目分支群发通知'
              ).then(function () {
                setSendForm(function (f) { return Object.assign({}, f, { message: '' }); });
              });
            } else {
              postAction(
                {
                  action: 'send',
                  fromSessionId: fromId,
                  projectCwd: currentProject.cwd,
                  target: sendForm.target,
                  message: sendForm.message.trim(),
                  delivery: sendForm.delivery,
                  autoReport: sendForm.autoReport,
                },
                '跨会话消息已投递'
              ).then(function () {
                setSendForm(function (f) { return Object.assign({}, f, { message: '' }); });
              });
            }
          };

          var onSpawnSubmit = function (e) {
            e.preventDefault();
            if (!currentProject || !spawnForm.alias.trim()) return;
            postAction(
              {
                action: 'spawn',
                fromSessionId: masterSession ? masterSession.sessionId : (projectSessions[0] ? projectSessions[0].sessionId : ''),
                projectCwd: currentProject.cwd,
                alias: spawnForm.alias.trim(),
                purpose: spawnForm.purpose.trim(),
                mode: spawnForm.mode,
                initialTask: spawnForm.initialTask.trim(),
              },
              '已拉起分支 Bot：' + spawnForm.alias.trim()
            ).then(function () {
              setSpawnForm({ alias: '', purpose: '', mode: 'fresh', initialTask: '' });
            });
          };

          return h(
            'div',
            { className: 'dshhub-page' },
            h(
              'div',
              { className: 'dshhub-wrap' },
              // Header
              h(
                'div',
                { className: 'dshhub-head' },
                h(
                  'div',
                  null,
                  h('h1', { className: 'dshhub-title' }, h(HubSidebarIcon, { size: 20 }), '会话中枢 · 跨会话 Bot 调度台'),
                  h('p', { className: 'dshhub-sub' }, '同一项目文件夹内由主导会话统一分发任务、通知分支 Bot 并自动回传结果')
                ),
                h(
                  'div',
                  { className: 'dshhub-toolbar' },
                  data.projects.length > 0
                    ? h(
                        'select',
                        {
                          className: 'dshhub-select',
                          value: currentProject ? currentProject.projectKey : '',
                          onChange: function (e) { setSelectedProjectKey(e.target.value); },
                        },
                        data.projects.map(function (p) {
                          return h(
                            'option',
                            { key: p.projectKey, value: p.projectKey },
                            shortPath(p.cwd) + ' (' + p.sessions.length + '个会话)'
                          );
                        })
                      )
                    : null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dshhub-btn',
                      disabled: busy,
                      onClick: function () { loadState(false); },
                    },
                    '刷新状态'
                  )
                )
              ),
              data.error ? h('div', { className: 'dshhub-notice dshhub-notice-err' }, '状态读取失败：' + data.error) : null,
              notice
                ? h(
                    'div',
                    { className: 'dshhub-notice ' + (notice.tone === 'ok' ? 'dshhub-notice-ok' : 'dshhub-notice-err') },
                    notice.text
                  )
                : null,
              !currentProject
                ? h(
                    'div',
                    { className: 'dshhub-card' },
                    h('div', { className: 'dshhub-empty' }, data.loading ? '正在加载项目会话...' : '暂无可见项目会话。请先打开任意项目工作区会话，或输入 /hub master 开始协作。')
                  )
                : h(
                    'div',
                    { className: 'dshhub-grid' },
                    // Left column: Topology + Spawn
                    h(
                      'div',
                      { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
                      h(
                        'section',
                        { className: 'dshhub-card' },
                        h(
                          'div',
                          { className: 'dshhub-card-head' },
                          h('h2', { className: 'dshhub-card-title' }, '项目会话拓扑 (' + projectSessions.length + ')'),
                          h('span', { className: 'dshhub-path' }, currentProject.cwd)
                        ),
                        h(
                          'div',
                          { className: 'dshhub-session-list' },
                          projectSessions.map(function (s) {
                            var sm = statusMeta(s.status);
                            var isEditing = editing && editing.sessionId === s.sessionId;
                            return h(
                              'div',
                              {
                                key: s.sessionId,
                                className:
                                  'dshhub-session ' +
                                  (s.role === 'master'
                                    ? 'dshhub-session-master'
                                    : s.role === 'branch'
                                      ? 'dshhub-session-branch'
                                      : ''),
                              },
                              h(
                                'div',
                                { className: 'dshhub-row-top' },
                                h(
                                  'div',
                                  { className: 'dshhub-name-wrap' },
                                  h('span', { className: 'dshhub-dot ' + sm.cls, title: sm.label }),
                                  h(
                                    'span',
                                    {
                                      className:
                                        'dshhub-badge ' +
                                        (s.role === 'master'
                                          ? 'dshhub-badge-master'
                                          : s.role === 'branch'
                                            ? 'dshhub-badge-branch'
                                            : ''),
                                    },
                                    s.role === 'master' ? '👑 主导' : s.role === 'branch' ? '🤖 分支Bot' : '💬 会话'
                                  ),
                                  h('span', { className: 'dshhub-name' }, s.alias || s.title || s.sessionId),
                                  s.alias && s.title && s.alias !== s.title
                                    ? h('span', { className: 'dshhub-meta' }, '(' + s.title + ')')
                                    : null
                                ),
                                h('span', { className: 'dshhub-badge' }, sm.label + (s.queuedCount > 0 ? ' · 排队 ' + s.queuedCount : ''))
                              ),
                              h(
                                'div',
                                { className: 'dshhub-meta' },
                                h('span', null, 'ID: ' + s.sessionId),
                                s.purpose ? h('span', null, '职责: ' + s.purpose) : null
                              ),
                              isEditing
                                ? h(
                                    'div',
                                    { className: 'dshhub-edit-row' },
                                    h('input', {
                                      className: 'dshhub-input',
                                      placeholder: 'Bot 别称（如 前端bot）',
                                      value: editing.alias,
                                      onChange: function (e) {
                                        var v = e.target.value;
                                        setEditing(function (prev) { return Object.assign({}, prev, { alias: v }); });
                                      },
                                    }),
                                    h('input', {
                                      className: 'dshhub-input',
                                      style: { flex: '1 1 160px' },
                                      placeholder: '职责描述（可选）',
                                      value: editing.purpose,
                                      onChange: function (e) {
                                        var v = e.target.value;
                                        setEditing(function (prev) { return Object.assign({}, prev, { purpose: v }); });
                                      },
                                    }),
                                    h(
                                      'select',
                                      {
                                        className: 'dshhub-select',
                                        value: editing.role,
                                        onChange: function (e) {
                                          var v = e.target.value;
                                          setEditing(function (prev) { return Object.assign({}, prev, { role: v }); });
                                        },
                                      },
                                      h('option', { value: 'master' }, '主导会话 (master)'),
                                      h('option', { value: 'branch' }, '分支Bot (branch)'),
                                      h('option', { value: 'peer' }, '普通会话 (peer)')
                                    ),
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'dshhub-btn dshhub-btn-primary',
                                        disabled: busy,
                                        onClick: function () {
                                          postAction(
                                            {
                                              action: 'set_role',
                                              sessionId: s.sessionId,
                                              cwd: currentProject.cwd,
                                              workspaceId: currentProject.workspaceId,
                                              role: editing.role,
                                              alias: editing.alias,
                                              purpose: editing.purpose,
                                            },
                                            '已保存角色与别称设置'
                                          ).then(function () { setEditing(null); });
                                        },
                                      },
                                      '保存'
                                    ),
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'dshhub-btn',
                                        onClick: function () { setEditing(null); },
                                      },
                                      '取消'
                                    )
                                  )
                                : h(
                                    'div',
                                    { className: 'dshhub-actions' },
                                    h(
                                      'button',
                                      { type: 'button', className: 'dshhub-btn', onClick: function () { openSessionInUI(s.sessionId); } },
                                      '进入会话'
                                    ),
                                    s.role !== 'master'
                                      ? h(
                                          'button',
                                          {
                                            type: 'button',
                                            className: 'dshhub-btn',
                                            disabled: busy,
                                            onClick: function () {
                                              postAction(
                                                {
                                                  action: 'set_role',
                                                  sessionId: s.sessionId,
                                                  cwd: currentProject.cwd,
                                                  workspaceId: currentProject.workspaceId,
                                                  role: 'master',
                                                  alias: s.alias || '主控',
                                                },
                                                '已设为主导会话：' + (s.alias || s.title || s.sessionId)
                                              );
                                            },
                                          },
                                          '设为主导'
                                        )
                                      : null,
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'dshhub-btn',
                                        onClick: function () {
                                          setEditing({
                                            sessionId: s.sessionId,
                                            alias: s.alias || '',
                                            purpose: s.purpose || '',
                                            role: s.role || 'peer',
                                          });
                                        },
                                      },
                                      '编辑角色/别称'
                                    ),
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'dshhub-btn',
                                        onClick: function () {
                                          setSendForm(function (f) { return Object.assign({}, f, { target: s.sessionId }); });
                                        },
                                      },
                                      '发消息给它'
                                    ),
                                    s.running
                                      ? h(
                                          'button',
                                          {
                                            type: 'button',
                                            className: 'dshhub-btn dshhub-btn-danger',
                                            disabled: busy,
                                            onClick: function () {
                                              postAction(
                                                {
                                                  action: 'cancel',
                                                  projectCwd: currentProject.cwd,
                                                  target: s.sessionId,
                                                },
                                                '已发送中止指令'
                                              );
                                            },
                                          },
                                          '中止本轮'
                                        )
                                      : null
                                  )
                            );
                          })
                        )
                      ),
                      // Quick Spawn Branch Card
                      h(
                        'form',
                        { className: 'dshhub-card', onSubmit: onSpawnSubmit },
                        h('h2', { className: 'dshhub-card-title' }, '快速拉起分支 Bot 会话'),
                        h(
                          'div',
                          { className: 'dshhub-inline' },
                          h('input', {
                            className: 'dshhub-input',
                            style: { flex: '1 1 140px' },
                            placeholder: 'Bot 别称（必填，如 前端bot）',
                            value: spawnForm.alias,
                            onChange: function (e) {
                              var v = e.target.value;
                              setSpawnForm(function (f) { return Object.assign({}, f, { alias: v }); });
                            },
                          }),
                          h(
                            'select',
                            {
                              className: 'dshhub-select',
                              value: spawnForm.mode,
                              onChange: function (e) {
                                var v = e.target.value;
                                setSpawnForm(function (f) { return Object.assign({}, f, { mode: v }); });
                              },
                            },
                            h('option', { value: 'fresh' }, 'fresh（空白新分支）'),
                            h('option', { value: 'fork' }, 'fork（克隆主导上下文）')
                          )
                        ),
                        h('input', {
                          className: 'dshhub-input',
                          placeholder: '职责描述（可选，如：负责接口联调与单测）',
                          value: spawnForm.purpose,
                          onChange: function (e) {
                            var v = e.target.value;
                            setSpawnForm(function (f) { return Object.assign({}, f, { purpose: v }); });
                          },
                        }),
                        h('textarea', {
                          className: 'dshhub-textarea',
                          style: { minHeight: '58px' },
                          placeholder: '首条派发任务（可选；填写后创建完毕立刻唤醒执行并开启自动回传）',
                          value: spawnForm.initialTask,
                          onChange: function (e) {
                            var v = e.target.value;
                            setSpawnForm(function (f) { return Object.assign({}, f, { initialTask: v }); });
                          },
                        }),
                        h(
                          'div',
                          null,
                          h(
                            'button',
                            {
                              type: 'submit',
                              className: 'dshhub-btn dshhub-btn-primary',
                              disabled: busy || !spawnForm.alias.trim(),
                            },
                            '创建分支 Bot'
                          )
                        )
                      )
                    ),
                    // Right column: Dispatcher + Bus Log
                    h(
                      'div',
                      { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
                      h(
                        'form',
                        { className: 'dshhub-card', onSubmit: onDispatchSubmit },
                        h('h2', { className: 'dshhub-card-title' }, '跨会话发消息 / 广播通知'),
                        h(
                          'div',
                          { className: 'dshhub-field' },
                          h('span', { className: 'dshhub-label' }, '目标会话'),
                          h(
                            'select',
                            {
                              className: 'dshhub-select',
                              value: sendForm.target,
                              onChange: function (e) {
                                var v = e.target.value;
                                setSendForm(function (f) { return Object.assign({}, f, { target: v }); });
                              },
                            },
                            h('option', { value: '__BROADCAST__' }, '📢 群发广播给当前项目所有分支 Bot'),
                            projectSessions.map(function (s) {
                              return h(
                                'option',
                                { key: s.sessionId, value: s.sessionId },
                                (s.role === 'master' ? '👑 ' : s.role === 'branch' ? '🤖 ' : '💬 ') +
                                  (s.alias || s.title || s.sessionId)
                              );
                            })
                          )
                        ),
                        h(
                          'div',
                          { className: 'dshhub-inline' },
                          h(
                            'select',
                            {
                              className: 'dshhub-select',
                              value: sendForm.delivery,
                              onChange: function (e) {
                                var v = e.target.value;
                                setSendForm(function (f) { return Object.assign({}, f, { delivery: v }); });
                              },
                            },
                            h('option', { value: 'steer' }, 'steer（立即唤醒/切入）'),
                            h('option', { value: 'followup' }, 'followup（排队到下一轮）'),
                            h('option', { value: 'inject' }, 'inject（静默注入不唤醒）')
                          ),
                          h(
                            'label',
                            { style: { display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' } },
                            h('input', {
                              type: 'checkbox',
                              checked: Boolean(sendForm.autoReport),
                              onChange: function (e) {
                                var c = e.target.checked;
                                setSendForm(function (f) { return Object.assign({}, f, { autoReport: c }); });
                              },
                            }),
                            '完成后自动回传主导'
                          )
                        ),
                        h('textarea', {
                          className: 'dshhub-textarea',
                          placeholder: '输入要派发给分支 Bot 的任务指令或通知内容...',
                          value: sendForm.message,
                          onChange: function (e) {
                            var v = e.target.value;
                            setSendForm(function (f) { return Object.assign({}, f, { message: v }); });
                          },
                        }),
                        h(
                          'div',
                          { className: 'dshhub-inline' },
                          h(
                            'button',
                            {
                              type: 'submit',
                              className: 'dshhub-btn dshhub-btn-primary',
                              disabled: busy || !sendForm.message.trim(),
                            },
                            sendForm.target === '__BROADCAST__' ? '立即群发广播' : '发送跨会话消息'
                          ),
                          masterSession
                            ? h('span', { className: 'dshhub-meta' }, '发送身份：' + (masterSession.alias || '主导会话'))
                            : h('span', { className: 'dshhub-meta' }, '提示：先指定一个主导会话可开启自动回传')
                        )
                      ),
                      // Message Bus Audit Log
                      h(
                        'section',
                        { className: 'dshhub-card' },
                        h(
                          'div',
                          { className: 'dshhub-card-head' },
                          h('h2', { className: 'dshhub-card-title' }, '跨会话通信流水 (' + projectMessages.length + ')'),
                          data.pending.length > 0
                            ? h('span', { className: 'dshhub-badge dshhub-badge-branch' }, '待自动回传: ' + data.pending.length)
                            : null
                        ),
                        projectMessages.length === 0
                          ? h('div', { className: 'dshhub-empty' }, '暂无跨会话消息记录。可在主导会话里直接要求它“拉起分支并分发任务”，或使用上方表单测试发送。')
                          : h(
                              'div',
                              { className: 'dshhub-log-list' },
                              projectMessages.map(function (m) {
                                return h(
                                  'div',
                                  { key: m.id + '_' + m.timestamp, className: 'dshhub-log' },
                                  h(
                                    'div',
                                    { className: 'dshhub-log-head' },
                                    h(
                                      'span',
                                      null,
                                      '[' + kindLabel(m.kind) + '] ' + (m.fromAlias || m.fromSessionId) + ' → ' + (m.toAlias || m.toSessionId)
                                    ),
                                    h('span', null, formatClock(m.timestamp))
                                  ),
                                  h('div', { className: 'dshhub-log-body' }, m.preview)
                                );
                              })
                            )
                      )
                    )
                  )
            )
          );
        };
      }

      exports.inject = ['slots'];
      exports.apply = function apply(ctx) {
        if (!React) return;

        try {
          ctx.effect(function () {
            if (typeof document === 'undefined') return function () {};
            var styleId = 'dsh-session-hub/client';
            if (document.querySelector("style[data-plugin-css='" + styleId + "']")) {
              return function () {};
            }
            var style = document.createElement('style');
            style.dataset.plugin = 'dsh-session-hub';
            style.dataset.pluginCss = styleId;
            style.textContent = CSS;
            document.head.appendChild(style);
            return function () { style.remove(); };
          }, 'dsh-session-hub: styles');
        } catch (_e) {
          // ignore outside DOM
        }

        try {
          var HubMainPanel = createHubPanel(ctx);
          ctx.slots.inject('main', function () {
            return ctx.slots.register(
              {
                name: 'main',
                key: PANEL_ID,
              },
              HubMainPanel
            );
          });
          ctx.slots.inject('sidebar.panellist', function () {
            return ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 28,
                label: function () { return '会话中枢'; },
              },
              HubSidebarIcon
            );
          });
        } catch (_e) {
          // ignore if host does not mount sidebar/main slots
        }
      };

      return module.exports;
    },
  });
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : null);
