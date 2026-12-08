import type { ContextGraphNode } from "./context-graph";
import { createLocalEphemeralTask } from "./ephemeral-result-parser";
import type { ScreenRegionCapture } from "./intent/screen-region-pointer";
import type { EchoTaskProjection } from "./task-space";

export function buildCompareEphemeralTask(
  topCtx?: ContextGraphNode,
): EchoTaskProjection {
  return createLocalEphemeralTask({
    title: topCtx
      ? `围绕「${topCtx.label}」生成即时决策台`
      : "AI-Native 即时方案决策台",
    summary: [
      "```echo-ui",
      JSON.stringify({
        kind: "decision",
        title: topCtx ? `${topCtx.label} · 处置建议` : "即时多方案交互决策台",
        intro:
          topCtx?.summary ||
          "无需打开重型窗口，直接勾选并拍板下一步行动：",
        options: [
          {
            id: "opt-summarize",
            title: "提炼要点并生成可追踪待办",
            recommended: true,
            risk: "low",
            summary: "整理当前桌面上下文，生成结构化清单并保留撤回轨迹。",
            actionLabel: "立即整理并执行",
            actionPrompt: topCtx
              ? `结合当前上下文「${topCtx.label}」提炼关键待办与执行建议`
              : "帮我梳理今天最高优先级的 3 项待办并准备执行方案",
          },
          {
            id: "opt-sandbox",
            title: "深度核查并预演改动方案",
            risk: "medium",
            summary: "先分析潜在风险与关联影响，在审批门前列出完整方案。",
            actionLabel: "先出预演方案",
            actionPrompt: topCtx
              ? `针对「${topCtx.label}」做深度风险检查并生成可确认的预演计划`
              : "检查系统近期任务与文件变更，生成一份安全审计与整理预演方案",
          },
        ],
        quickActions: [
          {
            id: "open-region",
            label: "框选当前屏幕补充上下文",
            prompt: "我需要补充屏幕区域截图信息后再进一步分析",
          },
        ],
      }),
      "```",
    ].join("\n"),
  });
}

export function buildRegionEphemeralTask(
  cap: ScreenRegionCapture,
): EchoTaskProjection {
  return createLocalEphemeralTask({
    title: `屏幕圈选瞬态拆解 · ${cap.appHint}`,
    summary: [
      "```echo-ui",
      JSON.stringify({
        kind: "decision",
        title: `${cap.appHint} · 即时处理台`,
        intro: cap.textSnippet || "已捕获屏幕坐标区域，可直接选择下一步行动：",
        options: [
          {
            id: "reg-sum",
            title: "提炼要点与异常项",
            recommended: true,
            risk: "low",
            summary: "提取选中区域的关键数据并梳理结构化结论。",
            actionLabel: "立即提炼要点",
            actionPrompt: `请提取并分析屏幕区域「${cap.appHint}」（${cap.textSnippet}）的核心要点与异常项`,
          },
          {
            id: "reg-todo",
            title: "生成可执行待办与回复草稿",
            risk: "low",
            summary: "把当前关注区域直接转换成后续工作流与沟通草稿。",
            actionLabel: "生成回复与待办",
            actionPrompt: `围绕屏幕区域「${cap.appHint}」（${cap.textSnippet}），生成跟进待办清单与沟通回复草稿`,
          },
        ],
      }),
      "```",
    ].join("\n"),
  });
}
