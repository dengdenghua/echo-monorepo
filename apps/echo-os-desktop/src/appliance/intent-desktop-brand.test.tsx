import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApplianceSessionGate } from "./login";

it("keeps the session message accessible and removes the progress cue before retry", () => {
  const onRetry = vi.fn();
  const { rerender } = render(<ApplianceSessionGate state="checking" />);
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("正在确认设备会话");
  const brand = status.querySelector(".echo-os-brand");
  expect(brand).toHaveAttribute("aria-hidden", "true");
  expect(brand).toHaveAttribute("data-pending", "true");
  expect(brand?.querySelectorAll(":scope > svg")).toHaveLength(1);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  rerender(<ApplianceSessionGate state="starting" />);
  expect(status).toHaveTextContent("系统服务正在启动");
  expect(brand).toHaveAttribute("data-pending", "true");

  rerender(<ApplianceSessionGate state="unavailable" onRetry={onRetry} />);
  expect(screen.getByRole("alert")).toHaveTextContent("暂时无法连接系统服务");
  expect(brand).toBeInTheDocument();
  expect(brand).not.toHaveAttribute("data-pending");
  expect(onRetry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "重试连接" }));
  expect(onRetry).toHaveBeenCalledOnce();
});
