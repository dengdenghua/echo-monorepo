import { useI18n } from "@/core/i18n/hooks";
import type { Locale } from "@/core/i18n/locale";
import { useEffect, useMemo, useState } from "react";
import { Users, ArrowRight, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { listAgents } from "@/core/agents/api";
import type { Agent } from "@/core/agents/types";
import {
  writeTaskCollaboratorPreset,
  taskCollaboratorRouteForLeader,
} from "@/core/collaboration/task-collaborator-preset";
import { canonicalAgentId } from "@/core/agents/aliases";
import {
  createTeam,
  writePreferredTeam,
  dispatchTeamUpdated,
} from "@/core/teams/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AgentAvatar } from "@/components/workspace/agent-avatar";
import { Button } from "@/components/ui/button";

type DepartmentScenario = {
  id: string;
  title: string;
  roles: string[][];
  flow: string;
  output: string;
};

function scenarioText(locale: Locale) {
  return (zh: string, en: string, ja: string, ko: string) =>
    ({ "zh-CN": zh, "en-US": en, "ja-JP": ja, "ko-KR": ko })[locale];
}
function templates(locale: Locale): DepartmentScenario[] {
  const tr = scenarioText(locale);
  return [
    {
      id: "ai",
      title: tr(
        "AI 事业部 · 产品孵化",
        "AI product incubation",
        "AI製品の立ち上げ",
        "AI 제품 기획",
      ),
      roles: [
        [
          "twin_ai_product_manager",
          tr("AI 产品", "AI product", "AI製品", "AI 제품"),
        ],
        [
          "twin_ai_engineer",
          tr("AI 工程", "AI engineering", "AI開発", "AI 개발"),
        ],
        [
          "twin_user_researcher",
          tr("用户研究", "User research", "ユーザー調査", "사용자 조사"),
        ],
        ["twin_test_engineer", tr("测试", "Testing", "テスト", "테스트")],
      ],
      flow: tr(
        "用户研究 → 产品方案 → 技术验证 → 测试评估",
        "Research → Product plan → Feasibility → Tests",
        "ユーザー調査 → 製品企画 → 技術検証 → テスト",
        "사용자 조사 → 제품 기획 → 기술 검증 → 테스트",
      ),
      output: tr(
        "需求说明、验证计划、测试报告",
        "Requirements, validation plan, test report",
        "要件、検証計画、試験報告",
        "요구 사항, 검증 계획, 테스트 보고서",
      ),
    },
    {
      id: "software",
      title: tr(
        "软件事业部 · 版本交付",
        "Software release",
        "ソフトウェアのリリース",
        "소프트웨어 출시",
      ),
      roles: [
        [
          "twin_project",
          tr(
            "项目管理",
            "Project management",
            "プロジェクト管理",
            "프로젝트 관리",
          ),
        ],
        [
          "coder",
          tr("软件开发", "Development", "ソフトウェア開発", "소프트웨어 개발"),
        ],
        [
          "twin_android_system_engineer",
          tr(
            "Android 系统",
            "Android systems",
            "Androidシステム",
            "Android 시스템",
          ),
        ],
        ["twin_test_engineer", tr("测试", "Testing", "テスト", "테스트")],
      ],
      flow: tr(
        "需求拆解 → 开发实现 → 系统联调 → 发布验收",
        "Requirements → Development → Integration → Acceptance",
        "要件整理 → 開発 → 結合試験 → 検収",
        "요구 사항 정리 → 개발 → 통합 → 검수",
      ),
      output: tr(
        "版本计划、实现记录、验收清单",
        "Release plan, change log, acceptance checklist",
        "リリース計画、変更履歴、検収リスト",
        "출시 계획, 변경 기록, 검수 목록",
      ),
    },
    {
      id: "hardware",
      title: tr(
        "硬件产品 · 研发评审",
        "Hardware review",
        "ハードウェア設計審査",
        "하드웨어 설계 검토",
      ),
      roles: [
        [
          "twin_hw_product",
          tr(
            "硬件产品",
            "Hardware product",
            "ハードウェア製品",
            "하드웨어 제품",
          ),
        ],
        [
          "twin_industrial_design",
          tr("工业设计", "Industrial design", "工業デザイン", "산업 디자인"),
        ],
        [
          "twin_structural_engineer",
          tr("结构工程", "Structural engineering", "構造設計", "구조 설계"),
        ],
        [
          "twin_optical",
          tr("光学工程", "Optical engineering", "光学設計", "광학 설계"),
        ],
        ["twin_quality", tr("质量", "Quality", "品質", "품질")],
      ],
      flow: tr(
        "产品定义 → 外观与结构 → 光学评审 → 质量验证",
        "Definition → Design → Optical review → Quality checks",
        "製品定義 → 設計 → 光学審査 → 品質確認",
        "제품 정의 → 설계 → 광학 검토 → 품질 검증",
      ),
      output: tr(
        "产品规格、设计评审、验证计划",
        "Specifications, design review, validation plan",
        "製品仕様、設計審査、検証計画",
        "제품 사양, 설계 검토, 검증 계획",
      ),
    },
    {
      id: "commerce",
      title: tr(
        "硬件电商 · 新品上市",
        "Online product launch",
        "ECでの新製品発売",
        "온라인 신제품 출시",
      ),
      roles: [
        [
          "ecommerce_mind",
          tr("电商运营", "E-commerce", "EC運営", "전자 상거래"),
        ],
        [
          "echo_noah",
          tr("市场研究", "Market research", "市場調査", "시장 조사"),
        ],
        [
          "vibe_selling",
          tr("内容策划", "Content planning", "コンテンツ企画", "콘텐츠 기획"),
        ],
        [
          "twin_supply_chain",
          tr("供应链", "Supply chain", "サプライチェーン", "공급망"),
        ],
      ],
      flow: tr(
        "市场分析 → 商品与内容策划 → 备货协作 → 上市复盘",
        "Market research → Merchandising → Stocking → Launch review",
        "市場分析 → 商品企画 → 在庫確保 → 発売後の評価",
        "시장 분석 → 상품 기획 → 재고 확보 → 출시 평가",
      ),
      output: tr(
        "上市方案、内容清单、备货与复盘指标",
        "Launch plan, content list, inventory and review metrics",
        "発売計画、コンテンツ一覧、在庫と評価指標",
        "출시 계획, 콘텐츠 목록, 재고 및 평가 지표",
      ),
    },
    {
      id: "overseas",
      title: tr(
        "海外事业部 · 市场拓展",
        "Global expansion",
        "海外市場の開拓",
        "해외 시장 진출",
      ),
      roles: [
        ["twin_sales", tr("销售商务", "Sales", "営業", "영업")],
        ["twin_product", tr("产品", "Product", "製品", "제품")],
        ["twin_operations", tr("运营", "Operations", "事業運営", "운영")],
        [
          "twin_supply_chain",
          tr("供应链", "Supply chain", "サプライチェーン", "공급망"),
        ],
        ["twin_finance", tr("财务", "Finance", "財務", "재무")],
      ],
      flow: tr(
        "市场定位 → 产品本地化 → 渠道计划 → 交付与费用评估",
        "Positioning → Localization → Channels → Delivery and costs",
        "市場分析 → 現地化 → 販路計画 → 納期と費用",
        "시장 분석 → 현지화 → 유통 계획 → 납기 및 비용",
      ),
      output: tr(
        "区域拓展方案、交付计划、预算草案",
        "Expansion plan, delivery schedule, draft budget",
        "進出計画、納入日程、予算案",
        "진출 계획, 납품 일정, 예산안",
      ),
    },
    {
      id: "supply",
      title: tr(
        "供应链支持 · 质量闭环",
        "Supplier quality",
        "仕入先の品質管理",
        "공급업체 품질 관리",
      ),
      roles: [
        [
          "twin_supply_chain",
          tr("供应链", "Supply chain", "サプライチェーン", "공급망"),
        ],
        [
          "twin_procurement_manager_buyer",
          tr("采购", "Procurement", "調達", "조달"),
        ],
        [
          "twin_supplier_quality_expert",
          tr("供应商质量", "Supplier quality", "仕入先品質", "공급업체 품질"),
        ],
        [
          "twin_quality",
          tr("品质工程", "Quality engineering", "品質工学", "품질 공학"),
        ],
      ],
      flow: tr(
        "异常归类 → 供应商分析 → 采购交付协调 → 整改验证",
        "Triage → Supplier review → Procurement → Verify fixes",
        "問題分類 → 仕入先調査 → 納期調整 → 改善確認",
        "문제 분류 → 공급업체 분석 → 납기 조율 → 개선 확인",
      ),
      output: tr(
        "异常台账、8D 草案、交付与整改计划",
        "Issue log, draft 8D, delivery and corrective action plan",
        "問題台帳、8D案、納入と改善の計画",
        "문제 기록, 8D 초안, 납품 및 개선 계획",
      ),
    },
    {
      id: "support",
      title: tr(
        "综合支持 · 经营协同",
        "Business operations",
        "部門間の業務連携",
        "부서 간 업무 협업",
      ),
      roles: [
        ["twin_hr", tr("人力", "Human resources", "人事", "인사")],
        ["twin_finance", tr("财务", "Finance", "財務", "재무")],
        ["twin_legal", tr("法务", "Legal", "法務", "법무")],
        ["twin_operations", tr("运营", "Operations", "事業運営", "운영")],
      ],
      flow: tr(
        "业务需求 → 人力与预算 → 合规审查 → 执行跟踪",
        "Requirements → Staffing and budget → Compliance → Follow-up",
        "要件整理 → 人員と予算 → 法令確認 → 進捗管理",
        "요구 사항 → 인력과 예산 → 준법 검토 → 진행 관리",
      ),
      output: tr(
        "协作计划、预算草案、合规与行动清单",
        "Team plan, draft budget, compliance and action checklist",
        "連携計画、予算案、法令と行動の確認表",
        "협업 계획, 예산안, 준법 및 실행 목록",
      ),
    },
  ];
}
export const DEPARTMENT_SCENARIOS = templates("zh-CN");
export function resolveDepartment(
  scenario: (typeof DEPARTMENT_SCENARIOS)[number],
  agents: Agent[],
) {
  return {
    members: scenario.roles.map(([id]) =>
      agents.find((a) => canonicalAgentId(a.name) === canonicalAgentId(id!)),
    ),
    missing: scenario.roles
      .filter(
        ([id]) =>
          !agents.some(
            (a) => canonicalAgentId(a.name) === canonicalAgentId(id!),
          ),
      )
      .map(([, name]) => name),
  };
}
type AdditionalScenario = DepartmentScenario;
export function DepartmentScenarios({
  additional = [],
}: {
  additional?: AdditionalScenario[];
}) {
  const { locale } = useI18n();
  const tr = scenarioText(locale);
  const builtIns = useMemo(() => templates(locale), [locale]);
  const heading = tr(
    "精选场景",
    "Featured scenarios",
    "おすすめシーン",
    "추천 시나리오",
  );
  const create = tr("创建团队", "Create team", "チームを作成", "팀 만들기");
  const teamName = tr("团队名称", "Team name", "チーム名", "팀 이름");
  const leader = tr("队长", "Team lead", "リーダー", "팀장");
  const separator = tr("、", ", ", "、", ", ");
  const navigate = useNavigate();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    listAgents({ signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) setAgents(items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);
  const [draft, setDraft] = useState<DepartmentScenario | null>(null);
  const [name, setName] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [leaderId, setLeaderId] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const launch = (scenario: DepartmentScenario) => {
    const members = resolveDepartment(scenario, agents).members.filter(
      (a): a is Agent => Boolean(a),
    );
    setMemberSearch("");
    setDraft(scenario);
    setName(scenario.title);
    setSaveError("");
    setMemberIds(members.map((a) => a.name));
    setLeaderId(members[0]?.name ?? "");
  };
  const save = async () => {
    if (
      saving ||
      !name.trim() ||
      !memberIds.length ||
      !memberIds.includes(leaderId)
    )
      return;
    setSaving(true);
    setSaveError("");
    try {
      const members = agents.filter((a) => memberIds.includes(a.name));
      const team = await createTeam({ name: name.trim(), members, leaderId });
      writePreferredTeam(team);
      dispatchTeamUpdated(team);
      window.dispatchEvent(new Event("echo:teams-refresh"));
      writeTaskCollaboratorPreset({
        leaderId,
        collaboratorIds: memberIds,
        mode: "cluster",
        label: name.trim(),
        openPicker: false,
      });
      setDraft(null);
      const route = team.thread_id
        ? `/workspace/realtime/${encodeURIComponent(team.thread_id)}`
        : taskCollaboratorRouteForLeader(leaderId);
      void navigate(
        `${route}${route.includes("?") ? "&" : "?"}welcome_team=${encodeURIComponent(team.id)}`,
      );
    } catch {
      setSaveError(
        tr(
          "团队创建失败，请重试。你的成员选择已保留。",
          "Couldn’t create the team. Your selection is saved. Try again.",
          "作成に失敗しました。選択を保持しました。再試行してください。",
          "팀 생성에 실패했습니다. 선택은 유지됩니다. 다시 시도하세요.",
        ),
      );
    } finally {
      setSaving(false);
    }
  };
  const scenarios = [...builtIns, ...additional];
  return (
    <section aria-label={heading} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-sm font-semibold">{heading}</h3>
        <span className="text-xs text-muted-foreground">
          {tr(
            "按案例创建团队 · 成员可调整",
            "Customize a team from a template",
            "メンバーを調整してチームを作成",
            "구성원을 조정해 팀 만들기",
          )}
        </span>
      </div>
      {error && (
        <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCw className="size-4" />
          {tr(
            "角色加载失败，重试",
            "Couldn’t load agents. Retry",
            "読み込みに失敗。再試行",
            "불러오기 실패. 다시 시도",
          )}
        </Button>
      )}
      <div
        id="featured-scenario-list"
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {(expanded ? scenarios : scenarios.slice(0, 6)).map((scenario) => {
          const { missing } = resolveDepartment(scenario, agents);
          const count = scenario.roles.length;
          const status = loading
            ? tr("加载中", "Loading", "読み込み中", "불러오는 중")
            : tr(
                `${count} 个建议岗位`,
                `${count} ${count === 1 ? "role" : "roles"}`,
                `${count} 職種`,
                `역할 ${count}개`,
              );
          const details = `${scenario.title}\n${scenario.flow}\n${tr("岗位：", "Roles: ", "職種：", "역할: ")}${scenario.roles.map(([, name]) => name).join(separator)}${scenario.output ? `\n${tr("交付：", "Outputs: ", "成果物：", "결과물: ")}${scenario.output}` : ""}${missing.length ? `\n${tr("待补：", "Missing: ", "未設定：", "누락: ")}${missing.join(separator)}` : ""}`;
          return (
            <button
              key={scenario.id}
              title={details}
              aria-label={`${tr("启动部门场景：", "Start scenario: ", "シーンを開始：", "시나리오 시작: ")}${scenario.title}${tr("，", ", ", "、", ", ")}${status}`}
              disabled={loading || error}
              onClick={() => launch(scenario)}
              className="group flex h-10 min-w-0 items-center gap-2 rounded-lg border border-border/50 bg-card/40 px-3 text-left transition-colors hover:border-border hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              <Users className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                {scenario.title}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {status}
              </span>
              <ArrowRight className="size-3 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </button>
          );
        })}
      </div>
      {scenarios.length > 6 && (
        <button
          className="rounded px-2 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={expanded}
          aria-controls="featured-scenario-list"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? tr("收起场景", "Show fewer scenarios", "折りたたむ", "접기")
            : tr(
                `展开全部 ${scenarios.length} 个场景`,
                `Show all ${scenarios.length} scenarios`,
                `全${scenarios.length}件を表示`,
                `시나리오 ${scenarios.length}개 모두 보기`,
              )}
        </button>
      )}
      <Dialog
        open={Boolean(draft)}
        onOpenChange={(open) => {
          if (!open && !saving) setDraft(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{create}</DialogTitle>
            <DialogDescription>
              {tr(
                "案例提供初始成员，你可以调整成员与队长。具体任务在建团后讨论。",
                "Adjust the suggested members and team lead. Discuss tasks after creating the team.",
                "メンバーとリーダーを変更できます。作成後にタスクを相談してください。",
                "추천 구성원과 팀장을 변경할 수 있습니다. 팀을 만든 후 업무를 논의하세요.",
              )}
            </DialogDescription>
          </DialogHeader>
          <label className="space-y-1 text-sm">
            {teamName}
            <Input
              aria-label={teamName}
              value={name}
              disabled={saving}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {draft && resolveDepartment(draft, agents).missing.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {tr(
                "案例中未安装的岗位：",
                "Unavailable roles: ",
                "未導入の職種：",
                "설치되지 않은 역할: ",
              )}
              {resolveDepartment(draft, agents).missing.join(separator)}
              {tr(
                "。可选择已有成员替代。",
                ". Choose existing members instead.",
                "。既存メンバーを選べます。",
                ". 기존 구성원을 선택하세요.",
              )}
            </p>
          )}
          <Input
            aria-label={tr(
              "搜索成员",
              "Search members",
              "メンバーを検索",
              "구성원 검색",
            )}
            placeholder={tr(
              "搜索成员姓名或能力",
              "Search by name or skill",
              "名前やスキルで検索",
              "이름 또는 기술로 검색",
            )}
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {tr(
              `已选择 ${memberIds.length} 位成员`,
              `Selected: ${memberIds.length}`,
              `${memberIds.length}名を選択中`,
              `${memberIds.length}명 선택됨`,
            )}
          </p>
          <div
            className="max-h-64 overflow-auto space-y-1"
            aria-label={tr(
              "团队成员",
              "Team members",
              "チームメンバー",
              "팀 구성원",
            )}
          >
            {agents
              .filter(
                (agent) =>
                  !memberSearch.trim() ||
                  `${agent.name} ${agent.display_name || ""} ${agent.description || ""}`
                    .toLowerCase()
                    .includes(memberSearch.trim().toLowerCase()),
              )
              .map((agent) => (
                <label
                  key={agent.name}
                  className="flex items-center gap-2 rounded p-2 hover:bg-muted"
                >
                  <input
                    type="checkbox"
                    checked={memberIds.includes(agent.name)}
                    disabled={saving}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...memberIds, agent.name]
                        : memberIds.filter((id) => id !== agent.name);
                      setMemberIds(next);
                      if (!next.includes(leaderId)) setLeaderId(next[0] ?? "");
                    }}
                  />
                  <AgentAvatar agent={agent} />
                  <span className="text-sm">
                    {agent.display_name || agent.name}
                  </span>
                </label>
              ))}
          </div>
          <label className="text-sm">
            {leader}
            <select
              aria-label={leader}
              className="ml-2 rounded border bg-background p-1"
              value={leaderId}
              disabled={saving}
              onChange={(e) => setLeaderId(e.target.value)}
            >
              <option value="" disabled>
                {tr(
                  "选择队长",
                  "Select a team lead",
                  "リーダーを選択",
                  "팀장 선택",
                )}
              </option>
              {agents
                .filter((a) => memberIds.includes(a.name))
                .map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.display_name || a.name}
                  </option>
                ))}
            </select>
          </label>
          {saveError && (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => setDraft(null)}
            >
              {tr("取消", "Cancel", "キャンセル", "취소")}
            </Button>
            <Button
              disabled={
                saving || !name.trim() || !memberIds.length || !leaderId
              }
              onClick={() => void save()}
            >
              {saving
                ? tr("创建中…", "Creating…", "作成中…", "만드는 중…")
                : create}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
