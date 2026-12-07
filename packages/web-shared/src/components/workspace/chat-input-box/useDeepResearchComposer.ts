import { useCallback, useMemo, useState, type RefObject } from "react";

import { uploadFiles } from "@/core/uploads";
import { swallow } from "@/core/utils/log";
import type { ResearchMaterial, ResearchSourceKind } from "@/core/research/api";
import type { ComposerThreadScope } from "./useComposerDraft";
import {
  DEFAULT_RESEARCH_SOURCES,
  parseComposerUrls,
  type ComposerResearchMaterial,
} from "./helpers";

/**
 * Isolated state & material upload handlers for Deep Research mode inside ChatComposer.
 */
export function useDeepResearchComposer({
  threadId,
  composerThreadScopeRef,
  fileInputRef,
  startThreadBeforeUploadLabel,
  uploadFailedLabel,
}: {
  threadId: string | undefined;
  composerThreadScopeRef: RefObject<ComposerThreadScope>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  startThreadBeforeUploadLabel: string;
  uploadFailedLabel: string;
}) {
  const [researchUrlText, setResearchUrlText] = useState("");
  const [researchTextTitle, setResearchTextTitle] = useState("");
  const [researchTextBody, setResearchTextBody] = useState("");
  const [researchNote, setResearchNote] = useState("");
  const [researchMaterials, setResearchMaterials] = useState<
    ComposerResearchMaterial[]
  >([]);
  const [researchSources, setResearchSources] = useState<ResearchSourceKind[]>(
    DEFAULT_RESEARCH_SOURCES,
  );
  const [maxSearches, setMaxSearches] = useState(274);
  const [uploadingMaterials, setUploadingMaterials] = useState(false);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [researchConfigOpen, setResearchConfigOpen] = useState(false);

  const parsedResearchUrls = useMemo(
    () => parseComposerUrls(researchUrlText),
    [researchUrlText],
  );

  const addMaterial = useCallback((material: Partial<ResearchMaterial>) => {
    setResearchMaterials((current) => [
      ...current,
      {
        id: `mat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        enabled: true,
        material,
      },
    ]);
  }, []);

  const addUrlMaterial = useCallback(() => {
    if (!parsedResearchUrls.length) return;
    parsedResearchUrls.forEach((url) =>
      addMaterial({
        kind: "url",
        title: url,
        url,
        notes: researchNote.trim() || undefined,
      }),
    );
    setResearchUrlText("");
    setResearchNote("");
    setMaterialError(null);
  }, [addMaterial, researchNote, parsedResearchUrls]);

  const addTextMaterial = useCallback(() => {
    const text = researchTextBody.trim();
    if (!text) return;
    addMaterial({
      kind: "text",
      title: researchTextTitle.trim() || text.slice(0, 48),
      text,
      notes: researchNote.trim() || undefined,
    });
    setResearchTextTitle("");
    setResearchTextBody("");
    setResearchNote("");
    setMaterialError(null);
  }, [addMaterial, researchNote, researchTextBody, researchTextTitle]);

  const handleUploadMaterials = useCallback(
    async (files: FileList | null) => {
      if (!files?.length) return;
      if (!threadId) {
        setMaterialError(startThreadBeforeUploadLabel);
        return;
      }
      const threadScope = composerThreadScopeRef.current;
      setUploadingMaterials(true);
      setMaterialError(null);
      try {
        const result = await uploadFiles(threadId, Array.from(files));
        if (composerThreadScopeRef.current !== threadScope) return;
        result.files.forEach((file) =>
          addMaterial({
            kind: "file",
            title: file.filename,
            path: file.path,
            notes: researchNote.trim() || `uploaded file · ${file.size} bytes`,
          }),
        );
        setResearchNote("");
      } catch (err) {
        if (composerThreadScopeRef.current !== threadScope) return;
        swallow(err);
        setMaterialError(uploadFailedLabel);
      } finally {
        if (composerThreadScopeRef.current === threadScope) {
          setUploadingMaterials(false);
          if (fileInputRef.current) fileInputRef.current.value = "";
        }
      }
    },
    [
      addMaterial,
      composerThreadScopeRef,
      fileInputRef,
      researchNote,
      startThreadBeforeUploadLabel,
      threadId,
      uploadFailedLabel,
    ],
  );

  const toggleMaterial = useCallback((id: string) => {
    setResearchMaterials((current) =>
      current.map((item) =>
        item.id === id ? { ...item, enabled: !item.enabled } : item,
      ),
    );
  }, []);

  const removeMaterial = useCallback((id: string) => {
    setResearchMaterials((current) => current.filter((item) => item.id !== id));
  }, []);

  const toggleResearchSource = useCallback((kind: ResearchSourceKind) => {
    setResearchSources((current) => {
      if (current.includes(kind)) {
        const next = current.filter((item) => item !== kind);
        return next.length > 0 ? next : current;
      }
      return [...current, kind];
    });
  }, []);

  const resetResearchState = useCallback(() => {
    setResearchMaterials([]);
    setResearchUrlText("");
    setResearchTextTitle("");
    setResearchTextBody("");
    setResearchNote("");
    setResearchConfigOpen(false);
    setUploadingMaterials(false);
    setMaterialError(null);
  }, []);

  return {
    researchUrlText,
    setResearchUrlText,
    researchTextTitle,
    setResearchTextTitle,
    researchTextBody,
    setResearchTextBody,
    researchNote,
    setResearchNote,
    researchMaterials,
    researchSources,
    maxSearches,
    setMaxSearches,
    uploadingMaterials,
    setUploadingMaterials,
    materialError,
    setMaterialError,
    researchConfigOpen,
    setResearchConfigOpen,
    parsedResearchUrls,
    addUrlMaterial,
    addTextMaterial,
    handleUploadMaterials,
    toggleMaterial,
    removeMaterial,
    toggleResearchSource,
    resetResearchState,
  };
}
