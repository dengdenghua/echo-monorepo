import {
  createOrganization,
  listOrgDriveFiles,
  listOrganizations,
  uploadOrgDriveFile,
  type Organization,
} from "@/core/organizations/api";

export const DEMO_ORG_NAME = "Echo 示范工作室";

export interface DemoSeedResult {
  org: Organization;
  uploadedCount: number;
  fileNames: string[];
}

const DEMO_DOCS = [
  {
    name: "Q4产品路线与预算.md",
    content: `# Q4 产品路线与预算规划

- 项目总预算：480 万元（算力与本地硬件研发占比 55%，私有化企业云盘与 RAG 检索 25%，桌面与客厅 TV 跨端协同 20%）
- 核心交付里程碑：
  1. 完成 Spotlight 企业云盘混合语义检索与多文档联合问答。
  2. 完成 Echo-Shell 零 Electron 原生宿主迁移，支持跨端超级剪贴板直连。
  3. 交付企业级安全与合规护栏，实现受控同源代理网关及 HMAC 审计链。
`,
  },
  {
    name: "企业AI安全与合规白皮书.md",
    content: `# 企业 AI 安全与合规白皮书

- 核心原则：核心资料与知识索引全部保留在本地私有节点，支持自定义 DeepSeek / Gemini / OpenAI 模型密钥热切，彻底消除公有云数据锁定风险。
- 安全防线清单：
  1. 同源应用代理网关严格阻断 169.254.0.0/16 云元数据与未授权公网 SSRF，自动剥离防嵌套头使内网系统平滑嵌入桌面。
  2. 工作区目录与外网域名白名单变更必须写入 HMAC 不可篡改审计链并支持 90~3650 天留存。
  3. 存储格式化、容器启停及凭据轮换均受单次高危动作密码审批保护。
`,
  },
] as const;

const pending = new Map<string, Promise<DemoSeedResult>>();

async function seedForOwner(owner: string): Promise<DemoSeedResult> {
  const orgs = await listOrganizations();
  const fileNames = DEMO_DOCS.map((doc) => doc.name);
  // A display name is not proof that the guide created a workspace.
  // Existing packs can be reopened, but never upload into an existing org.
  for (const org of orgs) {
    if (org.owner_id !== owner || org.name !== DEMO_ORG_NAME) continue;
    const { entries } = await listOrgDriveFiles(org.id, { space: "shared" });
    const existing = new Set(entries.filter((entry) => !entry.is_dir).map((entry) => entry.name));
    if (fileNames.every((name) => existing.has(name))) {
      return { org, uploadedCount: 0, fileNames };
    }
  }

  const targetOrg = await createOrganization(DEMO_ORG_NAME, owner);
  if (
    !targetOrg.id.trim() ||
    targetOrg.owner_id !== owner ||
    targetOrg.name !== DEMO_ORG_NAME ||
    orgs.some((org) => org.id === targetOrg.id)
  ) {
    throw new Error("无法确认新建的示范工作室，已停止上传。");
  }

  for (const doc of DEMO_DOCS) {
    const file = new File([doc.content], doc.name, {
      type: "text/markdown",
    });
    const result = await uploadOrgDriveFile(targetOrg.id, {
      file,
      space: "shared",
    });
    if (!result.ok) throw new Error("上传示范文档失败。");
  }
  return {
    org: targetOrg,
    uploadedCount: fileNames.length,
    fileNames,
  };
}

export async function seedEnterpriseDemoPack(
  actorId: string,
): Promise<DemoSeedResult> {
  const owner = actorId.trim();
  if (!owner) throw new Error("请先确认当前用户，再生成示范文档。");
  const existing = pending.get(owner);
  if (existing) return existing;
  const request = seedForOwner(owner).finally(() => pending.delete(owner));
  pending.set(owner, request);
  return request;
}
