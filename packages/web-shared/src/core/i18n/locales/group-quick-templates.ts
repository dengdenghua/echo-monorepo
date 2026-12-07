export type GroupQuickTemplateId =
  | "cross_check"
  | "red_blue"
  | "roundtable"
  | "breakdown";

export interface GroupQuickTemplateItem {
  id: GroupQuickTemplateId;
  label: string;
  description: string;
  prompt: string;
}

const TEMPLATES_BY_LANG: Record<
  "zh" | "en" | "ja" | "ko",
  readonly GroupQuickTemplateItem[]
> = {
  zh: [
    {
      id: "cross_check",
      label: "交叉核查",
      description: "各自独立审阅并互相复核事实错误、遗漏与风险",
      prompt:
        "大家分别独立评审以下内容，相互反驳并复核其中的事实错误、遗漏和风险点：\n",
    },
    {
      id: "red_blue",
      label: "红蓝对抗",
      description: "正反双方辩论方案，找出边界条件与失败路径",
      prompt:
        "各位从正反两个角度辩论并挑战这个方案，指出关键边界条件和失败路径：\n",
    },
    {
      id: "roundtable",
      label: "多视角圆桌",
      description: "让各位成员从各自专长给出补充视角",
      prompt: "大家从各自专长分别说说对这件事的看法和建议：\n",
    },
    {
      id: "breakdown",
      label: "分工落地",
      description: "协调拆解任务、明确各自产出与验收标准",
      prompt:
        "团队分工拆解并制定一份可执行方案，明确每个人负责的产出：\n",
    },
  ],
  en: [
    {
      id: "cross_check",
      label: "Cross-check",
      description: "Review independently, verify facts, and flag blind spots",
      prompt:
        "Please review and verify the following independently, challenge each other, and point out factual errors, omissions, or risks:\n",
    },
    {
      id: "red_blue",
      label: "Red vs Blue",
      description: "Debate pros, cons, edge cases, and failure paths",
      prompt:
        "Please debate and challenge this proposal from opposing angles, calling out key edge cases and failure paths:\n",
    },
    {
      id: "roundtable",
      label: "Roundtable",
      description: "Hear distinct viewpoints from each member's specialty",
      prompt:
        "Please share your perspectives and recommendations on this from each of your specialties:\n",
    },
    {
      id: "breakdown",
      label: "Assign & execute",
      description: "Split responsibilities into an actionable plan",
      prompt:
        "Let's divide the work across the team and build an execution plan with clear deliverables for each member:\n",
    },
  ],
  ja: [
    {
      id: "cross_check",
      label: "相互チェック",
      description: "独立して検証し、誤りや見落とし・リスクを洗い出す",
      prompt:
        "各自で独立してレビューし、事実誤認・漏れ・リスクを相互に指摘してください：\n",
    },
    {
      id: "red_blue",
      label: "紅白ディベート",
      description: "賛否両論から課題や失敗パターンを議論する",
      prompt:
        "賛成・反対の両面からこの案を議論・検証し、重要な境界条件や失敗経路を挙げてください：\n",
    },
    {
      id: "roundtable",
      label: "円卓ディスカッション",
      description: "各メンバーの専門視点から意見を集める",
      prompt: "それぞれの専門領域の視点から意見と提案を述べてください：\n",
    },
    {
      id: "breakdown",
      label: "分担して実行",
      description: "役割を分けて実行計画を作成する",
      prompt:
        "チームで役割を分担し、各自の成果物を明確にした実行計画を作成してください：\n",
    },
  ],
  ko: [
    {
      id: "cross_check",
      label: "교차 검증",
      description: "독립적으로 검토하고 사실 오류·누락·리스크를 상호 확인",
      prompt:
        "각자 독립적으로 검토하고 사실 오류, 누락, 리스크를 서로 반박하며 검증해 주세요:\n",
    },
    {
      id: "red_blue",
      label: "찬반 토론",
      description: "찬반 시각으로 논쟁하며 경계 조건과 실패 경로 도출",
      prompt:
        "찬반 양측의 시각에서 이 방안을 논쟁하고 핵심 경계 조건과 실패 경로를 지적해 주세요:\n",
    },
    {
      id: "roundtable",
      label: "다면 라운드테이블",
      description: "각 멤버의 전문 관점에서 의견 수렴",
      prompt: "각자의 전문 분야 관점에서 의견과 제안을 말해 주세요:\n",
    },
    {
      id: "breakdown",
      label: "역할 분담 실행",
      description: "팀 역할을 나누고 실행 계획 수립",
      prompt:
        "팀으로 역할을 나누어 각자의 산출물이 명확한 실행 계획을 세워 주세요:\n",
    },
  ],
};

export function groupQuickTemplates(
  locale: string,
): readonly GroupQuickTemplateItem[] {
  const code = (locale || "en").slice(0, 2).toLowerCase();
  if (code === "zh") return TEMPLATES_BY_LANG.zh;
  if (code === "ja") return TEMPLATES_BY_LANG.ja;
  if (code === "ko") return TEMPLATES_BY_LANG.ko;
  return TEMPLATES_BY_LANG.en;
}
