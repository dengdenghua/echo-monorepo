import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type Dispatch,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import {
  COMPANION_FILE_DROP_EVENT,
  drainCompanionFiles,
  type CompanionFileDropDetail,
} from "@/components/companion/companion-file-queue";
import {
  revokePreviewUrl,
  type AttachedComposerFile,
  type DesktopMode,
} from "./intent/intent-surface-helpers";

interface UseSurfaceAttachmentsOptions {
  inputRef: RefObject<HTMLInputElement | null>;
  setIntentInput: Dispatch<SetStateAction<string>>;
  onOpenTaskSpace?: (taskId?: string) => void;
}

export function useSurfaceAttachments({
  inputRef,
  setIntentInput,
  onOpenTaskSpace,
}: UseSurfaceAttachmentsOptions) {
  const [attachedItems, setAttachedItems] = useState<AttachedComposerFile[]>(
    [],
  );
  const attachedItemsRef = useRef<AttachedComposerFile[]>([]);
  attachedItemsRef.current = attachedItems;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);

  useEffect(() => {
    return () => {
      for (const item of attachedItemsRef.current) {
        revokePreviewUrl(item.previewUrl);
      }
    };
  }, []);

  const appendAttachedFiles = useCallback((files: File[]) => {
    if (files.length === 0) return;
    const nextItems: AttachedComposerFile[] = files.map((file, idx) => ({
      id: `att_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl:
        file.type.startsWith("image/") &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
          ? URL.createObjectURL(file)
          : null,
    }));
    setAttachedItems((prev) => [...prev, ...nextItems]);
  }, []);

  const removeAttachedFile = useCallback((id: string) => {
    setAttachedItems((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) revokePreviewUrl(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const clearAttachedFiles = useCallback(() => {
    for (const item of attachedItemsRef.current) {
      revokePreviewUrl(item.previewUrl);
    }
    setAttachedItems([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    if (selected.length > 0) {
      appendAttachedFiles(selected);
      inputRef.current?.focus();
    }
    event.target.value = "";
  };

  const hasDraggedFiles = (dt: DataTransfer | null | undefined): boolean => {
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    if (dt.types && dt.types.length > 0) {
      return Array.from(dt.types).includes("Files");
    }
    return true;
  };

  const handleSurfaceDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleSurfaceDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
    if (!isDragOver) setIsDragOver(true);
  };

  const handleSurfaceDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event.dataTransfer) && !isDragOver) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    const nextTarget = event.relatedTarget as Node | null;
    if (
      dragDepthRef.current === 0 ||
      (nextTarget && !event.currentTarget.contains(nextTarget))
    ) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    }
  };

  const handleSurfaceDrop = (event: DragEvent<HTMLDivElement>) => {
    const dropped = Array.from(event.dataTransfer?.files ?? []);
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (dropped.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    appendAttachedFiles(dropped);
    inputRef.current?.focus();
  };

  const extractClipboardFiles = useCallback(
    (clipboardData: DataTransfer | null | undefined): File[] => {
      if (!clipboardData) return [];
      const directFiles = Array.from(clipboardData.files ?? []);
      const itemFiles = Array.from(clipboardData.items ?? [])
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      return directFiles.length > 0 ? directFiles : itemFiles;
    },
    [],
  );

  const handleInputPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pastedFiles = extractClipboardFiles(event.clipboardData);
    if (pastedFiles.length > 0) {
      event.preventDefault();
      appendAttachedFiles(pastedFiles);
      toast.success(
        `已粘贴 ${pastedFiles.length} 个文件，选择下方推荐意图即可执行`,
      );
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleWindowPaste = (event: globalThis.ClipboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [aria-modal="true"]',
        )
      ) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl === inputRef.current || event.target === inputRef.current) {
        return;
      }
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        return;
      }
      const pastedFiles = extractClipboardFiles(event.clipboardData);
      if (pastedFiles.length === 0) return;
      event.preventDefault();
      appendAttachedFiles(pastedFiles);
      inputRef.current?.focus();
      toast.success(
        `已粘贴 ${pastedFiles.length} 个文件，选择下方推荐意图即可执行`,
      );
    };
    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
  }, [appendAttachedFiles, extractClipboardFiles, inputRef]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const queued = drainCompanionFiles();
    if (queued.length > 0) {
      appendAttachedFiles(queued);
      inputRef.current?.focus();
      toast.success(`已从回芽带回 ${queued.length} 个暂存文件`);
    }
    const handleCompanionDrop = (event: Event) => {
      const customEvent = event as CustomEvent<CompanionFileDropDetail>;
      const detail = customEvent.detail;
      const files = detail?.files?.filter((f): f is File => f instanceof File);
      if (!files || files.length === 0) return;
      if (detail) {
        detail.claimed = true;
      }
      appendAttachedFiles(files);
      inputRef.current?.focus();
      toast.success(`回芽已接住 ${files.length} 个文件，直接选择意图即可执行`);
    };
    const handleCompanionTextDrop = (event: Event) => {
      const detail = (
        event as CustomEvent<{ text?: string; claimed?: boolean }>
      ).detail;
      const clean = detail?.text?.trim();
      if (!clean) return;
      detail.claimed = true;
      setIntentInput((prev) =>
        !prev.trim()
          ? clean
          : /\s$/.test(prev)
            ? `${prev}${clean}`
            : `${prev} ${clean}`,
      );
      inputRef.current?.focus();
      toast.success("已将拖入内容填入意图栏");
    };
    const handleCompanionQuickAction = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          action?: string;
          taskId?: string;
        }>
      ).detail;
      if (detail?.action === "open-task-space") {
        onOpenTaskSpace?.(detail.taskId);
        return;
      }
      if (detail?.action === "focus-intent") {
        inputRef.current?.focus();
      }
    };
    window.addEventListener(COMPANION_FILE_DROP_EVENT, handleCompanionDrop);
    window.addEventListener("echo:companion-text-drop", handleCompanionTextDrop);
    window.addEventListener(
      "echo:companion-quick-action",
      handleCompanionQuickAction,
    );
    return () => {
      window.removeEventListener(
        COMPANION_FILE_DROP_EVENT,
        handleCompanionDrop,
      );
      window.removeEventListener(
        "echo:companion-text-drop",
        handleCompanionTextDrop,
      );
      window.removeEventListener(
        "echo:companion-quick-action",
        handleCompanionQuickAction,
      );
    };
  }, [appendAttachedFiles, inputRef, onOpenTaskSpace, setIntentInput]);

  return {
    attachedItems,
    fileInputRef,
    isDragOver,
    appendAttachedFiles,
    removeAttachedFile,
    clearAttachedFiles,
    handleFileInputChange,
    handleSurfaceDragEnter,
    handleSurfaceDragOver,
    handleSurfaceDragLeave,
    handleSurfaceDrop,
    handleInputPaste,
  };
}

interface UseSurfaceKeyboardOptions {
  backgroundSuppressed: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  mode: DesktopMode;
  toggleMode: () => void;
  setRegionPointerOpen: Dispatch<SetStateAction<boolean>>;
  onVoiceShortcut: () => void;
}

export function useSurfaceKeyboard({
  backgroundSuppressed,
  inputRef,
  mode,
  toggleMode,
  setRegionPointerOpen,
  onVoiceShortcut,
}: UseSurfaceKeyboardOptions) {
  // 点击窗口里的普通文字不会移动焦点（activeElement 仍是 body），所以要记住
  // 最近一次按下的位置：只有交互发生在桌面空白处时，Space/Escape 才切换形态。
  const lastPointerTarget = useRef<Element | null>(null);
  useEffect(() => {
    const remember = (event: globalThis.PointerEvent) => {
      lastPointerTarget.current =
        event.target instanceof Element ? event.target : null;
    };
    window.addEventListener("pointerdown", remember, true);
    return () => window.removeEventListener("pointerdown", remember, true);
  }, []);

  // 全局键盘人机工程学：Cmd+K / Ctrl+K / '/' 聚焦意图，Escape 退出，Space 双态互换
  useEffect(() => {
    const interactingWithSurface = () =>
      [document.activeElement, lastPointerTarget.current].some(
        (element) =>
          element instanceof Element &&
          element.closest(
            "[role='dialog'], [data-desktop-interactive], [data-task-card]",
          ) !== null,
      );
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.querySelector(
          '[role="dialog"][data-state="open"], [aria-modal="true"]',
        )
      )
        return;
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      // Cmd/Ctrl+K 是本组件的"聚焦意图输入框"快捷键；当背景意图框因前景窗口或专注模式退让时，
      // 放行给桌面级指挥中心（MacSpotlight）。
      if (
        !backgroundSuppressed &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        inputRef.current?.focus();
        return;
      }
      // Alt+D / Option+D 全局形态快速切换
      if (e.altKey && (e.key.toLowerCase() === "d" || e.code === "KeyD")) {
        e.preventDefault();
        toggleMode();
        return;
      }
      // Alt+S 切换屏幕区域圈选指代
      if (e.altKey && (e.key.toLowerCase() === "s" || e.code === "KeyS")) {
        e.preventDefault();
        setRegionPointerOpen((prev) => !prev);
        return;
      }
      // Alt+V 切换全双工/语音听写
      if (e.altKey && (e.key.toLowerCase() === "v" || e.code === "KeyV")) {
        e.preventDefault();
        onVoiceShortcut();
        return;
      }

      // 其余组合键（Cmd/Ctrl/Alt）一律放行，交给系统/输入框默认行为，避免误吞粘贴、快捷键等
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const isInput =
        activeTag === "input" ||
        activeTag === "textarea" ||
        (document.activeElement as HTMLElement | null)?.isContentEditable ===
          true;

      // 仅主键区 '/'（排除小键盘 NumpadDivide），且不位于任何可聚焦控件内——
      // 否则小键盘 '/' 会吃掉输入、按钮内 '/' 会误触发聚焦。
      if (
        !backgroundSuppressed &&
        e.key === "/" &&
        e.code !== "NumpadDivide" &&
        !isInput
      ) {
        e.preventDefault();
        inputRef.current?.focus();
        return;
      }

      // Escape 退出输入框或退散回纯净态
      if (e.key === "Escape") {
        if (isInput) {
          (document.activeElement as HTMLElement)?.blur();
          return;
        }
        // 窗口、调度中心等表面里的 Escape 属于它们自己，不能顺带隐藏全部窗口。
        if (mode === "workspace" && !interactingWithSurface()) {
          toggleMode();
        }
        return;
      }

      // Space 双态互换；仅当焦点在 body 上（即无控件聚焦）时才全局响应——
      // Space 是按钮/链接的原生激活键，若焦点在可聚焦元素上须让位给默认行为。
      if (
        e.code === "Space" &&
        !isInput &&
        activeTag !== "button" &&
        activeTag !== "a" &&
        activeTag !== "select" &&
        activeTag !== "summary" &&
        !interactingWithSurface()
      ) {
        e.preventDefault();
        toggleMode();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    backgroundSuppressed,
    inputRef,
    mode,
    onVoiceShortcut,
    setRegionPointerOpen,
    toggleMode,
  ]);
}

export function useCardDrag() {
  const [cardPositions, setCardPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const [activeDraggingCard, setActiveDraggingCard] = useState<string | null>(
    null,
  );
  const cardDragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    initX: number;
    initY: number;
  } | null>(null);

  const handleCardDragStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, cardId: string) => {
      if (
        (e.target as HTMLElement).closest(
          "button, a, input, select, textarea, [role='button']",
        )
      ) {
        return;
      }
      if (e.button !== 0) return;

      e.preventDefault();
      e.stopPropagation();

      const current = cardPositions[cardId] || { x: 0, y: 0 };
      cardDragRef.current = {
        id: cardId,
        startX: e.clientX,
        startY: e.clientY,
        initX: current.x,
        initY: current.y,
      };
      setActiveDraggingCard(cardId);

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (!cardDragRef.current || cardDragRef.current.id !== cardId) return;
        const dx = moveEvent.clientX - cardDragRef.current.startX;
        const dy = moveEvent.clientY - cardDragRef.current.startY;
        setCardPositions((prev) => ({
          ...prev,
          [cardId]: {
            x: Math.round(cardDragRef.current!.initX + dx),
            y: Math.round(cardDragRef.current!.initY + dy),
          },
        }));
      };

      const onPointerUp = () => {
        setActiveDraggingCard(null);
        cardDragRef.current = null;
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    },
    [cardPositions],
  );

  return { cardPositions, activeDraggingCard, handleCardDragStart };
}
