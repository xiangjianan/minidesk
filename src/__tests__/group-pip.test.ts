import { flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import { expect, it, vi } from "vitest";
import { defaultState, STORAGE_KEY } from "../state/defaults";
import { mountApp } from "./helpers/mount-app";

it.each([
  [".quick-tag-menu-button", "focus-tag", ".quick-tag-content"],
  [".todo-section-menu-button", "focus-list", ".todo-list-shell"],
])("opens and returns the original group content through %s", async (button, focus, content) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const pip = frame.contentWindow!;
  const close = vi.spyOn(pip, "close").mockImplementation(() => { pip.dispatchEvent(new Event("pagehide")); });
  vi.stubGlobal("documentPictureInPicture", { window: pip, requestWindow: vi.fn().mockResolvedValue(pip) });
  const wrapper = mountApp();
  try {
    const original = wrapper.get(content).element;
    await wrapper.get(button).trigger("click");
    const keys = wrapper.findAll("[data-key]").map(item => item.attributes("data-key"));
    expect(keys.indexOf("toggle-pip")).toBe(keys.indexOf(focus) - 1);
    const toggle = '[data-key="toggle-pip"]';
    expect(wrapper.get(toggle).text()).toBe("弹出悬浮窗");
    await wrapper.get(toggle).trigger("click");
    await flushPromises();
    expect(pip.document.querySelector(content)).toBe(original);
    if (focus === "focus-list") {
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
    pip.dispatchEvent(new Event("pagehide"));
    await nextTick();
    expect(wrapper.get(content).element).toBe(original);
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
