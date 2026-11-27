/** Catalog summary and skill detail dialogs extracted from ``CloudSkillsPanel``. */

import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import { AgentAvatar } from "@/components/workspace/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  CloudInstalledStatus,
  CloudSkillInstallProgress,
  CloudSkillItem,
} from "@/core/agents/agent-world-api";
import { safeHttpUrl } from "@/core/utils/safe-url";

import {
  authorLabel,
  normalizeSkillName,
  sourceLabel,
  type SkillEntry,
} from "./cloud-skills-data";
import { SkillIcon } from "./skill-icon";

export function SkillsCatalogInfoDialog({
  open,
  onOpenChange,
  includeExternal,
  cloudSkillsCount,
  externalSkillsCount,
  userInstalledGroupCount,
  builtinGroupCount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  includeExternal: boolean;
  cloudSkillsCount: number;
  externalSkillsCount: number;
  userInstalledGroupCount: number;
  builtinGroupCount: number;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>目录说明</DialogTitle>
          <DialogDescription>
            聚合当前目录与远程搜索结果，数量不代表全网技能总量。
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <dt className="text-muted-foreground">echo 目录</dt>
          <dd>{cloudSkillsCount}</dd>
          {includeExternal && (
            <>
              <dt className="text-muted-foreground">远程已载入</dt>
              <dd>{externalSkillsCount}</dd>
            </>
          )}
          <dt className="text-muted-foreground">自定义安装</dt>
          <dd>{userInstalledGroupCount}</dd>
          <dt className="text-muted-foreground">系统内置</dt>
          <dd>{builtinGroupCount}</dd>
        </dl>
        <p className="text-sm leading-6 text-muted-foreground">
          {includeExternal
            ? "同名技能合并为一个入口，各来源的内容、安装状态独立保留，可在详情切换。搜索会同时查询已接入的远程来源；Skills.sh 需要至少 2 个字，每次最多返回 30 条。MiniMax Design 支持安装官网精选技能包；图像、视频和音频生成需配置对应工具。来源暂不可用时，仍可浏览其他目录。"
            : "当前展示 Echo 精选与本地技能目录，已隐藏外部开源与重复条目。同名技能合并为一个入口，可在详情查看来源与角色使用情况。"}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            知道了
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SkillDetailDialog({
  detail,
  setDetail,
  detailVariants,
  detailTriggerRef,
  skillUsers,
  progress,
  managing,
  confirmRemoval,
  setConfirmRemoval,
  runtimeId,
  usersFor,
  isInstalled,
  displayName,
  skillIconProps,
  stateFor,
  onUseSkill,
  onManage,
  onInstall,
}: {
  detail: SkillEntry | null;
  setDetail: Dispatch<SetStateAction<SkillEntry | null>>;
  detailVariants: SkillEntry[];
  detailTriggerRef: MutableRefObject<HTMLButtonElement | null>;
  skillUsers: CloudInstalledStatus["skill_users"];
  progress: Record<string, CloudSkillInstallProgress>;
  managing: boolean;
  confirmRemoval: string | null;
  setConfirmRemoval: Dispatch<SetStateAction<string | null>>;
  runtimeId: (entry: SkillEntry) => string;
  usersFor: (
    entry: SkillEntry,
  ) => NonNullable<CloudInstalledStatus["skill_users"]>[string];
  isInstalled: (entry: SkillEntry) => boolean;
  displayName: (entry: SkillEntry) => string;
  skillIconProps: (entry: SkillEntry) => {
    id: string;
    name: string;
    category: string | undefined;
    description: string;
    tags: string[] | undefined;
  };
  stateFor: (
    entry: SkillEntry,
  ) => NonNullable<CloudInstalledStatus["skill_states"]>[string] | undefined;
  onUseSkill: (entry: SkillEntry) => void;
  onManage: (
    entry: SkillEntry,
    action: "enable" | "disable" | "uninstall",
  ) => Promise<void>;
  onInstall: (skill: CloudSkillItem) => Promise<void>;
}) {
  const detailSourceUrl = safeHttpUrl(detail?.cloud?.source_url);
  const activeProgress = detail
    ? progress[normalizeSkillName(detail.name)]
    : undefined;

  return (
    <Dialog
      open={Boolean(detail)}
      onOpenChange={(open) => !open && setDetail(null)}
    >
      <DialogContent
        className="flex flex-col overflow-y-clip"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          detailTriggerRef.current?.focus();
        }}
      >
        <DialogHeader className="shrink-0 pr-8 text-left">
          <DialogTitle className="flex items-center gap-3 break-words">
            {detail && (
              <>
                <SkillIcon {...skillIconProps(detail)} />
                <span>{displayName(detail)}</span>
              </>
            )}
          </DialogTitle>
          <DialogDescription>查看用途、来源与安装状态</DialogDescription>
        </DialogHeader>
        {detail && (
          <div className="min-h-0 overflow-y-auto overscroll-contain space-y-4 text-sm">
            {detailVariants.length > 1 && (
              <div className="space-y-2">
                <label
                  htmlFor="skill-source-version"
                  className="block text-xs text-muted-foreground"
                >
                  来源版本
                </label>
                <select
                  id="skill-source-version"
                  value={detail.key}
                  onChange={(event) =>
                    setDetail(
                      detailVariants.find(
                        (entry) => entry.key === event.target.value,
                      ) ?? detail,
                    )
                  }
                  className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-2.5 pr-7 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {detailVariants.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {sourceLabel(entry.source)}
                      {entry.cloud?.repository
                        ? ` · ${entry.cloud.repository}`
                        : ""}{" "}
                      · {entry.version || "版本未提供"} ·{" "}
                      {isInstalled(entry) ? "已安装" : "未安装"}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  同名技能的内容与依赖可能不同，安装和使用针对当前选中的来源。
                </p>
              </div>
            )}
            <p className="whitespace-pre-wrap break-words leading-6">
              {detail.description}
            </p>
            {isInstalled(detail) && (
              <section className="space-y-2" aria-label="角色使用者">
                <h3 className="text-sm font-medium">
                  角色使用者
                  {skillUsers !== undefined
                    ? ` · ${usersFor(detail).length}`
                    : ""}
                </h3>
                <p className="text-xs text-muted-foreground">
                  按角色配置中的技能登记统计，不代表实际调用次数。
                </p>
                {skillUsers === undefined ? (
                  <p className="text-sm text-muted-foreground">
                    角色关联未加载
                  </p>
                ) : usersFor(detail).length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {usersFor(detail).map((user) => (
                      <Badge
                        key={user.id}
                        variant="secondary"
                        title={user.id}
                      >
                        <AgentAvatar
                          agent={{
                            name: user.id,
                            display_name: user.name,
                            avatar_url: user.avatar_url,
                            icon: user.icon,
                          }}
                          className="mr-1 size-5"
                        />
                        {user.name}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">未关联角色</p>
                )}
              </section>
            )}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg bg-muted/50 p-4">
              <dt className="text-muted-foreground">标识</dt>
              <dd className="break-words">{detail.name}</dd>
              <dt className="text-muted-foreground">来源</dt>
              <dd className="break-words">{sourceLabel(detail.source)}</dd>
              <dt className="text-muted-foreground">作者</dt>
              <dd className="break-words">
                {authorLabel(detail.author, detail.source)}
              </dd>
              <dt className="text-muted-foreground">版本</dt>
              <dd>{detail.version || "未提供"}</dd>
              {detail.cloud?.source_url && (
                <>
                  <dt className="text-muted-foreground">
                    {detail.cloud.source === "minimax-design" ||
                    detail.cloud.catalog_only
                      ? "原平台"
                      : "原仓库"}
                  </dt>
                  <dd className="break-all">
                    {detailSourceUrl ? (
                      <a
                        href={detailSourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                      >
                        {detail.cloud.repository || "查看来源"}
                      </a>
                    ) : (
                      <span>{detail.cloud.repository || "查看来源"}</span>
                    )}
                  </dd>
                </>
              )}
              {detail.cloud?.license && (
                <>
                  <dt className="text-muted-foreground">许可</dt>
                  <dd>{detail.cloud.license}</dd>
                </>
              )}
              {detail.cloud?.compatibility && (
                <>
                  <dt className="text-muted-foreground">兼容与依赖</dt>
                  <dd>{detail.cloud.compatibility}</dd>
                </>
              )}
              <dt className="text-muted-foreground">状态</dt>
              <dd>
                {detail.cloud?.catalog_only
                  ? "在原平台使用"
                  : isInstalled(detail)
                    ? "已安装"
                    : "未安装"}
              </dd>
            </dl>
            {!!detail.cloud?.tags?.length && (
              <div className="flex flex-wrap gap-2">
                {detail.cloud.tags.map((tag) => (
                  <Badge key={tag} variant="secondary">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
            <p className="text-xs leading-5 text-muted-foreground">
              {stateFor(detail)?.enabled === false
                ? "该技能已停用，恢复启用后可调用。"
                : "当前目录未提供技能正文、完整权限及依赖清单。"}
            </p>
            {confirmRemoval === runtimeId(detail) && (
              <p className="text-sm text-destructive">
                卸载会删除该下载版本的技能文件及本地修改。之后可从目录重新安装。
              </p>
            )}
          </div>
        )}
        {detail && (
          <DialogFooter className="shrink-0 border-t pt-3">
            <Button variant="outline" onClick={() => setDetail(null)}>
              关闭
            </Button>
            {detail.cloud?.catalog_only && detailSourceUrl && (
              <Button asChild>
                <a
                  href={detailSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  查看原平台
                </a>
              </Button>
            )}
            {isInstalled(detail) && stateFor(detail)?.can_toggle && (
              <Button
                variant="outline"
                disabled={managing}
                onClick={() =>
                  void onManage(
                    detail,
                    stateFor(detail)?.enabled === false
                      ? "enable"
                      : "disable",
                  )
                }
              >
                {stateFor(detail)?.enabled === false ? "恢复启用" : "停用技能"}
              </Button>
            )}
            {isInstalled(detail) && stateFor(detail)?.can_uninstall && (
              <Button
                variant="destructive"
                disabled={managing}
                onClick={() =>
                  confirmRemoval === runtimeId(detail)
                    ? void onManage(detail, "uninstall")
                    : setConfirmRemoval(runtimeId(detail))
                }
              >
                {confirmRemoval === runtimeId(detail) ? "确认卸载" : "卸载技能"}
              </Button>
            )}
            {!detail.cloud?.catalog_only &&
              isInstalled(detail) &&
              stateFor(detail)?.enabled !== false && (
                <Button onClick={() => onUseSkill(detail)}>使用技能</Button>
              )}
            {!isInstalled(detail) &&
              detail.cloud &&
              !detail.cloud.catalog_only && (
                <Button
                  disabled={Boolean(
                    activeProgress &&
                    !["completed", "failed"].includes(activeProgress.phase),
                  )}
                  onClick={() => detail.cloud && void onInstall(detail.cloud)}
                >
                  安装技能
                </Button>
              )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
