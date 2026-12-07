import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";

function hasFilesPayload(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (types) {
    for (let i = 0; i < types.length; i++) {
      if (types[i] === "Files") return true;
    }
  }
  return Boolean(event.dataTransfer?.files?.length);
}

/**
 * Container-level file/image drag-and-drop with flicker-free overlay tracking.
 */
export function useComposerDragDrop({
  disabled,
  onDropImages,
  onDropFiles,
}: {
  disabled: boolean;
  onDropImages: (files: File[]) => void;
  onDropFiles: (files: File[]) => void;
}) {
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    if (disabled) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    }
  }, [disabled]);

  const onDragEnter = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (disabled || !hasFilesPayload(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setIsDragOver(true);
    },
    [disabled],
  );

  const onDragOver = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (disabled || !hasFilesPayload(event)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
      if (!isDragOver) setIsDragOver(true);
    },
    [disabled, isDragOver],
  );

  const onDragLeave = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (disabled || dragDepthRef.current === 0) return;
      if (!hasFilesPayload(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragOver(false);
      }
    },
    [disabled],
  );

  const onDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      dragDepthRef.current = 0;
      setIsDragOver(false);
      if (disabled) return;
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const dropped = Array.from(files);
      const imageFiles = dropped.filter((file) =>
        file.type.toLowerCase().startsWith("image/"),
      );
      const otherFiles = dropped.filter(
        (file) => !file.type.toLowerCase().startsWith("image/"),
      );
      if (imageFiles.length === 0 && otherFiles.length === 0) return;
      event.preventDefault();
      if (imageFiles.length > 0) onDropImages(imageFiles);
      if (otherFiles.length > 0) onDropFiles(otherFiles);
    },
    [disabled, onDropFiles, onDropImages],
  );

  return {
    isDragOver,
    dragHandlers: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}
