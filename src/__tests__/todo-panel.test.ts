import { defineComponent, nextTick, ref } from "vue";
import type { VNode } from "vue";
import { config, flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { NModal } from "naive-ui";
import { Plus as AddOutline } from "lucide-vue-next";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import TodoPanel from "../components/TodoPanel.vue";
import { createSortGap } from "../utils/sortGap";
import TodoListCreateDialog from "../components/TodoListCreateDialog.vue";
import { DEFAULT_TITLES } from "../state/defaults";
import { completeTodo, dropTodo, moveTodo, nestTodo } from "../state/todos";
import type { PolishKind, PolishStyle, PolishResult } from "../sync/polishClient";
import type { TodoMap, TodoPeriod } from "../types";
import { ruleBodies } from "./helpers/css-rules";
import { menuDropdownStub } from "./helpers/menu-dropdown-stub";

const dropdownStub = {
  props: ["options"],
  emits: ["select"],
  template: `
    <div>
      <slot />
      <button
        v-for="option in options.filter((item) => item.type !== 'divider')"
        :key="option.key"
        class="dropdown-option"
        :data-key="option.key"
        :disabled="option.disabled"
        type="button"
        @click="!option.disabled && $emit('select', option.key)"
      >
        {{ option.label }}
      </button>
    </div>
  `,
};

const datePickerStub = defineComponent({
  name: "NDatePicker",
  props: {
    panel: Boolean,
    value: Number,
    type: String,
    format: String,
    valueFormat: String,
    defaultTime: String,
    timePickerProps: Object,
    actions: Array,
    clearable: Boolean,
  },
  emits: ["update:value", "update:show", "confirm"],
  template: `
    <button
      class="date-picker-stub"
      type="button"
      :data-value="String(value ?? '')"
      :data-type="type"
      @click="$emit('update:show', true)"
    >
      日期时间选择
      <slot name="clear" :onClear="() => $emit('update:value', null)" text="清除" />
      <slot name="now" :onNow="() => $emit('update:value', Date.now())" text="今天" />
      <slot name="confirm" :onConfirm="() => $emit('confirm', value)" :disabled="false" text="确认" />
    </button>
  `,
});

config.global.stubs = {
  ...config.global.stubs,
  DatePicker: datePickerStub,
  NDatePicker: datePickerStub,
};

const tooltipStub = {
  template: '<span><slot name="trigger" /><slot /></span>',
};

function stubTodoDialog() {
  // jsdom has a dialog element but does not implement the modal methods.
  const prototype = HTMLDialogElement.prototype;
  const descriptors = Object.getOwnPropertyDescriptors(prototype);
  prototype.showModal = function () { this.open = true; };
  prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
  onTestFinished(() => {
    for (const name of ["showModal", "close"] as const) {
      if (descriptors[name]) Object.defineProperty(prototype, name, descriptors[name]);
      else Reflect.deleteProperty(prototype, name);
    }
  });
}

function values(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll("input.todo-input").map((input) => (input.element as HTMLInputElement).value);
}

function todayFocusValues(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll("input.today-focus-input").map((input) => (input.element as HTMLInputElement).value);
}

function getTeleportedDatePickerText(): string {
  return document.body.querySelector(".notify-floating-date-picker")?.textContent ?? "";
}

function getLatestNotifyPickerElement(): HTMLElement | null {
  return Array.from(document.body.querySelectorAll<HTMLElement>(".notify-floating-date-picker")).at(-1) ?? null;
}

function getLatestListCreateDialogElement(): HTMLElement | null {
  return Array.from(document.body.querySelectorAll<HTMLElement>(".todo-list-create-dialog")).at(-1) ?? null;
}

function clickTeleportedNotifyAction(label: string): void {
  const action = Array.from(getLatestNotifyPickerElement()?.querySelectorAll<HTMLElement>(".notify-panel-action") ?? []).reverse().find((button) =>
    button.textContent?.includes(label),
  );
  action?.click();
}

function clickTeleportedNotifyTime(hour: number, minute: number): void {
  const picker = getLatestNotifyPickerElement();
  (picker?.querySelectorAll(".notify-time-column.is-hour .notify-time-option")[hour] as HTMLButtonElement | undefined)?.click();
  (picker?.querySelectorAll(".notify-time-column.is-minute .notify-time-option")[minute] as HTMLButtonElement | undefined)?.click();
}

const defaultTodoLists = [
  { id: "morning", title: "☀️ 早上", collapsed: false, compact: false },
  { id: "noon", title: "🌤️ 中午", collapsed: false, compact: false },
  { id: "evening", title: "🌙 晚上", collapsed: false, compact: false },
];

describe("TodoPanel", () => {
  it("only enables reminder group drag when more than one group exists", async () => {
    const wrapper = mount(TodoPanel, { props: { todoLists: defaultTodoLists.slice(0, 1), todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES } });
    expect(wrapper.get(".todo-heading").attributes("draggable")).toBe("false");
    await wrapper.setProps({ todoLists: defaultTodoLists });
    expect(wrapper.findAll(".todo-heading").every((head) => head.attributes("draggable") === "true")).toBe(true);
    wrapper.unmount();
  });

  it("offers list creation in the header menu without a redundant header add button", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    expect(wrapper.find('[data-testid="todo-area-add"]').exists()).toBe(false);
    const trigger = wrapper.get('[data-testid="todo-area-menu"]');
    expect(trigger.attributes("aria-label")).toBe("提醒事项菜单");
    await trigger.trigger("click");
    const toolbarKeys = wrapper.findAll(".dropdown-option").map(option => option.attributes("data-key"));
    expect(wrapper.findAll(".dropdown-option").map(option => option.text()))
      .toEqual(["新建分组", "全部收起", "最多展示列数", "清理所有已完成", "Tips"]);
    await wrapper.get('[data-key="toggle-all-collapsed"]').trigger("click");
    expect(wrapper.emitted("toggleAllListsCollapsed")?.[0]).toEqual([true]);
    await wrapper.setProps({
      todoLists: defaultTodoLists.map((list) => ({ ...list, collapsed: true })),
    });
    await trigger.trigger("click");
    expect(wrapper.get('[data-key="toggle-all-collapsed"]').text()).toBe("全部展开");
    await wrapper.get('[data-key="toggle-all-collapsed"]').trigger("click");
    expect(wrapper.emitted("toggleAllListsCollapsed")?.[1]).toEqual([false]);
    await wrapper.get(".todo-panel").trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map(option => option.attributes("data-key"))).toEqual(toolbarKeys);
    await wrapper.get('[data-key="clear-all-completed"]').trigger("click");
    expect(wrapper.emitted("clearAllCompleted")?.[0]).toEqual([wrapper.get(".todo-panel").element]);
    expect(wrapper.emitted("clearCompleted")).toBeUndefined();
    await trigger.trigger("click");
    expect(wrapper.emitted("createList")).toBeUndefined();
    await wrapper.get('[data-key="create-list"]').trigger("click");
    await flushPromises();
    expect(getLatestListCreateDialogElement()?.getAttribute("aria-label")).toBe("新建分组");
    wrapper.unmount();
  });

  it.each(['[data-testid="todo-area-menu"]', '.todo-section-menu-button'])("toggles the menu with repeated clicks on %s", async selector => {
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const trigger = wrapper.findAll(selector)[0]!;
    await trigger.trigger("click");
    expect(wrapper.find(".dropdown-option").exists()).toBe(true);
    await trigger.trigger("click");
    expect(wrapper.find(".dropdown-option").exists()).toBe(false);
    await trigger.trigger("click");
    expect(wrapper.find(".dropdown-option").exists()).toBe(true);
    wrapper.unmount();
  });

  it("labels the reminder actions and only expands the menu button for the active list", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists.slice(0, 2),
        todos: { morning: [{ id: "a", text: "事项", done: false }], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const menus = wrapper.findAll(".todo-section-menu-button");
    const expanded = () => menus.map(button => button.attributes("aria-expanded"));
    const add = wrapper.get(".todo-heading-add-button");
    expect(add.attributes("title")).toBe("添加提醒");
    await wrapper.setProps({ language: "en" });
    expect(add.attributes("title")).toBe("Add reminder");
    expect(add.attributes("aria-label")).toBe(add.attributes("title"));
    expect(menus[0].attributes("aria-haspopup")).toBe("menu");
    expect(expanded()).toEqual(["false", "false"]);
    await menus[0].trigger("click");
    expect(expanded()).toEqual(["true", "false"]);
    await menus[0].trigger("click");
    expect(expanded()).toEqual(["false", "false"]);
    await wrapper.get('[data-list-id="noon"] .todo-heading').trigger("contextmenu");
    expect(expanded()).toEqual(["false", "true"]);
    await wrapper.get(".todo-item").trigger("contextmenu");
    expect(expanded()).toEqual(["false", "false"]);
    await wrapper.get('[data-testid="todo-area-menu"]').trigger("click");
    expect(expanded()).toEqual(["false", "false"]);
    wrapper.unmount();
  });

  it("measures native and overlay scrollbar gutters independently", async () => {
    const wrapper = mount(TodoPanel, { props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES } });
    try {
      const column = wrapper.get(".todo-column").element as HTMLElement;
      Object.defineProperty(column, "offsetWidth", { configurable: true, value: 300 });
      Object.defineProperty(column, "clientWidth", { configurable: true, value: 288 });
      await wrapper.setProps({ language: "en" });
      expect(column.style.getPropertyValue("--todo-scrollbar-width")).toBe("12px");
      Object.defineProperty(column, "clientWidth", { configurable: true, value: 300 });
      await wrapper.setProps({ language: "zh" });
      expect(column.style.getPropertyValue("--todo-scrollbar-width")).toBe("0px");
    } finally { wrapper.unmount(); }
  });

  it("defaults to one column and respects the configured responsive limit", async () => {
    let resize: ResizeObserverCallback | undefined;
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) { resize = callback; }
      observe() {} unobserve() {} disconnect() {}
    } as unknown as typeof ResizeObserver;
    const wrapper = mount(TodoPanel, { props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES } });
    try {
      resize!([{ contentRect: { width: 1800 } } as ResizeObserverEntry], {} as ResizeObserver);
      await nextTick();
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(1);
      await wrapper.setProps({ maxColumns: 2 });
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(2);
      resize!([{ contentRect: { width: 500 } } as ResizeObserverEntry], {} as ResizeObserver);
      await nextTick();
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(1);
    } finally { wrapper.unmount(); globalThis.ResizeObserver = original; }
  });

  it("offers column limits in the context menu in both languages", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    await wrapper.get('.todo-panel').trigger("contextmenu");
    expect(wrapper.get('[data-key="max-columns"]').text()).toBe("最多展示列数");
    expect(wrapper.findAll('[data-key^="max-columns:"]')).toHaveLength(6);
    await wrapper.get('[data-key="max-columns:2"]').trigger("click");
    expect(wrapper.emitted("maxColumnsChange")).toEqual([[2]]);
    await wrapper.setProps({ language: "en", maxColumns: 2 });
    await wrapper.get('.todo-panel').trigger("contextmenu");
    expect(wrapper.get('[data-key="max-columns"]').text()).toBe("Maximum columns");
    await wrapper.get('[data-key="max-columns:2"]').trigger("click");
    expect(wrapper.emitted("maxColumnsChange")).toEqual([[2]]);
    wrapper.unmount();
  });

  it("preserves reminder nodes within and across column breakpoints", async () => {
    let notifyResize: ResizeObserverCallback | undefined;
    const originalObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) { notifyResize = callback; }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const wrapper = mount(TodoPanel, {
      props: { maxColumns: 6, todoLists: defaultTodoLists.map((list) => ({ ...list, column: 2 })), todos: { morning: Array.from({ length: 200 }, (_, index) => ({ id: `reminder-${index}`, text: `Reminder ${index}`, done: false })), noon: [], evening: [] }, titles: DEFAULT_TITLES },
    });
    try {
      const measure = (width: number) => notifyResize!([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
      expect(wrapper.get(".todo-content-scroll").classes()).not.toContain("is-multi-column");
      await nextTick();
      const originalRow = wrapper.get(".todo-item").element;
      const originalInput = wrapper.get(".todo-input").element;
      const originalRows = wrapper.findAll(".todo-item").map((item) => item.element);
      measure(700);
      await nextTick();
      expect(wrapper.get(".todo-item").element).toBe(originalRow);
      expect(wrapper.get(".todo-input").element).toBe(originalInput);
      expect(wrapper.get(".todo-content-scroll").classes()).toContain("is-multi-column");
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(2);
      const row = wrapper.get(".todo-item").element;
      const mutations: MutationRecord[] = [];
      const observer = new MutationObserver((records) => mutations.push(...records));
      observer.observe(wrapper.element, { subtree: true, childList: true, attributes: true });
      measure(750);
      await nextTick();
      expect(wrapper.get(".todo-item").element).toBe(row);
      expect(mutations).toHaveLength(0);
      measure(1100);
      await nextTick();
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(3);
      expect(wrapper.findAll(".todo-item").map((item) => item.element)).toEqual(originalRows);
      expect(wrapper.get(".todo-item").element).toBe(originalRow);
      expect(wrapper.get(".todo-input").element).toBe(originalInput);
      observer.disconnect();
      measure(500);
      await nextTick();
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(1);
      expect(wrapper.get(".todo-item").element).toBe(originalRow);
      expect(wrapper.get(".todo-content-scroll").classes()).not.toContain("is-multi-column");
      await wrapper.setProps({ todoLists: [...defaultTodoLists].reverse().map((list) => ({ ...list, column: 2 })) });
      await nextTick();
      expect(wrapper.findAll(".todo-section").map((section) => section.attributes("data-list-id"))).toEqual(["evening", "noon", "morning"]);
      expect(wrapper.get(".todo-item").element).toBe(originalRow);
    } finally {
      wrapper.unmount();
      globalThis.ResizeObserver = originalObserver;
    }
  });

  it("does not measure other lists when one reminder starts or stops dragging", async () => {
    const todoLists = ["first", "second"].map(id => ({ id, title: id, collapsed: false, compact: true }));
    const todos = Object.fromEntries(todoLists.map(list => [list.id, Array.from({ length: 100 }, (_, i) => ({ id: `${list.id}-${i}`, text: `Task ${i}`, done: false }))]));
    const wrapper = mount(TodoPanel, { props: { todoLists, todos, titles: DEFAULT_TITLES }, global: { stubs: { TransitionGroup: false } } });
    let otherReads = 0;
    const original = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("todo-item") && this.closest('[data-list-id="second"]')) otherReads++;
      return original.call(this);
    });
    try {
      const handle = wrapper.get('.todo-section[data-list-id="first"] .todo-drag-handle');
      await handle.trigger("dragstart");
      expect(wrapper.get('.todo-section[data-list-id="first"] .todo-item').classes()).toContain("is-menu-selected");
      await handle.trigger("dragend");
      expect(wrapper.get('.todo-section[data-list-id="first"] .todo-item').classes()).not.toContain("is-menu-selected");
      expect(otherReads).toBe(0);
    } finally {
      spy.mockRestore();
      wrapper.unmount();
    }
  });

  it("skips row position measurements when 32 lists of 30 reminders are redistributed", async () => {
    let notifyResize: ResizeObserverCallback | undefined;
    const originalObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) { notifyResize = callback; }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const lists = Array.from({ length: 32 }, (_, index) => ({ id: `list-${index}`, title: `List ${index}`, column: 0, collapsed: false, compact: true }));
    const todos = Object.fromEntries(lists.map((list) => [list.id, Array.from({ length: 30 }, (_, index) => ({ id: `${list.id}-${index}`, text: `Reminder ${index}`, done: false }))]));
    const wrapper = mount(TodoPanel, { props: { maxColumns: 6, todoLists: lists, todos, titles: DEFAULT_TITLES }, global: { stubs: { TransitionGroup: false } } });
    let rowReads = 0;
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("todo-item")) rowReads++;
      return originalRect.call(this);
    });
    try {
      await nextTick();
      const inputs = wrapper.findAll(".todo-input").map((input) => input.element);
      rowReads = 0;
      notifyResize!([{ contentRect: { width: 700 } } as ResizeObserverEntry], {} as ResizeObserver);
      await nextTick();
      await wrapper.setProps({ todoLists: lists.map((list, index) => ({ ...list, column: index < 16 ? 0 : 1 })) });
      await nextTick();
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(2);
      expect(wrapper.findAll(".todo-input").map((input) => input.element)).toEqual(inputs);
      expect(rowReads).toBe(0);
      const columns = wrapper.findAll(".todo-column").map((column) => column.element);
      rowReads = 0;
      notifyResize!([{ contentRect: { width: 500 } } as ResizeObserverEntry], {} as ResizeObserver);
      await nextTick();
      expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(1);
      expect(wrapper.findAll(".todo-column").map((column) => column.element)).toEqual(columns);
      expect(wrapper.findAll(".todo-input").map((input) => input.element)).toEqual(inputs);
      expect(wrapper.get(".todo-column").findAll(".todo-section")).toHaveLength(32);
      expect(rowReads).toBe(0);
      notifyResize!([{ contentRect: { width: 700 } } as ResizeObserverEntry], {} as ResizeObserver);
      await nextTick();
      expect(wrapper.findAll(".todo-column").map((column) => column.element)).toEqual(columns);
      expect(rowReads).toBe(0);
      // Restoring per-count manual layouts also changes list order. Source
      // render slots must remain stable so this never patches/measures 960 rows.
      for (const [width, count] of [[1100, 3], [1500, 4], [700, 2], [1100, 3]]) {
        rowReads = 0;
        notifyResize!([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
        await nextTick();
        await wrapper.setProps({ todoLists: (count % 2 === 0 ? [...lists].reverse() : lists).map((list, index) => ({ ...list, column: Math.floor(index * count / lists.length) })) });
        await nextTick();
        expect(wrapper.findAll(".todo-column:not(.is-inactive)")).toHaveLength(count);
        expect(new Set(wrapper.findAll(".todo-input").map((input) => input.element))).toEqual(new Set(inputs));
        expect(wrapper.get(".todo-column").findAll(".todo-section")[0].attributes("data-list-id")).toBe(count % 2 === 0 ? "list-31" : "list-0");
        expect(rowReads).toBe(0);
      }
      // Memo invalidation must also catch edits made in place after a layout change.
      todos["list-0"][0].text = "Updated reminder";
      await wrapper.setProps({ todos: { ...todos } });
      expect((wrapper.get('.todo-section[data-list-id="list-0"] .todo-input').element as HTMLInputElement).value).toBe("Updated reminder");
      rowReads = 0;
      todos["list-0"] = [...todos["list-0"]].reverse();
      await wrapper.setProps({ todos: { ...todos } });
      expect(wrapper.get('.todo-section[data-list-id="list-0"] .todo-item').attributes("data-todo-id")).toBe("list-0-29");
      // Actual row reorders retain the real TransitionGroup animation path.
      expect(rowReads).toBeGreaterThan(0);
    } finally {
      rectSpy.mockRestore();
      wrapper.unmount();
      globalThis.ResizeObserver = originalObserver;
    }
  });

  it("suppresses update emits during IME composition and emits the committed text", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "todo-1", text: "", done: false }],
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const input = wrapper.get('[data-testid="todo-input-morning"]');

    await input.trigger("compositionstart");
    (input.element as HTMLInputElement).value = "中";
    await input.trigger("input");
    await input.trigger("compositionupdate");
    (input.element as HTMLInputElement).value = "中文";
    await input.trigger("input");

    expect(wrapper.emitted("update")).toBeUndefined();

    // Safari order: the DOM already holds the committed text when
    // compositionend fires, and the final `input` arrives after it.
    (input.element as HTMLInputElement).value = "中文输入";
    await input.trigger("compositionend");
    await input.trigger("input");

    // One emit from compositionend, one duplicate from the trailing input —
    // both carry the committed text (same tradeoff as Vue's own v-model).
    expect(wrapper.emitted("update")).toEqual([
      ["morning", "todo-1", "中文输入"],
      ["morning", "todo-1", "中文输入"],
    ]);

    wrapper.unmount();
  });

  it("emits the committed text on compositionend when the final input fires before compositionend", async () => {
    // Chromium delivers the session's final `input` (already holding the
    // committed text) BEFORE `compositionend`, unlike the Safari order above.
    // Regression: the committed value used to be dropped entirely, so the todo
    // still read as empty and the blur cleanup deleted the user's text.
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "todo-1", text: "", done: false }],
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const input = wrapper.get('[data-testid="todo-input-morning"]');

    await input.trigger("compositionstart");
    (input.element as HTMLInputElement).value = "中";
    await input.trigger("input");
    await input.trigger("compositionupdate");
    (input.element as HTMLInputElement).value = "中文输入";
    await input.trigger("input");

    expect(wrapper.emitted("update")).toBeUndefined();

    await input.trigger("compositionend");

    expect(wrapper.emitted("update")).toEqual([["morning", "todo-1", "中文输入"]]);

    wrapper.unmount();
  });

  it("emits a declutter prompt when a reminder group with at least seven items is focused", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: Array.from({ length: 7 }, (_, index) => ({ id: `todo-${index}`, text: `事项 ${index + 1}`, done: false })),
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('[data-testid="todo-input-morning"]').trigger("focus");

    expect(wrapper.emitted("declutter")?.[0]).toEqual([expect.any(HTMLElement)]);
  });

  it("flashes the collapsed list title when a reminder fires while the list is collapsed", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [{ id: "morning", title: "☀️ 早上", collapsed: true, compact: false }],
        todos: {
          morning: [{ id: "todo-1", text: "提醒事项", done: false }],
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
        notificationFlashKeys: ["morning:todo-1"],
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    await flushPromises();

    const heading = wrapper.get('.todo-section[data-list-id="morning"] .todo-heading');
    expect(heading.classes()).toContain("is-notify-flashing");
    expect(heading.get("h3").classes()).not.toContain("is-notify-flashing");
    wrapper.unmount();
  });

  it("does not flash the title when the list is expanded (the row flashes instead)", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [{ id: "morning", title: "☀️ 早上", collapsed: false, compact: false }],
        todos: {
          morning: [{ id: "todo-1", text: "提醒事项", done: false }],
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
        notificationFlashKeys: ["morning:todo-1"],
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    await flushPromises();

    const heading = wrapper.get('.todo-section[data-list-id="morning"] .todo-heading');
    expect(heading.classes()).not.toContain("is-notify-flashing");
    expect(heading.get("h3").classes()).not.toContain("is-notify-flashing");
    wrapper.unmount();
  });

  it("does not emit a declutter prompt while a reminder group has fewer than seven items", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: Array.from({ length: 6 }, (_, index) => ({ id: `todo-${index}`, text: `事项 ${index + 1}`, done: false })),
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('[data-testid="todo-input-morning"]').trigger("focus");

    expect(wrapper.emitted("declutter")).toBeUndefined();
  });

  it("counts only visible reminder items before emitting a declutter prompt", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [
            ...Array.from({ length: 6 }, (_, index) => ({ id: `todo-${index}`, text: `事项 ${index + 1}`, done: false })),
            { id: "done", text: "已完成事项", done: true },
          ],
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('[data-testid="todo-input-morning"]').trigger("focus");

    expect(wrapper.findAll('[data-testid="todo-input-morning"]')).toHaveLength(6);
    expect(wrapper.emitted("declutter")).toBeUndefined();
  });

  it("renders reminder sections from configurable todo lists", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [{ id: "custom", title: "自定义", collapsed: false, compact: false }],
        todos: { custom: [{ id: "a", text: "A", done: false }] },
        showCompleted: { custom: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.find('.todo-section[data-list-id="custom"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="todo-list-custom"]').exists()).toBe(true);
    expect(values(wrapper)).toEqual(["A"]);
  });

  it("opens the shared list menu and dialog before creating a reminder group", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: true, noon: true, evening: true },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.find(".todo-add-list-button").exists()).toBe(false);

    await wrapper.get('.todo-section[data-list-id="morning"]').trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "隐藏已完成", "清理已完成", "删除分组"]);

    await wrapper.get(".todo-panel").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "新建分组")?.trigger("click");
    await flushPromises();

    const dialog = getLatestListCreateDialogElement();
    expect(document.body.contains(dialog)).toBe(true);
    expect(dialog?.closest(".workbench-zone, .todo-panel")).toBeNull();
    (dialog?.querySelector(".todo-list-create-input") as HTMLInputElement | null)!.value = "工作提醒";
    dialog?.querySelector<HTMLInputElement>(".todo-list-create-input")?.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    dialog?.querySelector<HTMLButtonElement>(".todo-list-create-confirm")?.click();
    await nextTick();

    expect(wrapper.emitted("createList")?.[0]).toEqual([expect.any(HTMLElement), "工作提醒"]);
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    wrapper.unmount();
  });

  it("opens the create-list dialog from the section menu button without creating immediately", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: true, noon: true, evening: true },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-section-menu-button').trigger("click");
    await wrapper.get(".todo-panel").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "新建分组")?.trigger("click");
    await flushPromises();
    await nextTick();

    const dialog = getLatestListCreateDialogElement();
    const input = dialog?.querySelector<HTMLInputElement>(".todo-list-create-input");
    expect(input?.getAttribute("autocomplete")).toBe("off");
    expect(input?.getAttribute("name")).toBe("mini-desk-todo-list-title");
    expect(dialog?.getAttribute("aria-label")).toBe("新建分组");
    expect(document.body.contains(dialog)).toBe(true);
    expect(dialog?.closest(".workbench-zone, .todo-panel")).toBeNull();
    expect(wrapper.emitted("createList")).toBeUndefined();
    const modal = wrapper.findComponent(NModal);
    expect(modal.props("preset")).toBe("card");
    expect(modal.props("maskClosable")).toBe(false);
    dialog?.querySelector<HTMLButtonElement>(".todo-list-create-confirm")?.click();
    await nextTick();
    expect(wrapper.emitted("createList")).toBeUndefined();
    expect(getLatestListCreateDialogElement()).not.toBeNull();

    input!.value = "会议";
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    dialog?.querySelector<HTMLButtonElement>(".todo-list-create-confirm")?.click();
    await nextTick();

    expect(wrapper.emitted("createList")?.[0]).toEqual([expect.any(HTMLElement), "会议"]);
    wrapper.unmount();
  });

  it("does not rerender reminder rows while entering a new list title", async () => {
    const updates = vi.fn();
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [{ id: "a", text: "原有提醒", done: false }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: {
        mixins: [{ updated() { if ((this.$options as { __name?: string }).__name === "TodoPanel") updates(); } }],
        stubs: { Modal: { props: ["show"], template: '<section><slot /></section>' }, NModal: { props: ["show"], template: '<section><slot /></section>' }, NDropdown: dropdownStub },
      },
    });
    await flushPromises();
    await wrapper.findComponent(TodoListCreateDialog).vm.open();
    await flushPromises();
    updates.mockClear();
    await wrapper.get(".todo-list-create-input").setValue("新建工作提醒");
    await flushPromises();
    expect(updates).not.toHaveBeenCalled();
    expect((wrapper.get(".todo-input").element as HTMLInputElement).value).toBe("原有提醒");
    wrapper.unmount();
  });

  it("does not measure existing list positions when appending a reminder group", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    await flushPromises();
    const measurements = wrapper.findAll(".todo-section").map((section) => vi.spyOn(section.element, "getBoundingClientRect"));
    await wrapper.setProps({
      todoLists: [...defaultTodoLists, { id: "new-list", title: "新建分组", column: 0, collapsed: false, compact: false }],
      todos: { morning: [], noon: [], evening: [], "new-list": [] },
    });
    await flushPromises();
    expect(wrapper.find('[data-list-id="new-list"]').exists()).toBe(true);
    for (const measurement of measurements) expect(measurement).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("keeps the create-list form intact until its closing animation finishes", async () => {
    const persistentModal = {
      props: ["show"],
      emits: ["afterLeave"],
      template: '<section class="todo-list-create-dialog"><slot /></section>',
    };
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: true, noon: true, evening: true },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
          Modal: persistentModal,
          NModal: persistentModal,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-section-menu-button').trigger("click");
    await wrapper.get(".todo-panel").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "新建分组")?.trigger("click");
    await wrapper.get(".todo-list-create-input").setValue("会议");
    const modal = wrapper.findComponent(NModal);
    expect(modal.props("show")).toBe(true);
    await wrapper.get(".todo-list-create-cancel").trigger("click");

    expect(wrapper.findComponent(NModal).exists()).toBe(true);
    expect(modal.props("show")).toBe(false);
    expect((wrapper.get(".todo-list-create-input").element as HTMLInputElement).value).toBe("会议");
    expect(wrapper.find(".todo-list-create-confirm").exists()).toBe(true);

    modal.vm.$emit("afterLeave");
    await nextTick();
    expect((wrapper.get(".todo-list-create-input").element as HTMLInputElement).value).toBe("");
    expect(wrapper.emitted("createList")).toBeUndefined();
    wrapper.unmount();
  });

  it("toggles collapse only from the collapse icon and does not inline-rename when double-clicking a list heading", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .editable-title').trigger("click");
    await wrapper.get('.todo-section[data-list-id="morning"] .editable-title').trigger("dblclick");

    expect(wrapper.find('.todo-section[data-list-id="morning"] .title-edit-input').exists()).toBe(false);
    expect(wrapper.emitted("toggleListCollapsed")).toBeUndefined();
    expect(wrapper.emitted("updateListTitle")).toBeUndefined();

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-collapse-button').trigger("click");
    expect(wrapper.emitted("toggleListCollapsed")?.[0]).toEqual(["morning", true]);
  });

  it("opens the shared list menu from a reminder group title and edits the title", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: true, noon: true, evening: true },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "隐藏已完成", "清理已完成", "删除分组"]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "重命名")?.trigger("click");
    await nextTick();

    const dialog = getLatestListCreateDialogElement();
    expect(dialog?.getAttribute("aria-label")).toBe("重命名");
    expect(dialog?.querySelector(".quick-list-colors")).toBeNull();
    expect(dialog?.querySelector("input")?.value).toBe(defaultTodoLists[0].title);
    const input = dialog!.querySelector("input")!;
    input.value = "新的名称";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    dialog!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await nextTick();
    expect(wrapper.emitted("updateListTitle")?.at(-1)).toEqual(["morning", "新的名称", null]);
    wrapper.unmount();
  });

  it("auto-edits the configured list matching editListId", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [{ id: "custom", title: "未命名列表", collapsed: false, compact: false }],
        editListId: "custom",
        todos: { custom: [] },
        showCompleted: { custom: false },
        titles: DEFAULT_TITLES,
      },
      attachTo: document.body,
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await nextTick();

    const input = wrapper.get('.todo-section[data-list-id="custom"] .title-edit-input');
    expect((input.element as HTMLInputElement).value).toBe("未命名列表");
    expect(document.activeElement).toBe(input.element);

    wrapper.unmount();
  });

  it("uses legacy titles and titleUpdate events when todoLists are omitted", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: {
          ...DEFAULT_TITLES,
          "todo-morning-title": "🌅 自定义早上",
        },
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.get('.todo-section[data-list-id="morning"] .editable-title').text()).toBe("🌅 自定义早上");

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "重命名")?.trigger("click");
    await nextTick();
    const dialog = getLatestListCreateDialogElement();
    const input = dialog!.querySelector("input")!;
    input.value = "上午计划";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    dialog!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await nextTick();

    expect(wrapper.emitted("titleUpdate")?.[0]).toEqual(["todo-morning-title", "上午计划"]);
    expect(wrapper.emitted("updateListTitle")).toBeUndefined();
    wrapper.unmount();
  });

  it("waits for initial column placement before enabling saved-list animations", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists.map((list, index) => ({ ...list, collapsed: index === 0 })),
        todos: { morning: [{ id: "a", text: "上方提醒", done: false }], noon: [{ id: "b", text: "下方提醒", done: false }], evening: [] },
        titles: DEFAULT_TITLES,
      },
    });
    await nextTick();
    expect(wrapper.findAll(".todo-section.is-initial-layout")).toHaveLength(3);
    const runFrame = () => frames.splice(0).forEach((callback) => callback(0));
    runFrame();
    await nextTick();
    expect(wrapper.findAll(".todo-section.is-initial-layout")).toHaveLength(3);
    runFrame();
    await nextTick();
    expect(wrapper.findAll(".todo-section.is-initial-layout")).toHaveLength(0);
    expect(wrapper.get('[data-list-id="morning"]').classes()).toContain("is-collapsed");
    wrapper.unmount();
    vi.restoreAllMocks();
  });

  it("toggles list collapse from a leading header icon and keeps compact out of the menu", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [{ id: "a", text: "A", done: false }], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const heading = wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').element;
    expect(heading.querySelector(".todo-collapse-button")?.nextElementSibling?.tagName).toBe("H3");
    await wrapper.get('.todo-section[data-list-id="morning"] .todo-collapse-button').trigger("click");
    await wrapper.get('.todo-section[data-list-id="morning"] .todo-section-menu-button').trigger("click");
    const optionTexts = wrapper.findAll(".dropdown-option").map((option) => option.text());
    expect(optionTexts).not.toContain("折叠");
    expect(optionTexts).not.toContain("展开");
    expect(optionTexts).not.toContain("收缩");
    expect(optionTexts).not.toContain("恢复");

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "删除分组")?.trigger("click");

    expect(wrapper.emitted("toggleListCollapsed")?.[0]).toEqual(["morning", true]);
    expect(wrapper.emitted("toggleListCompact")).toBeUndefined();
    expect(wrapper.emitted("deleteList")?.[0]).toEqual(["morning", expect.any(HTMLElement)]);
  });

  it("keeps the centered collapse icon small and fully opaque", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    const iconRule = styles.match(/\.todo-collapse-button \.n-icon,[\s\S]*?\.todo-collapse-button svg\s*\{([\s\S]*?)\}/)?.[1] ?? "";

    expect(iconRule).toContain("font-size: 12px");
    expect(ruleBodies(styles, ".todo-collapse-button .n-icon").join("\n")).toContain("opacity: 1");
  });

  it("pauses reminder group dragging while the list title is being edited", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        editListId: "morning",
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const dataTransfer = { effectAllowed: "", setData: vi.fn() };

    await nextTick();
    const dragEvent = new Event("dragstart", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(dragEvent, "dataTransfer", { value: dataTransfer });
    wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').element.dispatchEvent(dragEvent);
    await wrapper.vm.$nextTick();

    expect(dragEvent.defaultPrevented).toBe(true);
    expect(dataTransfer.setData).not.toHaveBeenCalled();
    expect(wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').attributes("draggable")).toBe("false");
  });

  it.each([false, true])("reorders list DOM and animates only outside drag commit (committing: %s)", async (committing) => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
    });
    await nextTick();
    const sections = wrapper.findAll(".todo-section").map((item) => item.element as HTMLElement);
    const animations = sections.map((section) => {
      vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => {
        const index = Array.from(section.parentElement!.children).indexOf(section);
        return { left: 0, top: index * 100 } as DOMRect;
      });
      const animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }));
      Object.defineProperty(section, "animate", { value: animate, configurable: true });
      return animate;
    });
    try {
      if (committing) wrapper.element.classList.add("is-sort-committing");
      await wrapper.setProps({ todoLists: [...defaultTodoLists].reverse() });
      expect(wrapper.findAll(".todo-section").map((item) => item.element)).toEqual([...sections].reverse());
      if (committing) {
        animations.forEach(animate => expect(animate).not.toHaveBeenCalled());
        return;
      }
      expect(animations[0]).toHaveBeenCalledWith(
        [{ transform: "translate(0px, -200px)" }, { transform: "translate(0, 0)" }],
        { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      expect(animations[1]).not.toHaveBeenCalled();
      expect(animations[2]).toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      vi.restoreAllMocks();
    }
  });

  it("slides the lists below completed reminders when hiding and showing them", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [{ id: "done", text: "已完成", done: true }], noon: [], evening: [] },
        showCompleted: { morning: true, noon: true, evening: true },
        titles: DEFAULT_TITLES,
      },
    });
    await nextTick();
    const sections = wrapper.findAll(".todo-section").map((item) => item.element as HTMLElement);
    const animations = sections.map((section, index) => {
      vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => ({
        left: 0,
        top: index * (sections[0].querySelector(".todo-item.is-done") ? 150 : 100),
      } as DOMRect));
      const animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }));
      Object.defineProperty(section, "animate", { value: animate, configurable: true });
      return animate;
    });
    try {
      await wrapper.setProps({ showCompleted: { morning: false, noon: true, evening: true } });
      expect(animations[0]).not.toHaveBeenCalled();
      expect(animations[1]).toHaveBeenLastCalledWith(
        [{ transform: "translate(0px, 50px)" }, { transform: "translate(0, 0)" }],
        { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      await wrapper.setProps({ showCompleted: { morning: true, noon: true, evening: true } });
      expect(animations[1]).toHaveBeenLastCalledWith(
        [{ transform: "translate(0px, -50px)" }, { transform: "translate(0, 0)" }],
        { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      expect(animations[2]).toHaveBeenCalledTimes(2);
      expect(wrapper.findAll(".todo-section").map((item) => item.element)).toEqual(sections);
    } finally {
      wrapper.unmount();
      vi.restoreAllMocks();
    }
  });

  it("emits list reorder actions from header dragging without moving reminders", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [{ id: "a", text: "A", done: false }], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const dataTransfer = {
      effectAllowed: "",
      setData: vi.fn(),
    };
    const source = readFileSync(resolve(__dirname, "../components/TodoPanel.vue"), "utf8");
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");

    expect(source).toMatch(/class="todo-sections"/);
    expect(source).toMatch(/<div[\s\S]*?class="todo-column"/);
    expect(styles).toMatch(/\.todo-section-reorder-move,[\s\S]*?\.todo-section-reorder-enter-active,[\s\S]*?\.todo-section-reorder-leave-active\s*\{[^}]*transform var\(--motion-medium\) var\(--motion-ease\)/s);

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("dragstart", { dataTransfer });
    expect(wrapper.get('.todo-section[data-list-id="morning"]').classes()).toContain("is-list-dragging");

    await wrapper.get('.todo-section[data-list-id="noon"]').trigger("drop");

    expect(dataTransfer.effectAllowed).toBe("move");
    expect(dataTransfer.setData).not.toHaveBeenCalledWith("text/plain", "☀️ 早上");
    expect(dataTransfer.setData).toHaveBeenCalledWith("application/x-todo-list-id", "morning");
    expect(wrapper.emitted("assignListColumn")?.[0]).toEqual(["morning", 0, "noon", true]);
    const heading = wrapper.get('.todo-section[data-list-id="noon"] .todo-heading');
    const bounds = vi.spyOn(heading.element, "getBoundingClientRect").mockReturnValue({ top: 100, height: 42 } as DOMRect);
    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("dragstart", { dataTransfer });
    await wrapper.get('.todo-section[data-list-id="noon"]').trigger("drop", { clientY: 135 });
    expect(wrapper.emitted("assignListColumn")?.[1]).toEqual(["morning", 0, "noon", false]);
    bounds.mockRestore();

    expect(wrapper.emitted("move")).toBeUndefined();

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("dragend");
    expect(wrapper.get('.todo-section[data-list-id="morning"]').classes()).not.toContain("is-list-dragging");
  });

  it("does not treat a dragged reminder group as dropped external text over a list body", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [{ id: "a", text: "A", done: false }], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const dataTransfer = {
      effectAllowed: "",
      files: [],
      getData: vi.fn(() => "morning"),
      setData: vi.fn(),
    };

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("dragstart", { dataTransfer });
    await wrapper.get('[data-testid="todo-list-noon"]').trigger("drop", { dataTransfer });

    expect(wrapper.emitted("assignListColumn")?.[0]).toEqual(["morning", 0, "noon", true]);
    expect(wrapper.emitted("createFromText")).toBeUndefined();
  });

  it("does not create a reminder from blank space: keeps empty todo lists visually blank while preserving click-to-create", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.find(".todo-empty").exists()).toBe(false);
    expect(wrapper.get(".todo-empty-hint").text()).toBe("");

    await wrapper.get('[data-testid="todo-list-morning"]').trigger("click");

    expect(wrapper.emitted("create")).toBeUndefined();
  });

  it("offers a left-aligned add-reminder row in both populated and empty lists", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: { morning: [{ id: "a", text: "Existing", done: false }], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
      },
      global: { stubs: { NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    expect(wrapper.find('[data-testid="todo-edge-add"]').exists()).toBe(false);
    for (const empty of [false, true]) {
      if (empty) await wrapper.setProps({ todos: { morning: [], noon: [], evening: [] } });
      const button = wrapper.get(`.todo-section[data-list-id="morning"] .todo-add-row`);
      expect(button.text()).toBe("添加提醒");
      expect(button.attributes("aria-label")).toBe("新增提醒事项");
      expect(button.attributes("type")).toBe("button");
      await button.trigger("click");
    }
    expect(wrapper.emitted("create")).toEqual([["morning"], ["morning"]]);
    wrapper.unmount();
  });

  it("retains the empty list add row while its container collapses", async () => {
    const list = { id: "morning", title: "List", collapsed: false, compact: true };
    const wrapper = mount(TodoPanel, {
      props: { todoLists: [list], todos: { morning: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const button = wrapper.get(".todo-add-row").element;
    await wrapper.setProps({ todoLists: [{ ...list, collapsed: true }] });
    expect(wrapper.get(".todo-add-row").element).toBe(button);
    expect(wrapper.get(".todo-list-shell").classes()).toContain("is-hidden");
    expect(wrapper.get(".todo-list-shell").attributes("aria-hidden")).toBe("true");
    expect(wrapper.get(".todo-list-shell").attributes()).toHaveProperty("inert");
    await wrapper.setProps({ todoLists: [list] });
    expect(wrapper.get(".todo-add-row").element).toBe(button);
    expect(wrapper.get(".todo-list-shell").classes()).not.toContain("is-hidden");
    wrapper.unmount();
  });

  it("does not create a reminder from blank space: creates a reminder from blank space inside a non-empty list scrollbar", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-period="morning"] .todo-list-scrollbar').trigger("click");

    expect(wrapper.emitted("create")).toBeUndefined();
    wrapper.unmount();
  });

  it("does not create a reminder when clicking controls inside a list scrollbar", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("click");

    expect(wrapper.emitted("create")).toBeUndefined();
    wrapper.unmount();
  });

  it("does not create a todo from a click on controls inside blank list space", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".editable-title").trigger("click");

    expect(wrapper.emitted("create")).toBeUndefined();
  });

  it("shows completed reminders by default while keeping period progress", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [
            { id: "a", text: "未完成", done: false },
            { id: "b", text: "已完成", done: true },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.find('.todo-section[data-period="morning"] .todo-count').text()).toBe("1/2");
    expect(values(wrapper)).toEqual(["未完成", "已完成"]);
    expect(wrapper.find(".todo-completed-divider").exists()).toBe(true);
    wrapper.unmount();
  });

  it("shows completed reminders and a weak divider when enabled", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        showCompleted: { morning: true, noon: false, evening: false },
        todos: {
          morning: [
            { id: "a", text: "未完成", done: false },
            { id: "b", text: "已完成", done: true },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(values(wrapper)).toEqual(["未完成", "已完成"]);
    expect(wrapper.get(".todo-completed-divider").text()).toContain("已完成");
    wrapper.unmount();
  });

  it("shows a clear button on the completed divider", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        showCompleted: { morning: true, noon: false, evening: false },
        todos: {
          morning: [
            { id: "a", text: "未完成", done: false },
            { id: "b", text: "已完成", done: true },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".todo-completed-clear").trigger("click");

    const emitted = wrapper.emitted("clearCompleted")?.[0];
    expect(emitted?.[0]).toBe("morning");
    expect((emitted?.[1] as HTMLElement).classList.contains("todo-section")).toBe(true);
    expect(wrapper.emitted("create")).toBeUndefined();
  });

  it("uses a period three-dot menu for completed visibility and clearing", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        showCompleted: { morning: false, noon: false, evening: false },
        todos: {
          morning: [
            { id: "a", text: "未完成", done: false },
            { id: "b", text: "已完成", done: true },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-period="morning"] .todo-section-menu-button').trigger("click");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "显示已完成", "清理已完成", "删除分组"]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "显示已完成")?.trigger("click");
    expect(wrapper.emitted("toggleCompletedVisibility")?.[0]).toEqual(["morning", true]);

    await wrapper.get('.todo-section[data-period="morning"] .todo-section-menu-button').trigger("click");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "清理已完成")?.trigger("click");
    const clearEmitted = wrapper.emitted("clearCompleted")?.[0];
    expect(clearEmitted?.[0]).toBe("morning");
    expect((clearEmitted?.[1] as HTMLElement).classList.contains("todo-section")).toBe(true);

    wrapper.unmount();
  });

  it("applies completed visibility per reminder section", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        showCompleted: { morning: true, noon: false, evening: false },
        todos: {
          morning: [
            { id: "a", text: "早上未完成", done: false },
            { id: "b", text: "早上已完成", done: true },
          ],
          noon: [
            { id: "c", text: "中午未完成", done: false },
            { id: "d", text: "中午已完成", done: true },
          ],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(values(wrapper)).toEqual(["早上未完成", "早上已完成", "中午未完成"]);

    await wrapper.get('.todo-section[data-period="noon"] .todo-section-menu-button').trigger("click");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "显示已完成", "清理已完成", "删除分组"]);

    wrapper.unmount();
  });

  it("animates the space above reminder groups when a star is added or removed", async () => {
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todoLists: defaultTodoLists, todos: { morning: [{ id: "a", text: "事项", done: false }] }, titles: DEFAULT_TITLES },
    });
    const region = wrapper.get(".todo-focus-region").element as HTMLElement;
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    region.animate = animate as unknown as typeof region.animate;
    vi.spyOn(region, "getBoundingClientRect").mockImplementation(() => ({ height: wrapper.find(".today-focus-section").exists() ? 80 : 0 } as DOMRect));
    await wrapper.setProps({ todos: { morning: [{ id: "a", text: "事项", done: false, starred: true }] } });
    await nextTick();
    expect(animate).toHaveBeenCalledWith([{ height: "0px" }, { height: "80px" }], expect.objectContaining({ duration: 200 }));
    await wrapper.setProps({ todos: { morning: [{ id: "a", text: "事项", done: false, starred: false }] } });
    await nextTick();
    expect(animate).toHaveBeenLastCalledWith([{ height: "80px" }, { height: "0px" }], expect.anything());
    wrapper.unmount();
    expect(cancel).toHaveBeenCalled();
  });

  it("emits star toggles and aggregates starred reminders into today's focus", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "a", text: "重点未完成", done: false, starred: true }],
          noon: [{ id: "b", text: "重点已完成", done: true, starred: true }],
          evening: [{ id: "c", text: "普通事项", done: false }],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.get(".today-focus-section").text()).toContain("重点事项");
    expect(wrapper.find(".today-focus-title-icon svg").exists()).toBe(true);
    expect(wrapper.findAll(".today-focus-input").map((item) => (item.element as HTMLInputElement).value)).toEqual([
      "重点未完成",
      "重点已完成",
    ]);
    expect(wrapper.findAll(".today-focus-item")[1].classes()).toContain("is-done");

    await wrapper.get(".today-focus-item .todo-star-button").trigger("click");

    expect(wrapper.emitted("star")?.[0]).toEqual([
      {
        period: "morning",
        id: "a",
        starred: false,
        anchor: expect.any(HTMLElement),
      },
    ]);

    await wrapper.get(".todo-item .todo-star-button").trigger("click");

    expect(wrapper.emitted("star")?.[1]).toEqual([
      {
        period: "morning",
        id: "a",
        starred: false,
        anchor: expect.any(HTMLElement),
      },
    ]);
    wrapper.unmount();
  });

  it("filters completed focus reminders through their source list completed visibility", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [
            { id: "a", text: "隐藏列表已完成重点", done: true, starred: true },
            { id: "b", text: "隐藏列表未完成重点", done: false, starred: true },
          ],
          noon: [{ id: "c", text: "显示列表已完成重点", done: true, starred: true }],
          evening: [],
        },
        showCompleted: { morning: false, noon: true, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(todayFocusValues(wrapper)).toEqual(["隐藏列表未完成重点", "显示列表已完成重点"]);
    expect(wrapper.findAll(".today-focus-item")[1].classes()).toContain("is-done");

    wrapper.unmount();
  });

  it("animates completed focus reminders to the bottom when completed reminders are visible", async () => {
    vi.useFakeTimers();

    const Harness = defineComponent({
      components: { TodoPanel },
      setup() {
        const todos = ref<TodoMap>({
          morning: [
            { id: "a", text: "第一重点", done: false, starred: true },
            { id: "b", text: "第二重点", done: false, starred: true },
          ],
          noon: [],
          evening: [],
        });
        const complete = (period: TodoPeriod, id: string, done: boolean) => {
          todos.value = completeTodo(todos.value, period, id, done);
        };
        return { todos, complete, titles: DEFAULT_TITLES };
      },
      template: '<TodoPanel :todos="todos" :titles="titles" :show-completed="{ morning: true, noon: false, evening: false }" @complete="complete" />',
    });

    const wrapper = mount(Harness, {
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(todayFocusValues(wrapper)).toEqual(["第一重点", "第二重点"]);

    const checkbox = wrapper.get(".today-focus-item .todo-checkbox");
    (checkbox.element as HTMLInputElement).checked = true;
    await checkbox.trigger("change");
    await nextTick();

    expect(todayFocusValues(wrapper)).toEqual(["第一重点", "第二重点"]);
    expect(wrapper.find(".today-focus-list.today-focus-move").exists()).toBe(true);

    await vi.advanceTimersByTimeAsync(1999);
    expect(todayFocusValues(wrapper)).toEqual(["第一重点", "第二重点"]);

    await vi.advanceTimersByTimeAsync(1);
    await nextTick();

    expect(todayFocusValues(wrapper)).toEqual(["第二重点", "第一重点"]);
    expect(wrapper.findAll(".today-focus-item")[1].classes()).toContain("is-done");

    wrapper.unmount();
    vi.useRealTimers();
  });

  it("hides newly completed focus reminders after resuming the remaining countdown on blur when their source list hides completed reminders", async () => {
    vi.useFakeTimers();

    const Harness = defineComponent({
      components: { TodoPanel },
      setup() {
        const todos = ref<TodoMap>({
          morning: [
            { id: "a", text: "完成后隐藏重点", done: false, starred: true },
            { id: "b", text: "仍然显示重点", done: false, starred: true },
          ],
          noon: [],
          evening: [],
        });
        const complete = (period: TodoPeriod, id: string, done: boolean) => {
          todos.value = completeTodo(todos.value, period, id, done);
        };
        return { todos, complete, titles: DEFAULT_TITLES };
      },
      template: '<TodoPanel :todos="todos" :titles="titles" :show-completed="{ morning: false, noon: false, evening: false }" @complete="complete" />',
    });

    const wrapper = mount(Harness, {
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(todayFocusValues(wrapper)).toEqual(["完成后隐藏重点", "仍然显示重点"]);

    const checkbox = wrapper.get(".today-focus-item .todo-checkbox");
    (checkbox.element as HTMLInputElement).checked = true;
    await checkbox.trigger("change");
    await nextTick();

    expect(todayFocusValues(wrapper)).toEqual(["完成后隐藏重点", "仍然显示重点"]);

    await vi.advanceTimersByTimeAsync(1000);
    const input = wrapper.get('.today-focus-item .today-focus-input');
    await input.trigger("focus");
    await vi.advanceTimersByTimeAsync(5000);
    expect(todayFocusValues(wrapper)).toEqual(["完成后隐藏重点", "仍然显示重点"]);
    await input.trigger("blur");
    await vi.advanceTimersByTimeAsync(999);
    expect(todayFocusValues(wrapper)).toEqual(["完成后隐藏重点", "仍然显示重点"]);

    await vi.advanceTimersByTimeAsync(1);
    await nextTick();

    expect(todayFocusValues(wrapper)).toEqual(["仍然显示重点"]);

    wrapper.unmount();
    vi.useRealTimers();
  });

  it("waits 2 seconds before scrolling pinned text and preserves its colorful mirror", async () => {
    let frame: FrameRequestCallback | undefined;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { frame = callback; return 1; });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todoLists: defaultTodoLists, todos: { morning: [{ id: "long", text: "A long pinned reminder", done: false, starred: true }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { NDropdown: dropdownStub, NDatePicker: datePickerStub, NTooltip: tooltipStub } },
    });
    try {
      const row = wrapper.get(".today-focus-item");
      const input = row.get("input.today-focus-input");
      Object.defineProperty(input.element, "scrollWidth", { configurable: true, value: 400 });
      Object.defineProperty(input.element, "clientWidth", { configurable: true, value: 100 });
      await row.trigger("mouseenter");
      expect(row.get(".todo-marquee-text").text()).toBe("A long pinned reminder");
      frame!(100);
      frame!(2099);
      expect(input.element.scrollLeft).toBe(0);
      frame!(2200);
      expect(input.element.scrollLeft).toBeGreaterThan(0);
      expect(row.get(".todo-marquee-text").attributes("style")).toContain("translateX(-5px)");
      row.element.classList.add("deadline-overdue");
      frame!(2800);
      expect(row.get(".todo-marquee-mirror").classes()).toContain("is-overdue");
      row.element.classList.remove("deadline-overdue");
      frame!(2900);
      expect(row.get(".todo-marquee-mirror").classes()).not.toContain("is-overdue");
      await row.trigger("mouseleave");
      expect(row.find(".todo-marquee-mirror").exists()).toBe(false);
      expect(input.element.scrollLeft).toBe(0);
      await row.trigger("mouseenter");
      await input.trigger("focus");
      expect(row.find(".todo-marquee-mirror").exists()).toBe(false);
      expect(input.classes()).not.toContain("has-marquee-mirror");
    } finally {
      wrapper.unmount();
      raf.mockRestore();
      cancel.mockRestore();
    }
  });

  it("matches compact starred input text metrics when its hover mirror appears", async () => {
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todoLists: defaultTodoLists, todos: { morning: [{ id: "long", text: "A long starred reminder", done: false, starred: true }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { NDropdown: dropdownStub, NDatePicker: datePickerStub, NTooltip: tooltipStub } },
    });
    try {
      const row = wrapper.get(".todo-item.is-starred");
      const input = row.get("input.todo-input");
      (input.element as HTMLInputElement).style.cssText = "height:32px;line-height:32px;font-size:14px;font-family:Arial;font-weight:500;letter-spacing:0.2px";
      Object.defineProperty(input.element, "scrollWidth", { configurable: true, value: 400 });
      Object.defineProperty(input.element, "clientWidth", { configurable: true, value: 100 });
      Object.defineProperty(input.element, "offsetHeight", { configurable: true, value: 32 });
      await row.trigger("mouseenter");
      const mirror = row.get(".todo-marquee-mirror").element as HTMLElement;
      expect(mirror.style.height).toBe("32px");
      expect(mirror.style.lineHeight).toBe("32px");
      expect(mirror.style.fontSize).toBe("14px");
      expect(mirror.style.fontWeight).toBe("500");
      expect(mirror.style.letterSpacing).toBe("0.2px");
      await row.trigger("mouseleave");
      expect(row.find(".todo-marquee-mirror").exists()).toBe(false);
    } finally { wrapper.unmount(); }
  });

  it("keeps the pinned card neutral and prioritizes overdue red", () => {
    const desk = readFileSync(resolve(__dirname, "../desk.css"), "utf8");
    expect(desk).not.toContain("focus-background-flow");
    expect(desk).not.toMatch(/\.workbench-shell \.today-focus-item \.today-focus-input\s*\{[^}]*animation: none/s);
    expect(desk).not.toMatch(/\.workbench-shell \.todo-item\.is-starred \.todo-input\s*\{[^}]*background: transparent/s);
    const overdue = desk.match(/\.workbench-shell \.today-focus-item\.deadline-overdue:not\(\.is-done\) \.today-focus-input\s*\{([^}]*)\}/)?.[1];
    expect(overdue).toContain("-webkit-text-fill-color: var(--danger)");
    expect(overdue).toContain("animation: none");
  });

  it("loops the same gradient on starred and focus reminders, including long text on hover", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    for (const selector of [
      ".todo-item.is-starred .todo-input",
      ".todo-item.is-starred .todo-marquee-text",
      ".today-focus-item .today-focus-input",
      ".today-focus-item .todo-marquee-text",
    ]) {
      const rules = ruleBodies(styles, selector).join("\n");
      expect(rules).toContain("background-clip: text");
      expect(rules).toContain("animation: starred-text-flow 4.8s linear infinite");
    }
    expect(ruleBodies(styles, ".todo-input").join("\n")).not.toContain("starred-text-flow");
  });

  it("keeps the reminder checkbox hit area larger than its visible ring in both lists", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    for (const selector of [".todo-item .todo-checkbox", ".today-focus-item .todo-checkbox"]) {
      const hitArea = ruleBodies(styles, selector).join("\n");
      expect(hitArea).toContain("width: 24px");
      expect(hitArea).toContain("height: 24px");
      expect(hitArea).toContain("background: transparent");
    }
    const ring = ruleBodies(styles, ".todo-checkbox::before").join("\n");
    expect(ring).toContain("width: 16px");
    expect(ring).toContain("height: 16px");
    expect(ruleBodies(styles, ".todo-checkbox:focus-visible::before").join("\n")).toContain("var(--ring)");
  });

  it("uses an inset soft background for the reminder editing state", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    const editingRule = styles.match(/\.today-focus-item\.is-editing,[\s\S]*?\.todo-item\.is-editing\s*\{(?<body>[^}]*)\}/)?.groups?.body ?? "";
    const editingBeforeRule = styles.match(/\.today-focus-item\.is-editing::before,[\s\S]*?\.todo-item\.is-editing::before\s*\{(?<body>[^}]*)\}/)?.groups?.body ?? "";

    expect(editingRule).toContain("background: transparent");
    expect(editingBeforeRule).toContain("right: 6px");
    expect(editingBeforeRule).toContain("left: 6px");
    expect(ruleBodies(styles, ".today-focus-item.is-editing::before").join("\n")).toContain("background: color-mix(in srgb, var(--button) 74%, transparent)");
    expect(editingBeforeRule).toContain("pointer-events: none");
  });

  it("shows deadline labels and urgency classes in reminders and today's focus", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 4, 25, 10));
      const wrapper = mount(TodoPanel, {
        props: {
          todos: {
            morning: [
              { id: "a", text: "超期", done: false, starred: true, notifyAt: new Date(2026, 4, 25, 9).getTime() },
              { id: "b", text: "今天", done: false, starred: true, notifyAt: new Date(2026, 4, 25, 18).getTime() },
              { id: "c", text: "三天内", done: false, starred: true, notifyAt: new Date(2026, 4, 27, 18).getTime() },
              { id: "d", text: "更晚", done: false, starred: true, notifyAt: new Date(2026, 5, 2, 18).getTime() },
            ],
            noon: [],
            evening: [],
          },
          titles: DEFAULT_TITLES,
        },
        global: {
          stubs: {
            Button: true,
            Dropdown: dropdownStub,
            NDropdown: dropdownStub,
            NTooltip: tooltipStub,
          },
        },
      });
      try {
        expect(wrapper.findAll(".todo-deadline-label").map((item) => item.text())).toEqual([
          "今天 09:00",
          "今天 18:00",
          "后天 18:00",
          "6/2 18:00",
          "今天 09:00",
          "今天 18:00",
          "后天 18:00",
          "6/2 18:00",
        ]);
        expect(wrapper.findAll(".todo-item")[0].classes()).toContain("deadline-overdue");
        expect(wrapper.findAll(".todo-item")[1].classes()).toContain("deadline-due-soon");
        expect(wrapper.findAll(".todo-item")[2].classes()).toContain("deadline-upcoming");
        expect(wrapper.findAll(".todo-item")[3].classes()).toContain("deadline-later");
        expect(wrapper.findAll(".today-focus-item")[0].classes()).toContain("deadline-overdue");
        expect(wrapper.findAll(".today-focus-item")[1].classes()).toContain("deadline-due-soon");
        expect(wrapper.findAll(".today-focus-item")[2].classes()).toContain("deadline-upcoming");
        expect(wrapper.findAll(".today-focus-item")[3].classes()).toContain("deadline-later");
        // A list containing overdue (expired) items shows a corner count badge
        // inside its sticky heading wrapper (never inside <h3> beside the title
        // color dot) so it stays pinned to the heading while scrolling; empty
        // and non-overdue lists don't render one.
        const morningBadge = wrapper.find('.todo-section[data-period="morning"] > .todo-heading-sticky > .todo-overdue-badge');
        expect(morningBadge.exists()).toBe(true);
        expect(morningBadge.text()).toBe("1");
        expect(morningBadge.attributes("aria-label")).toBe("1 条已过期提醒");
        expect(wrapper.find('.todo-section[data-period="morning"] .todo-heading .todo-overdue-badge').exists()).toBe(false);
        expect(wrapper.find('.todo-section[data-period="noon"] .todo-overdue-badge').exists()).toBe(false);
        expect(wrapper.find('.todo-section[data-period="evening"] .todo-overdue-badge').exists()).toBe(false);
      } finally {
        wrapper.unmount();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the overdue count badge on a collapsed or colored group card without conflicting with the color dot", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 4, 25, 10));
      const wrapper = mount(TodoPanel, {
        props: {
          todoLists: [
            { id: "morning", title: "☀️ 早上", collapsed: true, compact: false, backgroundColor: "#e67e22" },
            { id: "noon", title: "🌤️ 中午", collapsed: true, compact: false },
          ],
          todos: {
            morning: [
              { id: "a", text: "过期事项 1", done: false, notifyAt: new Date(2026, 4, 25, 8).getTime() },
              { id: "b", text: "过期事项 2", done: false, notifyAt: new Date(2026, 4, 25, 9).getTime() },
              { id: "c", text: "已完成过期", done: true, notifyAt: new Date(2026, 4, 25, 7).getTime() },
            ],
            noon: [{ id: "d", text: "未到时间", done: false, notifyAt: new Date(2026, 4, 26, 9).getTime() }],
          },
          titles: DEFAULT_TITLES,
          language: "en",
        },
        global: {
          stubs: {
            Button: true,
            Dropdown: dropdownStub,
            NDropdown: dropdownStub,
            NTooltip: tooltipStub,
          },
        },
      });
      try {
        // Both lists are collapsed (content hidden) — the overdue one still
        // surfaces its corner count badge on the card while keeping the color
        // dot clean beside the title; the non-overdue list hides the badge.
        expect(wrapper.find('.todo-section[data-period="morning"] .todo-list-shell').classes()).toContain("is-hidden");
        expect(wrapper.find('.todo-section[data-period="morning"] .todo-heading .todo-color-dot').exists()).toBe(true);
        expect(wrapper.find('.todo-section[data-period="morning"] .todo-heading .todo-overdue-badge').exists()).toBe(false);
        const morningBadge = wrapper.find('.todo-section[data-period="morning"] > .todo-heading-sticky > .todo-overdue-badge');
        expect(morningBadge.exists()).toBe(true);
        expect(morningBadge.text()).toBe("2");
        expect(morningBadge.attributes("aria-label")).toBe("2 overdue reminder(s)");
        expect(wrapper.find('.todo-section[data-period="noon"] .todo-list-shell').classes()).toContain("is-hidden");
        expect(wrapper.find('.todo-section[data-period="noon"] .todo-overdue-badge').exists()).toBe(false);
      } finally {
        wrapper.unmount();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases focus from collapsed list content by pairing aria-hidden with inert", () => {
    // 折叠列表内容用 opacity/max-height 隐藏（仍留在 DOM 中，焦点不会自动释放），
    // 只加 aria-hidden 会让 Chrome 报「Blocked aria-hidden … descendant retained
    // focus」；inert 与 aria-hidden 成对出现才能把焦点交还文档（与快捷标签折叠一致）。
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [
          { id: "morning", title: "☀️ 早上", collapsed: true, compact: false },
          { id: "noon", title: "🌤️ 中午", collapsed: false, compact: false },
        ],
        todos: { morning: [{ id: "a", text: "事项", done: false }], noon: [] },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    try {
      const collapsedShell = wrapper.find('.todo-section[data-period="morning"] .todo-list-shell');
      expect(collapsedShell.attributes("aria-hidden")).toBe("true");
      expect(collapsedShell.attributes()).toHaveProperty("inert");

      const expandedShell = wrapper.find('.todo-section[data-period="noon"] .todo-list-shell');
      expect(expandedShell.classes()).not.toContain("is-hidden");
      expect(expandedShell.attributes("aria-hidden")).toBe("false");
      // 展开态不设 inert：真实浏览器走 el.inert 属性路径会移除该属性，
      // jsdom 没有 inert 属性、会留下字面量 "false"，因此这里不断言 inert。
    } finally {
      wrapper.unmount();
    }
  });

  it("uses the sort target border for a collapsed text drop target", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todoLists: [{ id: "morning", title: "收起", collapsed: true, compact: false }, { id: "noon", title: "展开", collapsed: false, compact: false }], todos: { morning: [], noon: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Button: true, Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const dataTransfer = { types: ["text/plain"] };
    const closed = wrapper.get('[data-list-id="morning"] .todo-heading');
    const open = wrapper.get('[data-list-id="noon"] .todo-heading');
    await closed.trigger("dragover", { dataTransfer });
    expect(closed.classes()).toContain("is-sort-drop-target");
    await open.trigger("dragover", { dataTransfer });
    expect(closed.classes()).not.toContain("is-sort-drop-target");
    expect(open.classes()).not.toContain("is-sort-drop-target");
    wrapper.unmount();
  });

  it("expands a collapsed list before creating a reminder from the heading add button", async () => {
    // 收起时点加号：必须先展开再新增，否则空提醒被塞进 inert 隐藏的列表里，
    // createTodo 的 nextTick 聚焦也会对 inert 输入框静默失败。
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [{ id: "morning", title: "☀️ 早上", collapsed: true, compact: false }],
        todos: { morning: [{ id: "a", text: "事项", done: false }] },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    try {
      await wrapper.get('button[aria-label="添加提醒"]').trigger("click");

      const emittedNames = Object.keys(wrapper.emitted() ?? {});
      expect(emittedNames.indexOf("toggleListCollapsed")).toBeLessThan(emittedNames.indexOf("create"));
      expect(wrapper.emitted("toggleListCollapsed")?.[0]).toEqual(["morning", false]);
      expect(wrapper.emitted("create")?.[0]).toEqual(["morning"]);
    } finally {
      wrapper.unmount();
    }
  });

  it("sorts today's focus reminders by deadline before undated starred items", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [
            { id: "a", text: "明天早上", done: false, starred: true, notifyAt: new Date(2026, 4, 26, 9).getTime() },
            { id: "b", text: "没有截止时间", done: false, starred: true },
          ],
          noon: [
            { id: "c", text: "今天下午", done: false, starred: true, notifyAt: new Date(2026, 4, 25, 15).getTime() },
          ],
          evening: [
            { id: "d", text: "已完成今天中午", done: true, starred: true, notifyAt: new Date(2026, 4, 25, 12).getTime() },
          ],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.findAll(".today-focus-input").map((item) => (item.element as HTMLInputElement).value)).toEqual([
      "今天下午",
      "明天早上",
      "没有截止时间",
      "已完成今天中午",
    ]);
    wrapper.unmount();
  });

  it("refreshes deadline labels on the deadline clock without prop changes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 9, 59, 30));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [
            {
              id: "a",
              text: "马上到期",
              done: false,
              starred: true,
              notifyAt: new Date(2026, 4, 25, 10, 0, 0).getTime(),
            },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    try {
      expect(wrapper.find(".todo-item .todo-deadline-label").text()).toBe("今天 10:00");

      vi.setSystemTime(new Date(2026, 4, 25, 10, 0, 31));
      await vi.advanceTimersByTimeAsync(60_000);
      await wrapper.vm.$nextTick();

      expect(wrapper.find(".todo-item .todo-deadline-label").text()).toBe("今天 10:00");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("refreshes notification labels when the page regains focus", async () => {
    vi.useFakeTimers();
    const notifyAt = new Date(2026, 4, 25, 10).getTime();
    let wrapper: ReturnType<typeof mount> | undefined;
    const visibilityStateSpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const mountPanel = () =>
      mount(TodoPanel, {
        props: {
          todos: {
            morning: [{ id: "a", text: "马上提醒", done: false, notifyAt }],
            noon: [],
            evening: [],
          },
          titles: DEFAULT_TITLES,
        },
        global: {
          stubs: {
            Button: true,
            Dropdown: dropdownStub,
            NDropdown: dropdownStub,
            NTooltip: tooltipStub,
          },
        },
      });

    try {
      vi.setSystemTime(new Date(2026, 4, 25, 9, 59));
      wrapper = mountPanel();

      expect(wrapper.get(".todo-deadline-label").text()).toBe("今天 10:00");

      vi.setSystemTime(new Date(2026, 4, 25, 10, 1));
      window.dispatchEvent(new Event("focus"));
      await wrapper.vm.$nextTick();

      expect(wrapper.get(".todo-deadline-label").text()).toBe("今天 10:00");
      wrapper.unmount();
      wrapper = undefined;

      vi.setSystemTime(new Date(2026, 4, 25, 9, 59));
      wrapper = mountPanel();

      expect(wrapper.get(".todo-deadline-label").text()).toBe("今天 10:00");

      vi.setSystemTime(new Date(2026, 4, 25, 10, 1));
      document.dispatchEvent(new Event("visibilitychange"));
      await wrapper.vm.$nextTick();

      expect(wrapper.get(".todo-deadline-label").text()).toBe("今天 10:00");
    } finally {
      wrapper?.unmount();
      visibilityStateSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("shows weak deadline labels for completed starred reminders without urgency styling", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10));
    const wrapper = mount(TodoPanel, {
      props: {
        showCompleted: { morning: true, noon: false, evening: false },
        todos: {
          morning: [
            {
              id: "a",
              text: "已完成重点",
              done: true,
              starred: true,
              notifyAt: new Date(2026, 4, 25, 18).getTime(),
            },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    try {
      expect(wrapper.find(".todo-item .todo-deadline-label").text()).toBe("今天 18:00");
      expect(wrapper.find(".today-focus-item .todo-deadline-label").text()).toBe("今天 18:00");

      const urgencyClasses = ["deadline-overdue", "deadline-due-soon", "deadline-upcoming", "deadline-later"];
      expect(wrapper.get(".todo-item").classes()).not.toEqual(expect.arrayContaining(urgencyClasses));
      expect(wrapper.get(".today-focus-item").classes()).not.toEqual(expect.arrayContaining(urgencyClasses));
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("emits a star request when starring an unstarred reminder", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".todo-star-button").trigger("click");

    expect(wrapper.emitted("star")?.[0]).toEqual([
      { period: "morning", id: "a", starred: true, anchor: expect.any(HTMLElement) },
    ]);
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
  });

  it("opens a row Naive date picker with today's next whole hour by default", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");
    const picker = wrapper.getComponent({ name: "NDatePicker" });

    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    expect(picker.props("panel")).toBe(true);
    expect(picker.props("type")).toBe("date");
    expect(picker.props("format")).toBe("yyyy-MM-dd");
    expect(picker.props("valueFormat")).toBe("timestamp");
    expect(picker.props("actions")).toEqual([]);
    expect(picker.props("value")).toBe(new Date(2026, 4, 25, 11).getTime());
    expect(document.body.querySelectorAll(".notify-time-column")).toHaveLength(2);
    const hourOptions = Array.from(document.body.querySelectorAll(".notify-time-column.is-hour .notify-time-option"));
    const minuteOptions = Array.from(document.body.querySelectorAll(".notify-time-column.is-minute .notify-time-option"));
    expect(hourOptions.length).toBeGreaterThan(24);
    expect(minuteOptions.length).toBeGreaterThan(60);
    expect(hourOptions.slice(0, 27).map((option) => option.textContent?.trim())).toEqual([
      "00",
      "01",
      "02",
      "03",
      "04",
      "05",
      "06",
      "07",
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14",
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23",
      "00",
      "01",
      "02",
    ]);
    expect(minuteOptions.slice(57, 63).map((option) => option.textContent?.trim())).toEqual(["57", "58", "59", "00", "01", "02"]);
    expect(document.body.querySelector(".notify-time-column.is-hour .notify-time-option.is-active")?.textContent).toContain("11");
    expect(document.body.querySelector(".notify-time-column.is-minute .notify-time-option.is-active")?.textContent).toContain("00");
    expect(getTeleportedDatePickerText()).toContain("清除");
    expect(document.body.querySelector(".notify-panel-action.is-danger")?.textContent).toContain("清除");
    expect(getTeleportedDatePickerText()).toContain("今天");
    expect(getTeleportedDatePickerText()).toContain("保存");

    clickTeleportedNotifyAction("今天");
    await nextTick();
    expect(wrapper.emitted("notify")).toBeUndefined();
    (document.body.querySelectorAll(".notify-time-column.is-hour .notify-time-option")[15] as HTMLElement).click();
    (document.body.querySelectorAll(".notify-time-column.is-minute .notify-time-option")[30] as HTMLElement).click();
    await picker.vm.$emit("update:value", new Date(2026, 4, 26).getTime());
    await nextTick();
    expect(picker.props("value")).toBe(new Date(2026, 4, 26, 15, 30).getTime());
    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    await nextTick();
    expect(wrapper.emitted("notify")?.[0]).toEqual(["morning", "a", new Date(2026, 4, 26, 15, 30).getTime(), expect.any(HTMLElement)]);
    expect(document.body.querySelector(".notify-floating-date-picker")).toBeFalsy();
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("moves the notification picker date to today with the next whole hour", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false, notifyAt: new Date(2026, 4, 26, 15, 30).getTime() }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑通知时间")?.trigger("click");

    clickTeleportedNotifyAction("今天");
    await nextTick();

    expect(wrapper.getComponent({ name: "NDatePicker" }).props("value")).toBe(new Date(2026, 4, 25, 11).getTime());
    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    expect(wrapper.emitted("notify")?.[0]).toEqual([
      "morning",
      "a",
      new Date(2026, 4, 25, 11).getTime(),
      expect.any(HTMLElement),
    ]);
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("edits both kinds of preset from the picker without setting a reminder", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todos: { morning: [{ id: "a", text: "Test", done: false }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { NDatePicker: datePickerStub, NTooltip: tooltipStub, NModal: { props: ["show"], template: '<div v-if="show"><slot /></div>' } } },
    });
    await wrapper.get(".todo-notify-button").trigger("click");
    const buttons = document.body.querySelectorAll(".notify-panel-preset");
    buttons[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await nextTick();
    const numberInput = document.body.querySelector('input[type="number"]') as HTMLInputElement;
    numberInput.value = "45";
    numberInput.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    (Array.from(document.querySelectorAll(".notify-preset-settings-actions button")).find((button) => button.textContent?.trim() === "保存") as HTMLButtonElement).click();
    await nextTick();
    expect(wrapper.emitted("notifyPresetMinutesChange")?.[0]).toEqual([[45, 30, 60, 120, 240]]);
    expect(wrapper.emitted("notify")).toBeUndefined();
    buttons[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await nextTick();
    const hoursButton = Array.from(document.querySelectorAll<HTMLButtonElement>(".notify-preset-units button")).find((button) => button.textContent?.trim() === "小时")!;
    hoursButton.click();
    await nextTick();
    const duration = document.querySelector<HTMLInputElement>('.notify-preset-stepper input')!;
    expect(duration.value).toBe("0.25");
    duration.value = "2";
    duration.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    (Array.from(document.querySelectorAll<HTMLButtonElement>(".notify-preset-settings-actions button")).find((button) => button.textContent?.trim() === "保存"))!.click();
    await nextTick();
    expect(wrapper.emitted("notifyPresetMinutesChange")?.[1]).toEqual([[120, 30, 60, 120, 240]]);
    buttons[5].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await nextTick();
    const dayButtons = document.querySelectorAll<HTMLButtonElement>(".notify-preset-day-options button");
    expect(Array.from(dayButtons).map((button) => button.textContent?.trim())).toEqual(["今天", "明天"]);
    expect(dayButtons[0].getAttribute("aria-pressed")).toBe("true");
    expect(dayButtons[1].getAttribute("aria-pressed")).toBe("false");
    const timeColumns = document.querySelectorAll<HTMLElement>(".notify-preset-time-editor .notify-time-column");
    expect(timeColumns[0].querySelectorAll(".notify-time-option")).toHaveLength(24 * 5);
    expect(timeColumns[1].querySelectorAll(".notify-time-option")).toHaveLength(60 * 5);
    expect(timeColumns[1].querySelectorAll(".notify-time-option")[59].textContent?.trim()).toBe("59");
    expect(timeColumns[1].querySelectorAll(".notify-time-option")[60].textContent?.trim()).toBe("00");
    (Array.from(timeColumns[0].querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "07"))!.click();
    (Array.from(timeColumns[1].querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "30"))!.click();
    await nextTick();
    (Array.from(document.querySelectorAll(".notify-preset-settings-actions button")).find((button) => button.textContent?.trim() === "保存") as HTMLButtonElement).click();
    await nextTick();
    expect(wrapper.emitted("notifyPresetTimesChange")?.[0]).toEqual([["07:30", "12:00", "15:00", "18:00", "21:00"]]);
    const editorModal = wrapper.findAllComponents(NModal).find((modal) => modal.props("title") === "编辑预设时段");
    expect(editorModal?.props("show")).toBe(false);
    buttons[5].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await nextTick();
    const tomorrowButton = Array.from(document.querySelectorAll<HTMLButtonElement>(".notify-preset-day-options button")).find((button) => button.textContent?.trim() === "明天")!;
    tomorrowButton.click();
    await nextTick();
    expect(tomorrowButton.getAttribute("aria-pressed")).toBe("true");
    (Array.from(document.querySelectorAll(".notify-preset-settings-actions button")).find((button) => button.textContent?.trim() === "保存") as HTMLButtonElement).click();
    await nextTick();
    expect(wrapper.emitted("notifyPresetTimesChange")?.[1]).toEqual([["tomorrow:09:00", "12:00", "15:00", "18:00", "21:00"]]);
    wrapper.unmount();
  });

  it("commits time presets immediately using today by default and tomorrow when configured", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 22, 30));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: { morning: [{ id: "a", text: "Test", done: false }], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
        notifyPresetTimes: ["09:00", "tomorrow:12:00", "15:00", "18:00", "21:00"],
      },
      global: { stubs: { NDatePicker: datePickerStub, NTooltip: tooltipStub } },
    });
    await wrapper.get(".todo-notify-button").trigger("click");
    const buttons = document.body.querySelectorAll<HTMLButtonElement>(".notify-panel-preset");
    expect(buttons[5].textContent?.trim()).toBe("09:00");
    expect(buttons[6].textContent?.trim()).toBe("明 12:00");
    buttons[5].click();
    await nextTick();
    expect(document.body.querySelector(".notify-floating-date-picker")).toBeFalsy();
    expect(wrapper.emitted("notify")?.[0]).toEqual(["morning", "a", new Date(2026, 4, 25, 9, 0).getTime(), expect.any(HTMLElement)]);

    await wrapper.get(".todo-notify-button").trigger("click");
    const reopenedButtons = document.body.querySelectorAll<HTMLButtonElement>(".notify-panel-preset");
    reopenedButtons[6].click();
    await nextTick();
    expect(document.body.querySelector(".notify-floating-date-picker")).toBeFalsy();
    expect(wrapper.emitted("notify")?.[1]).toEqual(["morning", "a", new Date(2026, 4, 26, 12, 0).getTime(), expect.any(HTMLElement)]);
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("commits a quick preset deadline in one step", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10, 30));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");

    const pickerEl = document.body.querySelector(".notify-floating-date-picker") as HTMLElement | null;
    expect(pickerEl).toBeTruthy();
    expect(getTeleportedDatePickerText()).toContain("1 小时");

    const presetBtn = Array.from(pickerEl!.querySelectorAll(".notify-panel-preset"))
      .find((btn) => (btn as HTMLElement).textContent?.trim() === "1 小时") as HTMLButtonElement;
    presetBtn.click();
    await nextTick();
    expect(document.body.querySelector(".notify-floating-date-picker")).toBeFalsy();

    expect(wrapper.emitted("notify")?.[0]).toEqual([
      "morning",
      "a",
      new Date(2026, 4, 25, 11, 30).getTime(),
      expect.any(HTMLElement),
    ]);
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("keeps the selected hour and minute when switching dates", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false, notifyAt: new Date(2026, 4, 26, 15, 30).getTime() }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑通知时间")?.trigger("click");
    await wrapper.getComponent({ name: "NDatePicker" }).vm.$emit("update:value", new Date(2026, 4, 28, 8, 45).getTime());
    await nextTick();

    expect(wrapper.getComponent({ name: "NDatePicker" }).props("value")).toBe(new Date(2026, 4, 28, 15, 30).getTime());
    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    expect(wrapper.emitted("notify")?.[0]).toEqual([
      "morning",
      "a",
      new Date(2026, 4, 28, 15, 30).getTime(),
      expect.any(HTMLElement),
    ]);
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("allows changing only the notification time without changing the selected date", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false, notifyAt: new Date(2026, 4, 26, 15, 30).getTime() }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑通知时间")?.trigger("click");
    clickTeleportedNotifyTime(8, 45);
    await nextTick();

    expect(wrapper.getComponent({ name: "NDatePicker" }).props("value")).toBe(new Date(2026, 4, 26, 8, 45).getTime());
    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    expect(wrapper.emitted("notify")?.[0]).toEqual(["morning", "a", new Date(2026, 4, 26, 8, 45).getTime(), expect.any(HTMLElement)]);
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("saves a date picker selected notification value on save", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");
    await wrapper.getComponent({ name: "NDatePicker" }).vm.$emit("update:value", new Date(2026, 4, 30).getTime());
    clickTeleportedNotifyTime(15, 30);
    await nextTick();

    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    expect((wrapper.emitted("notify") ?? []).at(-1)).toEqual([
      "morning",
      "a",
      new Date(2026, 4, 30, 15, 30).getTime(),
      expect.any(HTMLElement),
    ]);
    expect(wrapper.emitted("star")).toBeUndefined();
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("can clear notification time from the editor", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false, notifyAt: new Date(2026, 4, 30, 15).getTime() }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑通知时间")?.trigger("click");
    clickTeleportedNotifyAction("清除");
    await nextTick();

    expect(wrapper.emitted("notify")?.[0]).toEqual(["morning", "a", undefined, expect.any(HTMLElement)]);
    expect((wrapper.emitted("notify")?.[0][3] as HTMLElement).classList.contains("todo-section")).toBe(true);
    expect(wrapper.emitted("star")).toBeUndefined();
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
  });

  it("opens the notification editor from the row alarm button", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "普通事项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.find(".todo-deadline-slot").exists()).toBe(false);
    expect(wrapper.get(".todo-notify-button").attributes("aria-label")).toBe("设置通知时间");

    await wrapper.get(".todo-notify-button").trigger("click");

    const picker = wrapper.getComponent({ name: "NDatePicker" });
    expect(picker.props("panel")).toBe(true);
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
  });

  it("saves next-day midnight notification times on save", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 25, 10));
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "跨天提醒", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".todo-notify-button").trigger("click");
    await wrapper.getComponent({ name: "NDatePicker" }).vm.$emit("update:value", new Date(2026, 4, 31).getTime());
    clickTeleportedNotifyTime(0, 15);
    await nextTick();

    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    expect((wrapper.emitted("notify") ?? []).at(-1)).toEqual([
      "morning",
      "a",
      new Date(2026, 4, 31, 0, 15).getTime(),
      expect.any(HTMLElement),
    ]);
    wrapper.unmount();
    vi.useRealTimers();
  });

  it("lets collapsed reminder sections stop consuming list height", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    const collapsedRule = styles.match(/\.todo-section\.is-collapsed \{([\s\S]*?)\}/)?.[1] ?? "";
    const compactCollapsedRule = styles.match(/\.todo-section\.is-compact\.is-collapsed \{([\s\S]*?)\}/)?.[1] ?? "";

    expect(collapsedRule).toContain("flex: 0 0 auto");
    expect(compactCollapsedRule).toContain("flex: 0 0 auto");
  });

  it("closes notification selection without changing the reminder", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await nextTick();

    expect(wrapper.emitted("star")).toBeUndefined();
    expect(wrapper.emitted("notify")).toBeUndefined();
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
  });

  it("closes notification selection from an outside click without changing the reminder", async () => {
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await nextTick();

    expect(wrapper.emitted("star")).toBeUndefined();
    expect(wrapper.emitted("notify")).toBeUndefined();
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
  });

  it("discards a picked notification time when the picker is dismissed by an outside click", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");

    // A manual minute pick remains a draft.
    (getLatestNotifyPickerElement()?.querySelectorAll(".notify-time-column.is-minute .notify-time-option")[30] as HTMLButtonElement | undefined)?.click();
    await nextTick();
    expect(wrapper.emitted("notify")).toBeUndefined();

    // Dismissing by an outside click discards the draft.
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await nextTick();
    expect(document.body.querySelector(".notify-floating-date-picker")).toBeFalsy();
    expect(wrapper.emitted("notify")).toBeUndefined();
    wrapper.unmount();
  });

  it("emits an un-star request with an anchor for already starred reminders", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "重点事项", done: false, starred: true, deadlineAt: 1779721200000 }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".todo-star-button").trigger("click");

    expect(wrapper.emitted("star")?.[0]).toEqual([
      { period: "morning", id: "a", starred: false, anchor: expect.any(HTMLElement) },
    ]);
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
  });

  it("emits star from the reminder context menu without opening notification time", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "普通事项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".todo-item").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设为重点")?.trigger("click");

    expect(wrapper.emitted("star")?.[0]).toEqual([
      { period: "morning", id: "a", starred: true, anchor: expect.any(HTMLElement) },
    ]);
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    wrapper.unmount();
  });

  it("keeps the today focus title read-only on double click and right click", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "重点事项", done: false, starred: true }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".today-focus-title").trigger("dblclick");
    expect(wrapper.find(".today-focus-heading .title-edit-input").exists()).toBe(false);
    await wrapper.get(".today-focus-title").trigger("contextmenu");
    expect(wrapper.find(".dropdown-option").exists()).toBe(false);
    expect(wrapper.emitted("titleUpdate")).toBeUndefined();
    wrapper.unmount();
  });

  it("opens the reminder context menu from today's focus items", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "重点事项", done: false, starred: true }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".today-focus-item").trigger("contextmenu");

    expect(wrapper.get(".today-focus-item").classes()).toContain("is-menu-selected");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "复制",
      "设为正在做",
      "添加子任务",
      "设置通知时间",
      "取消重点",
      "删除",
    ]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "删除")?.trigger("click");

    const removeEmitted = wrapper.emitted("remove")?.[0];
    expect(removeEmitted?.slice(0, 2)).toEqual(["morning", "a"]);
    // 删除确认的高亮锚点现在是待办行本身（今日聚焦行），不再是清单区域。
    expect((removeEmitted?.[2] as HTMLElement).classList.contains("today-focus-item")).toBe(true);
    wrapper.unmount();
  });

  it("opens a notification editor from today's focus context menu and preloads existing notification times", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [
            {
              id: "a",
              text: "重点事项",
              done: false,
              starred: true,
              notifyAt: new Date(2026, 4, 30, 18).getTime(),
              deadlineAt: new Date(2026, 4, 30, 9).getTime(),
            },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".today-focus-item").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toContain("编辑通知时间");

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑通知时间")?.trigger("click");
    const picker = wrapper.getComponent({ name: "NDatePicker" });

    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    expect(wrapper.find(".deadline-date-input").exists()).toBe(false);
    expect(picker.props("panel")).toBe(true);
    expect(picker.props("value")).toBe(new Date(2026, 4, 30, 18).getTime());

    clickTeleportedNotifyTime(12, 0);
    await nextTick();

    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    expect((wrapper.emitted("notify") ?? []).at(-1)).toEqual([
      "morning",
      "a",
      new Date(2026, 4, 30, 12).getTime(),
      expect.any(HTMLElement),
    ]);
    expect(wrapper.emitted("star")).toBeUndefined();
    wrapper.unmount();
  });

  it("places the reminder star action at the far right of the row", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false, notifyAt: new Date(2026, 4, 30, 12).getTime() }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const rowChildren = Array.from(wrapper.get(".todo-item").element.children).map((child) =>
      (child as HTMLElement).className,
    );

    expect(rowChildren[0]).toContain("todo-drag-handle");
    expect(rowChildren[1]).toContain("todo-checkbox");
    expect(rowChildren[2]).toContain("todo-input");
    expect(rowChildren[3]).toContain("todo-start-button");
    expect(rowChildren[4]).toContain("todo-deadline-slot");
    expect(rowChildren[5]).toContain("todo-star-button");
    expect(wrapper.get(".todo-item .todo-checkbox").attributes("tabindex")).toBe("-1");
    expect(wrapper.get(".todo-item .todo-input").attributes("tabindex")).toBe("-1");
    wrapper.unmount();
  });

  it("places the today focus star action at the far right of the row", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "重点事项", done: false, starred: true, notifyAt: new Date(2026, 4, 30, 12).getTime() }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const rowChildren = Array.from(wrapper.get(".today-focus-item").element.children).map((child) =>
      (child as HTMLElement).className,
    );

    expect(rowChildren[0]).toContain("todo-checkbox");
    expect(rowChildren[1]).toContain("today-focus-input");
    expect(rowChildren[2]).toContain("todo-start-button");
    expect(rowChildren[3]).toContain("todo-deadline-slot");
    expect(rowChildren[4]).toContain("todo-star-button");
    expect(wrapper.get(".today-focus-item .todo-checkbox").attributes("tabindex")).toBe("-1");
    expect(wrapper.get(".today-focus-item .today-focus-input").attributes("tabindex")).toBe("-1");
    wrapper.unmount();
  });

  it("keeps today focus notification time before the visible star column", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    const todoItemRule = styles.match(/\.todo-item \{([\s\S]*?)\}/)?.[1] ?? "";
    const todayFocusItemRule = styles.match(/\.today-focus-item \{([\s\S]*?)\}/)?.[1] ?? "";
    const todoInputSharedRule = styles.match(/\.todo-input,[\s\S]*?\.today-focus-input\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    const todayNotifyRule = styles.match(/\.today-focus-item \.todo-notify-button \{([\s\S]*?)\}/)?.[1] ?? "";
    const todayStarRule = styles.match(/\.today-focus-item \.todo-star-button \{([\s\S]*?)\}/)?.[1] ?? "";
    const todayNotifyWidthRule = styles.match(/\.today-focus-item\.has-notify \{([\s\S]*?)\}/)?.[1] ?? "";
    const deadlineLabelRule = ruleBodies(styles, ".todo-deadline-label").join("\n");

    expect(todoItemRule).toContain("align-items: center");
    expect(todayFocusItemRule).toContain("align-items: center");
    expect(todoInputSharedRule).toContain("box-sizing: border-box");
    expect(ruleBodies(styles, ".todo-input").join("\n")).toContain("padding: 0 9px");
    expect(todoInputSharedRule).toContain("text-overflow: ellipsis");
    expect(todoInputSharedRule).toContain("white-space: nowrap");
    expect(todayNotifyRule).toContain("grid-column: 3");
    expect(todayStarRule).toContain("grid-column: 4");
    expect(todayNotifyWidthRule).toContain("minmax(0, max-content)");
    expect(deadlineLabelRule).toContain("text-overflow: ellipsis");
    expect(ruleBodies(styles, ".todo-notify-button.has-time").join("\n")).toContain("padding: 0 8px 0 5px");
  });

  it("marks the triggered reminder row with a three-pulse notification flash class", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [
            { id: "a", text: "触发提醒", done: false },
            { id: "b", text: "普通提醒", done: false },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
        notificationFlashKeys: ["morning:a"],
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    const flashRule = styles.match(/\.todo-item\.is-notify-flashing,[\s\S]*?\.today-focus-item\.is-notify-flashing\s*\{(?<body>[^}]*)\}/)?.groups?.body ?? "";
    const flashKeyframesStart = styles.indexOf("@keyframes todo-notify-flash");
    const flashKeyframesEnd = styles.indexOf(".focus-companion", flashKeyframesStart);
    const flashKeyframes = styles.slice(flashKeyframesStart, flashKeyframesEnd);

    expect(wrapper.findAll(".todo-item")[0].classes()).toContain("is-notify-flashing");
    expect(wrapper.findAll(".todo-item")[1].classes()).not.toContain("is-notify-flashing");
    expect(flashRule).toContain("animation: todo-notify-flash");
    expect(flashRule).toContain("var(--motion-ease)");
    expect(flashRule).toContain("will-change: background-color, box-shadow");
    expect(flashRule).toContain("3");
    expect(flashKeyframes).toContain("background-color: transparent");
    expect(flashKeyframes).toContain("background-color: color-mix");
    expect(flashKeyframes).not.toContain("background: ");
    wrapper.unmount();
  });

  it("emits the todo section as the completion anchor", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const checkbox = wrapper.get(".todo-item .todo-checkbox");
    (checkbox.element as HTMLInputElement).checked = true;
    await checkbox.trigger("change");

    const emitted = wrapper.emitted("complete")?.[0];
    expect(emitted?.slice(0, 3)).toEqual(["morning", "a", true]);
    expect((emitted?.[3] as HTMLElement).classList.contains("todo-section")).toBe(true);
    wrapper.unmount();
  });

  it("emits the todo section as the focus anchor", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("focus");

    const emitted = wrapper.emitted("focus")?.[0];
    expect((emitted?.[0] as HTMLElement).classList.contains("todo-section")).toBe(true);
    wrapper.unmount();
  });

  it.each([false, true])("restarts the shared completion delay on every check and uncheck (focus=%s)", async (starred) => {
    vi.useFakeTimers();
    const todos: TodoMap = { morning: [
      { id: "a", text: "第一项", done: false, starred },
      { id: "b", text: "第二项", done: false, starred },
    ], noon: [], evening: [] };
    const wrapper = mount(TodoPanel, {
      props: { todos, titles: DEFAULT_TITLES, showCompleted: { morning: false, noon: false, evening: false } },
      global: { stubs: { NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const rowSelector = starred ? ".today-focus-item" : ".todo-item";
    let current = todos;
    const check = async (index: number, done: boolean) => {
      const checkbox = wrapper.findAll(`${rowSelector} .todo-checkbox`)[index];
      (checkbox.element as HTMLInputElement).checked = done;
      await checkbox.trigger("change");
      current = completeTodo(current, "morning", index === 0 ? "a" : "b", done);
      await wrapper.setProps({ todos: current });
    };
    try {
      await check(0, true);
      await vi.advanceTimersByTimeAsync(1000);
      await check(1, true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(wrapper.findAll(rowSelector)).toHaveLength(2);
      await check(1, false);
      await vi.advanceTimersByTimeAsync(1999);
      expect(wrapper.findAll(rowSelector)).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.findAll(rowSelector)).toHaveLength(1);
      expect(wrapper.get(`${rowSelector} input[data-todo-id]`).attributes("data-todo-id")).toBe("b");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it.each([false, true])("holds the newly checked family together until the completion delay ends (show completed=%s)", async (show) => {
    vi.useFakeTimers();
    stubTodoDialog();
    const todos: TodoMap = { morning: [
      { id: "p", text: "Plan", done: false, starred: true },
      { id: "a", text: "First", done: false, parentId: "p", starred: true },
      { id: "b", text: "Second", done: false, parentId: "p" },
      { id: "c", text: "Earlier", done: true, parentId: "p" },
      { id: "d", text: "Other", done: false },
    ] };
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todos, titles: DEFAULT_TITLES, showCompleted: { morning: show } },
    });
    try {
      const family = show ? ["Plan", "First", "Second", "Earlier"] : ["Plan", "First", "Second"];
      await wrapper.get('.todo-item[data-todo-id="p"] .todo-checkbox').setValue(true);
      expect(wrapper.emitted("complete")).toBeUndefined();
      expect(document.querySelector("dialog")?.textContent).toContain("全部完成");
      document.querySelector<HTMLButtonElement>('dialog button[type="submit"]')!.click();
      expect(wrapper.emitted("complete")?.[0].slice(0, 3)).toEqual(["morning", "p", true]);
      await wrapper.setProps({ todos: completeTodo(todos, "morning", "p", true) });
      expect(values(wrapper)).toEqual([...family, "Other"]);
      expect(wrapper.findAll(".todo-item .todo-checkbox:checked")).toHaveLength(family.length);
      expect(wrapper.findAll(".today-focus-item .todo-checkbox:checked")).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1999);
      expect(values(wrapper)).toEqual([...family, "Other"]);
      expect(wrapper.find(".todo-completed-divider").exists()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(values(wrapper)).toEqual(show ? ["Other", ...family] : ["Other"]);
      expect(wrapper.findAll(".today-focus-item")).toHaveLength(show ? 2 : 0);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("keeps a newly completed todo in place for 2 seconds before animated regrouping", async () => {
    vi.useFakeTimers();

    const Harness = defineComponent({
      components: { TodoPanel },
      setup() {
        const todos = ref<TodoMap>({
          morning: [
            { id: "a", text: "第一项", done: false },
            { id: "b", text: "第二项", done: false },
          ],
          noon: [],
          evening: [],
        });
        const complete = (period: TodoPeriod, id: string, done: boolean) => {
          todos.value = completeTodo(todos.value, period, id, done);
        };
        return { todos, complete, titles: DEFAULT_TITLES };
      },
      template: '<TodoPanel :todos="todos" :titles="titles" @complete="complete" />',
    });

    const wrapper = mount(Harness, {
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(values(wrapper)).toEqual(["第一项", "第二项"]);

    const input = wrapper.get(".todo-input");
    await input.trigger("focus");
    const checkbox = wrapper.get(".todo-checkbox");
    (checkbox.element as HTMLInputElement).checked = true;
    await checkbox.trigger("change");
    await nextTick();

    expect(values(wrapper)).toEqual(["第一项", "第二项"]);
    expect(wrapper.find(".todo-completed-divider").exists()).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(values(wrapper)).toEqual(["第一项", "第二项"]);
    await input.trigger("blur");
    await vi.advanceTimersByTimeAsync(1999);
    expect(values(wrapper)).toEqual(["第一项", "第二项"]);
    expect(wrapper.find(".todo-completed-divider").exists()).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await nextTick();

    expect(values(wrapper)).toEqual(["第二项", "第一项"]);
    expect(wrapper.find(".todo-completed-divider").exists()).toBe(true);
    expect(wrapper.find(".todo-list.todo-move").exists()).toBe(true);

    wrapper.unmount();
    vi.useRealTimers();
  });

  it("does not create a reminder from blank space: creates a new blank todo when a non-empty list blank area is clicked after completing an item", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const checkbox = wrapper.get(".todo-checkbox");
    (checkbox.element as HTMLInputElement).checked = true;
    await checkbox.trigger("change");
    await wrapper.get('[data-testid="todo-list-morning"]').trigger("click");

    expect(wrapper.emitted("complete")?.[0].slice(0, 3)).toEqual(["morning", "a", true]);
    expect(wrapper.emitted("create")).toBeUndefined();
    wrapper.unmount();
  });

  it("does not create a reminder from blank space: creates a blank todo from a single click on non-empty blank list space", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: true }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('[data-testid="todo-list-morning"]').trigger("click");

    expect(wrapper.emitted("create")).toBeUndefined();
    wrapper.unmount();
  });

  it("keeps existing todo text readonly until the input is clicked", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const input = wrapper.get("input.todo-input");

    expect(input.attributes("readonly")).toBeDefined();

    await input.trigger("click");

    expect(input.attributes("readonly")).toBeUndefined();
    wrapper.unmount();
  });

  it("enters edit mode while preserving selected reminder text", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const input = wrapper.get("input.todo-input").element as HTMLInputElement;
    const selectSpy = vi.spyOn(input, "select");

    const inputWrapper = wrapper.get("input.todo-input");
    input.setSelectionRange(1, 3);
    await inputWrapper.trigger("click");
    await wrapper.vm.$nextTick();

    expect(selectSpy).not.toHaveBeenCalled();
    expect(inputWrapper.attributes("readonly")).toBeUndefined();
    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(3);
    wrapper.unmount();
  });

  it("allows selecting reminder text after it is already being edited", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;

    await inputWrapper.trigger("click");
    input.setSelectionRange(1, 3);
    await inputWrapper.trigger("click");
    await wrapper.vm.$nextTick();

    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(3);
    wrapper.unmount();
  });

  it("keeps the caret at the original clicked position when click editing a reminder", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const input = wrapper.get("input.todo-input").element as HTMLInputElement;

    input.setSelectionRange(3, 3);
    await wrapper.get("input.todo-input").trigger("mouseup");
    input.setSelectionRange(3, 3);
    await wrapper.get("input.todo-input").trigger("click");
    await wrapper.vm.$nextTick();

    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(3);
    wrapper.unmount();
  });

  it("keeps a focused blank todo editable after the first character is entered", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("focus");
    await wrapper.setProps({
      todos: {
        morning: [{ id: "a", text: "第", done: false }],
        noon: [],
        evening: [],
      },
    });

    expect(wrapper.get("input.todo-input").attributes("readonly")).toBeUndefined();
    wrapper.unmount();
  });

  it("keeps new todo inputs visually empty instead of showing the old placeholder", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.get("input.todo-input").attributes("placeholder")).toBeUndefined();
    wrapper.unmount();
  });

  it("opens the usage guide from blank reminder area context menus", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-panel').trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "Tips")?.trigger("click");

    expect(wrapper.emitted("guide")?.[0]).toEqual(["todos", expect.any(HTMLElement), true]);
    wrapper.unmount();
  });

  it("uses compact reminder item context menus", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [
            { id: "a", text: "第一项", done: false },
            { id: "b", text: "第二项", done: false },
            { id: "c", text: "第三项", done: false },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.findAll(".todo-item")[1].trigger("contextmenu");

    expect(wrapper.findAll(".todo-item")[1].classes()).toContain("is-menu-selected");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "复制",
      "设为正在做",
      "添加子任务",
      "设置通知时间",
      "设为重点",
      "删除",
    ]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设为重点")?.trigger("click");
    expect(wrapper.emitted("star")?.[0]).toEqual([
      { period: "morning", id: "b", starred: true, anchor: expect.any(HTMLElement) },
    ]);
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    await wrapper.findAll(".todo-item")[1].trigger("contextmenu");

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "复制")?.trigger("click");
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith("第二项");
    expect(wrapper.findAll(".todo-item")[1].classes()).not.toContain("is-menu-selected");

    wrapper.unmount();
  });

  it("reserves the sticky focus heading and prevents fullscreen reordering from undoing keyboard scrolling", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    expect(ruleBodies(styles, ".todo-content-scroll > .todo-focus-region > .today-focus-section").join("\n"))
      .toContain("scroll-padding-top: var(--desk-group-heading-height");
    expect(ruleBodies(styles, ".todo-list-shell > .todo-list-scrollbar").join("\n")).toContain("overflow-anchor: none");
  });

  it.each([false, true])("keeps the full row in view with ArrowUp and ArrowDown (fullscreen %s)", async (fullscreen) => {
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: {
        todos: {
          morning: [
            { id: "a", text: "第一项", done: false },
            { id: "b", text: "第二项", done: false },
            { id: "c", text: "第三项", done: false },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    if (fullscreen) {
      await wrapper.get('.todo-section[data-list-id="morning"] .todo-section-menu-button').trigger("click");
      await wrapper.get('[data-key="focus-list"]').trigger("click");
      expect(wrapper.get(".todo-panel").classes()).toContain("is-group-fullscreen");
    }
    const inputs = wrapper.findAll("input.todo-input");
    const middleRow = inputs[1].element.closest<HTMLElement>(".todo-item")!;
    middleRow.scrollIntoView = vi.fn();

    await inputs[0].trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(document.activeElement).toBe(inputs[1].element);
    expect(middleRow.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });

    await inputs[1].trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(document.activeElement).toBe(inputs[2].element);

    await inputs[2].trigger("keydown", { key: "ArrowUp" });
    await nextTick();
    expect(document.activeElement).toBe(inputs[1].element);
    expect(middleRow.scrollIntoView).toHaveBeenCalledTimes(2);

    wrapper.unmount();
  });

  it("moves focus between today focus reminders with arrow keys", async () => {
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: {
        todos: {
          morning: [
            { id: "a", text: "重点一", done: false, starred: true },
            { id: "b", text: "重点二", done: false, starred: true },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    const inputs = wrapper.findAll("input.today-focus-input");
    expect(inputs).toHaveLength(2);
    const destination = inputs[1].element.closest<HTMLElement>(".today-focus-item")!;
    destination.scrollIntoView = vi.fn();

    await inputs[0].trigger("keydown", { key: "ArrowDown" });
    await nextTick();

    expect(document.activeElement).toBe(inputs[1].element);
    expect(destination.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    wrapper.unmount();
  });

  it("uses Tab and Shift+Tab to nest and lift without changing the caret or the text", async () => {
    const todos = ref<TodoMap>({ morning: [
      { id: "a", text: "任务", done: false },
      { id: "b", text: "提醒事项", done: false },
    ] });
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: {
        todos: todos.value, titles: DEFAULT_TITLES,
        onNest: (period, id, parentId) => {
          todos.value = nestTodo(todos.value, period, id, parentId);
          void wrapper.setProps({ todos: todos.value });
        },
      },
    });
    await wrapper.get("input.todo-input").trigger("keydown", { key: "Tab" });
    expect(wrapper.emitted("nest")).toBeUndefined();
    const input = wrapper.get<HTMLInputElement>('input[data-todo-id="b"]');
    input.element.focus();
    input.element.setSelectionRange(2, 2);
    await input.trigger("keydown", { key: "Tab" });
    await nextTick();
    expect(wrapper.get(".is-subtask input.todo-input").element).toBe(input.element);
    expect(input.element.selectionStart).toBe(2);
    expect(input.element.value).toBe("提醒事项");
    expect(wrapper.get(".step-toggle").text()).toBe("0/1");
    await input.trigger("keydown", { key: "Tab", shiftKey: true });
    expect(wrapper.find(".is-subtask").exists()).toBe(false);
    expect(wrapper.emitted("update")).toBeUndefined();
    wrapper.unmount();
  });

  it("emphasizes only parents, including folded and pinned copies, until their last step is removed", async () => {
    const parent = { id: "p", text: "Plan", done: false, starred: true };
    const step = { id: "s", text: "Step", done: false, parentId: "p", starred: true };
    const single = { id: "a", text: "Alone", done: false };
    const wrapper = mount(TodoPanel, {
      props: { todos: { morning: [parent, step, single] }, titles: DEFAULT_TITLES },
    });
    const emphasized = () => wrapper.findAll(".has-subtasks :is(.todo-input, .today-focus-input)").map(input => input.attributes("data-todo-id"));
    expect(emphasized()).toEqual(["p", "p"]);
    await wrapper.setProps({ todos: { morning: [{ ...parent, folded: true }, step, single] } });
    expect(emphasized()).toEqual(["p", "p"]);
    await wrapper.setProps({ todos: { morning: [parent, single] } });
    expect(emphasized()).toEqual([]);
    wrapper.unmount();
  });

  it("offers Start before the alarm and in the menu for top-level reminders only", async () => {
    const parent = { id: "p", text: "Plan", done: false };
    const child = { id: "c", parentId: "p", text: "Step", starred: true, done: false };
    const morning = [parent, child, { ...parent, id: "blank", text: " " },
      { ...parent, id: "done", done: true }, { ...parent, id: "single", starred: true }];
    const wrapper = mount(TodoPanel, {
      props: { todos: { morning }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    expect(wrapper.findAll(".todo-start-button")).toHaveLength(3);
    for (const row of [".today-focus-item:not([data-parent])", '.todo-item[data-todo-id="single"]', '.todo-item[data-todo-id="p"]']) {
      const start = wrapper.get(row).get(".todo-start-button");
      expect(start.attributes("aria-label")).toBe("设为正在做");
      expect(start.element.nextElementSibling?.matches(".todo-notify-button")).toBe(true);
      await start.trigger("click");
    }
    expect(wrapper.get('.todo-item[data-todo-id="p"] .todo-notify-button + .todo-star-button + .step-toggle').text()).toBe("0/1");
    for (const row of [".today-focus-item[data-parent]", '.todo-item[data-todo-id="c"] .todo-input']) {
      await wrapper.get(row).trigger("contextmenu");
      expect(wrapper.find('[data-key="lift"]').exists()).toBe(true);
      expect(wrapper.find('[data-key="current"]').exists()).toBe(false);
    }
    await wrapper.get('.todo-item[data-todo-id="p"]').trigger("contextmenu");
    expect(wrapper.get('[data-key="current"]').text()).toBe("设为正在做");
    await wrapper.get('[data-key="current"]').trigger("click");
    expect(wrapper.emitted("current")).toEqual(["single", "single", "p", "p"].map(id => ["morning", id]));
    await wrapper.setProps({ todos: { morning: [{ ...parent, current: true }, child] } });
    expect(wrapper.find(".todo-start-button").exists()).toBe(false);
    await wrapper.get(".current-title").trigger("contextmenu");
    expect(wrapper.get('[data-key="current"]').text()).toBe("停止专注");
    await wrapper.get('[data-key="current"]').trigger("click");
    expect(wrapper.emitted("current")?.at(-1)).toEqual(["morning", undefined]);
    wrapper.unmount();
  });

  it("keeps completion separate from editing and adds steps from the current card and its empty space", async () => {
    stubTodoDialog();
    const task = { id: "p", text: "Ship", done: false, current: true };
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todos: { morning: [task] }, titles: DEFAULT_TITLES },
    });
    const card = wrapper.get(".current-task");
    await card.get(".current-title .todo-input").trigger("click");
    expect(card.find("label").exists()).toBe(false);
    expect(card.get(".todo-drag-handle").attributes("draggable")).toBe("true");
    expect(wrapper.emitted("complete")).toBeUndefined();
    await card.get(".current-add").trigger("click");
    expect(wrapper.emitted("create")?.[0]).toEqual(["morning", undefined, "p", "current"]);
    await card.trigger("click");
    expect(wrapper.emitted("create")).toHaveLength(2);
    await card.get(".current-title .todo-checkbox").setValue(true);
    await nextTick();
    expect(wrapper.emitted("complete")).toBeUndefined();
    expect(document.querySelector("dialog")?.textContent).toContain("确认完成当前任务");
    (document.querySelector("dialog button") as HTMLButtonElement).click();
    await nextTick();
    expect(wrapper.emitted("complete")).toBeUndefined();
    await card.get(".current-title .todo-checkbox").setValue(true);
    await nextTick();
    document.querySelector<HTMLButtonElement>('dialog button[type="submit"]')?.click();
    await nextTick();
    expect(wrapper.emitted("complete")?.[0].slice(0, 3)).toEqual(["morning", "p", true]);
    wrapper.unmount();
  });

  it("fills the reminder panel when starting another task and respects manual return while editing", async () => {
    const a = { id: "a", text: "First", done: false };
    const b = { id: "b", text: "Second", done: false };
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todos: { morning: [a, b] }, titles: DEFAULT_TITLES },
    });
    const setRows = (morning: TodoMap[string]) => wrapper.setProps({ todos: { morning } });
    const list = wrapper.get(".todo-content-scroll");
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.assign(list.element, { animate });
    expect(list.isVisible()).toBe(true);
    await setRows([{ ...a, current: true }, b]);
    expect(wrapper.get(".current-task").classes()).toContain("is-focused");
    expect(list.isVisible()).toBe(false);
    await wrapper.get(".current-task .current-label").trigger("click");
    expect(animate).toHaveBeenCalledTimes(1);
    await setRows([{ ...a, text: "Edited", current: true }, b]);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(list.isVisible()).toBe(true);
    await setRows([a, { ...b, current: true }]);
    expect(list.isVisible()).toBe(false);
    await setRows([a, b]);
    expect(animate).toHaveBeenCalledTimes(2);
    expect(list.isVisible()).toBe(true);
    wrapper.unmount();
  });

  it("restores the chosen reminder view per workspace, including Escape and a fresh start", async () => {
    const task = { id: "same", text: "Plan", done: false, current: true };
    const props = { workspaceId: "remember-a", todos: { morning: [task] }, titles: DEFAULT_TITLES };
    const panel = () => mount(TodoPanel, { props, attachTo: document.body });
    let wrapper = panel();
    const allVisible = () => wrapper.get(".todo-content-scroll").isVisible();
    try {
      expect(allVisible()).toBe(false);
      await wrapper.get(".current-label").trigger("click");
      wrapper.unmount();
      wrapper = panel();
      expect(allVisible()).toBe(true);
      await wrapper.setProps({ workspaceId: "remember-b" });
      expect(allVisible()).toBe(false);
      await wrapper.setProps({ workspaceId: props.workspaceId });
      expect(allVisible()).toBe(true);
      await wrapper.get(".current-label").trigger("click");
      wrapper.unmount();
      wrapper = panel();
      expect(allVisible()).toBe(false);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await nextTick();
      wrapper.unmount();
      wrapper = panel();
      expect(allVisible()).toBe(true);
      await wrapper.setProps({ todos: { morning: [{ ...task, current: false }] } });
      await wrapper.setProps({ todos: props.todos });
      expect(allVisible()).toBe(false);
      wrapper.unmount();
      wrapper = panel();
      expect(allVisible()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it.each(["zh", "en"] as const)("keeps one editable current row in all reminders and restores the pin on stop (%s)", async language => {
    const task = { id: "p", text: "Complete the weekend guide by the sea", done: false, starred: true, current: true, notifyAt: Date.now() + 3600000 };
    const other = { id: "q", text: "Other", starred: true, done: false };
    const wrapper = mount(TodoPanel, {
      props: { todos: { morning: [task, other] }, titles: DEFAULT_TITLES, language },
    });
    const back = wrapper.get(".current-label");
    expect(back.text()).toBe(language === "zh" ? "全部提醒" : "All reminders");
    const title = wrapper.get<HTMLTextAreaElement>(".current-title textarea.todo-input");
    expect(title.element.value).toBe(task.text);
    expect(wrapper.find(".current-title .todo-deadline-slot").exists()).toBe(true);
    await title.trigger("click");
    await title.setValue("A revised\ntitle");
    expect(title.element.value).toBe("A revised title");
    expect(wrapper.emitted("update")?.[0]).toEqual(["morning", "p", "A revised title"]);
    await back.trigger("click");
    expect(wrapper.emitted("current")).toBeUndefined();
    expect(wrapper.find(".current-body").exists()).toBe(false);
    expect(wrapper.get(".current-label").text()).toBe(language === "zh" ? "回到正在做" : "Resume task");
    expect(wrapper.findAll('[data-todo-id="p"].todo-input')).toHaveLength(1);
    expect(wrapper.findAll(".today-focus-input").map(row => row.attributes("data-todo-id"))).toEqual(["q"]);
    await wrapper.setProps({ todos: { morning: [task] } });
    expect(wrapper.find(".today-focus-section").exists()).toBe(false);
    await wrapper.get(".current-label").trigger("click");
    expect(wrapper.get(".current-body").isVisible()).toBe(true);
    await wrapper.get(".current-task header button:last-child").trigger("click");
    expect(wrapper.emitted("current")?.[0]).toEqual(["morning"]);
    await wrapper.setProps({ todos: { morning: [{ ...task, current: false }] } });
    expect(wrapper.get(".today-focus-input").attributes("data-todo-id")).toBe("p");
    wrapper.unmount();
  });

  it("transitions the first and subsequent steps in the current card", async () => {
    const task = { id: "p", text: "Plan", done: false, current: true };
    const wrapper = mount(TodoPanel, {
      props: { todos: { morning: [task] }, titles: DEFAULT_TITLES },
      global: { stubs: { TransitionGroup: false } },
    });
    const list = wrapper.get(".current-steps").element;
    const rows = [task] as TodoMap[string];
    for (const id of ["first", "second"]) {
      rows.push({ id, text: id, done: false, parentId: task.id });
      await wrapper.setProps({ todos: { morning: [...rows] } });
      expect(wrapper.get(".current-steps").element).toBe(list);
      expect(wrapper.get(`.current-steps li[data-todo-id="${id}"]`).classes()).toContain("todo-move-enter-active");
    }
    wrapper.unmount();
  });

  it("keeps a single close control on the right and always appends steps from the current card", async () => {
    const wrapper = mount(TodoPanel, {
      props: { titles: DEFAULT_TITLES, todos: { morning: [
        { id: "p", text: "Plan", done: false, current: true },
        { id: "one", text: "Start", done: false, parentId: "p" },
        { id: "two", text: "Finish", done: true, parentId: "p" },
      ] } },
    });
    const card = wrapper.get(".current-task");
    expect(card.findAll("header .spacer ~ button")).toHaveLength(1);
    expect(card.find(".is-next").exists()).toBe(false);
    const first = card.get(".current-steps .todo-input");
    await first.trigger("click");
    await first.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("create")?.[0]).toEqual(["morning", undefined, "p", "current"]);
    await card.get("header button:last-child").trigger("click");
    expect(wrapper.emitted("current")?.[0]).toEqual(["morning"]);
    expect(wrapper.emitted("remove")).toBeUndefined();
    wrapper.unmount();
  });

  it("places the current task progress and chevron after the time and star", async () => {
    const task = { id: "p", text: "Plan", done: false, current: true, notifyAt: Date.now() + 3600000 };
    const step = { id: "a", text: "Step", done: false, parentId: "p" };
    const wrapper = mount(TodoPanel, { props: { todos: { morning: [task, step] }, titles: DEFAULT_TITLES } });
    await wrapper.get(".current-label").trigger("click");
    const toggle = wrapper.get(".is-current-task .todo-notify-button + .todo-star-button + .step-toggle");
    expect(toggle.text()).toBe("0/1");
    expect(toggle.element.lastChild?.nodeName).toBe("svg");
    await toggle.trigger("click");
    expect(wrapper.emitted("details")?.[0]).toEqual(["morning", "p", { folded: true }]);
    wrapper.unmount();
  });

  it("only reorders steps inside the current task, including drops in the space below", async () => {
    const todos = { morning: [
      { id: "p", text: "Plan", done: false, current: true },
      { id: "a", text: "First", done: false, parentId: "p" },
      { id: "b", text: "Second", done: false, parentId: "p" },
      { id: "c", text: "Third", done: false, parentId: "p" },
      { id: "outside", text: "Outside", done: false },
    ] };
    const wrapper = mount(TodoPanel, { props: { todos, titles: DEFAULT_TITLES } });
    const card = wrapper.get(".current-task");
    const drop = async (from: string, target: string) => {
      const handle = card.get(`[data-todo-id="${from}"] .todo-drag-handle`);
      await handle.trigger("dragstart");
      expect(card.get(".current-add").text()).toBe("添加子任务");
      await card.get(target).trigger("drop", { clientY: 60 });
      await handle.trigger("dragend");
      expect(wrapper.emitted("nest")).toBeUndefined();
      const args = wrapper.emitted("treeDrop")!.at(-1) as [{ period: string; id: string }, string, string?, string?];
      expect(args[3]).toBe("p");
      return dropTodo(todos, ...args).morning.map(item => [item.id, item.parentId]);
    };
    for (const target of [".current-body", ".current-add", ".current-steps", '.todo-item[data-todo-id="c"]']) {
      expect(await drop("a", target)).toEqual([["p", undefined], ["b", "p"], ["c", "p"], ["a", "p"], ["outside", undefined]]);
    }
    expect(await drop("c", ".current-title")).toEqual([["p", undefined], ["c", "p"], ["a", "p"], ["b", "p"], ["outside", undefined]]);
    wrapper.unmount();
  });

  it("highlights a root and appends a child on its center, keeping its edges for sorting", async () => {
    const todos = { morning: [
      { id: "p", text: "Parent", done: false, folded: true },
      { id: "a", text: "First", done: false, parentId: "p" },
      { id: "b", text: "Outside", done: false },
      { id: "c", text: "Done", done: true },
    ] };
    const wrapper = mount(TodoPanel, { props: { todos, titles: DEFAULT_TITLES, showCompleted: { morning: true } } });
    const row = (id: string) => wrapper.get(`.todo-list [data-todo-id="${id}"]`);
    for (const id of ["p", "b", "c"]) {
      vi.spyOn(row(id).element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40, 300, 40));
    }
    const handle = row("b").get(".todo-drag-handle");
    await handle.trigger("dragstart");
    await row("p").trigger("dragover", { clientY: 60 });
    expect(row("p").attributes("data-drop-parent")).toBeDefined();
    await row("p").trigger("dragover", { clientY: 43 });
    expect(row("p").attributes("data-drop-parent")).toBeUndefined();
    await row("c").trigger("dragover", { clientY: 60 });
    expect(row("c").attributes("data-drop-parent")).toBeUndefined();
    await row("p").trigger("drop", { clientY: 60 });
    const args = wrapper.emitted("treeDrop")![0] as [{ period: string; id: string }, string, string?, string?];
    expect(dropTodo(todos, ...args).morning).toMatchObject([
      { id: "p", folded: false }, { id: "a", parentId: "p" }, { id: "b", parentId: "p" }, { id: "c" },
    ]);
    await handle.trigger("dragend");
    await row("p").get(".todo-drag-handle").trigger("dragstart");
    await row("b").trigger("dragover", { clientY: 60 });
    expect(row("b").attributes("data-drop-parent")).toBeUndefined();
    wrapper.unmount();
  });

  it("uses the row under the pointer for sibling sorting, lifting and nesting, independent of x", async () => {
    const todos = { morning: [
      { id: "p", text: "Parent", done: false },
      { id: "a", text: "First", done: false, parentId: "p" },
      { id: "b", text: "Second", done: false, parentId: "p" },
      { id: "c", text: "Outside", done: false },
    ] };
    const wrapper = mount(TodoPanel, { props: { todos, titles: DEFAULT_TITLES } });
    const list = wrapper.get(".todo-list");
    vi.spyOn(list.element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 176));
    const rows = list.findAll(".todo-item");
    for (const row of rows) vi.spyOn(row.element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 44));
    const drop = async (from: number, to: number, clientX: number, clientY: number) => {
      await rows[from].get(".todo-drag-handle").trigger("dragstart");
      await rows[to].trigger("drop", { clientX, clientY });
      const args = wrapper.emitted("treeDrop")!.at(-1) as [{ period: string; id: string }, string, string?, string?];
      return dropTodo(todos, ...args).morning.map(item => [item.id, item.parentId]);
    };
    for (const x of [5, 240]) {
      expect(await drop(2, 1, x, 4)).toEqual([["p", undefined], ["b", "p"], ["a", "p"], ["c", undefined]]);
      expect(await drop(1, 2, x, 40)).toEqual([["p", undefined], ["b", "p"], ["a", "p"], ["c", undefined]]);
      expect((await drop(1, 3, x, 40)).at(-1)).toEqual(["a", undefined]);
      expect((await drop(3, 1, x, 40))[2]).toEqual(["c", "p"]);
    }
    wrapper.unmount();
  });

  it("shows pinned child context, current step and parent progress even when folded", async () => {
    const morning = [
      { id: "p", text: "Ship", goal: "Publish a demo", done: false, current: true, folded: true },
      { id: "one", text: "Build", done: true, parentId: "p" },
      { id: "two", text: "Test", done: false, parentId: "p", starred: true },
    ];
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todos: { morning }, titles: DEFAULT_TITLES, language: "en", notificationFlashKeys: ["morning:two"] },
    });
    expect(wrapper.findAll(".todo-sections .todo-item")).toHaveLength(1);
    expect(wrapper.get(".todo-sections .todo-item").classes()).toContain("is-notify-flashing");
    expect(wrapper.get(".step-parent").text()).toBe("Ship");
    expect(wrapper.get(".step-toggle").text()).toBe("1/2");
    await wrapper.get(".step-toggle").trigger("click");
    expect(wrapper.emitted("details")?.[0]).toEqual(["morning","p",{ folded: false }]);
    expect(wrapper.text()).not.toContain("Publish a demo");
    expect(wrapper.find('[aria-label="Edit goal"]').exists()).toBe(false);
    expect(wrapper.get<HTMLInputElement>('[aria-current="step"] .todo-input').element.value).toBe("Test");
    expect(wrapper.get(".todo-content-scroll").isVisible()).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(wrapper.get(".todo-content-scroll").isVisible()).toBe(true);
    await wrapper.get(".current-label").trigger("click");
    expect(wrapper.get(".todo-content-scroll").isVisible()).toBe(false);
    await wrapper.get('[aria-current="step"] .todo-checkbox').setValue(true);
    expect(wrapper.emitted("complete")?.[0].slice(0,3)).toEqual(["morning","two",true]);
    await wrapper.setProps({ todos: { morning: [] } });
    expect(wrapper.find(".current-task").exists()).toBe(false);
    wrapper.unmount();
  });

  it("splits a reminder into two items when Shift+Enter is pressed in the middle of editable text", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;

    await inputWrapper.trigger("click");
    input.setSelectionRange(2, 2);
    await inputWrapper.trigger("keydown", { key: "Enter", shiftKey: true });

    expect(wrapper.emitted("split")?.[0]).toEqual(["morning", "a", "第一", "项内容"]);
    wrapper.unmount();
  });

  it("creates a blank reminder without changing the current text with Enter", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: { Button: true, Dropdown: dropdownStub, NNDropdown: dropdownStub, NTooltip: tooltipStub },
      },
    });

    await wrapper.get("input.todo-input").trigger("click");
    (wrapper.get("input.todo-input").element as HTMLInputElement).setSelectionRange(2, 2);
    await wrapper.get("input.todo-input").trigger("keydown", { key: "Enter" });

    expect(wrapper.emitted("create")?.[0]).toEqual(["morning", "a"]);
    expect(wrapper.emitted("split")).toBeUndefined();
    expect(wrapper.emitted("update")).toBeUndefined();
    expect((wrapper.get("input.todo-input").element as HTMLInputElement).value).toBe("第一项内容");
    wrapper.unmount();
  });

  it("shows a shortcut icon for the first link in a reminder", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "查看 https://example.com/docs。", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: { Button: true, Dropdown: dropdownStub, Icon: true, NNDropdown: dropdownStub, NIcon: true, NTooltip: tooltipStub },
      },
    });

    const link = wrapper.get(".todo-link-button");
    expect(link.attributes("href")).toBe("https://example.com/docs");
    expect(link.attributes("target")).toBe("_blank");
    expect(link.attributes("rel")).toBe("noopener noreferrer");
    expect(link.attributes("aria-label")).toBe("打开提醒中的链接");
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    expect(styles).toMatch(/\.todo-item\.has-link \.todo-star-button\s*\{[^}]*grid-column:\s*6/s);
    expect(styles).toMatch(/\.today-focus-item\.has-link \.todo-star-button\s*\{[^}]*grid-column:\s*5/s);
    wrapper.unmount();
  });

  it("does not split reminders while Chinese IME composition is confirming with Enter", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "中文输入", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const inputWrapper = wrapper.get("input.todo-input");

    await inputWrapper.trigger("click");
    await inputWrapper.trigger("keydown", { key: "Enter", isComposing: true });
    await inputWrapper.trigger("keydown", { key: "Enter", keyCode: 229 });

    expect(wrapper.emitted("split")).toBeUndefined();
    wrapper.unmount();
  });

  it("only starts dragging reminders from the row handle and keeps text selectable", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.get(".todo-item").attributes("draggable")).toBeUndefined();
    expect(wrapper.get(".todo-input").attributes("draggable")).toBe("false");
    expect(wrapper.get(".todo-drag-handle").attributes("draggable")).toBe("true");

    await wrapper.get(".todo-drag-handle").trigger("dragstart", {
      dataTransfer: { effectAllowed: "", setData: vi.fn() },
    });
    expect(wrapper.get(".todo-item").classes()).toContain("is-menu-selected");

    await wrapper.get(".todo-drag-handle").trigger("dragend");
    expect(wrapper.get(".todo-item").classes()).not.toContain("is-menu-selected");

    wrapper.unmount();
  });

  it("uses the full reminder row as the drag preview instead of only the handle", async () => {
    const setDragImage = vi.fn();
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "拖动时看见这段文字", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".todo-drag-handle").trigger("dragstart", {
      dataTransfer: { effectAllowed: "", setData: vi.fn(), setDragImage },
    });

    expect(setDragImage).toHaveBeenCalledWith(wrapper.get(".todo-item").element, 0, 0);

    wrapper.unmount();
  });

  it("keeps the reminder item highlighted while editing or dragging it", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [
            { id: "a", text: "第一项", done: false },
            { id: "b", text: "第二项", done: false },
          ],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.findAll(".todo-input")[1].trigger("click");

    expect(wrapper.findAll(".todo-item")[1].classes()).toContain("is-editing");
    expect(wrapper.findAll(".todo-item")[1].classes()).not.toContain("is-menu-selected");

    await wrapper.findAll(".todo-input")[1].trigger("blur");
    await wrapper.findAll(".todo-drag-handle")[1].trigger("dragstart");

    expect(wrapper.findAll(".todo-item")[1].classes()).toContain("is-menu-selected");

    await wrapper.findAll(".todo-drag-handle")[1].trigger("dragend");

    expect(wrapper.findAll(".todo-item")[1].classes()).not.toContain("is-menu-selected");

    wrapper.unmount();
  });

  it("copies the full reminder text from the item context menu", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const inputWrapper = wrapper.get("input.todo-input");

    await inputWrapper.trigger("contextmenu");

    expect(wrapper.get(".todo-item").classes()).toContain("is-menu-selected");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "复制",
      "设为正在做",
      "添加子任务",
      "设置通知时间",
      "设为重点",
      "删除",
    ]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "复制")?.trigger("click");
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("第一项内容");
    wrapper.unmount();
  });

  it("cuts only the selected reminder text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const wrapper = mount(TodoPanel, {
      props: { todos: { morning: [{ id: "a", text: "hello world", done: false }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Button: true, Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const input = wrapper.get("input.todo-input");
    (input.element as HTMLInputElement).setSelectionRange(0, 5);
    await input.trigger("select");
    await input.trigger("contextmenu");
    const options = wrapper.findAll(".dropdown-option");
    expect(options.slice(0, 2).map((option) => option.text())).toEqual(["剪切", "复制"]);
    await options[0].trigger("click");
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("hello"));
    await vi.waitFor(() => expect(wrapper.emitted("update")?.at(-1)).toEqual(["morning", "a", " world"]));
    wrapper.unmount();
  });

  it("keeps reminder actions available when clipboard APIs are unavailable", async () => {
    Object.assign(navigator, { clipboard: undefined });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const input = wrapper.get("input.todo-input").element as HTMLInputElement;
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 12,
      clientY: 16,
    });

    input.dispatchEvent(event);
    await wrapper.vm.$nextTick();

    expect(event.defaultPrevented).toBe(true);
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "复制",
      "设为正在做",
      "添加子任务",
      "设置通知时间",
      "设为重点",
      "删除",
    ]);
    wrapper.unmount();
  });

  it("falls back to the browser copy command when reminder copy is denied", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("clipboard denied"));
    const execCommand = vi.fn().mockReturnValue(true);
    Object.assign(navigator, { clipboard: { writeText } });
    Object.assign(document, { execCommand });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "复制")?.trigger("click");
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("第一项内容");
    expect(execCommand).toHaveBeenCalledWith("copy");
    wrapper.unmount();
  });

  it.each([
    [1, 1, "第粘贴一项"],
    [1, 2, "第粘贴项"],
  ])("pastes into a focused reminder at its saved range %s-%s", async (start, end, expected) => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("粘贴"), writeText: vi.fn() } });
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todos: { morning: [{ id: "a", text: "第一项", done: false }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;
    await inputWrapper.trigger("click");
    input.setSelectionRange(start, end);
    await inputWrapper.trigger("contextmenu");
    input.blur(); // Choosing a menu item must keep the range captured while editing.
    await wrapper.findAll(".dropdown-option").find(option => option.text() === "粘贴")!.trigger("click");
    await flushPromises();
    expect(wrapper.emitted("update")?.at(-1)).toEqual(["morning", "a", expected]);
    expect(wrapper.emitted("createFromText")).toBeUndefined();
    wrapper.unmount();
  });

  it("creates reminders when an input has focus but has not entered editing mode", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("新增"), writeText: vi.fn() } });
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todos: { morning: [{ id: "a", text: "第一项", done: false }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;
    input.focus();
    expect(input.readOnly).toBe(true);
    await inputWrapper.trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find(option => option.text() === "粘贴")!.trigger("click");
    await flushPromises();
    expect(wrapper.emitted("createFromText")?.at(-1)).toEqual(["morning", ["新增"], "a"]);
    expect(wrapper.emitted("update")).toBeUndefined();
    wrapper.unmount();
  });

  it("creates a new reminder when the editor lost focus before opening its menu", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("新增"), writeText: vi.fn() } });
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: { todos: { morning: [{ id: "a", text: "第一项", done: false }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;
    await inputWrapper.trigger("click");
    input.setSelectionRange(1, 2);
    input.blur();
    await inputWrapper.trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find(option => option.text() === "粘贴")!.trigger("click");
    await flushPromises();
    expect(wrapper.emitted("createFromText")?.at(-1)).toEqual(["morning", ["新增"], "a"]);
    expect(wrapper.emitted("update")).toBeUndefined();
    wrapper.unmount();
  });

  it("does not create a reminder from blank space: adds to the last list from column whitespace only while that list is expanded", async () => {
    const lists = [
      { id: "first", title: "上方列表", collapsed: false, compact: false },
      { id: "last", title: "最后列表", collapsed: false, compact: false },
    ];
    const wrapper = mount(TodoPanel, {
      props: { todoLists: lists, todos: { first: [], last: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    await wrapper.get(".todo-column").trigger("click");
    expect(wrapper.emitted("create")).toBeUndefined();
    await wrapper.setProps({ todoLists: [lists[0], { ...lists[1], collapsed: true }] });
    await wrapper.get(".todo-column").trigger("click");
    expect(wrapper.emitted("create")).toBeUndefined();
    wrapper.unmount();
  });

  it("pastes clipboard text from an existing reminder context menu", async () => {
    const readText = vi.fn().mockResolvedValue("粘贴内容");
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;

    expect(inputWrapper.attributes("readonly")).toBeDefined();
    input.setSelectionRange(input.value.length, input.value.length);
    await inputWrapper.trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "复制",
      "粘贴",
      "设为正在做",
      "添加子任务",
      "设置通知时间",
      "设为重点",
      "删除",
    ]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();

    expect(readText).toHaveBeenCalled();
    // 右键提醒事项的「粘贴」现在把剪贴板内容新增成提醒，插到被右键的这条（id "a"）下方。
    expect(wrapper.emitted("createFromText")?.[0]).toEqual(["morning", ["粘贴内容"], "a"]);
    expect(wrapper.emitted("update")).toBeUndefined();
    wrapper.unmount();
  });

  it("notifies with the image bubble when reminder paste finds an image clipboard", async () => {
    const readText = vi.fn().mockResolvedValue("");
    const read = vi.fn().mockResolvedValue([{ types: ["image/png"] }]);
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn(), read } });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;

    input.setSelectionRange(0, 0);
    await inputWrapper.trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // 图片剪贴板不产生新提醒，改出对应气泡：Ctrl+V 会把图贴到贴图区。
    expect(wrapper.emitted("createFromText")).toBeUndefined();
    const events = wrapper.emitted("polishMessage");
    expect(events?.at(-1)?.[0]).toBe("fallback");
    expect(events?.at(-1)?.[1]).toContain("Ctrl+V");
    wrapper.unmount();
  });

  it("notifies when reminder paste finds no text in the clipboard", async () => {
    const readText = vi.fn().mockResolvedValue("");
    const read = vi.fn().mockResolvedValue([{ types: ["text/plain"] }]);
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn(), read } });
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "a", text: "已有任务", done: false }],
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-period="morning"]').trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(wrapper.emitted("createFromText")).toBeUndefined();
    const events = wrapper.emitted("polishMessage");
    expect(events?.at(-1)?.[0]).toBe("fallback");
    expect(events?.at(-1)?.[1]).toContain("没有文字");
    wrapper.unmount();
  });

  it("pastes clipboard text from a blank reminder group context menu above the new-list action", async () => {
    const readText = vi.fn().mockResolvedValue("任务 A\n\n任务 B");
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "a", text: "已有任务", done: false }],
          noon: [],
          evening: [],
        },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-period="morning"]').trigger("contextmenu");
    const optionTexts = wrapper.findAll(".dropdown-option").map((option) => option.text());

    expect(optionTexts).toEqual(["新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "显示已完成", "清理已完成", "删除分组"]);
    expect(optionTexts).not.toContain("新建分组");

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();

    expect(readText).toHaveBeenCalled();
    expect(wrapper.emitted("createFromText")?.[0]).toEqual(["morning", ["任务 A", "任务 B"]]);
    wrapper.unmount();
  });

  it("copies only the selected reminder text from the input context menu", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项内容", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const inputWrapper = wrapper.get("input.todo-input");
    const input = inputWrapper.element as HTMLInputElement;

    input.setSelectionRange(1, 3);
    await inputWrapper.trigger("select");
    await inputWrapper.trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "复制")?.trigger("click");
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("一项");
    wrapper.unmount();
  });
  it("does not show an edit action in reminder context menus", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "第一项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get("input.todo-input").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).not.toContain("编辑");
    wrapper.unmount();
  });

  it("allows notification time on an unstarred reminder", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "普通事项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-period="morning"] input.todo-input').trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toContain("设置通知时间");

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");
    const picker = wrapper.getComponent({ name: "NDatePicker" });
    expect(wrapper.find(".deadline-editor").exists()).toBe(false);
    expect(picker.props("panel")).toBe(true);
    expect(getTeleportedDatePickerText()).toContain("清除");
    expect(getTeleportedDatePickerText()).toContain("今天");
    expect(getTeleportedDatePickerText()).toContain("保存");
  });

  it("emits notify updates without changing star state", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "普通事项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-period="morning"] input.todo-input').trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "设置通知时间")?.trigger("click");
    (getLatestNotifyPickerElement()?.querySelectorAll(".notify-time-column.is-hour .notify-time-option")[15] as HTMLButtonElement | undefined)?.click();

    expect(wrapper.emitted("notify")).toBeUndefined();
    clickTeleportedNotifyAction("保存");
    expect(wrapper.emitted("notify")?.[0]).toEqual([
      "morning",
      "a",
      expect.any(Number),
      expect.any(HTMLElement),
    ]);
    expect(wrapper.emitted("star")).toBeUndefined();
  });

  it("enters edit mode immediately when selecting reminder text", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "可以直接编辑的提醒", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
      // 真实浏览器里拖选必然伴随焦点：select 事件进入编辑态的前提是输入框
      // 持焦点（连到文档才可能在 jsdom 里聚焦）。
      attachTo: document.body,
    });
    try {
      const input = wrapper.get("input.todo-input").element as HTMLInputElement;
      input.focus();
      input.setSelectionRange(2, 6);

      await wrapper.get("input.todo-input").trigger("select");

      expect(input.readOnly).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("失焦后迟到的 select 事件不把焦点抢回提醒输入框", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "可以直接编辑的提醒", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
      attachTo: document.body,
    });
    try {
      const input = wrapper.get("input.todo-input").element as HTMLInputElement;
      input.focus();
      input.setSelectionRange(2, 6);
      await wrapper.get("input.todo-input").trigger("select");
      expect(input.readOnly).toBe(false);
      // 失焦（如点击图片打开预览）后，浏览器补发的迟到 select 事件不得重夺
      // 焦点并复活选区——否则预览的空格/快捷键会打在看不见的选区上
      input.blur();
      await wrapper.get("input.todo-input").trigger("blur");
      expect(document.activeElement).not.toBe(input);
      await wrapper.get("input.todo-input").trigger("select");
      expect(document.activeElement).not.toBe(input);
    } finally {
      wrapper.unmount();
    }
  });

  it("does not render an empty notification slot when no notification time exists", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "这是一条很长的普通提醒事项", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    expect(wrapper.find(".todo-deadline-slot").exists()).toBe(false);
  });

  it("emits dropped external text as one reminder per non-empty line", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "任务 A\n\n任务 B" : ""),
      },
    });

    await wrapper.get('[data-testid="todo-list-morning"]').element.dispatchEvent(event);

    expect(wrapper.emitted("createFromText")?.[0]).toEqual(["morning", ["任务 A", "任务 B"]]);
  });

  it("emits dropped external text from an existing reminder row", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "a", text: "已有任务", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "任务 A\n任务 B" : ""),
      },
    });

    await wrapper.get(".todo-item").element.dispatchEvent(event);

    expect(wrapper.emitted("createFromText")?.[0]).toEqual(["morning", ["任务 A", "任务 B"]]);
  });

  it("emits dropped external text from populated list blank space", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "已有任务", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "任务 C\n任务 D" : ""),
      },
    });

    await wrapper.get('[data-testid="todo-list-morning"]').element.dispatchEvent(event);

    expect(wrapper.emitted("createFromText")?.[0]).toEqual(["morning", ["任务 C", "任务 D"]]);
  });

  it("exports reminder text for quick actions while keeping it off generic plain-text targets", async () => {
    const setData = vi.fn();
    const dataTransfer = { effectAllowed: "", dropEffect: "", types: ["application/x-todo-id", "application/x-todo-text"], setData };
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "拖到工作空间", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get(".todo-drag-handle").trigger("dragstart", {
      dataTransfer,
    });

    expect(dataTransfer.effectAllowed).toBe("copyMove");
    expect(setData).not.toHaveBeenCalledWith("text/plain", "拖到工作空间");
    expect(setData).toHaveBeenCalledWith("application/x-todo-id", "morning:a");
    expect(setData).toHaveBeenCalledWith("application/x-todo-text", "拖到工作空间");
    await wrapper.get('.todo-section[data-list-id="morning"]').trigger("dragover", { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("move");
    wrapper.unmount();
  });

  it("does not clean up a reminder blurred by hiding the drag source", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [{ id: "a", text: "", done: false }], noon: [], evening: [] }, titles: DEFAULT_TITLES },
    });
    try {
      const input = wrapper.get('.todo-item .todo-input');
      await input.trigger("focus");
      await wrapper.get('.todo-drag-handle').trigger("dragstart");
      await input.trigger("blur");
      expect(wrapper.emitted("blurEmpty")).toBeUndefined();
      await wrapper.get('.todo-drag-handle').trigger("dragend");
      await input.trigger("blur");
      expect(wrapper.emitted("blurEmpty")).toEqual([["morning", "a"]]);
    } finally {
      wrapper.unmount();
    }
  });

  it("preserves the list landing gap across drag-triggered component updates", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES },
    });
    await nextTick();
    const sections = wrapper.findAll<HTMLElement>(".todo-section");
    const source = sections[0]!.element;
    const column = source.parentElement!;
    const originalOrder = Array.from(column.children);
    // Pointer sorting starts the drag and inserts the gap before Vue flushes.
    source.querySelector(".todo-heading")!.dispatchEvent(new Event("dragstart", { bubbles: true }));
    const gap = createSortGap(source, ".todo-section");
    const placeholder = column.querySelector(".sort-gap")!;
    try {
      await nextTick();
      expect(column.firstElementChild).toBe(placeholder);
      expect(placeholder.nextElementSibling).toBe(source);
      // Later reactive updates must preserve a moved landing slot too.
      sections[1]!.element.after(placeholder);
      await wrapper.setProps({ showCompleted: { morning: false } });
      expect(sections[1]!.element.nextElementSibling).toBe(placeholder);
      gap.restore();
      source.querySelector(".todo-heading")!.dispatchEvent(new Event("dragend", { bubbles: true }));
      await nextTick();
      expect(Array.from(column.children)).toEqual(originalOrder);
    } finally {
      gap.restore();
      wrapper.unmount();
    }
  });

  it("keeps internal reminder group drags off the plain-text payload", async () => {
    const setData = vi.fn();
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("dragstart", {
      dataTransfer: { effectAllowed: "", setData },
    });

    expect(setData).not.toHaveBeenCalledWith("text/plain", "☀️ 早上");
    expect(setData).toHaveBeenCalledWith("application/x-todo-list-id", "morning");
  });

  it("emits dropped external text from a todo section heading", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: {
          morning: [{ id: "a", text: "已有任务", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const event = new Event("drop", { bubbles: true }) as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "标题区域任务" : ""),
      },
    });

    await wrapper.get('.todo-section[data-period="morning"] .todo-heading').element.dispatchEvent(event);

    expect(wrapper.emitted("createFromText")?.[0]).toEqual(["morning", ["标题区域任务"]]);
  });

  it("keeps internal dragged todo drops from creating external text todos", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "a", text: "已有任务", done: false }],
          noon: [],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const event = new Event("drop", { bubbles: true }) as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "外部任务" : ""),
      },
    });

    await wrapper.get(".todo-drag-handle").trigger("dragstart");
    await wrapper.get('[data-testid="todo-list-noon"]').element.dispatchEvent(event);

    expect(wrapper.emitted("move")?.[0]).toEqual([{ period: "morning", id: "a" }, "noon"]);
    expect(wrapper.emitted("createFromText")).toBeUndefined();
  });

  it.each(["item", "section"])("places the first reminder below the fourth without skipping the fifth (%s drop)", async (dropSurface) => {
    const todos = { morning: ["1", "2", "3", "4", "5"].map(id => ({ id, text: id, done: false })), noon: [], evening: [] };
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    const items = wrapper.findAll('.todo-section[data-list-id="morning"] .todo-item');
    items.forEach((item, index) => {
      vi.spyOn(item.element, "getBoundingClientRect").mockReturnValue({
        top: index * 40, bottom: index * 40 + 40, height: 40, width: 200,
        left: 0, right: 200, x: 0, y: index * 40, toJSON: () => ({}),
      });
    });
    await items[0].get(".todo-drag-handle").trigger("dragstart");
    const target = dropSurface === "item" ? items[3] : wrapper.get('.todo-section[data-list-id="morning"]');
    await target.trigger("drop", { clientY: 155 });
    const [dragged, destination, targetId] = wrapper.emitted("move")![0] as [{ period: string; id: string }, string, string | undefined];
    expect(moveTodo(todos, dragged.period, dragged.id, destination, targetId).morning.map(todo => todo.id)).toEqual(["2", "3", "4", "1", "5"]);
    expect(wrapper.emitted("move")).toHaveLength(1);
    wrapper.unmount();
  });

  it("drops an internal reminder into another list at the mouse position instead of always at the bottom", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: {
          morning: [{ id: "a", text: "拖拽项", done: false }],
          noon: [
            { id: "b", text: "中午第一项", done: false },
            { id: "c", text: "中午第二项", done: false },
          ],
          evening: [],
        },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const noonItems = wrapper.findAll('.todo-section[data-list-id="noon"] .todo-item');
    vi.spyOn(noonItems[0].element, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 20,
      width: 200,
      height: 30,
      top: 20,
      left: 0,
      right: 200,
      bottom: 50,
      toJSON: () => ({}),
    });
    vi.spyOn(noonItems[1].element, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 60,
      width: 200,
      height: 30,
      top: 60,
      left: 0,
      right: 200,
      bottom: 90,
      toJSON: () => ({}),
    });
    const event = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(event, "clientY", { value: 25 });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: () => "",
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-drag-handle').trigger("dragstart");
    wrapper.get('[data-testid="todo-list-noon"]').element.dispatchEvent(event);
    await wrapper.vm.$nextTick();

    expect(wrapper.emitted("move")?.[0]).toEqual([{ period: "morning", id: "a" }, "noon", "b"]);
    expect(wrapper.emitted("createFromText")).toBeUndefined();
  });

  it("ignores external text drops that include files", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [{}],
        getData: (type: string) => (type === "text/plain" ? "任务 A" : ""),
      },
    });

    await wrapper.get('[data-testid="todo-list-morning"]').element.dispatchEvent(event);

    expect(wrapper.emitted("createFromText")).toBeUndefined();
  });

  it("ignores empty external text drops", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Button: true,
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? " \n\t " : ""),
      },
    });

    await wrapper.get('[data-testid="todo-list-morning"]').element.dispatchEvent(event);

    expect(wrapper.emitted("createFromText")).toBeUndefined();
  });

  it("closes a list context menu on the first outside click within its heading", async () => {
    const wrapper = mount(TodoPanel, {
      props: { todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } },
    });
    await wrapper.get(".todo-heading").trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").length).toBeGreaterThan(0);
    await wrapper.get(".todo-heading h3").trigger("pointerdown");
    expect(wrapper.findAll(".dropdown-option")).toHaveLength(0);
    wrapper.unmount();
  });

  it("opens the create-list menu when right-clicking the blank area below collapsed lists", async () => {
    document.body.innerHTML = "";
    const wrapper = mount(TodoPanel, {
      attachTo: document.body,
      props: {
        todoLists: [{ id: "morning", title: "☀️ 早上", collapsed: true, compact: false }],
        todos: { morning: [{ id: "todo-1", text: "写周报", done: false }] },
        showCompleted: { morning: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    // Every list is collapsed, so the panel is mostly blank space. A right
    // click on that blank area (the panel root, outside any .todo-section)
    // must open the context menu like an expanded section does.
    await wrapper.get("section.todo-panel").trigger("contextmenu", { clientX: 24, clientY: 320 });

    const options = wrapper.findAll(".dropdown-option");
    const createOption = options.find((option) => option.attributes("data-key") === "create-list");
    expect(options.length, "blank-area right-click should open a menu").toBeGreaterThan(0);
    expect(createOption, "the menu should offer 新建分组").toBeDefined();

    // 新建分组 must reuse the section menu's plus (AddOutline) icon so the
    // blank-area menu matches the look of the existing list menus.
    const menuProps = wrapper.findComponent(dropdownStub).props("options") as Array<{ key?: string | number; icon?: () => VNode }>;
    const createListOption = menuProps.find((option) => option.key === "create-list");
    const iconVNode = createListOption?.icon?.();
    const innerIcon = (iconVNode?.children as { default: () => VNode } | undefined)?.default();
    expect(innerIcon?.type, "新建分组 should use the AddOutline plus icon like the section menu").toBe(AddOutline);

    await createOption!.trigger("click");
    await nextTick();
    expect(getLatestListCreateDialogElement(), "clicking 新建分组 should open the create dialog").not.toBeNull();

    wrapper.unmount();
    document.body.innerHTML = "";
  });
});

describe("TodoPanel 编辑快捷键", () => {
  function mountKeyboardPanel(todos: TodoMap, options: { attachTo?: HTMLElement } = {}) {
    return mount(TodoPanel, {
      ...options,
      props: {
        todoLists: defaultTodoLists,
        todos,
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
  }

  it("Ctrl+左右方向键跳到行首/行尾", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [{ id: "todo-1", text: "买牛奶", done: false }],
      noon: [], evening: [],
    });
    const input = wrapper.get('[data-testid="todo-input-morning"]');
    await input.trigger("click");
    await nextTick();
    (input.element as HTMLInputElement).setSelectionRange(2, 2);
    await input.trigger("keydown", { key: "ArrowLeft", ctrlKey: true });
    expect((input.element as HTMLInputElement).selectionStart).toBe(0);
    await input.trigger("keydown", { key: "ArrowRight", ctrlKey: true });
    expect((input.element as HTMLInputElement).selectionStart).toBe(3);
    wrapper.unmount();
  });

  it("Ctrl+下方向键在同组内下移并 emit move", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: "todo-1", text: "第一", done: false },
        { id: "todo-2", text: "第二", done: false },
        { id: "todo-3", text: "第三", done: false },
      ],
      noon: [], evening: [],
    });
    const input = wrapper.get('[data-testid="todo-input-morning"]');
    const destination = wrapper.get<HTMLElement>('.todo-item[data-todo-id="todo-2"]').element;
    destination.scrollIntoView = vi.fn();
    await input.trigger("click");
    await nextTick();
    await input.trigger("keydown", { key: "ArrowDown", ctrlKey: true });
    expect(destination.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    expect(wrapper.emitted("move")?.[0]).toEqual([{ period: "morning", id: "todo-1" }, "morning", "todo-2"]);
    wrapper.unmount();
  });

  it("Ctrl+上方向键在同组内上移并 emit move", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: "todo-1", text: "第一", done: false },
        { id: "todo-2", text: "第二", done: false },
        { id: "todo-3", text: "第三", done: false },
      ],
      noon: [], evening: [],
    });
    const input = wrapper.get('input.todo-input[data-todo-id="todo-2"]');
    await input.trigger("click");
    await nextTick();
    await input.trigger("keydown", { key: "ArrowUp", ctrlKey: true });
    expect(wrapper.emitted("move")?.[0]).toEqual([{ period: "morning", id: "todo-2" }, "morning", "todo-1"]);
    wrapper.unmount();
  });

  it("patch 期瞬时 blur 后连续换序不中断", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: "todo-1", text: "第一", done: false },
        { id: "todo-2", text: "第二", done: false },
        { id: "todo-3", text: "第三", done: false },
      ],
      noon: [], evening: [],
    }, { attachTo: document.body });
    const input = wrapper.get('input.todo-input[data-todo-id="todo-2"]');
    await input.trigger("click");
    await nextTick();
    (input.element as HTMLInputElement).focus();
    // keydown 同步分发、nextTick 尚未冲刷时插入 blur，模拟真实浏览器里
    // Vue patch/TransitionGroup FLIP 动画期间的瞬时失焦。
    const pending = input.trigger("keydown", { key: "ArrowUp", ctrlKey: true });
    (input.element as HTMLInputElement).blur();
    await pending;
    await nextTick();
    // 瞬时 blur 曾清掉编辑态使输入框变 readonly，第二次 Ctrl+↑ 必须
    // 仍然可移动（不因 readOnly 早退）且焦点留在本行。
    await input.trigger("keydown", { key: "ArrowUp", ctrlKey: true });
    await nextTick();
    const moves = wrapper.emitted("move");
    expect(moves).toHaveLength(2);
    expect(moves?.[1]).toEqual([{ period: "morning", id: "todo-2" }, "morning", "todo-1"]);
    expect(document.activeElement).toBe(input.element);
    wrapper.unmount();
    document.body.innerHTML = "";
  });

  it("换序窗口内的瞬时 blur 被吞掉，窗口关闭后真实 blur 照常", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: "todo-1", text: "第一", done: false },
        { id: "todo-2", text: "第二", done: false },
        { id: "todo-3", text: "第三", done: false },
      ],
      noon: [], evening: [],
    }, { attachTo: document.body });
    const input = wrapper.get('input.todo-input[data-todo-id="todo-2"]');
    await input.trigger("click");
    await nextTick();
    (input.element as HTMLInputElement).focus();
    const blurCount = wrapper.emitted("blur")?.length ?? 0;
    const blurEmptyCount = wrapper.emitted("blurEmpty")?.length ?? 0;
    // 与上一个测试同一时序：keydown 同步段结束后、flush 前派发 blur，
    // 模拟真实浏览器里 Vue patch 摘下焦点行触发的瞬时失焦。这次换序
    // 自身造成的 blur 必须被守卫吞掉：清空 editingTodoKey 会让输入框
    // 变 readonly，且同 flush 追加的渲染会清空 TransitionGroup 的
    // prevChildren，上移排序的 FLIP 动画因此被整体跳过。
    const pending = input.trigger("keydown", { key: "ArrowUp", ctrlKey: true });
    (input.element as HTMLInputElement).blur();
    await pending;
    await nextTick();
    expect(wrapper.emitted("blur")?.length ?? 0).toBe(blurCount);
    expect(wrapper.emitted("blurEmpty")?.length ?? 0).toBe(blurEmptyCount);
    expect((input.element as HTMLInputElement).readOnly).toBe(false);
    // 守卫只覆盖换序的微任务窗口：窗口外的真实 blur 正常派发事件链。
    (input.element as HTMLInputElement).blur();
    await nextTick();
    expect(wrapper.emitted("blur")?.length ?? 0).toBeGreaterThan(blurCount);
    wrapper.unmount();
    document.body.innerHTML = "";
  });

  it("提醒 id 含双引号与反斜杠时换序焦点重查不抛错", async () => {
    const weirdId = 'we"ird\\id';
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: weirdId, text: "第一", done: false },
        { id: "todo-2", text: "第二", done: false },
      ],
      noon: [], evening: [],
    });
    const input = wrapper.findAll("input.todo-input")[0];
    await input.trigger("click");
    await nextTick();
    await input.trigger("keydown", { key: "ArrowDown", ctrlKey: true });
    expect(wrapper.emitted("move")?.[0]).toEqual([{ period: "morning", id: weirdId }, "morning", "todo-2"]);
    wrapper.unmount();
  });

  it("组内第一条 Ctrl+上移不产生 move", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [{ id: "todo-1", text: "第一", done: false }],
      noon: [], evening: [],
    });
    const input = wrapper.get('[data-testid="todo-input-morning"]');
    await input.trigger("click");
    await nextTick();
    await input.trigger("keydown", { key: "ArrowUp", ctrlKey: true });
    expect(wrapper.emitted("move")).toBeUndefined();
    wrapper.unmount();
  });

  it("今日聚焦区 Ctrl+下方向键回落为焦点移动，不产生 move", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [{ id: "todo-1", text: "重点", done: false, starred: true }],
      noon: [], evening: [],
    });
    const input = wrapper.get("input.today-focus-input");
    await input.trigger("click");
    await nextTick();
    await input.trigger("keydown", { key: "ArrowDown", ctrlKey: true });
    expect(wrapper.emitted("move")).toBeUndefined();
    wrapper.unmount();
  });

  it("metaKey（Mac Cmd）同样触发下移", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: "todo-1", text: "第一", done: false },
        { id: "todo-2", text: "第二", done: false },
      ],
      noon: [], evening: [],
    });
    const input = wrapper.get('[data-testid="todo-input-morning"]');
    await input.trigger("click");
    await nextTick();
    await input.trigger("keydown", { key: "ArrowDown", metaKey: true });
    expect(wrapper.emitted("move")?.[0]).toEqual([{ period: "morning", id: "todo-1" }, "morning", "todo-2"]);
    wrapper.unmount();
  });

  it("Ctrl+Shift+方向键不触发换序（保留给扩展选择）", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: "todo-1", text: "第一", done: false },
        { id: "todo-2", text: "第二", done: false },
      ],
      noon: [], evening: [],
    });
    const input = wrapper.get('[data-testid="todo-input-morning"]');
    await input.trigger("click");
    await nextTick();
    await input.trigger("keydown", { key: "ArrowDown", ctrlKey: true, shiftKey: true });
    expect(wrapper.emitted("move")).toBeUndefined();
    wrapper.unmount();
  });

  it("换序后光标偏移保留", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [
        { id: "todo-1", text: "买牛奶", done: false },
        { id: "todo-2", text: "第二", done: false },
      ],
      noon: [], evening: [],
    });
    const input = wrapper.get('[data-testid="todo-input-morning"]');
    await input.trigger("click");
    await nextTick();
    (input.element as HTMLInputElement).setSelectionRange(2, 2);
    await input.trigger("keydown", { key: "ArrowDown", ctrlKey: true });
    await nextTick();
    await nextTick();
    expect((input.element as HTMLInputElement).selectionStart).toBe(2);
    wrapper.unmount();
  });

  it("只读（未进入编辑）行 Ctrl+方向键无操作", async () => {
    const wrapper = mountKeyboardPanel({
      morning: [{ id: "todo-1", text: "买牛奶", done: false }],
      noon: [], evening: [],
    });
    const input = wrapper.get('[data-testid="todo-input-morning"]');
    await input.trigger("keydown", { key: "ArrowDown", ctrlKey: true });
    expect(wrapper.emitted("move")).toBeUndefined();
    wrapper.unmount();
  });

  it("列表顶部粘贴按钮直接粘贴原文且不调用智能处理", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("买牛奶"), writeText: vi.fn() } });
    const polish = vi.fn();
    const wrapper = mount(TodoPanel, {
      props: { todoLists: defaultTodoLists, todos: { morning: [], noon: [], evening: [] }, titles: DEFAULT_TITLES, polish },
      global: { stubs: { NDatePicker: datePickerStub, NTooltip: tooltipStub } },
    });
    const paste = wrapper.get('.todo-section[data-list-id="morning"] .desk-paste-button');
    expect(paste.attributes("aria-label")).toBe("粘贴");
    await paste.trigger("click");
    await flushPromises();
    expect(polish).not.toHaveBeenCalled();
    expect(wrapper.emitted("createFromText")?.[0]).toEqual(["morning", ["买牛奶"]]);
    wrapper.unmount();
  });

  it("section 菜单在粘贴下方显示智能粘贴（有 polish 时）", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
        polish: vi.fn(),
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["新建", "粘贴", "智能粘贴", "重命名", "卡片颜色", "全屏显示", "隐藏已完成", "清理已完成", "删除分组"]);
    wrapper.unmount();
  });

  it("智能粘贴成功：拆条落到右键所在列表并气泡提示", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("买牛奶、交电费"), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "买牛奶" }, { text: "交电费" }] }));
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
        polish,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();

    expect(polish).toHaveBeenCalledWith("todo", "买牛奶、交电费", undefined);
    expect(wrapper.emitted("createFromText")?.at(-1)).toEqual(["morning", [{ text: "买牛奶" }, { text: "交电费" }]]);
    const statuses = wrapper.emitted("polishMessage") ?? [];
    expect(statuses.map((call) => call[0])).toEqual(["working", "done"]);
    expect(statuses[1][1]).toBe("已整理为 2 条提醒");
    wrapper.unmount();
  });

  it("智能粘贴失败：按普通粘贴语义拆行落原文并提示", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("行A\n行B"), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => null);
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
        polish,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();

    expect(wrapper.emitted("createFromText")?.at(-1)).toEqual(["morning", [{ text: "行A" }, { text: "行B" }]]);
    const statuses = wrapper.emitted("polishMessage") ?? [];
    expect(statuses.map((call) => call[0])).toEqual(["working", "fallback"]);
    wrapper.unmount();
  });

  it("智能粘贴途中切换空间：丢弃迟到结果，不落入新空间的同名列表", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("买牛奶、交电费"), writeText: vi.fn() } });
    let resolvePolish: (result: PolishResult) => void = () => {};
    const polish = vi.fn(
      () =>
        new Promise<PolishResult>((resolve) => {
          resolvePolish = resolve;
        }),
    );
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
        polish,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();
    expect(polish).toHaveBeenCalledWith("todo", "买牛奶、交电费", undefined);

    // 中途切换工作空间：App 的 displayTodoLists 计算属性随 activeWorkspaceId 变化产出全新数组。
    await wrapper.setProps({
      todoLists: defaultTodoLists.map((list) => ({ ...list })),
    });
    resolvePolish({ items: [{ text: "买牛奶" }, { text: "交电费" }] });
    await flushPromises();

    expect(wrapper.emitted("createFromText")).toBeUndefined();
    wrapper.unmount();
  });

  it("智能粘贴途中卸载面板：丢弃迟到结果", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("买牛奶、交电费"), writeText: vi.fn() } });
    let resolvePolish: (result: PolishResult) => void = () => {};
    const polish = vi.fn(
      () =>
        new Promise<PolishResult>((resolve) => {
          resolvePolish = resolve;
        }),
    );
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [], noon: [], evening: [] },
        titles: DEFAULT_TITLES,
        polish,
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: dropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });

    await wrapper.get('.todo-section[data-list-id="morning"] .todo-heading').trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();
    expect(polish).toHaveBeenCalledWith("todo", "买牛奶、交电费", undefined);

    // 清空数据（clearData）bump boardEpoch 触发整树 remount：旧实例带着冻结的 props 卸载，
    // 列表身份守卫失效（引用比较仍相等）。本用例钉住端到端不变量「卸载后迟到结果不得落地」：
    // 目前由 Vue 对已卸载实例的 emit no-op（runtime-core emit 首行 isUnmounted 早退）与
    // 组件内卸载守卫共同保证——若日后 emit 通道改为回调属性等直调形式，这里会先变红。
    wrapper.unmount();
    resolvePolish({ items: [{ text: "买牛奶" }, { text: "交电费" }] });
    await flushPromises();

    expect(wrapper.emitted("createFromText")).toBeUndefined();
  });
});

describe("TodoPanel 跨空间移动菜单", () => {
  const moveTargets = [
    { id: "ws-b", title: "B 空间", lists: [{ id: "list-b1", title: "清单一" }] },
    { id: "ws-c", title: "C 空间", lists: [] },
  ];

  function mountMovePanel(todos: TodoMap) {
    return mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos,
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
        moveTargets,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: menuDropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
  }

  it("条目右键：空间 → 列表 三级选择后 emit", async () => {
    const wrapper = mountMovePanel({ morning: [{ id: "todo-1", text: "任务", done: false }], noon: [], evening: [] });
    await wrapper.get(".todo-item").trigger("contextmenu");
    await wrapper.get('[data-key="move-todo:ws-b:list-b1"]').trigger("click");
    expect(wrapper.emitted("moveTodoToWorkspace")?.[0]).toEqual(["morning", "todo-1", "ws-b", "list-b1"]);
    wrapper.unmount();
  });

  it("无列表的目标空间整组禁用", async () => {
    const wrapper = mountMovePanel({ morning: [{ id: "todo-1", text: "任务", done: false }], noon: [], evening: [] });
    await wrapper.get(".todo-item").trigger("contextmenu");
    const option = wrapper.get('[data-key="move-todo-ws:ws-c"]');
    expect((option.element as HTMLButtonElement).disabled).toBe(true);
    wrapper.unmount();
  });

  it("列表右键（sectionActions）emit 移动列表", async () => {
    const wrapper = mountMovePanel({ morning: [{ id: "todo-1", text: "任务", done: false }], noon: [], evening: [] });
    await wrapper.get(".todo-section").trigger("contextmenu");
    await wrapper.get('[data-key="move-list-ws:ws-b"]').trigger("click");
    expect(wrapper.emitted("moveListToWorkspace")?.[0]).toEqual(["morning", "ws-b"]);
    wrapper.unmount();
  });

  it("只剩一个列表时移动项禁用", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [{ id: "morning", title: "☀️ 早上", collapsed: false, compact: false }],
        todos: { morning: [{ id: "todo-1", text: "任务", done: false }] },
        showCompleted: { morning: false },
        titles: DEFAULT_TITLES,
        moveTargets,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: menuDropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    await wrapper.get(".todo-section").trigger("contextmenu");
    const option = wrapper.get('[data-key="move-list"]');
    expect((option.element as HTMLButtonElement).disabled).toBe(true);
    wrapper.unmount();
  });

  it("没有目标空间时不渲染移动菜单项（moveTargets 缺省为空）", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [{ id: "todo-1", text: "任务", done: false }], noon: [], evening: [] },
        showCompleted: { morning: false, noon: false, evening: false },
        titles: DEFAULT_TITLES,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDatePicker: datePickerStub,
          NDropdown: menuDropdownStub,
          NTooltip: tooltipStub,
        },
      },
    });
    await wrapper.get(".todo-item").trigger("contextmenu");
    expect(wrapper.findAll('[data-key^="move-todo"]')).toHaveLength(0);

    await wrapper.get(".todo-section").trigger("contextmenu");
    expect(wrapper.findAll('[data-key^="move-list"]')).toHaveLength(0);
    wrapper.unmount();
  });
});

describe("提醒选区 AI 润色", () => {
  function mountPolishPanel(polish: (kind: PolishKind, text: string, style?: PolishStyle) => Promise<PolishResult>, language: "zh" | "en" = "zh") {
    return mount(TodoPanel, {
      props: {
        todoLists: defaultTodoLists,
        todos: { morning: [{ id: "selected", text: "前缀 原文 后缀", done: false }], noon: [], evening: [] },
        titles: DEFAULT_TITLES, polish, language,
      },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub, NTooltip: tooltipStub, NDatePicker: datePickerStub } },
    });
  }

  it.each(["zh", "en"] as const)("%s 未选中和选中文字时均显示三种风格，位于智能粘贴下方", async (language) => {
    Object.assign(navigator, { clipboard: { readText: vi.fn() } });
    const wrapper = mountPolishPanel(vi.fn(), language);
    const input = wrapper.get('.todo-input');
    (input.element as HTMLInputElement).setSelectionRange(0, 0);
    await input.trigger("contextmenu");
    expect(wrapper.find('[data-key="smart-polish"]').exists()).toBe(true);
    (input.element as HTMLInputElement).setSelectionRange(3, 5);
    await input.trigger("contextmenu");
    const keys = wrapper.findAll('.dropdown-option').map((option) => option.attributes('data-key'));
    expect(keys.indexOf('smart-polish')).toBe(keys.indexOf('smart-paste') + 1);
    expect(wrapper.findAll('[data-key^="smart-polish-"]').map((option) => option.text())).toEqual(
      language === "zh" ? ["技术风格", "简洁风格", "口语风格"] : ["Technical", "Concise", "Casual"],
    );
    wrapper.unmount();
  });

  it.each(["tech", "concise", "casual"])("%s 风格只替换选区并保留前后文本", async (style) => {
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "润色结果" }] }));
    const wrapper = mountPolishPanel(polish);
    const input = wrapper.get('.todo-input');
    (input.element as HTMLInputElement).setSelectionRange(3, 5);
    await input.trigger("contextmenu");
    await wrapper.get(`[data-key="smart-polish-${style}"]`).trigger("click");
    await flushPromises();
    expect(polish).toHaveBeenCalledWith("note", "原文", style);
    expect(wrapper.emitted("update")?.at(-1)).toEqual(["morning", "selected", "前缀 润色结果 后缀"]);
    expect(wrapper.emitted("createFromText")).toBeUndefined();
    wrapper.unmount();
  });

  it.each(["input", "row", "focus-row", "done-row"])("未选中时右键 %s 润色整条提醒", async (location) => {
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "整条润色结果" }] }));
    const wrapper = mountPolishPanel(polish);
    if (location === "focus-row" || location === "done-row") {
      await wrapper.setProps({ todos: { morning: [{ id: "selected", text: "前缀 原文 后缀", done: location === "done-row", starred: location === "focus-row" }], noon: [], evening: [] } });
    }
    const input = wrapper.get('.todo-input');
    (input.element as HTMLInputElement).setSelectionRange(0, 0);
    const target = location === "input" ? input : wrapper.get(location === "focus-row" ? '.today-focus-item' : '.todo-item');
    await target.trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-concise"]').trigger("click");
    await flushPromises();
    expect(polish).toHaveBeenCalledWith("note", "前缀 原文 后缀", "concise");
    expect(wrapper.emitted("update")?.at(-1)).toEqual(["morning", "selected", "整条润色结果"]);
    expect(wrapper.emitted("createFromText")).toBeUndefined();
    wrapper.unmount();
  });

  it("失败时保留原文", async () => {
    const wrapper = mountPolishPanel(vi.fn(async () => null));
    const input = wrapper.get('.todo-input');
    (input.element as HTMLInputElement).setSelectionRange(3, 5);
    await input.trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-tech"]').trigger("click");
    await flushPromises();
    expect(wrapper.emitted("update")).toBeUndefined();
    expect(wrapper.emitted("polishMessage")?.at(-1)?.[0]).toBe("fallback");
    wrapper.unmount();
  });

  it.each(["edit", "workspace", "unmount"])("%s 后丢弃迟到结果", async (change) => {
    let resolvePolish!: (result: PolishResult) => void;
    const wrapper = mountPolishPanel(vi.fn(() => new Promise<PolishResult>((resolve) => { resolvePolish = resolve; })));
    const input = wrapper.get('.todo-input');
    (input.element as HTMLInputElement).setSelectionRange(3, 5);
    await input.trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-tech"]').trigger("click");
    if (change === "edit") await wrapper.setProps({ todos: { morning: [{ id: "selected", text: "用户新文本", done: false }], noon: [], evening: [] } });
    if (change === "workspace") await wrapper.setProps({ todoLists: [...defaultTodoLists] });
    if (change === "unmount") wrapper.unmount();
    resolvePolish({ items: [{ text: "过期结果" }] });
    await flushPromises();
    expect(wrapper.emitted("update")).toBeUndefined();
    if (change !== "unmount") wrapper.unmount();
  });
});


describe("完成提醒共用两秒倒计时", () => {
  function mountSharedCountdown() {
    const Harness = defineComponent({
      components: { TodoPanel },
      setup() {
        const todos = ref<TodoMap>({
          morning: [{ id: "a", text: "第一项", done: false }, { id: "b", text: "第二项", done: false }],
          noon: [{ id: "c", text: "另一清单", done: false }], evening: [],
        });
        return { todos, todoLists: defaultTodoLists, titles: DEFAULT_TITLES, complete: (period: TodoPeriod, id: string, done: boolean) => {
          todos.value = completeTodo(todos.value, period, id, done);
        } };
      },
      template: '<TodoPanel :todos="todos" :todo-lists="todoLists" :titles="titles" :show-completed="{ morning: false, noon: false }" @complete="complete" />',
    });
    return mount(Harness, { global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, NTooltip: tooltipStub } } });
  }
  async function check(wrapper: ReturnType<typeof mount>, id: string, checked = true) {
    const checkbox = wrapper.get(`.todo-item[data-todo-id="${id}"] .todo-checkbox`);
    (checkbox.element as HTMLInputElement).checked = checked;
    await checkbox.trigger("change");
  }

  it("连续勾选跨清单事项重新计时，到期一次隐藏全部", async () => {
    vi.useFakeTimers();
    const wrapper = mountSharedCountdown();
    const list = wrapper.get('[data-testid="todo-list-morning"]').element;
    try {
      await check(wrapper, "a");
      await vi.advanceTimersByTimeAsync(1500);
      await check(wrapper, "b");
      await vi.advanceTimersByTimeAsync(1500);
      await check(wrapper, "c");
      await vi.advanceTimersByTimeAsync(1999);
      expect(values(wrapper)).toEqual(["第一项", "第二项", "另一清单"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(values(wrapper)).toEqual([]);
      // Keep the same transition container when the last batch leaves, so its fade can finish.
      expect(wrapper.get('[data-testid="todo-list-morning"]').element).toBe(list);
      expect(wrapper.find('[data-testid="todo-list-morning"] .todo-empty-hint').exists()).toBe(true);
    } finally { wrapper.unmount(); vi.useRealTimers(); }
  });

  it("取消勾选的事项保留，其余事项按共享倒计时隐藏", async () => {
    vi.useFakeTimers();
    const wrapper = mountSharedCountdown();
    try {
      await check(wrapper, "a");
      await check(wrapper, "b");
      await vi.advanceTimersByTimeAsync(1000);
      await check(wrapper, "a", false);
      await vi.advanceTimersByTimeAsync(1999);
      expect(values(wrapper)).toEqual(["第一项", "第二项", "另一清单"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(values(wrapper)).toEqual(["第一项", "另一清单"]);
    } finally { wrapper.unmount(); vi.useRealTimers(); }
  });

  it("聚焦已勾选事项暂停整批，继续勾选后失焦开始完整两秒", async () => {
    vi.useFakeTimers();
    const wrapper = mountSharedCountdown();
    try {
      await check(wrapper, "a");
      await vi.advanceTimersByTimeAsync(500);
      const input = wrapper.get('.todo-item[data-todo-id="a"] .todo-input');
      await input.trigger("focus");
      await check(wrapper, "b");
      await vi.advanceTimersByTimeAsync(5000);
      expect(values(wrapper)).toEqual(["第一项", "第二项", "另一清单"]);
      await input.trigger("blur");
      await vi.advanceTimersByTimeAsync(1999);
      expect(values(wrapper)).toEqual(["第一项", "第二项", "另一清单"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(values(wrapper)).toEqual(["另一清单"]);
    } finally { wrapper.unmount(); vi.useRealTimers(); }
  });

  it("shows a colored dot left of the reminder group title only when a group color is set", () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [
          { id: "colored", title: "重点", collapsed: false, compact: true, backgroundColor: "#22c55e" },
          { id: "plain", title: "普通", collapsed: false, compact: true },
        ],
        todos: { colored: [], plain: [] },
        titles: DEFAULT_TITLES,
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    expect(wrapper.get('.todo-section[data-list-id="colored"]').find(".todo-color-dot").exists()).toBe(true);
    expect(wrapper.get('.todo-section[data-list-id="plain"]').find(".todo-color-dot").exists()).toBe(false);
    wrapper.unmount();
  });

  it("keeps a scrolled sticky reminder group header anchored at top and clips scrolled-past rows on collapse", async () => {
    vi.useFakeTimers();
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [
          { id: "first", title: "第一组", collapsed: false, compact: true },
          { id: "second", title: "第二组", collapsed: false, compact: true },
        ],
        todos: {
          first: [{ id: "t1", text: "一", done: false }],
          second: [{ id: "t2", text: "二", done: false }],
        },
        titles: DEFAULT_TITLES,
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    try {
      await nextTick();
      const section = wrapper.get('.todo-section[data-list-id="second"]').element as HTMLElement;
      const column = section.closest<HTMLElement>(".todo-column")!;
      const list = section.querySelector<HTMLElement>(".todo-list")!;
      const clip = section.querySelector<HTMLElement>(".todo-list-scrollbar")!;

      column.scrollTop = 360;
      vi.spyOn(column, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
      const heading = section.querySelector<HTMLElement>(".todo-heading-sticky")!;
      vi.spyOn(heading, "getBoundingClientRect").mockReturnValue({ top: 106 } as DOMRect);
      vi.spyOn(section, "getBoundingClientRect").mockReturnValue({ top: -20 } as DOMRect);
      vi.spyOn(clip, "getBoundingClientRect").mockReturnValue({ height: 280 } as DOMRect);

      await wrapper.get('.todo-section[data-list-id="second"] .todo-collapse-button').trigger("click");
      expect(wrapper.emitted("toggleListCollapsed")?.[0]).toEqual(["second", true]);
      expect(column.scrollTop).toBe(234);
      expect(list.style.marginTop).toBe("-126px");

      await vi.advanceTimersByTimeAsync(260);
      expect(list.style.marginTop).toBe("");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("creates a reminder when clicking blank space in a fullscreen list", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [{ id: "first", title: "第一组", collapsed: false, compact: true }],
        todos: { first: [{ id: "t1", text: "事项一", done: false }] },
        titles: DEFAULT_TITLES,
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    await wrapper.get('.todo-section[data-list-id="first"] .todo-section-menu-button').trigger("click");
    await wrapper.get('[data-key="focus-list"]').trigger("click");
    await wrapper.get(".todo-list-scrollbar").trigger("click");
    expect(wrapper.emitted("create")).toEqual([["first"]]);
    await wrapper.get(".todo-item").trigger("click");
    expect(wrapper.emitted("create")).toHaveLength(1);
    wrapper.unmount();
  });

  it("supports reminder list fullscreen toggle via context menu, top-right exit button, and Escape key with symmetric morph", async () => {
    const wrapper = mount(TodoPanel, {
      props: {
        todoLists: [
          { id: "first", title: "第一组", collapsed: false, compact: true },
          { id: "second", title: "第二组", collapsed: true, compact: true },
        ],
        todos: {
          first: [{ id: "t1", text: "事项一", done: false }],
          second: [{ id: "t2", text: "事项二", done: false, notifyAt: Date.now() - 60000 }],
        },
        showCompleted: { first: false, second: false },
        titles: DEFAULT_TITLES,
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });

    const rect = (left: number, top: number, width: number, height: number) => ({
      left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}),
    } as DOMRect);
    const animateCalls: Array<{
      el: HTMLElement;
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
      onfinish: (() => void) | null;
    }> = [];
    const origAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, keyframes: Keyframe[], options?: KeyframeAnimationOptions) {
      const record = { el: this, keyframes, options: options ?? {}, onfinish: null as (() => void) | null };
      animateCalls.push(record);
      const anim = {
        cancel: vi.fn(),
        addEventListener: vi.fn(),
        set onfinish(fn: (() => void) | null) { record.onfinish = fn; },
        set oncancel(_fn: (() => void) | null) {},
      };
      return anim as unknown as Animation;
    }) as unknown as typeof HTMLElement.prototype.animate;

    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("todo-panel")) return rect(0, 0, 400, 700);
      if (this.classList.contains("todo-content-scroll")) return rect(10, 48, 380, 636);
      if (this.classList.contains("todo-section") && this.dataset.listId === "second") {
        return this.classList.contains("is-group-focused") ? rect(10, 48, 380, 636) : rect(10, 240, 240, 42);
      }
      if (this.classList.contains("todo-heading") && this.closest('.todo-section[data-list-id="second"]')) {
        const focused = this.closest(".todo-section")?.classList.contains("is-group-focused");
        return focused ? rect(10, 48, 380, 42) : rect(10, 240, 240, 42);
      }
      if (this.classList.contains("todo-collapse-button") && this.closest('.todo-section[data-list-id="second"]')) {
        return rect(18, 248, 26, 26);
      }
      if (this.tagName === "H3" && this.closest('.todo-section[data-list-id="second"]')) {
        const focused = this.closest(".todo-section")?.classList.contains("is-group-focused");
        return focused ? rect(22, 58, 180, 22) : rect(50, 250, 180, 22);
      }
      if (this.classList.contains("todo-heading-add-button") && this.closest('.todo-section[data-list-id="second"]')) {
        const focused = this.closest(".todo-section")?.classList.contains("is-group-focused");
        return focused ? rect(290, 54, 30, 30) : rect(290, 246, 30, 30);
      }
      if (this.classList.contains("todo-count") && this.closest('.todo-section[data-list-id="second"]')) {
        const focused = this.closest(".todo-section")?.classList.contains("is-group-focused");
        return focused ? rect(220, 54, 40, 30) : rect(250, 246, 40, 30);
      }
      if (this.classList.contains("todo-heading-actions") && this.closest('.todo-section[data-list-id="second"]')) {
        const focused = this.closest(".todo-section")?.classList.contains("is-group-focused");
        return focused ? rect(220, 54, 160, 30) : rect(250, 246, 130, 30);
      }
      return origGetRect.call(this);
    });

    try {
      await nextTick();
      expect(wrapper.get('[data-testid="todo-list-focus-button"]').attributes("aria-label")).toBe("全屏显示");

      // Maximize collapsed second list via three-dot menu
      await wrapper.get('.todo-section[data-list-id="second"] .todo-section-menu-button').trigger("click");
      await wrapper.get('[data-key="focus-list"]').trigger("click");
      await nextTick();
      expect(wrapper.get(".todo-panel").classes()).toContain("is-group-fullscreen");
      const second = wrapper.get('.todo-section[data-list-id="second"]');
      expect(second.classes()).toContain("is-group-focused");
      expect(second.classes()).not.toContain("is-collapsed");
      expect(second.find('.todo-collapse-button:not([aria-hidden="true"])').exists()).toBe(false);
      expect(second.get(".todo-heading").attributes("draggable")).toBe("false");
      expect(second.find('[data-testid="todo-list-exit-focus"]').exists()).toBe(true);
      expect(second.findAll(".todo-heading-actions > button").map(button => button.element)).toEqual([
        second.get(".todo-heading-add-button").element, second.get(".desk-paste-button").element,
        second.get(".todo-heading-focus-button").element, second.get(".todo-section-menu-button").element,
      ]);

      const enterCard = animateCalls.find((c) => c.el.classList.contains("todo-section"));
      const enterBackdrop = animateCalls.find((c) => c.el.classList.contains("todo-content-scroll"));
      const enterTitle = animateCalls.find((c) => c.el.tagName === "H3");
      const enterChevron = animateCalls.find((c) => c.el.classList.contains("todo-collapse-button"));
      const enterAddBtn = animateCalls.find((c) => c.el.classList.contains("todo-heading-add-button"));
      const enterCount = animateCalls.find((c) => c.el.classList.contains("todo-count"));
      const enterExitBtn = animateCalls.find((c) => c.el.classList.contains("todo-heading-focus-button"));
      expect(enterBackdrop?.el.dataset.focusMorphOverlay).toBe("backdrop");
      const enterBadge = animateCalls.find(c => c.el.classList.contains("todo-overdue-badge"));
      expect(enterBadge?.keyframes).toEqual([{ transform: "translateX(-140px)" }, { transform: "translateX(0px)" }]);
      expect(enterCard?.keyframes.map(frame => frame.clipPath)).toEqual([
        expect.stringContaining("inset(-8px 140px "), expect.stringContaining("inset(-8px 0px "),
      ]);
      expect(enterCard?.options).toEqual({ duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      expect(enterTitle?.keyframes).toEqual([{ transform: "translateX(28px)" }, { transform: "translateX(0px)" }]);
      expect(enterAddBtn).toBeUndefined();
      expect(enterCount?.keyframes).toEqual([{ transform: "translateX(30px)" }, { transform: "translateX(0px)" }]);
      expect(enterExitBtn?.options?.fill).toBe("backwards");
      expect(enterExitBtn?.keyframes).toEqual([{ opacity: 0, transform: "scale(0.82)" }, { opacity: 1, transform: "scale(1)" }]);
      enterCard?.onfinish?.();
      await nextTick();
      expect(second.find(".todo-collapse-button").exists()).toBe(false);

      // Minimize via Escape key and verify symmetric reverse keyframes
      animateCalls.length = 0;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await nextTick();
      expect(wrapper.get(".todo-panel").classes()).not.toContain("is-group-fullscreen");
      expect(second.classes()).toContain("is-collapsed");

      const exitCard = animateCalls.find((c) => c.el.classList.contains("todo-section"));
      const exitStage = animateCalls.find((c) => c.el.classList.contains("todo-content-scroll"));
      const exitTitle = animateCalls.find((c) => c.el.tagName === "H3");
      const exitChevron = animateCalls.find((c) => c.el.classList.contains("todo-collapse-button"));
      const exitAddBtn = animateCalls.find((c) => c.el.classList.contains("todo-heading-add-button"));
      const exitCount = animateCalls.find((c) => c.el.classList.contains("todo-count"));
      const exitFocusBtn = animateCalls.find((c) => c.el.classList.contains("todo-heading-focus-button"));
      expect(exitCard?.el.dataset.focusMorphOverlay).toBe("focus");
      const exitBadge = animateCalls.find(c => c.el.classList.contains("todo-overdue-badge"));
      expect(exitBadge?.keyframes).toEqual([...enterBadge!.keyframes].reverse());
      expect(exitCard?.keyframes).toEqual([...enterCard!.keyframes].reverse());
      expect(exitStage?.keyframes).toEqual([...enterBackdrop!.keyframes].reverse());
      expect(exitTitle?.keyframes).toEqual([...enterTitle!.keyframes].reverse());
      expect(exitChevron?.keyframes).toEqual([...enterChevron!.keyframes].reverse());
      expect(exitAddBtn).toBeUndefined();
      expect(exitCount?.keyframes).toEqual([...enterCount!.keyframes].reverse());
      expect(exitFocusBtn?.keyframes).toEqual([...enterExitBtn!.keyframes].reverse());
      exitCard?.onfinish?.();
      await nextTick();

      // Enter fullscreen on first list and exit via top-right exit button
      await wrapper.get('.todo-section[data-list-id="first"] .todo-section-menu-button').trigger("click");
      await wrapper.get('[data-key="focus-list"]').trigger("click");
      await nextTick();
      expect(wrapper.get('.todo-section[data-list-id="first"]').classes()).toContain("is-group-focused");
      await wrapper.get('[data-testid="todo-list-exit-focus"]').trigger("click");
      await nextTick();
      expect(wrapper.get(".todo-panel").classes()).not.toContain("is-group-fullscreen");
    } finally {
      HTMLElement.prototype.animate = origAnimate;
      vi.restoreAllMocks();
      wrapper.unmount();
    }
  });
});
