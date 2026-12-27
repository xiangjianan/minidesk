import { flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import { expect, it, vi } from "vitest";
import { defaultState, STORAGE_KEY } from "../state/defaults";
import { mountApp } from "./helpers/mount-app";

it.each([
  [".quick-tag-menu-button", "focus-tag", ".quick-tag-content"],
  [".todo-section-menu-button", "focus-list", ".todo-list-shell"],
])("opens and returns the original group content through %s", async (button, focus, content) => {
  const state = defaultState();
  state.workspaces[0].quickTags[0].backgroundColor = "#ef4444";
  state.workspaces[0].todoLists[0].backgroundColor = "#22c55e";
  state.workspaces[0].todos[state.workspaces[0].todoLists[0].id] = [
    { id: "p", text: "Plan", done: false }, { id: "s", text: "Step", parentId: "p", done: false },
  ];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const pip = frame.contentWindow!;
  const close = vi.spyOn(pip, "close").mockImplementation(() => { pip.dispatchEvent(new Event("pagehide")); });
  vi.stubGlobal("documentPictureInPicture", { window: pip, requestWindow: vi.fn().mockResolvedValue(pip) });
  const wrapper = mountApp();
  try {
    const original = wrapper.get(content).element;
    const pop = wrapper.get(focus === "focus-tag" ? ".quick-tag-heading .group-pip-button" : ".todo-heading-actions .group-pip-button");
    expect(pop.attributes("aria-label")).toBe("弹出悬浮窗");
    expect(pop.element.previousElementSibling?.previousElementSibling?.matches(".quick-tag-add-button, .todo-heading-add-button")).toBe(true);
    expect(pop.element.nextElementSibling?.getAttribute("aria-label")).toBe("全屏显示");
    expect(pop.element.previousElementSibling?.getAttribute("aria-label")).toBe("粘贴");
    await pop.trigger("click");
    await flushPromises();
    expect(pip.document.querySelector(content)).toBe(original);
    expect(pop.attributes("aria-label")).toBe("收回悬浮窗");
    await pop.trigger("click");
    await flushPromises();
    expect(wrapper.get(content).element).toBe(original);
    await wrapper.get(button).trigger("click");
    const keys = wrapper.findAll("[data-key]").map(item => item.attributes("data-key"));
    expect(keys.indexOf("toggle-pip")).toBe(keys.indexOf(focus) - 1);
    const toggle = '[data-key="toggle-pip"]';
    expect(wrapper.get(toggle).text()).toBe("弹出悬浮窗");
    await wrapper.get(toggle).trigger("click");
    await flushPromises();
    expect(pip.document.querySelector(content)).toBe(original);
    const root = pip.document.querySelector<HTMLElement>(".group-pip-root")!;
    const property = focus === "focus-tag" ? "--quick-list-color" : "--todo-list-color";
    expect(root.style.getPropertyValue(property)).toBe(focus === "focus-tag" ? "#ef4444" : "#22c55e");
    const header = pip.document.querySelector<HTMLElement>(".space-pip-head")!;
    expect(header.querySelector(".space-card-title")?.textContent).toBeTruthy();
    const actions = header.querySelectorAll("button");
    expect(actions).toHaveLength(3);
    expect(actions[1].title).toBe("粘贴");
    const menuKeys = () => wrapper.findAll("[data-key]").map(item => item.attributes("data-key"));
    for (const target of [actions[2], header, original]) {
      if (target === actions[2]) actions[2].click();
      else target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      await nextTick();
      expect(keys).toEqual(expect.arrayContaining(menuKeys()));
      expect(wrapper.find('[data-key="color:clear"]').exists()).toBe(false);
      await wrapper.get('[data-key="color"]').trigger("click");
      expect(wrapper.find(toggle).exists()).toBe(false);
      expect(wrapper.find('[data-key="color:clear"]').exists()).toBe(true);
      if (target === header) await wrapper.get('[data-key="pip-menu-back"]').trigger("click");
      else pip.document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await nextTick();
      expect(wrapper.find(toggle).exists()).toBe(true);
      pip.document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await nextTick();
      expect(wrapper.find(toggle).exists()).toBe(false);
    }
    if (focus === "focus-list") {
      const child = root.querySelector('.todo-item.is-subtask[data-parent-id="p"]');
      expect(child?.closest(".todo-section.is-compact")).toBe(root);
      expect(child?.querySelector(".todo-start-button")).toBeNull();
      expect(root.querySelector('[data-todo-id="p"] .todo-start-button + .todo-notify-button')).toBeTruthy();
      const count = () => pip.document.querySelectorAll(".todo-input").length;
      const before = count();
      pip.document.querySelector<HTMLElement>(".todo-list-scrollbar")!.click();
      await flushPromises();
      expect(count()).toBe(before + 1);
      expect(pip.document.activeElement?.classList.contains("todo-input")).toBe(true);
      const input = pip.document.activeElement as HTMLInputElement;
      input.value = "悬浮窗提醒";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.closest<HTMLElement>(".todo-item")!.click();
      await nextTick();
      expect(count()).toBe(before + 1);
      pip.document.querySelector<HTMLButtonElement>(".todo-add-row")!.click();
      await flushPromises();
      expect(pip.document.activeElement?.classList.contains("todo-input")).toBe(true);
    }
    await wrapper.get(button).trigger("click");
    expect(wrapper.get(toggle).text()).toBe("收回悬浮窗");
    await wrapper.get(toggle).trigger("click");
    expect(close).toHaveBeenCalled();
    expect(wrapper.get(content).element).toBe(original);
    await wrapper.get(button).trigger("click");
    await wrapper.get(toggle).trigger("click");
    await flushPromises();
    pip.document.querySelector<HTMLButtonElement>(".space-pip-head button:last-child")!.click();
    await nextTick();
    expect(wrapper.find(toggle).exists()).toBe(true);
    pip.dispatchEvent(new Event("pagehide"));
    await nextTick();
    expect(wrapper.get(content).element).toBe(original);
    expect(wrapper.find(toggle).exists()).toBe(false);

    await wrapper.get(button).trigger("click");
    await wrapper.get(toggle).trigger("click");
    await flushPromises();
    close.mockClear();
    pip.document.querySelector<HTMLButtonElement>(".space-pip-head button:last-child")!.click();
    await nextTick();
    await wrapper.get(`[data-key="${focus}"]`).trigger("click");
    await flushPromises();
    expect(close).toHaveBeenCalledOnce();
    expect(wrapper.get(`.is-group-focused ${content}`).element).toBe(original);
    expect(wrapper.find(".space-pip-placeholder").exists()).toBe(false);
  } finally {
    wrapper.unmount();
    frame.remove();
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});

vi.mock("naive-ui", async () => {
  const { createNaiveUiStubModule } = await import("./helpers/naive-ui-mock");
  return createNaiveUiStubModule();
});
