import { fireEvent, screen } from "@testing-library/react";
import type { Mock } from "vitest";

export function textarea(): HTMLTextAreaElement {
  const el = document.querySelector("textarea");
  if (!(el instanceof HTMLTextAreaElement)) throw new Error("textarea not found");
  return el;
}

export async function openAgentSettings() {
  const trigger = screen.getByLabelText("Insert into input");
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByText("Research settings"));
}

export async function openToolsMenu() {
  const trigger = screen.getByTestId("chat-tools-trigger");
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
  return screen.findByRole("menu");
}

export function uploadedInfo(file: File) {
  return {
    filename: file.name,
    size: file.size,
    path: `/artifacts/${file.name}`,
    virtual_path: `uploads/${file.name}`,
    artifact_url: `https://example.test/${file.name}`,
    content_type: file.type,
  };
}

export function setupChatInputBoxBeforeEach(ctx: {
  modelCatalog: { current: Array<Record<string, unknown>> };
  uploadFilesMock: Mock;
  uploadWithProgressMock: Mock;
  captureComputerAppshotMock: Mock;
  capabilityCatalog: {
    pluginOptions: Array<{ enabled?: boolean } | undefined>;
    skillOptions: Array<{ enabled?: boolean } | undefined>;
  };
}) {
  // Composer drafts intentionally persist across reloads, but not across
  // independent tests. A full-suite predecessor may otherwise leave a draft
  // under a reused thread id and make send-failure isolation assertions flaky.
  window.localStorage.clear();
  window.sessionStorage.clear();
  ctx.modelCatalog.current = [
    {
      id: "test-model",
      name: "test-model",
      model: "test-model",
      display_name: "Test Model",
    },
  ];
  ctx.uploadFilesMock.mockReset();
  ctx.uploadWithProgressMock.mockReset();
  ctx.captureComputerAppshotMock.mockReset();
  ctx.capabilityCatalog.pluginOptions = [];
  ctx.capabilityCatalog.skillOptions = [];
  // Attaching now uploads immediately, so every test needs a transport.
  // The default resolves at once; progress-specific tests override it.
  ctx.uploadWithProgressMock.mockImplementation(
    async (
      _threadId: string,
      files: File[],
      options?: { onProgress?: (p: number) => void },
    ) => {
      options?.onProgress?.(100);
      return { files: files.map(uploadedInfo) };
    },
  );
}
