import { BookOpenIcon, LoaderCircleIcon, PlusIcon, SaveIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import type {
  NarrativeChapter,
  NarrativeContextPack,
  NarrativeScene,
} from "./api";
import { ContextPackPreview } from "./studio-panels";
import {
  CandidateBadge,
  EmptyPane,
  fieldClass,
  SurfaceCard,
} from "./studio-primitives";

export function StoryEditorPane({
  selectedChapter,
  selectedScene,
  editorDirty,
  saving,
  draftTitle,
  onChangeDraftTitle,
  draftSummary,
  onChangeDraftSummary,
  draftBody,
  onChangeDraftBody,
  draftGoal,
  onChangeDraftGoal,
  draftConflict,
  onChangeDraftConflict,
  draftOutcome,
  onChangeDraftOutcome,
  activeContextPack,
  buildingContext,
  onBuildContextPack,
  onSaveEditor,
  onCreateChapter,
  onCreateScene,
}: {
  selectedChapter: NarrativeChapter | null;
  selectedScene: NarrativeScene | null;
  editorDirty: boolean;
  saving: boolean;
  draftTitle: string;
  onChangeDraftTitle: (value: string) => void;
  draftSummary: string;
  onChangeDraftSummary: (value: string) => void;
  draftBody: string;
  onChangeDraftBody: (value: string) => void;
  draftGoal: string;
  onChangeDraftGoal: (value: string) => void;
  draftConflict: string;
  onChangeDraftConflict: (value: string) => void;
  draftOutcome: string;
  onChangeDraftOutcome: (value: string) => void;
  activeContextPack: NarrativeContextPack | null;
  buildingContext: boolean;
  onBuildContextPack: (tokenBudget: number) => void;
  onSaveEditor: () => void;
  onCreateChapter: () => void;
  onCreateScene: () => void;
}) {
  return (
    <SurfaceCard className="flex min-h-0 flex-col">
      {selectedChapter ? (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3">
            <div className="mr-auto min-w-0">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {selectedScene
                    ? `场景 ${selectedScene.ordinal}`
                    : `第 ${selectedChapter.ordinal} 章`}
                </span>
                <span>·</span>
                <CandidateBadge compact />
              </div>
              <p className="mt-1 truncate text-sm font-medium">
                {selectedScene ? "场景编辑器" : "章节编辑器"}
              </p>
            </div>
            {!selectedScene ? (
              <Button variant="outline" size="sm" onClick={onCreateScene}>
                <PlusIcon className="size-3.5" />
                添加场景
              </Button>
            ) : null}
            <Button
              size="sm"
              onClick={onSaveEditor}
              disabled={!editorDirty || saving || !draftTitle.trim()}
            >
              {saving ? (
                <LoaderCircleIcon className="size-4 animate-spin" />
              ) : (
                <SaveIcon className="size-4" />
              )}
              {editorDirty ? "保存候选稿" : "已保存"}
            </Button>
          </div>
          <ContextPackPreview
            pack={activeContextPack}
            loading={buildingContext}
            onBuild={onBuildContextPack}
          />
          <div className="min-h-0 flex-1 overflow-auto p-4 md:p-6">
            <Input
              value={draftTitle}
              onChange={(event) => onChangeDraftTitle(event.target.value)}
              className={cn(
                fieldClass,
                "h-auto border-0 bg-transparent px-0 text-xl font-semibold shadow-none focus-visible:ring-0 md:text-2xl",
              )}
              placeholder="标题"
            />
            {selectedScene ? (
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  目标
                  <Input
                    className={fieldClass}
                    value={draftGoal}
                    onChange={(event) => onChangeDraftGoal(event.target.value)}
                    placeholder="场景要达成什么"
                  />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  冲突
                  <Input
                    className={fieldClass}
                    value={draftConflict}
                    onChange={(event) =>
                      onChangeDraftConflict(event.target.value)
                    }
                    placeholder="阻力是什么"
                  />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  结果
                  <Input
                    className={fieldClass}
                    value={draftOutcome}
                    onChange={(event) =>
                      onChangeDraftOutcome(event.target.value)
                    }
                    placeholder="状态如何改变"
                  />
                </label>
              </div>
            ) : (
              <Textarea
                value={draftSummary}
                onChange={(event) => onChangeDraftSummary(event.target.value)}
                className={cn(fieldClass, "mt-3 min-h-16 resize-none text-sm")}
                placeholder="章节摘要：这一章推动了什么？"
              />
            )}
            <Textarea
              value={draftBody}
              onChange={(event) => onChangeDraftBody(event.target.value)}
              className={cn(
                fieldClass,
                "mt-4 min-h-[440px] resize-y border-border/50 bg-background/35 font-serif text-[15px] leading-8 md:min-h-[560px]",
              )}
              placeholder={
                selectedScene
                  ? "写下这个场景的候选正文……"
                  : "写下这一章的候选正文……"
              }
            />
          </div>
        </>
      ) : (
        <EmptyPane
          icon={BookOpenIcon}
          title="选择或创建章节"
          description="左侧故事树负责结构，中间编辑器负责正文；所有保存都只进入候选分支。"
          action={
            <Button onClick={onCreateChapter}>
              <PlusIcon className="size-4" />
              创建章节
            </Button>
          }
        />
      )}
    </SurfaceCard>
  );
}
