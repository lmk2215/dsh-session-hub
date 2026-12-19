---
name: session-hub
description: DSH 跨会话中枢协作协议：在同一个项目文件夹内，由主导会话（Master）统一拆解并分发任务给多个独立的分支 Bot 会话，实现跨会话通知、群发广播与自动回传结果。
---

# Session Hub 跨会话中枢协作指南

当你需要在一个项目文件夹中扮演**主导会话**统筹多个并行工作流，或作为**分支 Bot 会话**协同完成任务时，按以下模式高效使用 `hub_*` 工具：

## 1. 主导会话（Master）的标准编排流程

1. **摸清现有会话**：调用 `hub_list_sessions({})` 查看当前项目文件夹内已有的普通会话和分支 Bot（含别称、职责和运行状态）。
2. **确立主导身份**：若项目尚未指定主导，调用 `hub_register_role({ role: "master", alias: "主控", rename_title: "[主控] 项目统筹" })`（注：调用 `hub_spawn_branch` 时若无主导也会自动把当前会话设为项目主导）。
3. **纳管已有会话或拉起新分支 Bot**：
   - 已有同项目会话想当作专职 Bot：用 `hub_register_role({ session_id: "...", role: "branch", alias: "前端bot", purpose: "负责前端页面" })`。
   - 新开独立分支：用 `hub_spawn_branch({ alias: "测试bot", mode: "fresh", purpose: "编写并运行单测", initial_task: "..." })`。
   - 继承当前讨论背景分叉探索：用 `hub_spawn_branch({ alias: "方案B", mode: "fork", initial_task: "..." })`（若当前会话尚无已完成轮次会自动降级为 `fresh`）。
4. **分发任务与通知**：
   - 点对点派发：`hub_send_message({ target: "前端bot", message: "...", delivery: "steer", auto_report: true })`。
   - 多分支同步通知：`hub_broadcast({ message: "API 契约已更新为 v2，请各分支同步适配", scope: "branches" })`。
   - `delivery` 选择：
     - `steer`（默认）：对方空闲时立即唤醒执行，忙碌时在下一步切入。
     - `followup`：排在对方当前轮结束后的下一轮执行，不打断正在做的步骤。
     - `inject`：只静默塞入上下文供参考，不主动唤醒。
5. **验收结果**：
   - **自动回传（推荐）**：只要派发时 `auto_report: true`（默认开启），分支跑完当前轮后系统会自动把结果摘要推送回主导会话；若分支卡在人工审批/提问弹窗，也会自动提醒主导会话。
   - **主动同步等待**：需要立刻汇总多个分支结果时，调用 `hub_wait_sessions({ targets: ["前端bot", "后端bot"], mode: "all", timeout_sec: 90 })`。
   - **随时无侵入抽查**：调用 `hub_read_session({ target: "前端bot", max_messages: 6 })`。
   - **远程纠偏**：发现分支跑偏，先 `hub_cancel_session({ target: "前端bot" })`，再发新指令。

## 2. 分支 Bot 会话的协作原则

- 收到主导会话派发且开启了自动回传的任务后，**直接专注完成任务并在本轮给出结构清晰、结论完整的最终回复**即可，系统会自动把你的最终回复摘要送回主导会话，无需再重复发一条相同消息。
- 仅在以下情况主动调用 `hub_send_message({ target: "master", message: "..." })`：
  - 任务中途发现阻塞、接口冲突、缺少决策依据，需要提前向主导请示；
  - 需将关键中间产出提前通知给主导或其他平行分支（如 `target: "前端bot"`）。

## 3. 安全边界

- 默认仅限**同一项目文件夹**内的会话互通；确需跨项目通知时，必须在用户明确要求后显式传入 `allow_cross_project: true`。
- 内置防环限流，避免两个会话互相客套（“收到→谢谢→不客气”）导致死循环。
