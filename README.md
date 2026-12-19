# dsh-session-hub — DSH 跨会话中枢插件

让 DeepSeek Harness（DSH）在同一个项目文件夹内具备**主导会话统筹分发 + 多分支 Bot 跨会话通信 + 自动回传闭环**能力。

## 核心能力

1. **项目文件夹内会话拓扑（Master & Branches）**
   - 默认严格隔离在同一项目文件夹（同 Workspace / 同 `cwd`）内互通，避免误发到无关项目；确需跨项目时可显式传入 `allow_cross_project: true`。
   - 支持把任意会话设为项目主导（`master`），并为其他会话绑定易记的 Bot 别称（如 `前端bot`、`后端bot`、`测试bot`、`审阅bot`）和职责说明。
2. **拉起独立分支 Bot（Fresh / Fork）**
   - `hub_spawn_branch` 支持新建空白独立分支（`fresh`）或克隆当前会话历史上下文分叉（`fork`，若尚无已完成轮次则自动降级为 `fresh`）。
   - 分支是 DSH 侧边栏中真实的独立会话，你随时可以点进去围观、审批权限弹窗或人工插话。
3. **跨会话点对点发送 & 项目群发广播**
   - 使用 DSH 原生 `agent-message (relay)` 消息格式投递，目标会话聊天界面原生显示 **「来自会话 xxx」** 来源标签。
   - 支持三种投递策略：`steer`（空闲立即唤醒 / 忙碌时下一步切入）、`followup`（排队至下一轮）、`inject`（静默注入不唤醒）。
   - 支持按别称、`session_id` 或快捷词 `"master"` 定向投递，以及 `hub_broadcast` 一次性群发通知全部分支。
4. **Bot 完成后自动回传主导会话（Auto-Report）**
   - 主导派发任务默认开启 `auto_report: true`：分支跑完本轮回到 `idle` 后，插件在宿主层自动抓取其最终回复摘要并投递回主导会话；如果分支卡在人工审批/提问弹窗，也会主动提醒主导会话。
   - 内置**单向防递归回传**与**滑动窗口防乒乓限流**（默认 30 秒内单对会话最多 12 次），彻底避免模型互相客套死循环。
5. **快捷斜杠命令 `/hub` + 侧边栏「会话中枢」可视化面板**
   - 聊天框直接输入 `/hub`、`/hub master`、`/hub spawn 测试bot 跑一遍单测`、`/hub send 前端bot ...`、`/hub broadcast ...`、`/hub log`。
   - 左侧边栏新增「会话中枢」面板，可视化查看项目拓扑、实时状态灯、一键切入对应会话、快速拉起分支或手动发消息/广播。

## 模型工具一览

| 工具名 | 用途 |
| :--- | :--- |
| `hub_list_sessions` | 列出当前项目文件夹内的会话、角色、别称与实时状态 |
| `hub_register_role` | 设置项目主导或为会话绑定 Bot 别称、职责及侧边栏标题 |
| `hub_spawn_branch` | 新建（`fresh`）或克隆（`fork`）一个分支 Bot 并可选立即派发任务 |
| `hub_send_message` | 按别称 / `session_id` / `"master"` 跨会话发送指令或汇报 |
| `hub_broadcast` | 向同项目多个或全部分支 Bot 一次性群发通知 |
| `hub_read_session` | 无侵入读取目标会话的状态与最近对话记录 |
| `hub_wait_sessions` | 等待一个或多个分支完成（`all` / `any`）并汇总回复 |
| `hub_cancel_session` | 远程中止指定分支的当前执行轮次 |

## 安装方式（支持在线安装与离线分发）

1. **方式一（最推荐 · 在线直接安装，跨 Windows / macOS / Linux）**
   - 打开 DeepSeek Harness → 左侧 **「插件」** 页面 → **「安装插件」**；
   - 输入以下任意一种地址即可直接安装并启用：
     - `github:lmk2215/dsh-session-hub`
     - 或 `https://github.com/lmk2215/dsh-session-hub.git`
2. **方式二（离线单文件 `.tgz` 包）**
   - 从 [GitHub Releases](https://github.com/lmk2215/dsh-session-hub/releases) 下载 `dsh-session-hub-1.0.0.tgz`；
   - 打开 DeepSeek Harness → 左侧 **「插件」** → **「安装插件」** → 粘贴该 `.tgz` 的本地绝对路径（如 `C:\Users\xxx\Downloads\dsh-session-hub-1.0.0.tgz`）。
3. **方式三（Windows 双击一键安装包）**
   - 从 [GitHub Releases](https://github.com/lmk2215/dsh-session-hub/releases) 下载 `dsh-session-hub-v1.0.0-一键安装包.zip`，解压后双击 **`一键安装.cmd`**，重启 DeepSeek Harness 即可生效（卸载双击 **`一键卸载.cmd`**）。

## 开发者本地命令

```powershell
# 运行自动化测试
node --test "test/*.test.mjs"

# 安装到本地 ~/.dsh（重启 DeepSeek Harness 后生效）
node ./scripts/install-dsh-plugin.mjs

# 如需卸载
node ./scripts/install-dsh-plugin.mjs --uninstall
```

## 典型用法示例

在项目的主导会话中直接对模型说：

> “你作为当前项目的主导会话，先拉起两个分支：一个叫 `后端bot` 负责检查 API 错误处理，一个叫 `测试bot` 负责补齐核心单测；分别给它们派发任务并等它们回传结果后汇总给我。”
