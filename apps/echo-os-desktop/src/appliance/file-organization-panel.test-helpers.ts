import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import {
  baseUrl,
  jsonResponse,
  organizationPlan,
  organizationPlanList,
  organizationResult,
  planId,
} from "./file-organization.test-support";

export const receiptStorageKey = "echo:files:organization:last:receipts";

export type Handler = (
  url: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

export function server(handler: Handler = () => undefined) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const response = handler(url, init);
    if (response) return response;
    if (url.startsWith(`${baseUrl}?`))
      return jsonResponse(
        organizationPlanList([], {
          path: new URL(url, "http://test").searchParams.get("path") ?? "",
        }),
      );
    if (url === baseUrl) return jsonResponse(organizationPlan());
    if (url === "/api/appliance/approvals") {
      const body = JSON.parse(String(init?.body));
      return jsonResponse({
        approvalToken: "one-shot-token",
        expiresIn: 90,
        action: body.action,
        target: body.target,
      });
    }
    if (url === `${baseUrl}/${planId}/apply`)
      return jsonResponse(organizationResult());
    return jsonResponse({ detail: "Not Found" }, 404);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

export async function preview() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "生成整理预览" }));
  await screen.findByText("拟移动至：receipts/2026/09/invoice.txt");
  return user;
}

export async function approve(
  user: ReturnType<typeof userEvent.setup>,
  label = "确认整理计划",
  confirm = "开始整理",
) {
  await user.click(screen.getByRole("button", { name: label }));
  await user.type(
    screen.getByLabelText("设备管理员密码"),
    "synthetic-password",
  );
  await user.click(screen.getByRole("button", { name: confirm }));
}

export function searchablePlan() {
  const original = organizationPlan();
  const invoice = {
    ...original.entries[0]!,
    evidence: {
      ...original.entries[0]!.evidence,
      amountCandidates: [
        { label: "价税合计", value: "128.50", snippet: "价税合计：CNY 128.50" },
      ],
    },
  };
  return organizationPlan({
    entries: [
      invoice,
      {
        ...invoice,
        entryId: "hotel",
        source: "receipts/hotel.pdf",
        target: "receipts/2026/08/hotel.pdf",
        date: "2026-08-12",
        amount: "1234.50",
        evidence: {
          dateCandidates: [
            {
              label: "开票日期",
              value: "2026-08-12",
              snippet: "开票日期：2026年8月12日",
            },
          ],
          amountCandidates: [
            {
              label: "价税合计",
              value: "1234.50",
              snippet: "价税合计：CNY 1,234.50",
            },
          ],
        },
      },
      original.entries[1]!,
    ],
    summary: { ...original.summary, scanned: 3, ready: 2 },
  });
}

export function searchableResult() {
  const original = organizationResult();
  return organizationResult({
    counts: { ...original.counts, moved: 2 },
    // Deliberately reverse the plan order: evidence must bind by entryId.
    results: [
      {
        ...original.results[0]!,
        entryId: "hotel",
        source: "receipts/hotel.pdf",
        target: "receipts/2026/08/hotel.pdf",
        actualPath: "receipts/2026/08/hotel.pdf",
      },
      {
        ...original.results[0]!,
        actualPath: "receipts/verified/invoice.txt",
      },
    ],
  });
}
