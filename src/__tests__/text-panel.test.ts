import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import TextPanel from "../components/TextPanel.vue";
import { guardSelectionOrigin } from "../utils/selectionOrigin";
import type { PolishResult } from "../sync/polishClient";
import type { LineItem } from "../types";
import { menuDropdownStub } from "./helpers/menu-dropdown-stub";

const tooltipStub = {
  template: '<span><slot name="trigger" /><slot /></span>',
};

/** 右键菜单「格式」组在 menuDropdownStub 里被拍平后的文案序列（子级 + 孙级按渲染顺序，分隔项渲染为空文案）。 */
const FORMAT_GROUP_LABELS = [
  "设置编号", "数字编号", "短横线编号", "恢复默认",
  "格式",
  "背景色", "琥珀", "玫红", "翠绿", "天蓝", "紫罗兰", "", "恢复默认",
  "文字颜色", "琥珀", "玫红", "翠绿", "天蓝", "紫罗兰", "", "恢复默认",
  "加粗", "斜体", "下划线", "中划线", "", "清除全部格式",
];

describe("TextPanel", () => {
  it("smoothly reveals the end of an auto-growing notebook in its scroll container", () => {
    const wrapper = mount(TextPanel, { attachTo: document.body, props: { titleId: "n", title: "N", lines: [{ text: "hello", indent: 0 }], autoGrow: true } });
    const container = document.createElement("div");
    container.style.overflowY = "auto";
    document.body.appendChild(container);
    container.appendChild(wrapper.element);
    let height = 200;
    Object.defineProperty(container, "scrollHeight", { get: () => height });
    Object.defineProperty(container, "clientHeight", { value: 200 });
    container.getBoundingClientRect = () => ({ bottom: 200 }) as DOMRect;
    wrapper.get("textarea").element.getBoundingClientRect = () => ({ bottom: 500 - container.scrollTop }) as DOMRect;
    let frame!: FrameRequestCallback;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { frame = callback; return 1; });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    (wrapper.vm as unknown as { scrollToEnd: () => void }).scrollToEnd();
    frame(100);
    height = 450;
    frame(210);
    expect(container.scrollTop).toBeGreaterThan(0);
    expect(container.scrollTop).toBeLessThan(250);
    height = 1000;
    frame(320);
    expect(container.scrollTop).toBe(316);
    wrapper.unmount();
    container.remove();
    raf.mockRestore();
    cancel.mockRestore();
  });
  /** 注入 navigator.clipboard mock 并在结束后恢复——泄漏会破坏同文件里
   *  「无 async clipboard 时保留原生菜单」的既有用例。 */
  async function withClipboard(test: () => Promise<void> | void): Promise<void> {
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: vi.fn().mockResolvedValue(""), writeText: vi.fn() },
    });
    try {
      await test();
    } finally {
      if (previous) Object.defineProperty(navigator, "clipboard", previous);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  }

  it("opens numbering on hover and resets only the selected lines, preserving indentation and formatting", async () => {
    const lines: LineItem[] = [
      { text: "1. one", indent: 0 },
      { text: "- two", indent: 1, marks: [{ type: "bold", start: 2, end: 5 }] },
      { text: "- three", indent: 0 },
    ];
    const wrapper = mount(TextPanel, {
      attachTo: document.body, props: { titleId: "n", title: "Notes", lines },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    try {
      const input = wrapper.get("textarea");
      const target = input.element;
      target.focus();
      const end = target.value.indexOf("- three");
      target.setSelectionRange(3, end);
      await input.trigger("select");
      await flushPromises();
      const button = document.querySelector<HTMLButtonElement>('.selection-toolbar button[aria-label="设置编号"]')!;
      button.dispatchEvent(new MouseEvent("mouseenter"));
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll(".dropdown-option").map(item => item.text())).toEqual(["数字编号", "短横线编号", "恢复默认"]);
      expect([target.selectionStart, target.selectionEnd]).toEqual([3, end]);
      await wrapper.get('[data-key="list-plain"]').trigger("click");
      expect(target.value).toBe("one\n    two\n- three");
      expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
        { text: "one", indent: 0 },
        { text: "two", indent: 1, marks: [{ type: "bold", start: 0, end: 3 }] },
        lines[2],
      ]);
      await input.trigger("keydown", { key: "z", ctrlKey: true });
      expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual(lines);
    } finally {
      wrapper.unmount();
    }
  });

  it("sets numbering on the current line or selected lines and keeps marks and undo", async () => {
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: { titleId: "n", title: "Notes", lines: [
        { text: "one", indent: 0 }, { text: "- two", indent: 0, marks: [{ type: "bold", start: 2, end: 5 }] },
        { text: "three", indent: 0 },
      ] },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    const input = wrapper.get("textarea");
    const target = input.element;
    target.focus();
    target.setSelectionRange(1, 10);
    await input.trigger("select");
    await flushPromises();
    document.querySelector<HTMLButtonElement>('.selection-toolbar button[aria-label="设置编号"]')!.click();
    await flushPromises();
    await wrapper.get('[data-key="list-numbered"]').trigger("click");
    expect(target.value).toBe("1. one\n2. two\nthree");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toMatchObject([
      { text: "1. one" }, { text: "2. two", marks: [{ type: "bold", start: 3, end: 6 }] }, { text: "three" },
    ]);
    await input.trigger("keydown", { key: "z", ctrlKey: true });
    expect(target.value).toBe("one\n- two\nthree");
    target.setSelectionRange(2, 2);
    await input.trigger("select");
    await input.trigger("contextmenu");
    await wrapper.get('[data-key="list-bullet"]').trigger("click");
    expect(target.value).toBe("- one\n- two\nthree");
    expect(target.selectionStart).toBe(4);
    wrapper.unmount();
  });

  it.each([
    ["1. one", "two\r\n- three", "1. one\n2. two\n3. three"],
    ["    - one\n    - ", "two\nthree", "    - one\n    - two\n    - three"],
    ["1. one\n", "two\n3. three", "1. one\n2. two\n3. three"],
  ])("continues list paste after %j in one undo step", async (value, pasted, expected) => {
    const wrapper = mount(TextPanel, { props: {
      titleId: "n", title: "Notes", lines: value.split("\n").map(text => ({ text, indent: 0 })),
    } });
    const input = wrapper.get("textarea");
    await input.trigger("click");
    input.element.setSelectionRange(value.length, value.length);
    await input.trigger("paste", { clipboardData: { getData: () => pasted } });
    expect(input.element.value).toBe(expected);
    expect(input.element.selectionStart).toBe(expected.length);
    await input.trigger("keydown", { key: "z", ctrlKey: true });
    expect(input.element.value).toBe(value);
    wrapper.unmount();
  });

  it.each(["header", "context"])("continues numbered clipboard text from the %s menu", async (entry) => {
    await withClipboard(async () => {
      vi.mocked(navigator.clipboard.readText).mockResolvedValue("two\nthree");
      const wrapper = mount(TextPanel, {
        props: { titleId: "n", title: "Notes", lines: [{ text: "1. one", indent: 0 }] },
        global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
      });
      const input = wrapper.get("textarea");
      if (entry === "header") {
        await (wrapper.vm as unknown as { appendPaste: () => Promise<void> }).appendPaste();
      } else {
        input.element.setSelectionRange(6, 6);
        await input.trigger("contextmenu");
        await wrapper.get('[data-key="paste"]').trigger("click");
        await flushPromises();
      }
      expect(input.element.value).toBe("1. one\n2. two\n3. three");
      wrapper.unmount();
    });
  });

  it.each(["bold", "italic", "underline", "strike"])("opens text styles on hover and toggles %s", async type => {
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: { titleId: "n", title: "Notes", lines: [{ text: "hello", indent: 0 }] },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    try {
      const input = wrapper.get("textarea");
      input.element.focus();
      input.element.setSelectionRange(1, 4);
      await input.trigger("select");
      await flushPromises();
      const button = document.querySelector<HTMLButtonElement>('.selection-toolbar button[aria-label="加粗"]')!;
      button.dispatchEvent(new MouseEvent("mouseenter"));
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll(".dropdown-option").map(item => item.text())).toEqual(["加粗", "斜体", "下划线", "中划线", "恢复默认"]);
      expect([input.element.selectionStart, input.element.selectionEnd]).toEqual([1, 4]);
      await wrapper.get(`[data-key="format-${type}"]`).trigger("click");
      expect(wrapper.get(`.text-mirror:not(.text-selection-mirror) .mark-${type}`).text()).toBe("ell");
      expect(wrapper.find(".dropdown-option").exists()).toBe(false);
      expect(input.element.value).toBe("hello");
      await input.trigger("keydown", { key: "z", ctrlKey: true });
      expect(wrapper.find(`.mark-${type}`).exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("resets only the four text styles in the selection and undoes them together", async () => {
    const styles = (["bold", "italic", "underline", "strike"] as const).map(type => ({ type, start: 0, end: 5 }));
    const colors = [
      { type: "highlight", color: "rose", start: 0, end: 5 },
      { type: "color", color: "blue", start: 0, end: 5 },
    ] as const;
    const lines: LineItem[] = [{ text: "hello", indent: 0, marks: [...colors, ...styles] }];
    const wrapper = mount(TextPanel, {
      attachTo: document.body, props: { titleId: "n", title: "Notes", lines },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    try {
      const input = wrapper.get("textarea");
      input.element.focus();
      input.element.setSelectionRange(1, 4);
      await input.trigger("select");
      await flushPromises();
      const button = document.querySelector<HTMLButtonElement>('.selection-toolbar button[aria-label="加粗"]')!;
      button.dispatchEvent(new MouseEvent("mouseenter"));
      await wrapper.vm.$nextTick();
      await wrapper.get('[data-key="format-style-clear"]').trigger("click");
      expect(wrapper.emitted("update")).toHaveLength(1);
      expect(wrapper.emitted("update")?.[0][0]).toEqual([{ text: "hello", indent: 0, marks: [
        ...styles.map(mark => ({ ...mark, end: 1 })),
        ...colors,
        ...styles.map(mark => ({ ...mark, start: 4 })),
      ] }]);
      await input.trigger("keydown", { key: "z", ctrlKey: true });
      expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual(lines);
    } finally {
      wrapper.unmount();
    }
  });

  it("shows selection actions and applies bold to the selected text", async () => {
    guardSelectionOrigin(document);
    const wrapper = mount(TextPanel, { attachTo: document.body, props: {
      titleId: "title", title: "Notes", lines: [{ text: "hello", indent: 0 }],
    } });
    const textarea = wrapper.get("textarea").element;
    textarea.focus();
    textarea.setSelectionRange(1, 4);
    await wrapper.get("textarea").trigger("select");
    await flushPromises();
    const button = document.querySelector<HTMLButtonElement>('.selection-toolbar button[aria-label="加粗"]');
    expect(button).not.toBeNull();
    button!.dispatchEvent(new MouseEvent("mouseenter"));
    await wrapper.vm.$nextTick();
    button!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    button!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    button!.click();
    await flushPromises();
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "hello", indent: 0, marks: [{ type: "bold", start: 1, end: 4 }] },
    ]);
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([4, 4]);
    await wrapper.vm.$nextTick();
    expect(document.querySelector(".selection-toolbar")).toBeNull();
    wrapper.unmount();
  });

  it.each([
    ["背景色", "format-highlight-rose", "highlight"],
    ["文字颜色", "format-color-blue", "color"],
  ])("opens the %s palette and applies its chosen color", async (label, key, type) => {
    guardSelectionOrigin(document);
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: { titleId: "title", title: "Notes", lines: [{ text: "hello", indent: 0 }] },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.focus();
    textarea.setSelectionRange(1, 4);
    await wrapper.get("textarea").trigger("select");
    await flushPromises();
    const button = document.querySelector<HTMLButtonElement>(`.selection-toolbar button[aria-label="${label}"]`)!;
    button.dispatchEvent(new MouseEvent("mouseenter"));
    await wrapper.vm.$nextTick();
    expect(wrapper.find(`[data-key="${key}"]`).exists()).toBe(true);
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 4]);
    await wrapper.get(`[data-key="${key}"]`).trigger("click");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "hello", indent: 0, marks: [{ type, start: 1, end: 4, color: type === "color" ? "blue" : "rose" }] },
    ]);
    await flushPromises();
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([4, 4]);
    expect(document.querySelector(".selection-toolbar")).toBeNull();
    expect(wrapper.find(".text-selection-mirror .is-selected").exists()).toBe(false);
    wrapper.unmount();
  });

  it("keeps the toolbar in view and away from the selected lines as the notebook scrolls and resizes", async () => {
    const column = document.createElement("div");
    column.style.overflowY = "auto";
    document.body.append(column);
    const wrapper = mount(TextPanel, {
      attachTo: column,
      props: { titleId: "title", title: "Notes", lines: [{ text: "hello", indent: 0 }], autoGrow: true },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    try {
      const textarea = wrapper.get("textarea").element;
      column.getBoundingClientRect = () => new DOMRect(0, 100, window.innerWidth, 300);
      textarea.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, 800);
      textarea.focus();
      textarea.setSelectionRange(1, 4);
      await wrapper.get("textarea").trigger("select");
      await flushPromises();
      const toolbar = document.querySelector<HTMLElement>(".selection-toolbar")!;
      const selected = wrapper.get(".text-selection-mirror .is-selected").element;
      let y = 110;
      selected.getBoundingClientRect = () => new DOMRect(window.innerWidth - 30, y, 20, 20);
      toolbar.getBoundingClientRect = () => new DOMRect(0, 0, 124, 40);
      window.dispatchEvent(new Event("resize"));
      expect(toolbar.style.left).toBe(`${window.innerWidth - 124 - 8}px`);
      expect(toolbar.style.top).toBe("138px");
      toolbar.querySelector("button")!.dispatchEvent(new MouseEvent("mouseenter"));
      await wrapper.vm.$nextTick();
      expect(wrapper.find('[data-key="format-highlight-rose"]').exists()).toBe(true);
      y = 250;
      column.dispatchEvent(new Event("scroll"));
      await wrapper.vm.$nextTick();
      expect(toolbar.style.top).toBe("202px");
      expect(wrapper.find('[data-key="format-highlight-rose"]').exists()).toBe(false);
      y = 40;
      column.dispatchEvent(new Event("scroll"));
      expect(toolbar.style.visibility).toBe("hidden");
      y = 280;
      textarea.dispatchEvent(new Event("scroll"));
      expect(toolbar.style.visibility).not.toBe("hidden");
      expect(toolbar.style.top).toBe("232px");
      expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 4]);
    } finally {
      wrapper.unmount();
      column.remove();
    }
  });

  it("hides the selection toolbar when a context menu opens, including delayed selection events", async () => {
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: { titleId: "title", title: "Notes", lines: [{ text: "hello", indent: 0 }] },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.focus();
    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");
    await flushPromises();
    expect(document.querySelector(".selection-toolbar")).not.toBeNull();
    await wrapper.get("textarea").trigger("contextmenu", { button: 2 });
    await wrapper.get("textarea").trigger("select");
    await flushPromises();
    expect(wrapper.find('[data-key="format"]').exists()).toBe(true);
    expect(document.querySelector(".selection-toolbar")).toBeNull();
    wrapper.unmount();
  });

  it.each(["input", "selectionchange"])("hides the toolbar when the selection collapses on %s", async (event) => {
    const wrapper = mount(TextPanel, { attachTo: document.body, props: {
      titleId: "title", title: "Notes", lines: [{ text: "hello", indent: 0 }],
    } });
    const textarea = wrapper.get("textarea").element;
    textarea.focus();
    textarea.setSelectionRange(1, 4);
    await wrapper.get("textarea").trigger("select");
    await flushPromises();
    expect(document.querySelector(".selection-toolbar")).not.toBeNull();
    // Let the editor's deferred initial selection restoration finish before
    // simulating a subsequent user change to the selection.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (event === "input") {
      textarea.setRangeText("", 1, 4, "end");
      await wrapper.get("textarea").trigger("input");
    } else {
      textarea.setSelectionRange(1, 1);
      document.dispatchEvent(new Event("selectionchange"));
    }
    await flushPromises();
    expect(document.querySelector(".selection-toolbar")).toBeNull();
    wrapper.unmount();
  });

  it("renders four-space indentation without injected dash markers", () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "root", indent: 0 },
          { text: "child", indent: 2 },
        ],
      },
    });

    expect(wrapper.get("textarea").element.value).toBe("root\n        child");
    expect(wrapper.find(".text-bullet-layer").exists()).toBe(false);
  });

  it("stores four-space indented text lines as indentation depth", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [],
      },
    });

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").setValue("root\n    child");

    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "root", indent: 0 },
      { text: "child", indent: 1 },
    ]);
  });

  it("keeps four-space indentation when pressing Enter", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "child", indent: 1 }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Enter" });

    expect(textarea.value).toBe("    child\n    ");
  });

  it("moves the current line up with Ctrl+ArrowUp, adapting list numbering", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "1. 第一", indent: 0 },
          { text: "2. 第二", indent: 0 },
        ],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("keydown", { key: "ArrowUp", ctrlKey: true });

    expect(textarea.value).toBe("1. 第二\n2. 第一");
    expect(textarea.selectionStart).toBe(5);
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 第二", indent: 0 },
      { text: "2. 第一", indent: 0 },
    ]);
  });

  it("moves the current line down with Cmd+ArrowDown", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "第一", indent: 0 },
          { text: "第二", indent: 0 },
        ],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const caret = "第一".length;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(caret, caret);
    await wrapper.get("textarea").trigger("keydown", { key: "ArrowDown", metaKey: true });

    expect(textarea.value).toBe("第二\n第一");
    expect(textarea.selectionStart).toBe(5);
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "第二", indent: 0 },
      { text: "第一", indent: 0 },
    ]);
  });

  it("does not insert a dash marker when pressing Enter on a root line", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Enter" });

    expect(textarea.value).toBe("root\n");
  });

  it("keeps the caret on the outdented dash line when Shift+Tab rejoins the numbered list", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "1. 一", indent: 0 },
          { text: "2. 二", indent: 0 },
          { text: "- a", indent: 1 },
          { text: "- b", indent: 1 },
          { text: "3. 三", indent: 0 },
          { text: "4. 四", indent: 0 },
          { text: "5. 五", indent: 0 },
        ],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const caret = "1. 一\n2. 二\n    - a\n    - b".length;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(caret, caret);
    await wrapper.get("textarea").trigger("keydown", { key: "Tab", shiftKey: true });

    expect(textarea.value).toBe("1. 一\n2. 二\n    - a\n3. b\n4. 三\n5. 四\n6. 五");
    expect(textarea.selectionStart).toBe("1. 一\n2. 二\n    - a\n3. b".length);
    expect(textarea.selectionEnd).toBe("1. 一\n2. 二\n    - a\n3. b".length);
    wrapper.unmount();
  });

  it.each([
    ["1. 上方", "1. 上方\n2. 第一\n3. 第二\n4. 后续"],
    ["- 上方", "- 上方\n- 第一\n- 第二\n- 后续"],
  ])("multi-line Shift+Tab follows the list format of %s", async (above, expected) => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title", title: "工作空间",
        lines: [
          { text: above, indent: 0 },
          { text: "- 第一", indent: 1 },
          { text: "1. 第二", indent: 1 },
          { text: above.startsWith("1.") ? "2. 后续" : "- 后续", indent: 0 },
        ],
      },
    });
    await wrapper.get("textarea").trigger("dblclick");
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const start = textarea.value.indexOf("    - 第一");
    const end = textarea.value.indexOf("\n", textarea.value.indexOf("第二"));
    textarea.setSelectionRange(start, end);
    await wrapper.get("textarea").trigger("keydown", { key: "Tab", shiftKey: true });
    expect(textarea.value).toBe(expected);
    expect(textarea.selectionStart).toBe(start);
    expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe(expected.split("\n").slice(1, 3).join("\n"));
    wrapper.unmount();
  });

  it("continues an indented dash line after the current line when pressing Shift+Enter", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "- child text", indent: 1 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const caret = textarea.value.indexOf(" text");
    textarea.setSelectionRange(caret, caret);

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(caret, caret);
    await wrapper.get("textarea").trigger("keydown", { key: "Enter", shiftKey: true });

    expect(textarea.value).toBe("    - child text\n    - ");
    expect(textarea.selectionStart).toBe("    - child text\n    - ".length);
    expect(textarea.selectionEnd).toBe("    - child text\n    - ".length);
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "- child text", indent: 1 },
      { text: "- ", indent: 1 },
    ]);
  });

  it("continues indented numbered lists with the next number when pressing Enter", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "1. 第一项", indent: 1 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Enter" });

    expect(textarea.value).toBe("    1. 第一项\n    2. ");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 第一项", indent: 1 },
      { text: "2. ", indent: 1 },
    ]);
  });

  it("continues root numbered lists after the current line when pressing Shift+Enter", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "1. 第一项", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const caret = textarea.value.indexOf("一");
    textarea.setSelectionRange(caret, caret);

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(caret, caret);
    await wrapper.get("textarea").trigger("keydown", { key: "Enter", shiftKey: true });

    expect(textarea.value).toBe("1. 第一项\n2. ");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 第一项", indent: 0 },
      { text: "2. ", indent: 0 },
    ]);
  });

  it("continues root dash lists after the current line when pressing Shift+Enter", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "- 第一项", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const caret = textarea.value.indexOf("一");
    textarea.setSelectionRange(caret, caret);

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(caret, caret);
    await wrapper.get("textarea").trigger("keydown", { key: "Enter", shiftKey: true });

    expect(textarea.value).toBe("- 第一项\n- ");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "- 第一项", indent: 0 },
      { text: "- ", indent: 0 },
    ]);
  });

  it("continues numbered lists when pressing Enter", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "1. 第一项", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Enter" });

    expect(textarea.value).toBe("1. 第一项\n2. ");
  });

  it("keeps a fully highlighted numbered line aligned after inserting a line above", async () => {
    const wrapper = mount(TextPanel, { props: { titleId: "workspace-title", title: "记事本", lines: [
      { text: "1. 第一", indent: 0 },
      { text: "2. 第二", indent: 0, marks: [{ type: "highlight", color: "amber", start: 0, end: 5 }] },
    ] } });
    const input = wrapper.get("textarea");
    await input.trigger("dblclick");
    input.element.setSelectionRange(5, 5);
    await input.trigger("keydown", { key: "Enter" });
    const lines = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(lines[2]).toEqual({ text: "3. 第二", indent: 0, marks: [{ type: "highlight", color: "amber", start: 0, end: 5 }] });
    expect(wrapper.get(".text-mirror:not(.text-selection-mirror)").findAll(".mark-highlight-amber").map((el) => el.element.textContent).join("")).toBe("3. 第二");
  });

  it("renders list markers in the uniform content color and highlight", () => {
    const wrapper = mount(TextPanel, { props: { titleId: "workspace-title", title: "记事本", lines: [
      { text: "1. 文字", indent: 0, marks: [
        { type: "highlight", color: "amber", start: 3, end: 5 },
        { type: "color", color: "blue", start: 3, end: 5 },
      ] },
      { text: "2. 部分文字", indent: 0, marks: [{ type: "highlight", color: "rose", start: 3, end: 5 }] },
    ] } });
    const mirror = wrapper.get(".text-mirror");
    expect(mirror.get(".mark-highlight-amber.mark-text-blue").element.textContent).toBe("1. ");
    expect(mirror.find(".mark-highlight-rose").text()).toBe("部分");
  });

  it("continues unordered root lists when pressing Enter", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "- 第一项", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Enter" });

    expect(textarea.value).toBe("- 第一项\n- ");
  });

  it("exits empty numbered or unordered root lists when pressing Enter", async () => {
    const numbered = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "2. ", indent: 0 }],
      },
    });
    const numberedTextarea = numbered.get("textarea").element;
    numberedTextarea.setSelectionRange(numberedTextarea.value.length, numberedTextarea.value.length);

    await numbered.get("textarea").trigger("dblclick");
    await numbered.get("textarea").trigger("keydown", { key: "Enter" });

    expect(numberedTextarea.value).toBe("");
    numbered.unmount();

    const unordered = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "- ", indent: 0 }],
      },
    });
    const unorderedTextarea = unordered.get("textarea").element;
    unorderedTextarea.setSelectionRange(unorderedTextarea.value.length, unorderedTextarea.value.length);

    await unordered.get("textarea").trigger("dblclick");
    await unordered.get("textarea").trigger("keydown", { key: "Enter" });

    expect(unorderedTextarea.value).toBe("");
    unordered.unmount();
  });

  it("exits indentation when pressing Enter on an empty indented marker line", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "", indent: 2 }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Enter" });
    await wrapper.vm.$nextTick();

    expect(textarea.value).toBe("");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([]);
  });

  it("undoes the latest text edit with Ctrl+Z inside the current editor", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("click");
    await wrapper.get("textarea").setValue("root changed");
    await wrapper.get("textarea").trigger("keydown", { key: "z", ctrlKey: true });

    expect(textarea.value).toBe("root");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: "root", indent: 0 }]);
  });

  it("only outdents with Shift+Tab while Backspace and Delete stay native", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "", indent: 2 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("click");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    const backspace = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
    textarea.dispatchEvent(backspace);

    expect(backspace.defaultPrevented).toBe(false);
    expect(textarea.value).toBe("        ");
    expect(wrapper.emitted("update")).toBeUndefined();

    const deleteKey = new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true });
    textarea.dispatchEvent(deleteKey);

    expect(deleteKey.defaultPrevented).toBe(false);
    expect(textarea.value).toBe("        ");
    expect(wrapper.emitted("update")).toBeUndefined();

    await wrapper.get("textarea").trigger("keydown", { key: "Tab", shiftKey: true });

    expect(textarea.value).toBe("    ");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: "", indent: 1 }]);
  });

  it("uses roomier text spacing in notes and workspace editors", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    const baseRule = styles.match(/\.text-editor-textarea\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    const workspaceRule = styles.match(/\.workspace-panel \.text-editor-textarea\s*\{([\s\S]*?)\}/)?.[1] ?? "";

    expect(baseRule).toContain("padding: 10px 12px");
    expect(baseRule).toContain("line-height: 1.68");
    expect(baseRule).toContain("letter-spacing: 0.01em");
    expect(workspaceRule).toContain("padding: 14px 16px");
    expect(workspaceRule).toContain("line-height: 1.82");
  });

  it("turns a root line into an indented bullet with a collapsed trailing caret", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Tab" });

    expect(textarea.value).toBe("    - root");
    expect(textarea.selectionStart).toBe(textarea.selectionEnd);
    expect(textarea.selectionStart).toBe("    - root".length);
  });

  it("converts a numbered line into an indented bullet when Tab is pressed at the marker", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "note-title",
        title: "备忘录",
        lines: [
          { text: "1. 第一项", indent: 0 },
          { text: "2. 第二项", indent: 0 },
        ],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    // Caret right after the "2. " marker (start of the item text).
    const caret = textarea.value.indexOf("第二项");
    textarea.setSelectionRange(caret, caret);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Tab" });

    expect(textarea.value).toBe("1. 第一项\n    - 第二项");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 第一项", indent: 0 },
      { text: "- 第二项", indent: 1 },
    ]);
  });

  it("indents a numbered item to a bullet when no same-level sibling exists (caret in text)", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "note-title",
        title: "备忘录",
        lines: [
          { text: "1. 第一项", indent: 0 },
          { text: "2. 第二项", indent: 0 },
        ],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    // Caret inside the item text (not at the marker) still syncs the marker.
    const caret = textarea.value.indexOf("第二项") + 1;
    textarea.setSelectionRange(caret, caret);

    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "Tab" });

    expect(textarea.value).toBe("1. 第一项\n    - 第二项");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 第一项", indent: 0 },
      { text: "- 第二项", indent: 1 },
    ]);
  });

  it("does not intercept Enter while Chinese IME composition is active", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "ni", indent: 0 }],
      },
      global: {
        stubs: {
          NTooltip: tooltipStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element;
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "isComposing", { value: true });

    textarea.dispatchEvent(event);
    await wrapper.vm.$nextTick();

    expect(event.defaultPrevented).toBe(false);
    expect(wrapper.emitted("update")).toBeUndefined();
  });

  it("starts editing from a single click", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea");

    expect(textarea.attributes("readonly")).toBeDefined();

    await textarea.trigger("keydown", { key: "Tab" });
    expect((textarea.element as HTMLTextAreaElement).value).toBe("root");

    await textarea.trigger("click");

    expect(textarea.attributes("readonly")).toBeUndefined();
  });

  it("does not prevent the native focus when click editing starts", async () => {
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });

    textarea.dispatchEvent(event);
    await wrapper.vm.$nextTick();

    expect(event.defaultPrevented).toBe(false);
    expect(textarea.readOnly).toBe(false);
    expect(document.activeElement).toBe(textarea);

    wrapper.unmount();
  });

  it("unlocks mobile touch editing before the native focus step", async () => {
    const PointerEventStub = window.PointerEvent;
    vi.stubGlobal("PointerEvent", undefined);
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    const firstTouch = new TouchEvent("touchstart", { bubbles: true, cancelable: true });
    textarea.dispatchEvent(firstTouch);
    await wrapper.vm.$nextTick();

    expect(firstTouch.defaultPrevented).toBe(false);
    expect(textarea.readOnly).toBe(false);
    expect(textarea.inputMode).toBe("text");

    wrapper.unmount();
    vi.stubGlobal("PointerEvent", PointerEventStub);
  });

  it("unlocks mobile pointer editing before the native focus step", async () => {
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    const firstTap = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(firstTap, "pointerType", { value: "touch" });
    textarea.dispatchEvent(firstTap);
    await wrapper.vm.$nextTick();

    expect(firstTap.defaultPrevented).toBe(false);
    expect(textarea.readOnly).toBe(false);
    expect(textarea.inputMode).toBe("text");

    wrapper.unmount();
  });

  it("starts click editing with a collapsed caret", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(1, 5);
    await wrapper.get("textarea").trigger("click");
    await wrapper.vm.$nextTick();

    expect(textarea.selectionStart).toBe(textarea.selectionEnd);
  });

  it("does not override text selection after the editor is already active", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("click");
    textarea.setSelectionRange(1, 5);
    await wrapper.get("textarea").trigger("mouseup");
    await wrapper.get("textarea").trigger("click");
    await wrapper.vm.$nextTick();

    expect(textarea.selectionStart).toBe(1);
    expect(textarea.selectionEnd).toBe(5);
  });

  it("preserves a mouse text selection when readonly text starts editing", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(1, 5);
    await wrapper.get("textarea").trigger("mouseup");
    await wrapper.get("textarea").trigger("click");
    await wrapper.vm.$nextTick();

    expect(textarea.readOnly).toBe(false);
    expect(textarea.selectionStart).toBe(1);
    expect(textarea.selectionEnd).toBe(5);
  });

  it("keeps the caret at the original clicked position when double-click editing starts", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(6, 6);
    await wrapper.get("textarea").trigger("mouseup");
    textarea.setSelectionRange(1, 5);
    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.vm.$nextTick();

    expect(textarea.selectionStart).toBe(6);
    expect(textarea.selectionEnd).toBe(6);
  });

  it("opens the usage guide from a text panel context menu", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });

    await wrapper.get(".text-editor-frame").trigger("contextmenu");
    await wrapper.get(".dropdown-option").trigger("click");

    expect(wrapper.emitted("guide")?.[0]).toEqual([expect.any(HTMLElement), true]);
  });

  it("opens the title edit menu from any blank point in the header bar", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });

    await wrapper.get(".panel-header").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["重命名"]);

    await wrapper.get(".dropdown-option").trigger("click");

    expect(wrapper.find(".title-edit-input").exists()).toBe(true);
    wrapper.unmount();
  });

  it("shows the custom textarea menu when async clipboard APIs are unavailable", async () => {
    Object.assign(navigator, { clipboard: undefined });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 12,
      clientY: 16,
    });

    textarea.dispatchEvent(event);
    await wrapper.vm.$nextTick();

    expect(event.defaultPrevented).toBe(true);
    expect(wrapper.get('[data-key="paste"]').attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("shows copy and paste actions when right-clicking selected editable text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue(" pasted");
    Object.assign(navigator, { clipboard: { writeText, readText } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["剪切", "复制", "粘贴", ...FORMAT_GROUP_LABELS, "删除"]);

    textarea.setSelectionRange(4, 4);
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "复制")?.trigger("click");
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("root");
    wrapper.unmount();
  });

  it("cuts selected notebook text only after copying it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const wrapper = mount(TextPanel, {
      props: { titleId: "note", title: "Note", lines: [{ text: "root text", indent: 0 }] },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="cut"]').trigger("click");
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("root"));
    await vi.waitFor(() => expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: " text", indent: 0 }]));
    wrapper.unmount();
  });

  it("keeps copy disabled without a selection while paste can start editing from the context menu", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue(" pasted"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(0, 0);
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.get('[data-key="format"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-key="delete"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-key="copy"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-key="paste"]').attributes("disabled")).toBeUndefined();

    await wrapper.get('[data-key="copy"]').trigger("click");

    expect(wrapper.emitted("guide")).toBeUndefined();
    wrapper.unmount();
  });

  it("enables copy and paste for selected readonly text from the context menu", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue(" pasted"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.get('[data-key="copy"]').attributes("disabled")).toBeUndefined();
    expect(wrapper.get('[data-key="paste"]').attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });

  it("enters editing mode immediately after text selection", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "可以被选中的文本", indent: 0 }],
      },
      // 真实浏览器里拖选必然伴随焦点：select 事件进入编辑态的前提是 textarea
      // 持焦点（连到文档才可能在 jsdom 里聚焦）。
      attachTo: document.body,
    });
    try {
      const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
      textarea.focus();
      textarea.setSelectionRange(0, 4);

      await wrapper.get("textarea").trigger("select");

      expect(textarea.readOnly).toBe(false);
      expect(textarea.getAttribute("inputmode")).toBe("text");
    } finally {
      wrapper.unmount();
    }
  });

  it("copies a readonly mouse selection from the context menu after editing starts", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText, readText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("mouseup");
    await wrapper.get("textarea").trigger("click");
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="copy"]').trigger("click");
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("root");
    wrapper.unmount();
  });

  it("falls back to the browser copy command when async clipboard writing fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("clipboard denied"));
    const execCommand = vi.fn().mockReturnValue(true);
    Object.assign(navigator, { clipboard: { writeText, readText: vi.fn() } });
    Object.assign(document, { execCommand });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="copy"]').trigger("click");
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("root");
    expect(execCommand).toHaveBeenCalledWith("copy");
    wrapper.unmount();
  });

  it("pastes clipboard text from the context menu before the text panel is focused", async () => {
    const readText = vi.fn().mockResolvedValue(" pasted");
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    expect(wrapper.get('[data-key="paste"]').attributes("disabled")).toBeUndefined();

    await wrapper.get('[data-key="paste"]').trigger("click");
    await Promise.resolve();

    expect(textarea.readOnly).toBe(false);
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: "root pasted", indent: 0 }]);
    wrapper.unmount();
  });

  it("falls back to the browser paste command when async clipboard reading fails", async () => {
    const readText = vi.fn().mockRejectedValue(new Error("clipboard denied"));
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const execCommand = vi.fn((command: string) => {
      if (command !== "paste") return false;
      textarea.setRangeText(" fallback", textarea.selectionStart ?? textarea.value.length, textarea.selectionEnd ?? textarea.value.length, "end");
      return true;
    });
    Object.assign(document, { execCommand });

    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="paste"]').trigger("click");
    await Promise.resolve();

    expect(readText).toHaveBeenCalled();
    expect(execCommand).toHaveBeenCalledWith("paste");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: "root fallback", indent: 0 }]);
    wrapper.unmount();
  });

  it("notifies with the image bubble when context-menu paste finds an image clipboard", async () => {
    const readText = vi.fn().mockResolvedValue("");
    const read = vi.fn().mockResolvedValue([{ types: ["image/png"] }]);
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn(), read } });
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="paste"]').trigger("click");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(wrapper.emitted("update")).toBeUndefined();
    // 图片剪贴板给出可行动的对应提示：Ctrl+V 会把图贴到贴图区。
    const events = wrapper.emitted("polishMessage");
    expect(events?.at(-1)?.[0]).toBe("fallback");
    expect(events?.at(-1)?.[1]).toContain("Ctrl+V");
    wrapper.unmount();
  });

  it("notifies when context-menu paste finds no text in the clipboard", async () => {
    const readText = vi.fn().mockResolvedValue("");
    const read = vi.fn().mockResolvedValue([{ types: ["text/plain"] }]);
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn(), read } });
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="paste"]').trigger("click");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(wrapper.emitted("update")).toBeUndefined();
    const events = wrapper.emitted("polishMessage");
    expect(events?.at(-1)?.[0]).toBe("fallback");
    expect(events?.at(-1)?.[1]).toContain("没有文字");
    wrapper.unmount();
  });

  it("pastes clipboard text into the editable text panel from the context menu", async () => {
    const readText = vi.fn().mockResolvedValue(" pasted");
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();

    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: "root pasted", indent: 0 }]);
    wrapper.unmount();
  });

  it("normalizes visible pasted ordered lists before emitting updates", async () => {
    const readText = vi.fn().mockResolvedValue("\n10. 第四项");
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "1. 第一项", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();

    expect(textarea.value).toBe("1. 第一项\n2. 第四项");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 第一项", indent: 0 },
      { text: "2. 第四项", indent: 0 },
    ]);
    wrapper.unmount();
  });

  it("still pastes from the context menu after the editor blurs to the menu", async () => {
    const readText = vi.fn().mockResolvedValue(" pasted");
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get("textarea").trigger("blur");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();

    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: "root pasted", indent: 0 }]);
    wrapper.unmount();
  });

  it("renumbers root ordered lists after a middle item is removed", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "note-title",
        title: "备忘录",
        lines: [
          { text: "1. 第一项", indent: 0 },
          { text: "2. 第二项", indent: 0 },
          { text: "4. 第四项", indent: 0 },
        ],
      },
    });

    expect(wrapper.get("textarea").element.value).toBe("1. 第一项\n2. 第二项\n3. 第四项");

    await wrapper.get("textarea").trigger("click");
    await wrapper.get("textarea").setValue("1. 第一项\n3. 第四项");

    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 第一项", indent: 0 },
      { text: "2. 第四项", indent: 0 },
    ]);
  });

  it("adjusts the caret when auto-renumbering shortens text before it", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "note-title",
        title: "备忘录",
        lines: [{ text: "1. 第一项", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const raw = "1. 第一项\n10. 第四项";
    const expected = "1. 第一项\n2. 第四项";
    const rawCaret = raw.indexOf("第四项");
    const expectedCaret = expected.indexOf("第四项");

    await wrapper.get("textarea").trigger("click");
    textarea.value = raw;
    textarea.setSelectionRange(rawCaret, rawCaret);
    await wrapper.get("textarea").trigger("input");

    expect(textarea.value).toBe(expected);
    expect(textarea.selectionStart).toBe(expectedCaret);
    expect(textarea.selectionEnd).toBe(expectedCaret);
  });

  it("renumbers ordered lists independently by indentation level", () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "1. 父项", indent: 0 },
          { text: "1. 子项 A", indent: 1 },
          { text: "7. 子项 B", indent: 1 },
          { text: "9. 父项 B", indent: 0 },
        ],
      },
    });

    expect(wrapper.get("textarea").element.value).toBe("1. 父项\n    1. 子项 A\n    2. 子项 B\n2. 父项 B");
  });

  it("resets nested ordered list counters under separate root items", () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "1. Parent A", indent: 0 },
          { text: "1. Child A", indent: 1 },
          { text: "2. Parent B", indent: 0 },
          { text: "1. Child B", indent: 1 },
        ],
      },
    });

    expect(wrapper.get("textarea").element.value).toBe("1. Parent A\n    1. Child A\n2. Parent B\n    1. Child B");
  });

  it("does not renumber dates or versions as ordered lists", () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "note-title",
        title: "备忘录",
        lines: [
          { text: "2026.05 发布", indent: 0 },
          { text: "1.0.18 版本", indent: 0 },
          { text: "散落 2. 文字", indent: 0 },
        ],
      },
    });

    expect(wrapper.get("textarea").element.value).toBe("2026.05 发布\n1.0.18 版本\n散落 2. 文字");
  });

  it("does not renumber year-like prose inside an active ordered list", () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "note-title",
        title: "备忘录",
        lines: [
          { text: "1. Meeting notes", indent: 0 },
          { text: "2026. 05 launch window", indent: 0 },
        ],
      },
    });

    expect(wrapper.get("textarea").element.value).toBe("1. Meeting notes\n2026. 05 launch window");
  });

  it("emits appended lines when external text is dropped", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "已有内容", indent: 0 }],
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "新增 A\n新增 B" : ""),
      },
    });

    await wrapper.get(".text-editor-frame").element.dispatchEvent(event);

    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "已有内容", indent: 0 },
      { text: "新增 A", indent: 0 },
      { text: "新增 B", indent: 0 },
    ]);
  });

  it("preserves existing and dropped text whitespace when external text is dropped", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "已有内容  ", indent: 0 }],
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "  新增 A  " : ""),
      },
    });

    await wrapper.get(".text-editor-frame").element.dispatchEvent(event);

    expect(wrapper.get("textarea").element.value).toBe("已有内容  \n  新增 A  ");
  });

  it("moves the caret to the end after external text is dropped", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "已有内容", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 0);
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "新增 A" : ""),
      },
    });

    await wrapper.get(".text-editor-frame").element.dispatchEvent(event);

    expect(textarea.selectionStart).toBe(textarea.value.length);
    expect(textarea.selectionEnd).toBe(textarea.value.length);
  });

  it.each(["application/x-todo-text", "application/x-quick-text", "text/plain"])("highlights the notebook and appends dropped text (%s)", async (type) => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "note-title", title: "记事本", lines: [{ text: "第一行", indent: 0 }, { text: "最后一行", indent: 0 }] },
    });
    const dataTransfer = {
      types: [type], files: [], dropEffect: "none",
      getData: (requested: string) => requested === type ? "拖入的内容" : "",
    };
    await wrapper.get(".text-panel").trigger("dragenter", { dataTransfer });
    expect(wrapper.get(".text-panel").classes()).toContain("drag-hover");
    await wrapper.get(".text-editor-frame").trigger("dragover", { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("copy");
    await wrapper.get(".text-editor-frame").trigger("drop", { dataTransfer });
    expect(wrapper.get("textarea").element.value).toBe("第一行\n最后一行\n拖入的内容");
    expect(wrapper.get("textarea").element.selectionStart).toBe(wrapper.get("textarea").element.value.length);
    expect(wrapper.get(".text-panel").classes()).not.toContain("drag-hover");
    expect(wrapper.emitted("update")).toBeTruthy();
    wrapper.unmount();
  });

  it.each(["", "已有内容\n"])("appends internal drops without adding an extra empty line after %j", async (existing) => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "note-title", title: "记事本", lines: existing ? [{ text: "已有内容", indent: 0 }, { text: "", indent: 0 }] : [] },
    });
    await wrapper.get(".text-editor-frame").trigger("drop", {
      dataTransfer: { files: [], getData: (type: string) => type === "application/x-quick-text" ? "新增内容" : "" },
    });
    expect(wrapper.get("textarea").element.value).toBe(`${existing}新增内容`);
    wrapper.unmount();
  });

  it("places selected workspace text on the drag payload for reminders", async () => {
    const setData = vi.fn();
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "拖入提醒", indent: 0 },
          { text: "保留内容", indent: 0 },
        ],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");

    await wrapper.get("textarea").trigger("dragstart", {
      dataTransfer: { effectAllowed: "", setData },
    });

    expect(setData).toHaveBeenCalledWith("text/plain", "拖入提醒");
  });

  it("uses the selected text as a floating drag preview and removes it at drag end or unmount", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title", title: "记事本",
        lines: [{ text: "第一行", indent: 0 }, { text: "第二行", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, textarea.value.length);
    await wrapper.get("textarea").trigger("select");
    const setDragImage = vi.fn();
    const dataTransfer = { effectAllowed: "", setData: vi.fn(), setDragImage };
    await wrapper.get("textarea").trigger("dragstart", { dataTransfer });
    const preview = document.querySelector(".notebook-text-drag-preview");
    expect(preview?.textContent).toBe(textarea.value);
    expect(setDragImage).toHaveBeenCalledWith(preview, 12, 12);
    await wrapper.get("textarea").trigger("dragend");
    expect(document.querySelector(".notebook-text-drag-preview")).toBeNull();
    await wrapper.get("textarea").trigger("dragstart", { dataTransfer });
    expect(document.querySelector(".notebook-text-drag-preview")).not.toBeNull();
    wrapper.unmount();
    expect(document.querySelector(".notebook-text-drag-preview")).toBeNull();
  });

  it("keeps remembered workspace text draggable when the drag gesture disturbs the live selection", async () => {
    const setData = vi.fn();
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "拖动文字", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");

    expect(wrapper.get("textarea").attributes("draggable")).toBe("true");

    textarea.setSelectionRange(0, 0);
    await wrapper.get("textarea").trigger("dragstart", {
      dataTransfer: { effectAllowed: "", setData },
    });

    expect(setData).toHaveBeenCalledWith("text/plain", "拖动文字");
  });

  it("does not start a remembered text drag after the selection has been collapsed in blank space", async () => {
    const setData = vi.fn();
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "拖动文字", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");

    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("pointerdown", { pointerType: "mouse" });

    expect(wrapper.get("textarea").attributes("draggable")).toBe("false");

    const dragEvent = new Event("dragstart", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(dragEvent, "dataTransfer", {
      value: { effectAllowed: "", setData },
    });
    textarea.dispatchEvent(dragEvent);
    await wrapper.vm.$nextTick();

    expect(dragEvent.defaultPrevented).toBe(true);
    expect(setData).not.toHaveBeenCalled();
  });

  it("does not treat blank space after a selected line end as draggable text", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "拖动文字", indent: 0 }],
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, textarea.value.length);
    await wrapper.get("textarea").trigger("select");

    const pointer = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      clientX: 999,
      clientY: 0,
    });
    Object.defineProperty(pointer, "pointerType", { value: "mouse" });
    textarea.dispatchEvent(pointer);
    await wrapper.vm.$nextTick();

    expect(wrapper.get("textarea").attributes("draggable")).toBe("false");
  });

  it("ignores external text drops that include files", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "已有内容", indent: 0 }],
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [{}],
        getData: (type: string) => (type === "text/plain" ? "新增 A" : ""),
      },
    });

    await wrapper.get(".text-editor-frame").element.dispatchEvent(event);

    expect(wrapper.emitted("update")).toBeUndefined();
  });

  it("ignores empty external text drops", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "已有内容", indent: 0 }],
      },
    });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "   \n\t  " : ""),
      },
    });

    await wrapper.get(".text-editor-frame").element.dispatchEvent(event);

    expect(wrapper.emitted("update")).toBeUndefined();
  });

  it("shows the smart paste action below paste when polish is available", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
        polish: vi.fn(),
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 0);
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.find('[data-key="smart-paste"]').exists()).toBe(true);
    expect(wrapper.get('[data-key="smart-polish"]').attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("hides the smart paste action without a polish handler", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 0);
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.get('[data-key="format"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-key="delete"]').attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("smart paste inserts polished lines at the caret and bubbles working then done", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("杂乱文本"), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "1、要点A" }, { text: "2、要点B" }] }));
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();

    expect(polish).toHaveBeenCalledWith("note", "杂乱文本", undefined);
    expect(textarea.value).toBe("root\n1、要点A\n2、要点B");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "root", indent: 0 },
      { text: "1、要点A", indent: 0 },
      { text: "2、要点B", indent: 0 },
    ]);
    const statuses = wrapper.emitted("polishMessage") ?? [];
    expect(statuses.map((call) => call[0])).toEqual(["working", "done"]);
    expect(statuses[1][1]).toBe("已排版为 2 行");
    wrapper.unmount();
  });

  it("smart paste falls back to raw text when polish fails", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("原文内容"), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => null);
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();

    expect(textarea.value).toBe("root\n原文内容");
    const statuses = wrapper.emitted("polishMessage") ?? [];
    expect(statuses.map((call) => call[0])).toEqual(["working", "fallback"]);
    expect(statuses[1][1]).toBe("AI 整理暂不可用，已粘贴原文");
    wrapper.unmount();
  });

  it("shows the AI polish submenu with three styles when text is selected", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "杂乱内容", indent: 0 }],
        polish: vi.fn(),
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text()))
      .toEqual(["剪切", "复制", "粘贴", "智能粘贴", "AI润色", "技术风格", "简洁风格", "口语风格", ...FORMAT_GROUP_LABELS, "删除"]);
    wrapper.unmount();
  });

  it("smart polish replaces the selection with polished lines", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("剪贴板内容"), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "1、要点A" }, { text: "2、要点B" }] }));
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "杂乱内容", indent: 0 }],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(0, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-tech"]').trigger("click");
    await flushPromises();

    expect(polish).toHaveBeenCalledWith("note", "杂乱内容", "tech");
    expect(textarea.value).toBe("1、要点A\n2、要点B");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1、要点A", indent: 0 },
      { text: "2、要点B", indent: 0 },
    ]);
    const statuses = wrapper.emitted("polishMessage") ?? [];
    expect(statuses.map((call) => call[0])).toEqual(["working", "done"]);
    expect(statuses[1][1]).toBe("已排版为 2 行");
    wrapper.unmount();
  });

  it("smart polish keeps the original text when polish fails", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("剪贴板内容"), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => null);
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "杂乱内容", indent: 0 }],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(0, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-casual"]').trigger("click");
    await flushPromises();

    expect(polish).toHaveBeenCalledWith("note", "杂乱内容", "casual");
    expect(textarea.value).toBe("杂乱内容");
    expect(wrapper.emitted("update")).toBeUndefined();
    const statuses = wrapper.emitted("polishMessage") ?? [];
    expect(statuses.map((call) => call[0])).toEqual(["working", "fallback"]);
    expect(statuses[1][1]).toBe("AI 整理暂不可用，已保留原文");
    wrapper.unmount();
  });

  it("smart polish cancels the selection after applying the result", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("剪贴板内容"), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "1、要点A" }, { text: "2、要点B" }] }));
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "前缀", indent: 0 }, { text: "杂乱内容", indent: 0 }, { text: "后缀", indent: 0 }],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(3, 7); // 选中中间一行的「杂乱内容」
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-concise"]').trigger("click");
    await flushPromises();

    expect(textarea.value).toBe("前缀\n1、要点A\n2、要点B\n后缀");
    // 结果落位后取消选区：光标塌缩，不再保留高亮
    expect(textarea.selectionStart).toBe(textarea.selectionEnd);
    // 记忆选区一并清除：旧偏移落在润色后的新文本上已错位，复活会作用于错误文本
    await wrapper.get("textarea").trigger("contextmenu");
    expect(wrapper.get('[data-key="smart-polish"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-key="delete"]').attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("smart polish keeps inline selections on their original line and position without adding line breaks", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue(""), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "更清晰的表述" }] }));
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "第一行", indent: 0 },
          { text: "说明：杂乱原话，请确认", indent: 0 },
          { text: "第三行", indent: 0 },
        ],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    const start = textarea.value.indexOf("杂乱原话");
    textarea.setSelectionRange(start, start + "杂乱原话".length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-concise"]').trigger("click");
    await flushPromises();

    expect(textarea.value).toBe("第一行\n说明：更清晰的表述，请确认\n第三行");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "第一行", indent: 0 },
      { text: "说明：更清晰的表述，请确认", indent: 0 },
      { text: "第三行", indent: 0 },
    ]);
    wrapper.unmount();
  });

  it("smart polish collapses multi-item output inline for partial-line selections and preserves indentation or trailing newlines", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue(""), writeText: vi.fn() } });
    const polish = vi.fn(async (): Promise<PolishResult> => ({ items: [{ text: "要点甲" }, { text: "要点乙" }] }));
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [
          { text: "1. 原始说法 结尾", indent: 0 },
          { text: "缩进内容", indent: 1 },
          { text: "尾行", indent: 0 },
        ],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    // 1) 行内局部选区即使服务端返回多条，也不拆行
    const inlineStart = textarea.value.indexOf("原始说法");
    textarea.setSelectionRange(inlineStart, inlineStart + "原始说法".length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-tech"]').trigger("click");
    await flushPromises();
    expect(textarea.value).toBe("1. 要点甲 要点乙 结尾\n    缩进内容\n尾行");

    // 2) 选中整条带缩进行（含末尾换行）时，保留原缩进且不吞并下一行
    polish.mockResolvedValueOnce({ items: [{ text: "润色缩进" }] });
    const indentStart = textarea.value.indexOf("    缩进内容\n");
    textarea.setSelectionRange(indentStart, indentStart + "    缩进内容\n".length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-polish-casual"]').trigger("click");
    await flushPromises();
    expect(textarea.value).toBe("1. 要点甲 要点乙 结尾\n    润色缩进\n尾行");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([
      { text: "1. 要点甲 要点乙 结尾", indent: 0 },
      { text: "润色缩进", indent: 1 },
      { text: "尾行", indent: 0 },
    ]);
    wrapper.unmount();
  });

  it("shows the delete action when text is selected", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "杂乱内容", indent: 0 }],
        polish: vi.fn(),
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text()))
      .toEqual(["剪切", "复制", "粘贴", "智能粘贴", "AI润色", "技术风格", "简洁风格", "口语风格", ...FORMAT_GROUP_LABELS, "删除"]);
    wrapper.unmount();
  });

  it("shows the delete action without a polish handler", async () => {
    // 删除是基础编辑能力，与 AI 润色入口不同：无 polish 处理器也要出现
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "杂乱内容", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text()))
      .toEqual(["剪切", "复制", "粘贴", ...FORMAT_GROUP_LABELS, "删除"]);
    wrapper.unmount();
  });

  it("deletes the selected text from the context menu and clears the selection", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(0, 4); // 选中「root」
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="delete"]').trigger("click");
    await Promise.resolve();

    expect(textarea.value).toBe(" text");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: " text", indent: 0 }]);
    // 删除后光标塌缩、记忆选区清除：旧偏移已错位，再次右键不应出现删除项
    expect(textarea.selectionStart).toBe(textarea.selectionEnd);
    await wrapper.get("textarea").trigger("contextmenu");
    expect(wrapper.get('[data-key="format"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-key="delete"]').attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("deletes a readonly selection from the context menu after editing starts", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("文本"), writeText: vi.fn() } });
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root text", indent: 0 }],
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    textarea.setSelectionRange(0, 4);
    await wrapper.get("textarea").trigger("select");
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="delete"]').trigger("click");
    await Promise.resolve();

    expect(textarea.readOnly).toBe(false);
    expect(textarea.value).toBe(" text");
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toEqual([{ text: " text", indent: 0 }]);
    wrapper.unmount();
  });

  it("skips the late smart paste result when the text changed during the flight", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("杂乱文本"), writeText: vi.fn() } });
    let resolvePolish: ((result: PolishResult) => void) | undefined;
    const polish = vi.fn((): Promise<PolishResult> => new Promise<PolishResult>((resolve) => {
      resolvePolish = resolve;
    }));
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();

    await wrapper.get("textarea").setValue("root 手动编辑");
    resolvePolish?.({ items: [{ text: "1、要点A" }, { text: "2、要点B" }] });
    await flushPromises();

    expect(textarea.value).toBe("root 手动编辑");
    const updates = wrapper.emitted("update") ?? [];
    expect(updates).toHaveLength(1);
    expect(updates[0][0]).toEqual([{ text: "root 手动编辑", indent: 0 }]);
    wrapper.unmount();
  });

  it("drops the smart paste result when the panel unmounts mid-flight", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("杂乱文本"), writeText: vi.fn() } });
    let resolvePolish: ((result: PolishResult) => void) | undefined;
    const polish = vi.fn((): Promise<PolishResult> => new Promise<PolishResult>((resolve) => {
      resolvePolish = resolve;
    }));
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "root", indent: 0 }],
        polish,
      },
      global: {
        stubs: {
          Dropdown: menuDropdownStub,
          NDropdown: menuDropdownStub,
        },
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;

    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await wrapper.get("textarea").trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();

    wrapper.unmount();
    resolvePolish?.({ items: [{ text: "1、要点A" }, { text: "2、要点B" }] });
    await flushPromises();

    expect(textarea.value).toBe("root");
    expect(wrapper.emitted("update")).toBeUndefined();
  });

  it("marks 随编辑平移：高亮前打字偏移右移并随 update 上报", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "hello world", indent: 0, marks: [{ type: "highlight", start: 6, end: 11, color: "amber" }] }],
      },
    });
    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").setValue("hello brave world");
    const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[0].marks).toEqual([{ type: "highlight", start: 12, end: 17, color: "amber" }]);
  });

  it("本地撤销把文本与 marks 一起还原", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "hello world", indent: 0, marks: [{ type: "strike", start: 0, end: 5 }] }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").setValue("hello new world");
    await wrapper.get("textarea").trigger("keydown", { key: "z", ctrlKey: true });
    expect(textarea.value).toBe("hello world");
    const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[0].marks).toEqual([{ type: "strike", start: 0, end: 5 }]);
  });

  it("外部 lines 变化（如手机速记追加）重建 marks 且不丢既有格式", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "重点", indent: 0, marks: [{ type: "highlight", start: 0, end: 2, color: "rose" }] }],
      },
    });
    await wrapper.setProps({
      lines: [
        { text: "重点", indent: 0, marks: [{ type: "highlight", start: 0, end: 2, color: "rose" }] },
        { text: "速记新行", indent: 0 },
      ],
    });
    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").setValue("重点\n速记新行\n再来一行");
    const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[0].marks).toEqual([{ type: "highlight", start: 0, end: 2, color: "rose" }]);
  });

  it("父层回声不清空撤销栈：连续编辑两步可连续撤销两步（含 marks）", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "hello world", indent: 0, marks: [{ type: "highlight", start: 6, end: 11, color: "amber" }] }],
      },
    });
    await wrapper.get("textarea").trigger("dblclick");
    // 第一步：追加一行（模拟真实编辑），emit 后把 lines 回绑（生产上 SpacePanel 即如此）
    await wrapper.get("textarea").setValue("hello world\nnew line");
    let emitted = wrapper.emitted("update")?.at(-1)?.[0];
    await wrapper.setProps({ lines: emitted as never });
    // 第二步：再改文本，同样回声
    await wrapper.get("textarea").setValue("hello world\nnew line two");
    emitted = wrapper.emitted("update")?.at(-1)?.[0];
    await wrapper.setProps({ lines: emitted as never });
    // 连续撤销两步：第一步回到一行版本，第二步回到初始
    await wrapper.get("textarea").trigger("keydown", { key: "z", ctrlKey: true });
    expect(wrapper.get("textarea").element.value).toBe("hello world\nnew line");
    await wrapper.get("textarea").trigger("keydown", { key: "z", ctrlKey: true });
    expect(wrapper.get("textarea").element.value).toBe("hello world");
    const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[0].marks).toEqual([{ type: "highlight", start: 6, end: 11, color: "amber" }]);
  });

  it("镜像层按 marks 渲染带样式的 span（只读态同样可见）", () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "重点内容普通", indent: 0, marks: [
          { type: "highlight", start: 0, end: 2, color: "amber" },
          { type: "strike", start: 4, end: 6 },
        ] }],
      },
    });
    expect(wrapper.get(".text-mirror").text()).toBe("重点内容普通");
    expect(wrapper.get(".text-mirror .mark-highlight-amber").text()).toBe("重点");
    expect(wrapper.get(".text-mirror .mark-strike").text()).toBe("普通");
  });

  it("只标记选区内的高亮文字，并在取消选中后恢复", async () => {
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: { titleId: "title", title: "笔记", lines: [{ text: "abcdef", indent: 0, marks: [
        { type: "highlight", start: 1, end: 5, color: "amber" },
        { type: "color", start: 1, end: 5, color: "rose" },
      ] }] },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.focus();
    textarea.setSelectionRange(2, 4);
    await wrapper.get("textarea").trigger("selectionchange");
    expect(wrapper.get(".text-selection-mirror .is-selected.mark-highlight-amber").text()).toBe("cd");
    expect(wrapper.get(".text-selection-mirror .is-selected.mark-highlight-amber").classes()).toContain("mark-text-rose");
    expect(wrapper.findAll(".text-selection-mirror .mark-highlight-amber:not(.is-selected)").map((item) => item.text())).toEqual(["b", "e"]);
    textarea.blur();
    await wrapper.vm.$nextTick();
    expect(wrapper.get(".text-selection-mirror .is-selected.mark-highlight-amber").text()).toBe("cd");
    textarea.focus();
    textarea.setSelectionRange(4, 4);
    await wrapper.get("textarea").trigger("select");
    expect(wrapper.find(".text-mirror .is-selected").exists()).toBe(false);
    wrapper.unmount();
  });

  it("clears the highlighted selection mirror when another control is pressed", async () => {
    guardSelectionOrigin(document);
    const button = document.createElement("button");
    document.body.appendChild(button);
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: { titleId: "title", title: "笔记", lines: [{ text: "abcdef", indent: 0, marks: [
        { type: "highlight", start: 1, end: 5, color: "amber" },
      ] }] },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.focus();
    textarea.setSelectionRange(2, 4);
    await wrapper.get("textarea").trigger("select");
    expect(wrapper.find(".text-selection-mirror .is-selected").exists()).toBe(true);
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    await wrapper.vm.$nextTick();
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([2, 2]);
    expect(wrapper.find(".text-selection-mirror .is-selected").exists()).toBe(false);
    wrapper.unmount();
    button.remove();
  });

  it("textarea 滚动时镜像层同步 scrollTop", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "a", indent: 0 }] },
    });
    const textarea = wrapper.get("textarea").element;
    textarea.scrollTop = 40;
    await wrapper.get("textarea").trigger("scroll");
    expect(wrapper.get(".text-mirror").element.scrollTop).toBe(40);
  });

  it("在滚动边界继续滚轮时阻止回弹和外层滚动，保留选区并同步镜像", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "首行\n末行", indent: 0 }] },
    });
    const textarea = wrapper.get("textarea").element;
    Object.defineProperties(textarea, {
      scrollHeight: { value: 500 },
      clientHeight: { value: 200 },
    });
    textarea.setSelectionRange(3, 5);
    try {
      for (const [scrollTop, deltaY, expectedTop] of [[0, -80, 0], [300, 80, 300], [-8, -80, 0], [308, 80, 300]]) {
        textarea.scrollTop = scrollTop;
        const event = new WheelEvent("wheel", { deltaY, cancelable: true });
        textarea.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(textarea.scrollTop).toBe(expectedTop);
        expect(wrapper.get(".text-mirror").element.scrollTop).toBe(expectedTop);
        expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([3, 5]);
      }
      for (const [scrollTop, deltaY] of [[0, 80], [300, -80], [150, 80], [150, -80]]) {
        textarea.scrollTop = scrollTop;
        const event = new WheelEvent("wheel", { deltaY, cancelable: true });
        textarea.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
      textarea.scrollTop = 300;
      const zoom = new WheelEvent("wheel", { deltaY: 80, ctrlKey: true, cancelable: true });
      textarea.dispatchEvent(zoom);
      expect(zoom.defaultPrevented).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("内容无需滚动时滚轮复位输入框和镜像", () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "首行", indent: 0 }] },
    });
    const textarea = wrapper.get("textarea").element;
    Object.defineProperties(textarea, {
      scrollHeight: { value: 200 },
      clientHeight: { value: 200 },
    });
    textarea.scrollTop = 8;
    wrapper.get(".text-mirror").element.scrollTop = 8;
    const event = new WheelEvent("wheel", { deltaY: 80, cancelable: true });
    textarea.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(textarea.scrollTop).toBe(0);
    expect(wrapper.get(".text-mirror").element.scrollTop).toBe(0);
    wrapper.unmount();
  });

  it("在边界继续滚动时把滚轮余量传递给外层可滚动分组容器", () => {
    const outer = document.createElement("div");
    outer.style.overflowY = "auto";
    Object.defineProperties(outer, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 300 },
    });
    outer.scrollTop = 100;
    document.body.appendChild(outer);

    const wrapper = mount(TextPanel, {
      attachTo: outer,
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "首行\n末行", indent: 0 }] },
    });
    const textarea = wrapper.get("textarea").element;
    Object.defineProperties(textarea, {
      scrollHeight: { value: 500 },
      clientHeight: { value: 200 },
    });
    try {
      textarea.scrollTop = 300;
      const down = new WheelEvent("wheel", { deltaY: 60, cancelable: true });
      textarea.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      expect(outer.scrollTop).toBe(160);

      textarea.scrollTop = 0;
      const up = new WheelEvent("wheel", { deltaY: -40, cancelable: true });
      textarea.dispatchEvent(up);
      expect(up.defaultPrevented).toBe(true);
      expect(outer.scrollTop).toBe(120);
    } finally {
      wrapper.unmount();
      outer.remove();
    }
  });

  it("文本以换行结尾时镜像层补末行空行行盒，滚动范围与 textarea 对齐", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "第一行", indent: 0 }] },
    });
    // 无结尾换行：镜像内容与纯文本一致，不掺零宽占位
    expect(wrapper.get(".text-mirror").element.textContent).toBe("第一行");
    // 末行回车（text 以 \n 结尾）：textarea 会多出一行可滚动空行（光标要能落上去），
    // pre-wrap 的 div 不渲染这条尾随空行——不补占位，两层 scrollHeight 差一行，
    // 滚到接近底部时镜像被钳制，原生选区/光标与镜像字形错位一行
    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").setValue("第一行\n");
    expect(wrapper.get(".text-mirror").element.textContent).toBe("第一行\n​");
    // 删掉末行回车后占位随之消失
    await wrapper.get("textarea").setValue("第一行");
    expect(wrapper.get(".text-mirror").element.textContent).toBe("第一行");
  });

  it("失焦后迟到的 select 事件不把焦点抢回 textarea", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "第一行内容", indent: 0 }] },
      // 真实焦点断言需要元素连到文档：jsdom 的 focus() 对脱离文档树的元素静默无效
      attachTo: document.body,
    });
    try {
      const textarea = wrapper.get("textarea");
      const editor = textarea.element as HTMLTextAreaElement;
      // 合法路径：textarea 持焦点时 select 事件照常进入编辑态（拖选解锁）
      editor.focus();
      editor.setSelectionRange(0, 4);
      await textarea.trigger("select");
      expect(editor.hasAttribute("readonly")).toBe(false);
      // startEditingFromTextarea 会把选区折叠成光标；重新设回选区，
      // 模拟真实拖选结束（mouseup）时 textarea 持有的最终选区
      editor.setSelectionRange(0, 4);
      // 失焦（如点击图片打开预览）后，浏览器补发的迟到 select 事件不得
      // 重夺焦点并复活选区——否则空格会打在看不见的选区上替换选中文字
      editor.blur();
      await textarea.trigger("blur");
      expect(document.activeElement).not.toBe(editor);
      await textarea.trigger("select");
      expect(document.activeElement).not.toBe(editor);
    } finally {
      wrapper.unmount();
    }
  });

  it("选中文本后右键出现「格式」组，点高亮色即施加", async () => {
    await withClipboard(async () => {
      const wrapper = mount(TextPanel, {
        props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello world", indent: 0 }] },
        global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub, NTooltip: tooltipStub } },
      });
      const textarea = wrapper.get("textarea").element;
      textarea.setSelectionRange(6, 11);
      await wrapper.get("textarea").trigger("contextmenu");
      expect(wrapper.find('[data-key="format"]').exists()).toBe(true);
      await wrapper.get('[data-key="format-highlight-amber"]').trigger("click");
      const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
      expect(update[0].marks).toEqual([{ type: "highlight", start: 6, end: 11, color: "amber" }]);
      // 再点同色 → toggle 取消
      textarea.setSelectionRange(6, 11);
      await wrapper.get("textarea").trigger("contextmenu");
      await wrapper.get('[data-key="format-highlight-amber"]').trigger("click");
      const toggled = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
      expect(toggled[0].marks).toBeUndefined();
    });
  });

  it("无选区时显示但禁用选区操作", async () => {
    await withClipboard(async () => {
      const wrapper = mount(TextPanel, {
        props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello", indent: 0 }] },
        global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub, NTooltip: tooltipStub } },
      });
      await wrapper.get("textarea").trigger("contextmenu");
      for (const key of ["copy", "format", "delete"]) {
        expect(wrapper.get(`[data-key="${key}"]`).attributes("disabled")).toBeDefined();
      }
      expect(wrapper.get('[data-key="paste"]').attributes("disabled")).toBeUndefined();
    });
  });

  it("跨行选区中划线按行拆段，清除全部格式可一键移除", async () => {
    await withClipboard(async () => {
      const wrapper = mount(TextPanel, {
        props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "ab", indent: 0 }, { text: "cd", indent: 0 }] },
        global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub, NTooltip: tooltipStub } },
      });
      const textarea = wrapper.get("textarea").element;
      textarea.setSelectionRange(1, 5);
      await wrapper.get("textarea").trigger("contextmenu");
      await wrapper.get('[data-key="format-strike"]').trigger("click");
      const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
      expect(update[0].marks).toEqual([{ type: "strike", start: 1, end: 2 }]);
      expect(update[1].marks).toEqual([{ type: "strike", start: 0, end: 2 }]);
      textarea.setSelectionRange(0, 5);
      await wrapper.get("textarea").trigger("contextmenu");
      await wrapper.get('[data-key="format-clear-all"]').trigger("click");
      const cleared = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
      expect(cleared[0].marks).toBeUndefined();
      expect(cleared[1].marks).toBeUndefined();
    });
  });

  it("清除高亮子菜单项只清高亮跨全部颜色，保留其他格式", async () => {
    await withClipboard(async () => {
      const wrapper = mount(TextPanel, {
        props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello", indent: 0, marks: [
          { type: "highlight", start: 0, end: 5, color: "rose" },
          { type: "strike", start: 0, end: 5 },
        ] }] },
        global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub, NTooltip: tooltipStub } },
      });
      const textarea = wrapper.get("textarea").element;
      textarea.setSelectionRange(0, 5);
      await wrapper.get("textarea").trigger("contextmenu");
      await wrapper.get('[data-key="format-highlight-clear"]').trigger("click");
      const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
      expect(update[0].marks).toEqual([{ type: "strike", start: 0, end: 5 }]);
    });
  });

  it("菜单施加格式后 Ctrl+Z 一步还原", async () => {
    await withClipboard(async () => {
      const wrapper = mount(TextPanel, {
        props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello", indent: 0 }] },
        global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub, NTooltip: tooltipStub } },
      });
      const textarea = wrapper.get("textarea").element;
      textarea.setSelectionRange(0, 5);
      await wrapper.get("textarea").trigger("contextmenu");
      await wrapper.get('[data-key="format-strike"]').trigger("click");
      await wrapper.get("textarea").trigger("keydown", { key: "z", ctrlKey: true });
      const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
      expect(update[0].marks).toBeUndefined();
    });
  });

  it("Ctrl+Shift+H 给选中文字上默认琥珀高亮，重复按取消", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello world", indent: 0 }] },
    });
    const textarea = wrapper.get("textarea").element;
    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(0, 5);
    await wrapper.get("textarea").trigger("keydown", { key: "h", ctrlKey: true, shiftKey: true });
    let update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[0].marks).toEqual([{ type: "highlight", start: 0, end: 5, color: "amber" }]);
    textarea.setSelectionRange(0, 5);
    await wrapper.get("textarea").trigger("keydown", { key: "h", ctrlKey: true, shiftKey: true });
    update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[0].marks).toBeUndefined();
  });

  it("keeps spaces and line breaks between italic runs in the mirror", () => {
    const text = "中文，Hello World";
    const wrapper = mount(TextPanel, { props: { titleId: "n", title: "Notes", lines: [
      { text, indent: 0, marks: [{ type: "italic", start: 0, end: text.length }] },
      { text: "next", indent: 0 },
    ] } });
    const mirror = wrapper.get(".text-mirror");
    expect(mirror.element.textContent).toBe(text + "\nnext");
    expect(mirror.findAll(".mark-italic").map(el => el.text())).toEqual(["中", "文，", "Hello", "World"]);
    wrapper.unmount();
  });

  it("keeps a partially selected italic word in one wrapping box", async () => {
    const wrapper = mount(TextPanel, {
      attachTo: document.body,
      props: { titleId: "n", title: "Notes", lines: [{ text: "Hello world", indent: 0, marks: [
        { type: "italic", start: 6, end: 11 },
        { type: "bold", start: 6, end: 11 },
      ] }] },
    });
    const input = wrapper.get("textarea");
    input.element.focus();
    input.element.setSelectionRange(7, 10);
    await input.trigger("select");
    const mirror = wrapper.get(".text-selection-mirror");
    expect(mirror.get(".is-selected.mark-italic.mark-bold").text()).toBe("orl");
    expect(mirror.findAll(":scope > .mark-italic").map(word => word.text())).toEqual(["world"]);
    input.element.setSelectionRange(10, 10);
    await input.trigger("select");
    expect(mirror.find(".is-selected").exists()).toBe(false);
    expect(mirror.get(".mark-italic.mark-bold").text()).toBe("world");
    wrapper.unmount();
  });

  it("toggles italic with Ctrl+I and Cmd+I", async () => {
    const wrapper = mount(TextPanel, { props: { titleId: "n", title: "Notes", lines: [{ text: "hello", indent: 0 }] } });
    const input = wrapper.get("textarea");
    await input.trigger("click");
    input.element.setSelectionRange(0, 5);
    await input.trigger("keydown", { key: "i", ctrlKey: true });
    expect(wrapper.get(".mark-italic").text()).toBe("hello");
    input.element.setSelectionRange(0, 5);
    await input.trigger("keydown", { key: "i", metaKey: true });
    expect(wrapper.find(".mark-italic").exists()).toBe(false);
    wrapper.unmount();
  });

  it("Ctrl+Shift+X 中划线；IME 拼字期间不触发", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello", indent: 0 }] },
    });
    const textarea = wrapper.get("textarea").element;
    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(0, 5);
    await wrapper.get("textarea").trigger("keydown", { key: "x", ctrlKey: true, shiftKey: true });
    const update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[0].marks).toEqual([{ type: "strike", start: 0, end: 5 }]);
    textarea.setSelectionRange(0, 5);
    await wrapper.get("textarea").trigger("keydown", { key: "h", ctrlKey: true, shiftKey: true, isComposing: true });
    expect(wrapper.emitted("update")?.length).toBe(1);
  });

  it.each(["highlight", "color"] as const)("编号行合并后保留 %s、重编号与撤销恢复", async (type) => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "记事本", lines: [
        { text: "1. 第一", indent: 0 },
        { text: "2. 第二", indent: 0, marks: [{ type, color: "blue", start: 3, end: 5 }] },
        { text: "3. 第三", indent: 0, marks: [{ type, color: "rose", start: 3, end: 5 }] },
      ] },
    });
    const input = wrapper.get("textarea");
    const textarea = input.element;
    await input.trigger("dblclick");
    // Native Backspace at the second line's start removes only the newline.
    textarea.value = "1. 第一2. 第二\n3. 第三";
    textarea.setSelectionRange(5, 5);
    await input.trigger("input");
    const merged = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(merged).toEqual([
      { text: "1. 第一2. 第二", indent: 0, marks: [{ type, color: "blue", start: 8, end: 10 }] },
      { text: "2. 第三", indent: 0, marks: [{ type, color: "rose", start: 3, end: 5 }] },
    ]);
    await wrapper.setProps({ lines: merged });
    expect(wrapper.get("textarea").element.value).toBe("1. 第一2. 第二\n2. 第三");
    await input.trigger("keydown", { key: "z", ctrlKey: true });
    const restored = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(restored[1]).toEqual({ text: "2. 第二", indent: 0, marks: [{ type, color: "blue", start: 3, end: 5 }] });
    wrapper.unmount();
  });

  it("无选区时快捷键静默不动作", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello", indent: 0 }] },
    });
    await wrapper.get("textarea").trigger("dblclick");
    await wrapper.get("textarea").trigger("keydown", { key: "h", ctrlKey: true, shiftKey: true });
    expect(wrapper.emitted("update")).toBeUndefined();
  });

  it("从行首缩进开始选多行时快捷键可反复 toggle（经父层回声往返）", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: [{ text: "第一行", indent: 0 }, { text: "第二行", indent: 1 }],
      },
    });
    const textarea = wrapper.get("textarea").element;
    await wrapper.get("textarea").trigger("dblclick");
    // 编辑器文本 "第一行\n    第二行"：从第二行行首（含缩进，偏移 4）选到行尾（11）
    textarea.setSelectionRange(4, 11);
    await wrapper.get("textarea").trigger("keydown", { key: "h", ctrlKey: true, shiftKey: true });
    let update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[1].marks).toEqual([{ type: "highlight", start: 0, end: 3, color: "amber" }]);
    // 生产路径：emit 的 lines 回灌为 props（SpacePanel 即如此），marks 被行存储规范化
    await wrapper.setProps({ lines: update });
    textarea.setSelectionRange(4, 11);
    await wrapper.get("textarea").trigger("keydown", { key: "h", ctrlKey: true, shiftKey: true });
    update = wrapper.emitted("update")?.at(-1)?.[0] as LineItem[];
    expect(update[1].marks).toBeUndefined();
  });

  it("按住不放的系统重复击键不触发格式快捷键", async () => {
    const wrapper = mount(TextPanel, {
      props: { titleId: "workspace-title", title: "工作空间", lines: [{ text: "hello", indent: 0 }] },
    });
    const textarea = wrapper.get("textarea").element;
    await wrapper.get("textarea").trigger("dblclick");
    textarea.setSelectionRange(0, 5);
    await wrapper.get("textarea").trigger("keydown", { key: "h", ctrlKey: true, shiftKey: true, repeat: true });
    expect(wrapper.emitted("update")).toBeUndefined();
  });

  it("lets native wheel scrolling pass through when autoGrow is enabled", async () => {
    const wrapper = mount(TextPanel, {
      props: {
        titleId: "workspace-title",
        title: "工作空间",
        lines: Array.from({ length: 40 }, (_, i) => ({ text: `Line ${i + 1}`, indent: 0 })),
        autoGrow: true,
      },
    });
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    textarea.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
    wrapper.unmount();
  });
});
