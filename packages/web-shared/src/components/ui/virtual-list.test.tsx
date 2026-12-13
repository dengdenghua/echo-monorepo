import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { VirtualList } from "./virtual-list";

describe("VirtualList", () => {
  it("renders all items normally below threshold", () => {
    const items = Array.from({ length: 5 }, (_, i) => `Row ${i}`);
    const { container } = render(
      <VirtualList
        items={items}
        itemHeight={40}
        maxHeight={200}
        virtualThreshold={40}
        renderItem={(it) => <span>{it}</span>}
      />,
    );
    expect(container.querySelector('[data-virtualized="false"]')).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("slices visible window for large lists and updates on scroll", () => {
    const items = Array.from({ length: 200 }, (_, i) => `Item-${i}`);
    const { container } = render(
      <VirtualList
        items={items}
        itemHeight={40}
        maxHeight={200}
        overscan={2}
        virtualThreshold={20}
        renderItem={(it) => <span>{it}</span>}
      />,
    );
    const scroller = container.querySelector('[data-virtualized="true"]') as HTMLElement;
    expect(scroller).toBeInTheDocument();
    const initialItems = screen.getAllByRole("listitem");
    expect(initialItems.length).toBeLessThan(20);
    expect(screen.getByText("Item-0")).toBeInTheDocument();
    expect(screen.queryByText("Item-150")).toBeNull();

    fireEvent.scroll(scroller, { target: { scrollTop: 4000 } });
    expect(screen.getByText("Item-100")).toBeInTheDocument();
    expect(screen.queryByText("Item-0")).toBeNull();
  });
});
