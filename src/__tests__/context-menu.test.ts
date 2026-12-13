import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick } from "vue";
import ContextMenu from "../components/ContextMenu.vue";
import {
  clampMenuPositionToViewport,
  createExclusiveContextMenu,
  headingMenuPosition,
  organizeContextMenu,
} from "../utils/contextMenu";

function eventAt(timeStamp: number): Event {
  return { timeStamp } as Event;
}

describe("exclusive context menus", () => {
  it("places a heading menu below its trigger for a click but follows the pointer for a right-click", () => {
    const button = document.createElement("button");
    button.getBoundingClientRect = () => new DOMRect(240, 50, 30, 30);
    const position = vi.fn();
    for (const type of ["click", "contextmenu"]) {
      button.addEventListener(type, event => position(headingMenuPosition(event as MouseEvent)));
      button.dispatchEvent(new MouseEvent(type, { clientX: 255, clientY: 63 }));
    }
    expect(position.mock.calls).toEqual([[{ x: 240, y: 80 }], [{ x: 255, y: 63 }]]);
  });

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
  it("dismisses the desktop menu before Escape reaches the fullscreen group, except during IME composition", () => {
    const wrapper = mount(ContextMenu, {
      props: { x: 50, y: 42, options: [{ key: "add", label: "Add" }] },
      global: { stubs: { NDropdown: true, Dropdown: true } },
    });
    const escape = (isComposing = false) => {
      const event = new KeyboardEvent("keydown", { key: "Escape", isComposing, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    try {
      expect(escape(true)).toBe(false);
      expect(wrapper.emitted("clickoutside")).toBeUndefined();
      expect(escape()).toBe(true);
      expect(wrapper.emitted("clickoutside")).toHaveLength(1);
    } finally { wrapper.unmount(); }
    expect(escape()).toBe(false);
  });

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

  it("clamps menu positions within a small PiP viewport and closes on clicks outside inside the PiP document", async () => {
    expect(clampMenuPositionToViewport(360, 440, 160, 200, 380, 460, 8)).toEqual({ x: 212, y: 252 });
    expect(clampMenuPositionToViewport(-10, -20, 160, 200, 380, 460, 8)).toEqual({ x: 8, y: 8 });
    expect(clampMenuPositionToViewport(100, 100, 500, 600, 380, 460, 8)).toEqual({ x: 8, y: 8 });

    const pipDoc = document.implementation.createHTMLDocument("pip");
    const winListeners = new Map<string, Set<EventListener>>();
    const pipWin = {
      innerWidth: 380,
      innerHeight: 460,
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      },
      cancelAnimationFrame: vi.fn(),
      addEventListener(type: string, listener: EventListener) {
        let bucket = winListeners.get(type);
        if (!bucket) {
          bucket = new Set();
          winListeners.set(type, bucket);
        }
        bucket.add(listener);
      },
      removeEventListener(type: string, listener: EventListener) {
        winListeners.get(type)?.delete(listener);
      },
      dispatchEvent(event: Event) {
        for (const listener of Array.from(winListeners.get(event.type) ?? [])) listener(event);
        return true;
      },
    };
    Object.defineProperty(pipDoc, "defaultView", { value: pipWin, configurable: true });

    const menuEl = pipDoc.createElement("div");
    menuEl.className = "n-dropdown-menu";
    menuEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 160, bottom: 200, width: 160, height: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    pipDoc.body.appendChild(menuEl);

    const blankEl = pipDoc.createElement("div");
    pipDoc.body.appendChild(blankEl);

    let lastCoords = { x: -1, y: -1 };
    const dropdownProbe = defineComponent({
      name: "NDropdown",
      props: { x: Number, y: Number, to: { type: [String, Object], default: undefined } },
      setup(props, { slots }) {
        return () => {
          lastCoords = { x: props.x ?? -1, y: props.y ?? -1 };
          return h("div", slots.default?.());
        };
      },
    });

    const wrapper = mount(ContextMenu, {
      props: { x: 360, y: 440, options: [{ key: "copy", label: "复制" }], to: pipDoc.body },
      global: { stubs: { Dropdown: dropdownProbe, NDropdown: dropdownProbe } },
    });
    await nextTick();
    await nextTick();

    // Clamped inside the 380x460 PiP window with 8px margin.
    expect(lastCoords).toEqual({ x: 212, y: 252 });

    // Clicking inside the menu itself does NOT trigger clickoutside.
    menuEl.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(wrapper.emitted("clickoutside")).toBeUndefined();

    // Clicking blank area in the PiP document closes the menu.
    blankEl.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(wrapper.emitted("clickoutside")).toHaveLength(1);

    // Pressing Escape or blurring the PiP window also closes the menu.
    pipDoc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(wrapper.emitted("clickoutside")).toHaveLength(2);
    pipWin.dispatchEvent(new Event("blur"));
    expect(wrapper.emitted("clickoutside")).toHaveLength(3);

    wrapper.unmount();
  });
});
