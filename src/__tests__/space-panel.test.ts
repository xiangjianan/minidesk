import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import SpacePanel from "../components/SpacePanel.vue";
import ContextMenu from "../components/ContextMenu.vue";
import TextPanel from "../components/TextPanel.vue";
import { getUiText } from "../state/i18n";
import type { WorkspaceMoveTarget, WorkspaceSpace } from "../types";
import { menuDropdownStub } from "./helpers/menu-dropdown-stub";

const dropdownStub = {
  props: ["options"],
  emits: ["select"],
  template: `
    <div>
      <slot />
      <template v-for="option in options.filter((item) => item.type !== 'divider')" :key="option.key">
        <button
          class="dropdown-option"
          :data-key="option.key"
          :disabled="option.disabled"
          type="button"
          @click="!option.disabled && $emit('select', option.key)"
        >
          {{ option.label }}
        </button>
        <template v-if="option.children">
          <button
            v-for="child in option.children.filter((item) => item.type !== 'divider')"
            :key="child.key"
            class="dropdown-sub-option"
            :data-key="child.key"
            :disabled="child.disabled"
            type="button"
            @click="!child.disabled && $emit('select', child.key)"
          >
            {{ child.label }}
          </button>
        </template>
      </template>
    </div>
  `,
};

function mountSpacePanel(
  spaces: WorkspaceSpace[],
  activeSpaceId = spaces[0].id,
  extraProps: Record<string, unknown> = {},
) {
  return mount(SpacePanel, {
    props: {
      spaces,
      activeSpaceId,
      ...extraProps,
    },
    global: {
      stubs: {
        Dropdown: dropdownStub,
        NDropdown: dropdownStub,
      },
    },
  });
}

describe("SpacePanel", () => {
  it("fades a restored notebook in and moves only the following notebook down", async () => {
    const spaces = ["a", "b", "c"].map(id => ({ id, title: id, lines: [], collapsed: true }));
    const wrapper = mount(SpacePanel, { attachTo: document.body, props: { spaces, activeSpaceId: "a" } });
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
    const calls = new Map<string, Keyframe[]>();
    try {
      await wrapper.setProps({ spaces: [spaces[0], spaces[2]] });
      Object.defineProperty(HTMLElement.prototype, "animate", {
        configurable: true,
        value(this: HTMLElement, frames: Keyframe[]) {
          if (this.dataset.spaceCardId) calls.set(this.dataset.spaceCardId, frames);
          return { cancel: vi.fn() };
        },
      });
      const lower = wrapper.get('[data-space-card-id="c"]').element;
      lower.getBoundingClientRect = () => new DOMRect(0, (lower.parentElement!.children.length - 1) * 60, 100, 60);
      await wrapper.setProps({ spaces });
      expect(calls.has("a")).toBe(false);
      expect(calls.get("b")).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect(calls.get("c")).toEqual([{ transform: "translateY(-60px)" }, { transform: "translateY(0)" }]);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
      else Reflect.deleteProperty(HTMLElement.prototype, "animate");
      wrapper.unmount();
    }
  });

  it("only enables notebook heading drag when there is more than one group", async () => {
    const spaces = [{ id: "a", title: "A", lines: [] }, { id: "b", title: "B", lines: [] }];
    const wrapper = mountSpacePanel(spaces.slice(0, 1));
    expect(wrapper.get(".space-card-head").attributes("draggable")).toBe("false");
    await wrapper.setProps({ spaces });
    expect(wrapper.findAll(".space-card-head").every((head) => head.attributes("draggable") === "true")).toBe(true);
    wrapper.unmount();
  });

  it("expands the first notebook by default on first load, collapses subsequent ones, and hides line counts", () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "常用命令", lines: [{ text: "npm run dev", indent: 0 }, { text: "npm test", indent: 0 }], backgroundColor: "#22c55e" },
      { id: "b", title: "空白笔记", lines: [{ text: "line 1", indent: 0 }, { text: "line 2", indent: 0 }] },
    ]);

    const cards = wrapper.findAll(".space-card");
    expect(cards).toHaveLength(2);
    expect(cards[0].classes()).not.toContain("is-collapsed");
    expect(cards[1].classes()).toContain("is-collapsed");
    expect(wrapper.findAll("textarea")).toHaveLength(1);
    expect(cards[0].classes()).toContain("has-card-color");
    expect(cards[0].attributes("style")).toContain("--space-card-color: #22c55e");
    expect(cards[0].find(".space-card-dot").exists()).toBe(true);
    expect(cards[1].find(".space-card-dot").exists()).toBe(false);
    expect(cards[1].get(".space-card-preview").text()).toBe("line 1 · line 2");
    expect(wrapper.find(".space-card-line-count").exists()).toBe(false);
    wrapper.unmount();
  });

  it("expands the previously active legacy tab by default when migrating from older versions without collapsed state", () => {
    const wrapper = mountSpacePanel(
      [
        { id: "a", title: "旧标签 A", lines: [{ text: "A", indent: 0 }] },
        { id: "b", title: "旧标签 B", lines: [{ text: "B", indent: 0 }] },
        { id: "c", title: "旧标签 C", lines: [{ text: "C", indent: 0 }] },
      ],
      "b",
    );

    const cards = wrapper.findAll(".space-card");
    expect(cards[0].classes()).toContain("is-collapsed");
    expect(cards[1].classes()).not.toContain("is-collapsed");
    expect(cards[2].classes()).toContain("is-collapsed");
    expect(wrapper.findAll("textarea")).toHaveLength(1);
    wrapper.unmount();
  });

  it("remembers expanded state per card and allows editing multiple expanded cards directly", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [{ text: "Alpha", indent: 0 }], collapsed: false },
      { id: "b", title: "B", lines: [{ text: "Beta", indent: 0 }], collapsed: false },
    ]);

    const cards = wrapper.findAll(".space-card");
    expect(cards.every((card) => !card.classes().includes("is-collapsed"))).toBe(true);
    const editors = wrapper.findAllComponents(TextPanel);
    expect(editors).toHaveLength(2);
    expect(editors.every((editor) => editor.props("autoGrow") === true)).toBe(true);

    editors[1].vm.$emit("update", [{ text: "Beta updated", indent: 0 }]);
    expect(wrapper.emitted("update")?.[0]).toEqual(["b", [{ text: "Beta updated", indent: 0 }]]);

    await cards[0].get(".space-collapse-button").trigger("click");
    expect(wrapper.emitted("toggleCollapse")?.[0]).toEqual(["a", true]);
    wrapper.unmount();
  });

  it("keeps a scrolled sticky card header anchored at the top and clips scrolled-past body height for smooth upward collapse", async () => {
    vi.useFakeTimers();
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [{ text: "Alpha", indent: 0 }], collapsed: false },
      { id: "b", title: "B", lines: [{ text: "Beta", indent: 0 }], collapsed: false },
    ]);

    try {
      const scrollContainer = wrapper.get(".space-card-column").element as HTMLElement;
      const cards = wrapper.findAll(".space-card");
      const cardA = cards[0].element as HTMLElement;
      const cardB = cards[1].element as HTMLElement;
      const bodyB = cards[1].get(".space-card-body").element as HTMLElement;

      // Simulate scrolled state where card B's header is sticky at the top (card top is 140px above container top).
      scrollContainer.scrollTop = 420;
      vi.spyOn(scrollContainer, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
      vi.spyOn(cardB, "getBoundingClientRect").mockReturnValue({ top: -40 } as DOMRect);
      vi.spyOn(bodyB, "getBoundingClientRect").mockReturnValue({ height: 260 } as DOMRect);
      vi.spyOn(cardA, "getBoundingClientRect").mockReturnValue({ top: 160 } as DOMRect);

      await cards[1].get(".space-collapse-button").trigger("click");
      expect(wrapper.emitted("toggleCollapse")?.[0]).toEqual(["b", true]);
      expect(scrollContainer.scrollTop).toBe(280);
      expect(bodyB.style.marginTop).toBe("-140px");

      // After collapse transition finishes, sticky offset clears cleanly.
      await vi.advanceTimersByTimeAsync(260);
      await wrapper.vm.$nextTick();
      expect(bodyB.style.marginTop).toBe("");

      // Collapsing a card whose top is already inside the viewport leaves scrollTop and marginTop untouched.
      const bodyA = cards[0].get(".space-card-body").element as HTMLElement;
      scrollContainer.scrollTop = 280;
      await cards[0].get(".space-collapse-button").trigger("click");
      expect(scrollContainer.scrollTop).toBe(280);
      expect(bodyA.style.marginTop).toBe("");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("expands a collapsed card from the left collapse button or preview, not by clicking the title", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [{ text: "hello", indent: 0 }], collapsed: true },
    ]);

    await wrapper.get(".space-card-head").trigger("click");
    expect(wrapper.emitted("toggleCollapse")).toBeUndefined();

    await wrapper.get(".space-collapse-button").trigger("click");
    expect(wrapper.emitted("activate")?.[0]).toEqual(["a"]);
    expect(wrapper.emitted("toggleCollapse")?.[0]).toEqual(["a", false]);

    await wrapper.get(".space-card-preview").trigger("click");
    expect(wrapper.emitted("toggleCollapse")?.[1]).toEqual(["a", false]);
    wrapper.unmount();
  });

  it("enters and exits fullscreen focus mode via top-right buttons and Escape key", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "长文草稿", lines: [{ text: "内容", indent: 0 }], backgroundColor: "#3b82f6" },
      { id: "b", title: "其他", lines: [] },
    ]);

    await wrapper.findAll('[data-testid="space-focus-button"]')[0].trigger("click");
    expect(wrapper.find(".space-focus-shell").exists()).toBe(true);
    expect(wrapper.find(".space-cards-stage").exists()).toBe(false);
    expect(wrapper.get(".space-focus-shell").attributes("style")).toContain("--space-card-color: #3b82f6");
    // Exit button sits in the top-right actions cluster in fullscreen mode.
    expect(wrapper.find(".space-focus-head .space-card-actions [data-testid='space-exit-focus']").exists()).toBe(true);
    expect(wrapper.findComponent(TextPanel).exists()).toBe(true);
    expect(wrapper.findComponent(TextPanel).props("autoGrow")).toBeFalsy();

    // Escape exits focus mode
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".space-focus-shell").exists()).toBe(false);
    expect(wrapper.find(".space-cards-stage").exists()).toBe(true);

    // Top-right exit button also exits focus mode
    await wrapper.findAll('[data-testid="space-focus-button"]')[0].trigger("click");
    expect(wrapper.find(".space-focus-shell").exists()).toBe(true);
    await wrapper.get('[data-testid="space-exit-focus"]').trigger("click");
    expect(wrapper.find(".space-focus-shell").exists()).toBe(false);
    wrapper.unmount();
  });

  it("animates notebook maximize and minimize symmetrically including title position and chevron transitions", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "卡片 A", lines: [{ text: "内容 A", indent: 0 }], collapsed: false },
      { id: "b", title: "卡片 B", lines: [{ text: "内容 B", indent: 0 }], collapsed: false },
    ]);
    const panelEl = wrapper.get(".space-panel").element as HTMLElement;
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
      if (this.classList.contains("space-panel")) return rect(0, 0, 400, 700);
      if (this.classList.contains("space-cards-stage")) return rect(10, 48, 380, 636);
      if (this.classList.contains("space-focus-shell")) return rect(10, 48, 380, 636);
      if (this.classList.contains("space-focus-head")) return rect(10, 48, 380, 42);
      if (this.classList.contains("space-card") && this.dataset.spaceCardId === "b") return rect(10, 240, 380, 180);
      if (this.classList.contains("space-card-head") && this.closest('.space-card[data-space-card-id="b"]')) return rect(10, 240, 380, 42);
      if (this.classList.contains("space-collapse-button") && this.closest('.space-card[data-space-card-id="b"]')) return rect(18, 248, 26, 26);
      if (this.classList.contains("space-card-title-group")) {
        if (this.closest(".space-focus-head")) return rect(22, 58, 220, 22); // left offset 12px
        if (this.closest('.space-card[data-space-card-id="b"]')) return rect(50, 250, 220, 22); // left offset 40px
      }
      if (this.classList.contains("space-card-actions")) {
        if (this.closest(".space-focus-head")) return rect(292, 54, 90, 30);
        if (this.closest('.space-card[data-space-card-id="b"]')) return rect(292, 246, 90, 30);
      }
      return origGetRect.call(this);
    });

    try {
      // Maximize card B via three-dot menu
      await wrapper.findAll('[data-testid="space-card-menu-button"]')[1].trigger("click");
      await wrapper.get('[data-key="focus"]').trigger("click");
      await wrapper.vm.$nextTick();

      expect(panelEl.classList.contains("is-focus-morphing")).toBe(true);
      const enterCard = animateCalls.find((c) => c.el.classList.contains("space-focus-shell"));
      const enterBackdrop = animateCalls.find((c) => c.el.classList.contains("space-cards-stage"));
      const enterTitle = animateCalls.find((c) => c.el.classList.contains("space-card-title-group"));
      const enterChevron = animateCalls.find((c) => c.el.classList.contains("space-collapse-button"));
      const enterExitBtn = animateCalls.find((c) => c.el.dataset.testid === "space-exit-focus");

      expect(enterCard?.options).toEqual({ duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      expect(enterCard?.keyframes).toEqual([
        { transform: "translate(0px, 192px)", clipPath: "inset(0px 0px 456px 0px round var(--desk-card-radius, 14px))" },
        { transform: "translate(0px, 0px)", clipPath: "inset(0px 0px 0px 0px round var(--desk-card-radius, 14px))" },
      ]);
      expect(enterBackdrop?.keyframes).toEqual([
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.985)" },
      ]);
      expect(enterTitle?.keyframes).toEqual([
        { transform: "translateX(28px)" },
        { transform: "translateX(0px)" },
      ]);
      expect(enterChevron?.keyframes).toEqual([
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.85)" },
      ]);
      expect(enterExitBtn?.keyframes).toEqual([
        { opacity: 0, transform: "scale(0.82)" },
        { opacity: 1, transform: "scale(1)" },
      ]);

      enterCard?.onfinish?.();
      await wrapper.vm.$nextTick();
      expect(panelEl.classList.contains("is-focus-morphing")).toBe(false);
      expect(panelEl.querySelectorAll('[aria-hidden="true"].space-cards-stage')).toHaveLength(0);

      // Minimize back to card stack
      animateCalls.length = 0;
      await wrapper.get('[data-testid="space-exit-focus"]').trigger("click");
      await wrapper.vm.$nextTick();

      expect(panelEl.classList.contains("is-focus-morphing")).toBe(true);
      const exitCard = animateCalls.find((c) => c.el.classList.contains("space-focus-shell"));
      const exitStage = animateCalls.find((c) => c.el.classList.contains("space-cards-stage"));
      const exitTitle = animateCalls.find((c) => c.el.classList.contains("space-card-title-group"));
      const exitChevron = animateCalls.find((c) => c.el.classList.contains("space-collapse-button"));
      const exitFocusBtn = animateCalls.find((c) => c.el.dataset.testid === "space-exit-focus");
      const liveCardB = wrapper.findAll(".space-card").find((c) => c.attributes("data-space-card-id") === "b")?.element as HTMLElement;

      expect(liveCardB.style.visibility).toBe("hidden");
      expect(exitCard?.options).toEqual({ duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      // Exact mirror of maximize keyframes
      expect(exitCard?.keyframes).toEqual([...enterCard!.keyframes].reverse());
      expect(exitStage?.keyframes).toEqual([...enterBackdrop!.keyframes].reverse());
      expect(exitTitle?.keyframes).toEqual([...enterTitle!.keyframes].reverse());
      expect(exitChevron?.keyframes).toEqual([...enterChevron!.keyframes].reverse());
      expect(exitFocusBtn?.keyframes).toEqual([...enterExitBtn!.keyframes].reverse());

      exitCard?.onfinish?.();
      await wrapper.vm.$nextTick();
      expect(panelEl.classList.contains("is-focus-morphing")).toBe(false);
      expect(liveCardB.style.visibility).toBe("");
      expect(panelEl.querySelectorAll(".space-focus-shell")).toHaveLength(0);
    } finally {
      HTMLElement.prototype.animate = origAnimate;
      vi.restoreAllMocks();
      wrapper.unmount();
    }
  });

  it("places a quick-paste button immediately left of the card three-dot menu button", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("卡片粘贴内容"), writeText: vi.fn() } });
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [{ text: "原有", indent: 0 }], collapsed: false },
    ]);
    const actions = wrapper.findAll(".space-card-actions > button").map((btn) => btn.attributes("data-testid"));
    expect(actions).toEqual(["space-focus-button", "space-card-paste-button", "space-card-menu-button"]);

    await wrapper.get('[data-testid="space-card-paste-button"]').trigger("click");
    await flushPromises();
    const update = wrapper.emitted("update")?.at(-1);
    expect(update?.[0]).toBe("a");
    expect((update?.[1] as { text: string }[]).map((line) => line.text).join("\n")).toBe("原有\n卡片粘贴内容");
    wrapper.unmount();
  });

  it("labels truncated titles and append actions and only expands the current notebook menu", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "周报摘要与下一阶段待处理事项", lines: [] },
      { id: "b", title: "其他", lines: [] },
    ]);
    try {
      const [first, second] = wrapper.findAll(".space-card");
      expect(first.get(".space-card-title").attributes("title")).toBe("周报摘要与下一阶段待处理事项");
      const paste = first.get('[data-testid="space-card-paste-button"]');
      expect(paste.attributes("title")).toBe(getUiText("zh").space.appendPaste);
      expect(paste.attributes("aria-label")).toBe(getUiText("zh").common.paste);
      const more = first.get('[data-testid="space-card-menu-button"]');
      expect(more.attributes("aria-haspopup")).toBe("menu");
      expect(more.attributes("aria-expanded")).toBe("false");
      const panelMenu = wrapper.get('[data-testid="notebook-menu"]');
      expect(panelMenu.attributes("aria-haspopup")).toBe("menu");
      await panelMenu.trigger("click");
      expect(panelMenu.attributes("aria-expanded")).toBe("true");
      expect(more.attributes("aria-expanded")).toBe("false");
      await first.get(".space-card-head").trigger("contextmenu");
      expect(panelMenu.attributes("aria-expanded")).toBe("false");
      expect(more.attributes("aria-expanded")).toBe("true");
      expect(second.get('[data-testid="space-card-menu-button"]').attributes("aria-expanded")).toBe("false");
      await wrapper.get('[data-key="focus"]').trigger("click");
      await wrapper.setProps({ language: "en" });
      const head = wrapper.get(".space-focus-head");
      expect(head.get(".space-card-title").attributes("title")).toBe("周报摘要与下一阶段待处理事项");
      expect(head.get('[data-testid="space-card-paste-button"]').attributes("title")).toBe(getUiText("en").space.appendPaste);
      const focusMore = head.get('[data-testid="space-card-menu-button"]');
      expect(focusMore.attributes("aria-haspopup")).toBe("menu");
      expect(focusMore.attributes("aria-expanded")).toBe("false");
      await focusMore.trigger("click");
      expect(focusMore.attributes("aria-expanded")).toBe("true");
      await focusMore.trigger("click");
      expect(focusMore.attributes("aria-expanded")).toBe("false");
    } finally { wrapper.unmount(); }
  });

  it("expands a collapsed notebook before appending from its paste button", async () => {
    vi.useFakeTimers();
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("新内容") } });
    const wrapper = mountSpacePanel([{ id: "a", title: "A", lines: [{ text: "原有", indent: 0 }], collapsed: true }]);
    try {
      const click = wrapper.get('[data-testid="space-card-paste-button"]').trigger("click");
      await wrapper.setProps({ spaces: [{ id: "a", title: "A", lines: [{ text: "原有", indent: 0 }], collapsed: false }] });
      await click;
      await Promise.resolve();
      await Promise.resolve();
      expect(wrapper.emitted("toggleCollapse")?.[0]).toEqual(["a", false]);
      expect((wrapper.emitted("update")?.at(-1)?.[1] as { text: string }[]).map((line) => line.text)).toEqual(["原有", "新内容"]);
    } finally { wrapper.unmount(); vi.useRealTimers(); }
  });

  it("removes the pin feature from cards, menus, and fullscreen mode", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "笔记 A", lines: [] },
      { id: "b", title: "笔记 B", lines: [], pinned: true },
      { id: "c", title: "笔记 C", lines: [] },
    ]);

    expect(wrapper.findAll(".space-card-title").map((el) => el.text())).toEqual(["笔记 A", "笔记 B", "笔记 C"]);
    expect(wrapper.find(".space-card-pin-indicator").exists()).toBe(false);
    await wrapper.findAll(".space-card-head")[1].trigger("contextmenu");
    expect(wrapper.find('[data-key="toggle-pin"]').exists()).toBe(false);

    await wrapper.findAll('[data-testid="space-card-menu-button"]')[0].trigger("click");
    await wrapper.get('[data-key="focus"]').trigger("click");
    expect(wrapper.findAll(".space-focus-head .space-card-actions > button").map((b) => b.attributes("data-testid"))).toEqual([
      "space-exit-focus",
      "space-card-paste-button",
      "space-card-menu-button",
    ]);
    wrapper.unmount();
  });

  it("lets users pick or clear card color from the card context menu", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [], backgroundColor: "#3b82f6" },
    ]);

    await wrapper.get(".space-card-head").trigger("contextmenu");
    await wrapper.get('[data-key="color:#f59e0b"]').trigger("click");
    expect(wrapper.emitted("updateColor")?.[0]).toEqual(["a", "#f59e0b"]);

    await wrapper.get(".space-card-head").trigger("contextmenu");
    await wrapper.get('[data-key="color:clear"]').trigger("click");
    expect(wrapper.emitted("updateColor")?.[1]).toEqual(["a", null]);
    wrapper.unmount();
  });

  it("exposes max columns setting in the header menu and defaults to single column", async () => {
    const wrapper = mountSpacePanel(
      [
        { id: "a", title: "A", lines: [] },
        { id: "b", title: "B", lines: [] },
      ],
      "a",
      { maxColumns: 1 },
    );

    expect(wrapper.get(".space-card-columns").attributes("style")).toContain("--space-columns: 1");

    await wrapper.get('[data-testid="notebook-menu"]').trigger("click");
    expect(wrapper.find('[data-key="max-columns"]').exists()).toBe(true);
    await wrapper.get('[data-key="max-columns:2"]').trigger("click");
    expect(wrapper.emitted("updateMaxColumns")?.[0]).toEqual([2]);
    wrapper.unmount();
  });

  it("splits cards into multiple columns when widened and maxColumns >= 2", async () => {
    let resizeCallback: ((entries: { contentRect: { width: number } }[]) => void) | undefined;
    const OriginalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: (entries: { contentRect: { width: number } }[]) => void) {
        resizeCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      const wrapper = mountSpacePanel(
        [
          { id: "a", title: "A", lines: [] },
          { id: "b", title: "B", lines: [] },
          { id: "c", title: "C", lines: [] },
        ],
        "a",
        { maxColumns: 2 },
      );

      resizeCallback?.([{ contentRect: { width: 460 } }]);
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll(".space-card-column")).toHaveLength(1);

      resizeCallback?.([{ contentRect: { width: 720 } }]);
      await wrapper.vm.$nextTick();
      const columns = wrapper.findAll(".space-card-column");
      expect(columns).toHaveLength(2);
      expect(wrapper.get(".space-card-columns").classes()).toContain("is-multi-column");
      expect(wrapper.get(".space-card-columns").attributes("style")).toContain("--space-columns: 2");
      expect(wrapper.find(".space-cards-scrollbar").exists()).toBe(false);

      await wrapper.setProps({ maxColumns: 1 });
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll(".space-card-column")).toHaveLength(1);
      expect(wrapper.get(".space-card-columns").classes()).not.toContain("is-multi-column");
      wrapper.unmount();
    } finally {
      globalThis.ResizeObserver = OriginalRO;
    }
  });

  it("preserves manually placed cards and accepts drops into an empty column", async () => {
    let resize: ((entries: { contentRect: { width: number } }[]) => void) | undefined;
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: typeof resize) { resize = callback; }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      const spaces = ["a", "b", "c"].map((id) => ({ id, title: id, lines: [] }));
      const wrapper = mountSpacePanel(spaces, "a", { maxColumns: 2, columnLayouts: { 2: spaces.map(({ id }) => ({ id, column: 0 })) } });
      resize?.([{ contentRect: { width: 720 } }]);
      await wrapper.vm.$nextTick();
      const columns = wrapper.findAll(".space-card-column");
      expect(columns.map((column) => column.findAll(".space-card").length)).toEqual([3, 0]);
      const dataTransfer = { effectAllowed: "", setData: vi.fn(), setDragImage: vi.fn(), getData: () => "", types: ["application/x-space-id"] };
      await columns[0].get('[data-space-card-id="a"] .space-card-head').trigger("dragstart", { dataTransfer });
      await columns[1].trigger("drop", { dataTransfer });
      const [count, layout] = wrapper.emitted("updateColumnLayout")![0] as [number, { id: string; column: number }[]];
      expect(count).toBe(2);
      expect(layout).toEqual([{ id: "a", column: 1 }, { id: "b", column: 0 }, { id: "c", column: 0 }]);
      await wrapper.setProps({ columnLayouts: { 2: layout } });
      expect(wrapper.findAll(".space-card-column").map((column) => column.findAll(".space-card").length)).toEqual([2, 1]);
      wrapper.unmount();
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it("scrolls and collapses each notebook column independently when displaying multiple columns", async () => {
    vi.useFakeTimers();
    let resizeCallback: ((entries: { contentRect: { width: number } }[]) => void) | undefined;
    const OriginalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: (entries: { contentRect: { width: number } }[]) => void) {
        resizeCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    const wrapper = mountSpacePanel(
      [
        { id: "a", title: "A", lines: [{ text: "Alpha", indent: 0 }], collapsed: false },
        { id: "b", title: "B", lines: [{ text: "Beta", indent: 0 }], collapsed: false },
        { id: "c", title: "C", lines: [{ text: "Gamma", indent: 0 }], collapsed: false },
        { id: "d", title: "D", lines: [{ text: "Delta", indent: 0 }], collapsed: false },
      ],
      "a",
      { maxColumns: 2 },
    );

    try {
      resizeCallback?.([{ contentRect: { width: 720 } }]);
      await wrapper.vm.$nextTick();
      const columns = wrapper.findAll(".space-card-column");
      expect(columns).toHaveLength(2);

      const col0 = columns[0].element as HTMLElement;
      const col1 = columns[1].element as HTMLElement;
      Object.defineProperty(col0, "offsetWidth", { configurable: true, value: 340 });
      Object.defineProperty(col0, "clientWidth", { configurable: true, value: 336 });
      Object.defineProperty(col1, "offsetWidth", { configurable: true, value: 340 });
      Object.defineProperty(col1, "clientWidth", { configurable: true, value: 340 });

      await wrapper.setProps({ activeSpaceId: "c" });
      await wrapper.vm.$nextTick();
      expect(col0.style.getPropertyValue("--space-scrollbar-width")).toBe("4px");
      expect(col1.style.getPropertyValue("--space-scrollbar-width")).toBe("0px");

      // Scroll both columns independently, then collapse sticky card D in column 1.
      // Only column 1's scrollTop should adjust; column 0 remains untouched.
      col0.scrollTop = 190;
      col1.scrollTop = 360;
      const cardD = columns[1].get('[data-space-card-id="d"]');
      const cardDEl = cardD.element as HTMLElement;
      const bodyDEl = cardD.get(".space-card-body").element as HTMLElement;
      vi.spyOn(col1, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
      vi.spyOn(cardDEl, "getBoundingClientRect").mockReturnValue({ top: -20 } as DOMRect);
      vi.spyOn(bodyDEl, "getBoundingClientRect").mockReturnValue({ height: 240 } as DOMRect);

      await cardD.get(".space-collapse-button").trigger("click");
      expect(wrapper.emitted("toggleCollapse")?.[0]).toEqual(["d", true]);
      expect(col1.scrollTop).toBe(240);
      expect(col0.scrollTop).toBe(190);
      expect(bodyDEl.style.marginTop).toBe("-120px");
    } finally {
      wrapper.unmount();
      globalThis.ResizeObserver = OriginalRO;
      vi.useRealTimers();
    }
  });

  it("marks the right-clicked notebook card and clears it on outside click", async () => {
    const wrapper = mountSpacePanel([{ id: "a", title: "A", lines: [] }, { id: "b", title: "B", lines: [] }]);
    const cards = wrapper.findAll(".space-card");
    await cards[1].get(".space-card-head").trigger("contextmenu");
    expect(cards[1].classes()).toContain("is-menu-selected");
    expect(cards[0].classes()).not.toContain("is-menu-selected");
    wrapper.findComponent(ContextMenu).vm.$emit("clickoutside", new MouseEvent("click"));
    await wrapper.vm.$nextTick();
    expect(cards[1].classes()).not.toContain("is-menu-selected");
    expect(wrapper.findComponent(ContextMenu).exists()).toBe(false);
    wrapper.unmount();
  });

  it("toggles the notebook menu without header add/paste buttons and creates colorless spaces via modal (cancel does not add)", async () => {
    const wrapper = mount(SpacePanel, {
      attachTo: document.body,
      props: {
        spaces: [{ id: "note", title: "笔记", lines: [] }],
        activeSpaceId: "note",
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    try {
      expect(wrapper.find(".desk-zone-heading .desk-paste-button").exists()).toBe(false);
      expect(wrapper.find(".desk-zone-heading .space-add-button").exists()).toBe(false);
      const button = wrapper.get('[data-testid="notebook-menu"]');
      await button.trigger("click");
      expect(wrapper.find(".dropdown-option").exists()).toBe(true);
      await button.trigger("click");
      expect(wrapper.find(".dropdown-option").exists()).toBe(false);

      // Click menu -> "新建记事本" opens modal; Cancel must NOT emit create.
      await button.trigger("click");
      await wrapper.get('[data-key="create"]').trigger("click");
      await flushPromises();
      expect(document.querySelector(".space-rename-dialog")?.getAttribute("aria-label")).toBe("新建记事本");
      expect(document.querySelector(".space-rename-dialog .quick-color-none")?.getAttribute("aria-pressed")).toBe("true");
      document.querySelector<HTMLButtonElement>(".space-rename-cancel")?.click();
      await flushPromises();
      expect(wrapper.emitted("create")).toBeUndefined();

      // Re-open, type name, save -> emits create with title & null (no color by default).
      await button.trigger("click");
      await wrapper.get('[data-key="create"]').trigger("click");
      await flushPromises();
      const input = document.querySelector<HTMLInputElement>(".space-rename-dialog .space-rename-input");
      expect(input).not.toBeNull();
      input!.value = "灵感笔记";
      input!.dispatchEvent(new Event("input", { bubbles: true }));
      await wrapper.vm.$nextTick();
      document.querySelector<HTMLFormElement>(".space-rename-dialog form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flushPromises();
      expect(wrapper.emitted("create")?.[0]).toEqual(["灵感笔记", null]);
    } finally {
      wrapper.unmount();
    }
  });

  it("offers create, paste, smart paste, expand/collapse all, max columns and Tips on the heading in both languages", async () => {
    const wrapper = mountSpacePanel([{ id: "note", title: "笔记", lines: [] }]);
    const heading = wrapper.get(".desk-zone-heading");
    await heading.trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.attributes("data-key"))).toEqual([
      "create",
      "paste",
      "toggle-all-collapsed",
      "max-columns",
      "guide",
    ]);
    expect(wrapper.find('[data-key="smart-paste"]').exists()).toBe(false);

    await wrapper.setProps({ polish: async () => null });
    expect(wrapper.find('[data-key="smart-paste"]').exists()).toBe(true);

    // First space defaults to expanded -> clicking toggles all to collapsed (true).
    await wrapper.get('[data-key="toggle-all-collapsed"]').trigger("click");
    expect(wrapper.emitted("toggleAllCollapsed")?.[0]).toEqual([true]);

    await heading.trigger("contextmenu");
    await wrapper.get('[data-key="guide"]').trigger("click");
    expect(wrapper.emitted("guide")?.[0]).toEqual(["workspace", heading.element, true]);

    await wrapper.setProps({ language: "en", spaces: [{ id: "note", title: "笔记", lines: [], collapsed: true }] });
    await heading.trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "New notebook",
      "Paste",
      "Smart paste",
      "Expand all",
      "Maximum columns",
      "Tips",
    ]);
    wrapper.unmount();
  });

  it("appends heading paste to an expanded active notebook without replacing selected text", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("追加文字"), writeText: vi.fn() } });
    const wrapper = mountSpacePanel(
      [
        { id: "other", title: "其他", lines: [], collapsed: true },
        { id: "note", title: "笔记", lines: [{ text: "原文", indent: 0 }], collapsed: false },
      ],
      "note",
    );
    const textarea = wrapper.get("textarea").element as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 2);
    await wrapper.get(".desk-zone-heading h2").trigger("contextmenu");
    await wrapper.get('[data-key="paste"]').trigger("click");
    await flushPromises();
    const update = wrapper.emitted("update")?.at(-1);
    expect(update?.[0]).toBe("note");
    expect((update?.[1] as { text: string }[]).map((line) => line.text).join("\n")).toBe("原文\n追加文字");
    wrapper.unmount();
  });

  it("uses the existing smart paste flow from the notebook heading", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("杂乱文本"), writeText: vi.fn() } });
    const polish = vi.fn(async () => ({ items: [{ text: "整理结果" }] }) as import("../sync/polishClient").PolishResult);
    const wrapper = mountSpacePanel([{ id: "note", title: "笔记", lines: [], collapsed: false }]);
    await wrapper.setProps({ polish });
    await wrapper.get(".desk-zone-heading h2").trigger("contextmenu");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();
    expect(polish).toHaveBeenCalledWith("note", "杂乱文本", undefined);
    expect(wrapper.emitted("update")?.at(-1)?.[0]).toBe("note");
    wrapper.unmount();
  });

  it("does not rename on title double click and renames via formal modal dialog from the card menu", async () => {
    const wrapper = mount(SpacePanel, {
      attachTo: document.body,
      props: {
        spaces: [{ id: "workspace", title: "工作空间", lines: [] }],
        activeSpaceId: "workspace",
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    try {
      await wrapper.get(".space-card-title").trigger("dblclick");
      await wrapper.vm.$nextTick();
      expect(document.querySelector(".space-rename-dialog")).toBeNull();
      expect(wrapper.find(".space-tab-edit-input").exists()).toBe(false);

      await wrapper.get(".space-card-head").trigger("contextmenu");
      await wrapper.get('[data-key="edit"]').trigger("click");
      await flushPromises();

      const input = document.querySelector<HTMLInputElement>(".space-rename-dialog .space-rename-input");
      expect(input).not.toBeNull();
      expect(input?.value).toBe("工作空间");
      expect(input?.selectionStart).toBe(input?.selectionEnd);
      input!.value = "资料";
      input!.dispatchEvent(new Event("input", { bubbles: true }));
      await wrapper.vm.$nextTick();
      document.querySelector<HTMLFormElement>(".space-rename-dialog form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await wrapper.vm.$nextTick();
      expect(wrapper.emitted("rename")?.[0]).toEqual(["workspace", "资料"]);
    } finally {
      wrapper.unmount();
    }
  });

  it("opens the rename dialog for newly created space via editSpaceId and focuses its editor on save", async () => {
    const wrapper = mount(SpacePanel, {
      attachTo: document.body,
      props: {
        spaces: [{ id: "new-1", title: "新记事本", lines: [], collapsed: false }],
        activeSpaceId: "new-1",
        editSpaceId: "new-1",
      },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    try {
      await flushPromises();
      const input = document.querySelector<HTMLInputElement>(".space-rename-dialog .space-rename-input");
      expect(input).not.toBeNull();
      input!.value = "会议纪要";
      input!.dispatchEvent(new Event("input", { bubbles: true }));
      await wrapper.vm.$nextTick();
      document.querySelector<HTMLFormElement>(".space-rename-dialog form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flushPromises();
      expect(wrapper.emitted("rename")?.[0]).toEqual(["new-1", "会议纪要"]);
      expect(wrapper.emitted("editDone")?.[0]).toEqual(["new-1"]);
      expect(document.activeElement).toBe(wrapper.get("textarea").element);
    } finally {
      wrapper.unmount();
    }
  });

  it("prevents deleting the final remaining space from the card context menu", async () => {
    const wrapper = mountSpacePanel([{ id: "only", title: "唯一", lines: [] }]);
    await wrapper.get(".space-card-head").trigger("contextmenu");
    const deleteOption = wrapper.get('[data-key="delete"]');
    expect(deleteOption.attributes("disabled")).toBeDefined();
    await deleteOption.trigger("click");
    expect(wrapper.emitted("delete")).toBeUndefined();
    wrapper.unmount();
  });

  it("reorders cards via drag and drop and accepts todos dropped onto a specific card", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [] },
      { id: "b", title: "B", lines: [] },
    ]);

    const cards = wrapper.findAll(".space-card");
    const dataTransfer = {
      effectAllowed: "",
      setData: vi.fn(),
      setDragImage: vi.fn(),
      getData: () => "",
      types: ["application/x-space-id"],
    };
    await cards[0].get(".space-card-head").trigger("dragstart", { dataTransfer });
    await cards[1].trigger("dragover", { dataTransfer });
    await cards[1].trigger("drop", { dataTransfer });
    expect(wrapper.emitted("reorder")?.[0]).toEqual(["a", "b", true]);
    await cards[0].get(".space-card-head").trigger("dragend");

    const todoTransfer = {
      dropEffect: "",
      types: ["application/x-todo-id"],
      getData: (type: string) => (type === "application/x-todo-id" ? "morning:todo-1" : ""),
    };
    await wrapper.get(".space-card-column").trigger("dragover", { dataTransfer: todoTransfer });
    await wrapper.get(".space-card-column").trigger("drop", { dataTransfer: todoTransfer });
    expect(wrapper.emitted("dropTodo")).toBeUndefined();
    await cards[1].trigger("dragover", { dataTransfer: todoTransfer });
    expect(cards[1].classes()).toContain("is-drop-target");
    await cards[1].trigger("drop", { dataTransfer: todoTransfer });
    expect(wrapper.emitted("dropTodo")?.[0]).toEqual(["morning:todo-1", "b"]);
    await cards[1].trigger("dragover", { dataTransfer: todoTransfer });
    expect(cards[1].classes()).toContain("is-drop-target");
    const child = cards[1].get(".space-card-head");
    child.element.addEventListener("drop", (event) => event.stopPropagation(), { once: true });
    await child.trigger("drop", { dataTransfer: todoTransfer });
    expect(cards[1].classes()).not.toContain("is-drop-target");
    wrapper.unmount();
  });

  it("appends dragged text onto a targeted card and expands it when collapsed", async () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [{ text: "旧内容", indent: 0 }], collapsed: true },
    ]);
    const textTransfer = {
      types: ["text/plain"],
      getData: (type: string) => (type === "text/plain" ? "拖入文字" : ""),
    };
    await wrapper.get(".space-card").trigger("drop", { dataTransfer: textTransfer });
    expect(wrapper.emitted("update")?.[0]).toEqual([
      "a",
      [
        { text: "旧内容", indent: 0 },
        { text: "拖入文字", indent: 0 },
      ],
    ]);
    expect(wrapper.emitted("toggleCollapse")?.[0]).toEqual(["a", false]);
    wrapper.unmount();
  });

  it("matches reminder card rim, transitions, hover-hide behavior, and circular color swatches in desk.css", () => {
    const deskCss = readFileSync(resolve(process.cwd(), "src/desk.css"), "utf8");
    expect(deskCss).toContain(".workbench-shell .space-card::after");
    expect(deskCss).toContain(".workbench-shell .space-card-body-shell");
    expect(deskCss).toContain(".workbench-shell .space-card .space-text-panel::after");
    expect(deskCss).toContain(".workbench-shell .todo-collapse-button svg");
    expect(deskCss).toContain(".workbench-shell .space-card-dot");
    expect(deskCss).toContain(".workbench-shell .space-focus-shell");
    expect(deskCss).toContain(".workbench-shell .space-focus-switch-enter-active");
    expect(deskCss).toContain(".workbench-shell .space-focus-switch-leave-active");
    expect(deskCss).toMatch(/\.workbench-shell \.space-card,\s*\.workbench-shell \.space-focus-shell\s*\{[^}]*clip-path:\s*inset\(0 round var\(--desk-card-radius\)\)/s);
    expect(deskCss).not.toMatch(/\.workbench-shell \.space-card,\s*\.workbench-shell \.space-focus-shell\s*\{[^}]*overflow:\s*hidden/s);
    expect(deskCss).toMatch(/\.workbench-shell \.space-card > \.space-card-head\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0/s);
    expect(deskCss).toContain(".workbench-shell .space-card::before");
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-body\s*\{[^}]*height:\s*auto/s);
    expect(deskCss).not.toMatch(/\.workbench-shell \.space-card-body\s*\{[^}]*max-height:\s*260px/s);
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-body \.text-editor-textarea\s*\{[^}]*overflow:\s*hidden/s);
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-columns\s*\{[^}]*grid-template-rows:\s*minmax\(0, 1fr\)/s);
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-columns\s*\{[^}]*overflow:\s*hidden/s);
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-column\s*\{[^}]*overflow-y:\s*auto/s);
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-column\s*\{[^}]*min-height:\s*0/s);
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-column\s*\{[^}]*padding-block:\s*0 16px/s);
    expect(deskCss).toContain(".workbench-shell .space-card-column::-webkit-scrollbar");
    expect(deskCss).toMatch(/\.workbench-shell \.space-card-head,\s*\.workbench-shell \.space-focus-head\s*\{[^}]*height:\s*var\(--desk-group-heading-height\)/s);
    expect(deskCss).not.toContain(".workbench-shell .space-card:focus-within .space-card-actions");
    expect(deskCss).toContain(".workbench-shell .space-card .space-card-actions:has(:focus-visible)");
    expect(deskCss).toMatch(/\.quick-list-colors \.quick-color-swatch,\s*\.quick-list-colors \.quick-color-none\s*\{[^}]*min-height:\s*28px/s);
    expect(deskCss).toContain("--space-card-color");
  });
});

describe("SpacePanel 跨空间移动", () => {
  const mountWithTargets = (spaces: WorkspaceSpace[], moveTargets: WorkspaceMoveTarget[]) =>
    mount(SpacePanel, {
      props: { spaces, activeSpaceId: spaces[0].id, moveTargets },
      global: { stubs: { Dropdown: menuDropdownStub, NDropdown: menuDropdownStub } },
    });

  it("卡片右键菜单可移动到其他空间", async () => {
    const wrapper = mountWithTargets(
      [
        { id: "s1", title: "便签1", lines: [] },
        { id: "s2", title: "便签2", lines: [] },
      ],
      [{ id: "ws-b", title: "空间 B", lists: [] }],
    );
    await wrapper.findAll(".space-card-head")[1].trigger("contextmenu");
    await wrapper.get('[data-key="move-ws:ws-b"]').trigger("click");
    expect(wrapper.emitted("moveSpaceToWorkspace")).toEqual([["s2", "ws-b"]]);
    wrapper.unmount();
  });

  it("只剩一个便签时移动项禁用", async () => {
    const wrapper = mountWithTargets(
      [{ id: "s1", title: "唯一便签", lines: [] }],
      [{ id: "ws-b", title: "空间 B", lists: [] }],
    );
    await wrapper.get(".space-card-head").trigger("contextmenu");
    expect(wrapper.get('[data-key="move-space"]').attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("没有其他空间时不渲染移动项", async () => {
    const wrapper = mountWithTargets(
      [
        { id: "s1", title: "便签1", lines: [] },
        { id: "s2", title: "便签2", lines: [] },
      ],
      [],
    );
    await wrapper.get(".space-card-head").trigger("contextmenu");
    expect(wrapper.findAll('[data-key="move-space"]')).toHaveLength(0);
    wrapper.unmount();
  });
});

describe("SpacePanel Document Picture-in-Picture", () => {
  type PipWindowMock = {
    window: Window;
    doc: Document;
    dispatch: (type: string) => void;
    closeSpy: ReturnType<typeof vi.fn>;
    focusSpy: ReturnType<typeof vi.fn>;
  };

  function createPipMock(): PipWindowMock {
    const doc = document.implementation.createHTMLDocument("");
    const listeners = new Map<string, Set<EventListener>>();
    let closed = false;
    const dispatch = (type: string) => {
      for (const listener of Array.from(listeners.get(type) ?? [])) {
        listener(new Event(type));
      }
    };
    const fakeWindow = {
      document: doc,
      get closed() {
        return closed;
      },
      innerWidth: 400,
      navigator: {
        clipboard: {
          readText: vi.fn().mockResolvedValue("悬浮粘贴"),
          writeText: vi.fn().mockResolvedValue(undefined),
        },
      },
      getComputedStyle: (el: Element) => window.getComputedStyle(el),
      focus: vi.fn(),
      close: vi.fn(() => {
        if (closed) return;
        closed = true;
        dispatch("pagehide");
      }),
      addEventListener(type: string, listener: EventListener) {
        let bucket = listeners.get(type);
        if (!bucket) {
          bucket = new Set();
          listeners.set(type, bucket);
        }
        bucket.add(listener);
      },
      removeEventListener(type: string, listener: EventListener) {
        listeners.get(type)?.delete(listener);
      },
    };
    Object.defineProperty(doc, "defaultView", { value: fakeWindow, configurable: true });
    return {
      window: fakeWindow as unknown as Window,
      doc,
      dispatch,
      closeSpy: fakeWindow.close,
      focusSpy: fakeWindow.focus,
    };
  }

  function installDocumentPip(requestWindow: ReturnType<typeof vi.fn>) {
    const win = window as Window & {
      documentPictureInPicture?: { window: Window | null; requestWindow: ReturnType<typeof vi.fn> };
    };
    const prev = win.documentPictureInPicture;
    win.documentPictureInPicture = { window: null, requestWindow };
    return () => {
      if (prev === undefined) delete win.documentPictureInPicture;
      else win.documentPictureInPicture = prev;
    };
  }

  it("hides the pop-out button when the browser does not support Document Picture-in-Picture", () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [{ text: "hello", indent: 0 }], collapsed: false },
    ]);
    expect(wrapper.find('[data-testid="space-pip-button"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("shows the phone indicator beside the floating title only for the quick capture target", async () => {
    const pip = createPipMock();
    const restorePip = installDocumentPip(vi.fn().mockResolvedValue(pip.window));
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [], collapsed: false },
      { id: "b", title: "B", lines: [], collapsed: false },
    ], "a", { inboxNoteTarget: "a" });

    try {
      const cards = wrapper.findAll(".space-card");
      await cards[0].get('[data-testid="space-pip-button"]').trigger("click");
      await flushPromises();
      const title = pip.doc.querySelector(".space-pip-head .space-card-title-group")!;
      expect(title.querySelector('[data-testid="inbox-note-indicator"]')?.getAttribute("title")).toBe("手机速记");

      await cards[1].get('[data-testid="space-pip-button"]').trigger("click");
      await flushPromises();
      expect(pip.doc.querySelector('.space-pip-head [data-testid="inbox-note-indicator"]')).toBeNull();
      await wrapper.setProps({ inboxNoteTarget: "b" });
      expect(pip.doc.querySelector('.space-pip-head [data-testid="inbox-note-indicator"]')).not.toBeNull();
    } finally {
      wrapper.unmount();
      restorePip();
    }
  });

  it("pops out a single group from its top-right button, shows a clickable placeholder in place, syncs edits, and returns on click", async () => {
    const pip = createPipMock();
    const requestWindow = vi.fn().mockResolvedValue(pip.window);
    const restorePip = installDocumentPip(requestWindow);
    const wrapper = mountSpacePanel([
      { id: "a", title: "常用命令", lines: [{ text: "npm test", indent: 0 }], collapsed: false, backgroundColor: "#22c55e" },
      { id: "b", title: "随手记", lines: [{ text: "todo", indent: 0 }], collapsed: false },
    ]);

    try {
      const cards = wrapper.findAll(".space-card");
      const actions = cards[0].findAll(".space-card-actions > button").map((btn) => btn.attributes("data-testid"));
      expect(actions).toEqual(["space-pip-button", "space-focus-button", "space-card-paste-button", "space-card-menu-button"]);

      // Pop out card A
      await cards[0].get('[data-testid="space-pip-button"]').trigger("click");
      await flushPromises();

      expect(requestWindow).toHaveBeenCalledTimes(1);
      expect(cards[0].classes()).toContain("is-pip-popped");
      expect(cards[0].find("textarea").exists()).toBe(false);
      expect(cards[0].get('[data-testid="space-pip-placeholder"]').text()).toContain("已在悬浮窗中打开，点击收回");

      // Card B remains untouched in place
      expect(cards[1].find("textarea").exists()).toBe(true);
      expect(cards[1].find('[data-testid="space-pip-placeholder"]').exists()).toBe(false);

      // Floating window renders card A's editor without a copy-all button and syncs edits back to SpacePanel
      const pipShell = pip.doc.querySelector<HTMLElement>('[data-space-pip-id="a"]');
      expect(pipShell).not.toBeNull();
      expect(pipShell?.classList.contains("has-card-color")).toBe(true);
      const pipActions = Array.from(pip.doc.querySelectorAll<HTMLButtonElement>(".space-pip-head .space-card-actions > button"))
        .map((btn) => btn.dataset.testid);
      expect(pipActions).toEqual(["space-pip-return-button", "space-pip-paste-button", "space-pip-menu-button"]);
      expect(pipShell?.querySelector(".space-card-title")?.getAttribute("title")).toBe("常用命令");
      expect(pipShell?.querySelector('[data-testid="space-pip-paste-button"]')?.getAttribute("title")).toBe(getUiText("zh").space.appendPaste);
      const pipMenu = pip.doc.querySelector<HTMLButtonElement>('[data-testid="space-pip-menu-button"]')!;
      const mainMenu = cards[0].get('[data-testid="space-card-menu-button"]');
      expect(pipMenu.getAttribute("aria-haspopup")).toBe("menu");
      expect(pipMenu.getAttribute("aria-expanded")).toBe("false");
      await mainMenu.trigger("click");
      expect(mainMenu.attributes("aria-expanded")).toBe("true");
      expect(pipMenu.getAttribute("aria-expanded")).toBe("false");
      pipMenu.click();
      await flushPromises();
      expect(mainMenu.attributes("aria-expanded")).toBe("false");
      expect(pipMenu.getAttribute("aria-expanded")).toBe("true");
      expect(wrapper.get('[data-key="toggle-pip"]').text()).toBe("收回悬浮窗");
      pipMenu.click();
      await flushPromises();
      pip.doc.querySelector(".space-pip-head")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      await flushPromises();
      expect(wrapper.get('[data-key="focus"]').text()).toBe("全屏显示");
      const pipTextarea = pip.doc.querySelector<HTMLTextAreaElement>("textarea");
      expect(pipTextarea?.value).toBe("npm test");

      pipTextarea!.value = "npm run build";
      pipTextarea!.dispatchEvent(new Event("input", { bubbles: true }));
      await flushPromises();
      const latestUpdate = wrapper.emitted("update")?.at(-1);
      expect(latestUpdate?.[0]).toBe("a");
      expect((latestUpdate?.[1] as { text: string }[]).map((l) => l.text)).toEqual(["npm run build"]);

      // Clicking the in-place placeholder closes the floating window and restores the card
      await cards[0].get('[data-testid="space-pip-placeholder"]').trigger("click");
      await flushPromises();

      expect(pip.closeSpy).toHaveBeenCalledTimes(1);
      expect(cards[0].classes()).not.toContain("is-pip-popped");
      expect(cards[0].find('[data-testid="space-pip-placeholder"]').exists()).toBe(false);
      expect(cards[0].find("textarea").exists()).toBe(true);
    } finally {
      wrapper.unmount();
      restorePip();
    }
  });

  it.each([
    { origin: "desk", switching: false },
    { origin: "pip", switching: false },
    { origin: "pip", switching: true },
  ])("returns a floating notebook before fullscreen via $origin (switching groups $switching)", async ({ origin, switching }) => {
    const pip = createPipMock();
    const restorePip = installDocumentPip(vi.fn().mockResolvedValue(pip.window));
    const wrapper = mountSpacePanel([
      { id: "a", title: "A", lines: [{ text: "浮窗正文", indent: 0 }], collapsed: true },
      { id: "b", title: "B", lines: [], collapsed: false },
    ]);
    try {
      const [first, second] = wrapper.findAll(".space-card");
      const popOut = first.get('[data-testid="space-pip-button"]');
      expect(popOut.classes()).toContain("space-card-pip-button");
      await popOut.trigger("click");
      await flushPromises();
      expect(popOut.classes()).toContain("is-pip-active");
      expect(first.find('[data-testid="space-focus-button"]').exists()).toBe(false);
      expect(second.find('[data-testid="space-focus-button"]').exists()).toBe(true);
      wrapper.get(".space-card-column").element.scrollTop = 150;
      if (switching) {
        await second.get('[data-testid="space-focus-button"]').trigger("click");
        await flushPromises();
        expect(wrapper.get(".space-focus-head .space-card-title").text()).toBe("B");
      }
      if (origin !== "desk") {
        pip.doc.querySelector<HTMLButtonElement>('[data-testid="space-pip-menu-button"]')!.click();
        await flushPromises();
      } else {
        await first.get('[data-testid="space-card-menu-button"]').trigger("click");
      }
      await wrapper.get('[data-key="focus"]').trigger("click");
      await flushPromises();
      expect(pip.closeSpy).toHaveBeenCalledTimes(1);
      expect(wrapper.find('[data-testid="space-pip-placeholder"]').exists()).toBe(false);
      expect((wrapper.get(".space-focus-body textarea").element as HTMLTextAreaElement).value).toBe("浮窗正文");
      await wrapper.get('[data-testid="space-exit-focus"]').trigger("click");
      await flushPromises();
      expect(wrapper.get(".space-card-column").element.scrollTop).toBe(150);
      expect(wrapper.get(".space-card").classes()).toContain("is-collapsed");
      expect(wrapper.emitted("toggleCollapse")).toBeUndefined();
    } finally {
      wrapper.unmount();
      restorePip();
    }
  });

  it("reuses the open PiP window when popping out another group and restores automatically on external close or group removal", async () => {
    const pip = createPipMock();
    const requestWindow = vi.fn().mockResolvedValue(pip.window);
    const restorePip = installDocumentPip(requestWindow);
    const wrapper = mountSpacePanel(
      [
        { id: "a", title: "Group A", lines: [{ text: "Alpha", indent: 0 }], collapsed: false },
        { id: "b", title: "Group B", lines: [{ text: "Beta", indent: 0 }], collapsed: true },
      ],
      "a",
      { language: "en" },
    );

    try {
      const cards = wrapper.findAll(".space-card");
      await cards[0].get('[data-testid="space-pip-button"]').trigger("click");
      await flushPromises();
      expect(cards[0].get('[data-testid="space-pip-placeholder"]').text()).toContain("Open in floating window");

      // Switch floating group to collapsed card B: reuses the existing PiP window
      await cards[1].get('[data-testid="space-pip-button"]').trigger("click");
      await flushPromises();
      expect(requestWindow).toHaveBeenCalledTimes(1);
      expect(pip.focusSpy).toHaveBeenCalledTimes(1);
      expect(cards[0].find('[data-testid="space-pip-placeholder"]').exists()).toBe(false);
      expect(cards[0].find("textarea").exists()).toBe(true);
      expect(cards[1].classes()).toContain("is-pip-popped");
      expect(cards[1].classes()).not.toContain("is-collapsed");
      expect(cards[1].find('[data-testid="space-pip-placeholder"]').exists()).toBe(true);
      expect(pip.doc.querySelector('[data-space-pip-id="b"]')).not.toBeNull();
      expect(pip.doc.title).toBe("Group B");

      // Closing the PiP window externally restores card B to its original collapsed state
      pip.dispatch("pagehide");
      await flushPromises();
      expect(cards[1].classes()).not.toContain("is-pip-popped");
      expect(cards[1].classes()).toContain("is-collapsed");
      expect(cards[1].find('[data-testid="space-pip-placeholder"]').exists()).toBe(false);

      // Re-open card A, then remove it from props.spaces (e.g. workspace switch / deletion)
      const pip2 = createPipMock();
      requestWindow.mockResolvedValueOnce(pip2.window);
      await cards[0].get('[data-testid="space-pip-button"]').trigger("click");
      await flushPromises();
      expect(pip2.doc.querySelector('[data-space-pip-id="a"]')).not.toBeNull();

      await wrapper.setProps({
        spaces: [{ id: "b", title: "Group B", lines: [{ text: "Beta", indent: 0 }], collapsed: false }],
        activeSpaceId: "b",
      });
      await flushPromises();
      expect(pip2.closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
      restorePip();
    }
  });

  it("shows the pop-out button and clickable return placeholder in fullscreen focus mode", async () => {
    const pip = createPipMock();
    const requestWindow = vi.fn().mockResolvedValue(pip.window);
    const restorePip = installDocumentPip(requestWindow);
    const wrapper = mountSpacePanel([
      { id: "a", title: "专注笔记", lines: [{ text: "内容", indent: 0 }], collapsed: false },
    ]);

    try {
      await wrapper.get('[data-testid="space-card-menu-button"]').trigger("click");
      await wrapper.get('[data-key="focus"]').trigger("click");
      await flushPromises();

      await wrapper.get('.space-focus-head [data-testid="space-pip-button"]').trigger("click");
      await flushPromises();

      expect(wrapper.find(".space-focus-body textarea").exists()).toBe(false);
      expect(wrapper.get('.space-focus-head [data-testid="space-pip-button"]').classes()).toContain("space-card-pip-button");
      expect(wrapper.find('[data-testid="space-exit-focus"]').exists()).toBe(true);
      expect(wrapper.find('.space-focus-body [data-testid="space-pip-placeholder"]').exists()).toBe(true);
      expect(pip.doc.querySelector('[data-space-pip-id="a"]')).not.toBeNull();

      await wrapper.get('.space-focus-body [data-testid="space-pip-placeholder"]').trigger("click");
      await flushPromises();

      expect(pip.closeSpy).toHaveBeenCalledTimes(1);
      expect(wrapper.find(".space-focus-body textarea").exists()).toBe(true);
    } finally {
      wrapper.unmount();
      restorePip();
    }
  });

  it("offers pop-out / return in the card three-dot menu only when Document Picture-in-Picture is supported", async () => {
    const unsupportedWrapper = mountSpacePanel([
      { id: "a", title: "笔记 A", lines: [{ text: "hello", indent: 0 }], collapsed: false },
    ]);
    await unsupportedWrapper.get('[data-testid="space-card-menu-button"]').trigger("click");
    expect(unsupportedWrapper.find('[data-key="toggle-pip"]').exists()).toBe(false);
    unsupportedWrapper.unmount();

    const pip = createPipMock();
    const requestWindow = vi.fn().mockResolvedValue(pip.window);
    const restorePip = installDocumentPip(requestWindow);
    const wrapper = mountSpacePanel([
      { id: "a", title: "笔记 A", lines: [{ text: "hello", indent: 0 }], collapsed: false },
    ]);

    try {
      await wrapper.get('[data-testid="space-card-menu-button"]').trigger("click");
      const popOutOption = wrapper.get('[data-key="toggle-pip"]');
      expect(popOutOption.text()).toBe("弹出悬浮窗");
      await popOutOption.trigger("click");
      await flushPromises();

      expect(requestWindow).toHaveBeenCalledTimes(1);
      expect(wrapper.find('[data-testid="space-pip-placeholder"]').exists()).toBe(true);

      await wrapper.get('[data-testid="space-card-menu-button"]').trigger("click");
      const returnOption = wrapper.get('[data-key="toggle-pip"]');
      expect(returnOption.text()).toBe("收回悬浮窗");
      await returnOption.trigger("click");
      await flushPromises();

      expect(pip.closeSpy).toHaveBeenCalledTimes(1);
      expect(wrapper.find('[data-testid="space-pip-placeholder"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
      restorePip();
    }
  });

  it("sets rows=1 on auto-grow card textareas so CSS min-height controls the initial notebook height", () => {
    const wrapper = mountSpacePanel([
      { id: "a", title: "随手记", lines: [], collapsed: false },
    ]);
    try {
      expect(wrapper.get(".space-card-body textarea.text-editor-textarea").attributes("rows")).toBe("1");
    } finally {
      wrapper.unmount();
    }
  });
});
