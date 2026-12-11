import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import ContextMenu from "../components/ContextMenu.vue";
import { organizeContextMenu, createExclusiveContextMenu } from "../utils/contextMenu";

function eventAt(timeStamp: number): Event {
  return { timeStamp } as Event;
}

describe("exclusive context menus", () => {
  it("lets toolbar trigger clicks reach the toggle handler, including nested icons", () => {
    const close = vi.fn();
    const anchor = document.createElement("button");
    const icon = anchor.appendChild(document.createElement("span"));
    const menu = createExclusiveContextMenu(close, () => anchor);
    menu.handleClickOutside({ target: icon } as unknown as Event);
    expect(close).not.toHaveBeenCalled();
    menu.handleClickOutside({ target: document.body } as unknown as Event);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not protect a heading used as a broad right-click anchor", () => {
    const close = vi.fn();
    const anchor = document.createElement("div");
    const title = anchor.appendChild(document.createElement("h3"));
    const menu = createExclusiveContextMenu(close, () => anchor);
    menu.handleClickOutside({ target: title } as unknown as Event);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("closes an initially opened menu on the first outside event", () => {
    const close = vi.fn();
    const menu = createExclusiveContextMenu(close);

    menu.notifyOpen(eventAt(20));
    menu.handleClickOutside(eventAt(21));

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not let the pending outside event from a replaced menu close the fresh menu", () => {
    const close = vi.fn();
    const menu = createExclusiveContextMenu(close);

    menu.notifyOpen(eventAt(20), { replacingExistingMenu: true });
    menu.handleClickOutside(eventAt(21));

    expect(close).not.toHaveBeenCalled();

    menu.handleClickOutside(eventAt(40));

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("closes a previous menu when another exclusive menu opens", () => {
    const closeFirst = vi.fn();
    const closeSecond = vi.fn();
    const first = createExclusiveContextMenu(closeFirst);
    const second = createExclusiveContextMenu(closeSecond);
    first.mount();
    second.mount();

    first.notifyOpen(eventAt(1));
    closeFirst.mockClear();
    closeSecond.mockClear();
    second.notifyOpen(eventAt(2));

    expect(closeFirst).toHaveBeenCalledTimes(1);
    expect(closeSecond).not.toHaveBeenCalled();

    first.unmount();
    second.unmount();
  });
});


describe("context menu sections", () => {
  it("groups common actions before editing and movement, with deletion and tips last", () => {
    const children = [{ key: "target", label: "Target", disabled: true }];
    const result = organizeContextMenu([
      { key: "edit", label: "Edit" }, { key: "guide", label: "Tips" },
      { key: "delete", label: "Delete", disabled: true },
      { key: "move-item", label: "Move", children }, { key: "copy", label: "Copy" },
    ]);
    expect(result.filter((item) => item.type !== "divider").map((item) => item.key))
      .toEqual(["copy", "edit", "move-item", "delete", "guide"]);
    expect(result.filter((item) => item.type === "divider")).toHaveLength(4);
    expect(result.find((item) => item.key === "move-item")?.children).toBe(children);
    expect(result.find((item) => item.key === "delete")?.disabled).toBe(true);
    expect(organizeContextMenu([])).toEqual([]);
  });

  it("isolates clear-all-completed in its own section directly above Tips", () => {
    const result = organizeContextMenu([
      { key: "create-list", label: "新建分组" },
      { key: "toggle-all-collapsed", label: "全部收起" },
      { key: "max-columns", label: "最多展示列数" },
      { key: "clear-all-completed", label: "清理所有已完成" },
      { key: "guide", label: "Tips" },
    ]);
    expect(result.map((item) => (item.type === "divider" ? "---" : item.key))).toEqual([
      "create-list",
      "---",
      "toggle-all-collapsed",
      "max-columns",
      "---",
      "clear-all-completed",
      "---",
      "guide",
    ]);
  });
});

describe("ContextMenu teleport target", () => {
  it("leaves NDropdown's `to` prop undefined by default so menus teleport to body instead of staying clipped inside a zone", () => {
    let receivedTo: unknown = "unset";
    const dropdownProbe = defineComponent({
      name: "NDropdown",
      props: { to: { type: [String, Object, Boolean], default: undefined } },
      setup(props, { slots }) {
        receivedTo = props.to;
        return () => h("div", slots.default?.());
      },
    });

    const wrapper = mount(ContextMenu, {
      props: { x: 100, y: 80, options: [{ key: "create", label: "新建" }] },
      global: { stubs: { Dropdown: dropdownProbe, NDropdown: dropdownProbe } },
    });
    expect(receivedTo).toBeUndefined();
    wrapper.unmount();

    const customTarget = document.createElement("div");
    const wrapperWithTo = mount(ContextMenu, {
      props: { x: 100, y: 80, options: [{ key: "create", label: "新建" }], to: customTarget },
      global: { stubs: { Dropdown: dropdownProbe, NDropdown: dropdownProbe } },
    });
    expect(receivedTo).toBe(customTarget);
    wrapperWithTo.unmount();
  });
});
