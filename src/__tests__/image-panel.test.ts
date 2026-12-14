import { mount } from "@vue/test-utils";
import { readFileSync } from "fs";
import { resolve } from "path";
import { defineComponent, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import ImagePanel from "../components/ImagePanel.vue";
import ContextMenu from "../components/ContextMenu.vue";
import type { StoredImage } from "../types";
import { menuDropdownStub } from "./helpers/menu-dropdown-stub";

function mountImagePanel(images: StoredImage[] = [], props = {}) {
  return mount(ImagePanel, {
    props: {
      title: "截图",
      images,
      ...props,
    },
    global: {
      stubs: {
        Dropdown: menuDropdownStub,
        NDropdown: menuDropdownStub,
      },
    },
  });
}

function readSource(path: string): string {
  return readFileSync(resolve(__dirname, "..", path), "utf8");
}

function dispatchPointer(target: EventTarget, type: string, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });
  Object.defineProperty(event, "pointerId", { configurable: true, value: 1 });
  Object.defineProperty(event, "pointerType", { configurable: true, value: "mouse" });
  target.dispatchEvent(event);
  return event;
}

function mockRect(element: Element, rect: Partial<DOMRect>): void {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: rect.left ?? 0,
      y: rect.top ?? 0,
      left: rect.left ?? 0,
      top: rect.top ?? 0,
      right: rect.right ?? (rect.left ?? 0) + (rect.width ?? 0),
      bottom: rect.bottom ?? (rect.top ?? 0) + (rect.height ?? 0),
      width: rect.width ?? 0,
      height: rect.height ?? 0,
      toJSON: () => undefined,
    }),
  });
}

function createImageDataTransfer(): {
  files: File[];
  types: string[];
  items: { add: (file: File) => void };
  effectAllowed: string;
  setData: (mime: string, value: string) => void;
  getData: (mime: string) => string;
  setDragImage: (target: unknown, x: number, y: number) => void;
} {
  const data = new Map<string, string>();
  const files: File[] = [];
  const types: string[] = [];
  return {
    files,
    types,
    items: { add: (file) => files.push(file) },
    effectAllowed: "",
    setData: (mime, value) => {
      if (!types.includes(mime)) types.push(mime);
      data.set(mime, value);
    },
    getData: (mime) => data.get(mime) ?? "",
    setDragImage: () => {},
  };
}

describe("ImagePanel", () => {
  it("marks the image targeted by the menu and clears it on outside click", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
    ]);
    const cards = wrapper.findAll(".image-card");
    await cards[0].trigger("contextmenu");
    expect(cards[0].classes()).toContain("is-menu-selected");
    expect(cards[1].classes()).not.toContain("is-menu-selected");
    wrapper.findComponent(ContextMenu).vm.$emit("clickoutside", new MouseEvent("click"));
    await nextTick();
    expect(cards[0].classes()).not.toContain("is-menu-selected");
    expect(wrapper.findComponent(ContextMenu).exists()).toBe(false);
    wrapper.unmount();
  });

  it("offers deletion after a missing payload times out and recovers if it loads", async () => {
    vi.useFakeTimers();
    const wrapper = mountImagePanel([{ id: "missing", createdAt: 1 }]);
    try {
      expect(wrapper.text()).toContain("图片载入中");
      await vi.advanceTimersByTimeAsync(5000);
      expect(wrapper.text()).toContain("图片已丢失");
      await wrapper.get(".image-card").trigger("click");
      expect(wrapper.emitted("delete")?.[0]?.[0]).toBe("missing");
      await wrapper.setProps({ images: [{ id: "missing", createdAt: 1, src: "data:image/png;base64,abc" }] });
      expect(wrapper.find(".image-card img").exists()).toBe(true);
      expect(wrapper.text()).not.toContain("图片已丢失");
    } finally { wrapper.unmount(); vi.useRealTimers(); }
  });

  it("offers deletion when a thumbnail fails to decode", async () => {
    const wrapper = mountImagePanel([{ id: "broken", createdAt: 1, src: "broken" }]);
    await wrapper.get(".image-card img").trigger("error");
    expect(wrapper.text()).toContain("图片已丢失");
    await wrapper.get(".image-card").trigger("keydown.enter");
    expect(wrapper.emitted("delete")?.[0]?.[0]).toBe("broken");
    wrapper.unmount();
  });

  it("keeps the bottom edge anchored across consecutive last-image removals until scrolling back up", async () => {
    const images = ["a", "b", "c"].map(id => ({ id, createdAt: 1 }));
    const wrapper = mountImagePanel(images);
    try {
      const scroller = wrapper.get(".image-list-scrollbar .n-scrollbar-container").element;
      const list = wrapper.get(".image-groups").element as HTMLElement;
      Object.defineProperty(scroller, "clientHeight", { value: 320 });
      scroller.scrollTop = 36;
      for (const length of [2, 1]) {
        await wrapper.setProps({ images: images.slice(0, length) });
        expect(list.style.getPropertyValue("--image-scroll-floor")).toBe("356px");
      }
      scroller.scrollTop = 10;
      scroller.dispatchEvent(new Event("scroll"));
      expect(list.style.getPropertyValue("--image-scroll-floor")).toBe("330px");
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event("scroll"));
      expect(list.style.getPropertyValue("--image-scroll-floor")).toBe("");
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps the image movement transition when restoring image payloads", async () => {
    const transitionStub = defineComponent({
      props: ["name", "moveClass"],
      setup(_props, { slots }) {
        return () => h("div", slots.default?.());
      },
    });
    const wrapper = mount(ImagePanel, {
      props: { title: "截图", images: [{ id: "a", createdAt: 1 }] },
      global: { stubs: { "transition-group": transitionStub } },
    });
    await wrapper.setProps({ images: [{ id: "a", src: "data:image/png;base64,a", createdAt: 1 }] });
    const transitions = wrapper.findAllComponents(transitionStub);
    const transition = transitions.find((component) => component.props("name") === "image-reorder");
    expect(transition?.props("name")).toBe("image-reorder");
    expect(transition?.props("moveClass")).toBeUndefined();
    wrapper.unmount();
  });

  it("keeps the panel title read-only without a rename menu", async () => {
    const wrapper = mountImagePanel();
    await wrapper.get("#image-title").trigger("dblclick");
    expect(wrapper.findComponent({ name: "EditableTitle" }).exists()).toBe(false);
    await wrapper.get("#image-title").trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).not.toContain("重命名");
    expect(wrapper.emitted("titleUpdate")).toBeUndefined();
    wrapper.unmount();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("adds usage guidance to the blank image-list context menu", async () => {
    const wrapper = mountImagePanel();
    const list = wrapper.get(".image-list-scrollbar");

    await list.trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "新建分组",
      "粘贴图片",
      "选择本地图片",
      "全部收起",
      "Tips",
    ]);

    await wrapper.findAll(".dropdown-option")[1].trigger("click");

    expect(wrapper.emitted("paste")?.[0]).toEqual([{
      placement: "append",
      anchor: list.element,
    }]);

    await list.trigger("contextmenu");

    await wrapper.findAll(".dropdown-option")[4].trigger("click");

    expect(wrapper.emitted("guide")?.[0]).toEqual(["images", expect.any(HTMLElement), true]);
    wrapper.unmount();
  });

  it("does not offer renaming from the header bar", async () => {
    const wrapper = mountImagePanel();

    await wrapper.get(".panel-header").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).not.toContain("重命名");

    expect(wrapper.find(".title-edit-input").exists()).toBe(false);
    wrapper.unmount();
  });

  it("keeps an empty image area visually blank without rendering an empty box", async () => {
    const wrapper = mountImagePanel();

    expect(wrapper.find(".image-empty").exists()).toBe(false);

    await wrapper.get(".image-list").trigger("click");

    expect(wrapper.emitted("guide")?.[0]).toEqual(["images", expect.any(HTMLElement)]);
    expect(wrapper.emitted("paste")).toBeUndefined();
    wrapper.unmount();
  });

  it("keeps area paste out of image item menus", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
      { id: "c", src: "data:image/png;base64,c", createdAt: 3 },
    ]);

    const card = wrapper.findAll(".image-card")[1];
    await card.trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["预览", "复制", "编辑", "置顶", "置底", "删除"]);

    expect(wrapper.text()).not.toContain("取消置顶");
    expect(wrapper.text()).not.toContain("粘贴图片到上方");
    expect(wrapper.text()).not.toContain("粘贴图片到下方");
    expect(wrapper.text()).not.toContain("粘贴替换当前图片");

    expect(wrapper.emitted("paste")).toBeUndefined();

    wrapper.unmount();
  });

  it("lets the browser lazy-load and asynchronously decode image thumbnails", () => {
    const wrapper = mountImagePanel([
      { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
    ]);
    const thumbnail = wrapper.get(".image-card img");

    expect(thumbnail.attributes("loading")).toBe("lazy");
    expect(thumbnail.attributes("decoding")).toBe("async");
    wrapper.unmount();
  });

  it("emits reorder to move an image to the top from the context menu", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
      { id: "c", src: "data:image/png;base64,c", createdAt: 3 },
    ]);

    await wrapper.findAll(".image-card")[1].trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "置顶")?.trigger("click");

    expect(wrapper.emitted("reorder")?.[0]).toEqual(["b", "a"]);
    wrapper.unmount();
  });

  it("emits moveToBottom to move an image to the bottom from the context menu", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
      { id: "c", src: "data:image/png;base64,c", createdAt: 3 },
    ]);

    await wrapper.findAll(".image-card")[1].trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "置底")?.trigger("click");

    expect(wrapper.emitted("moveToBottom")?.[0]).toEqual(["b"]);
    wrapper.unmount();
  });

  it("emits edit from the image item context menu", async () => {
    const wrapper = mountImagePanel([
      { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
    ]);

    await wrapper.get(".image-card").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑")?.trigger("click");

    expect(wrapper.emitted("edit")?.[0]).toEqual(["img-1"]);
    wrapper.unmount();
  });

  it("keeps usage guidance in the image area menu", async () => {
    const wrapper = mountImagePanel([
      { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
    ]);

    await wrapper.get(".image-list-scrollbar").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "Tips")?.trigger("click");

    expect(wrapper.emitted("guide")?.[0]).toEqual(["images", expect.any(HTMLElement), true]);
    wrapper.unmount();
  });

  it("opens editing from a focused image card when Enter is pressed", async () => {
    const wrapper = mountImagePanel([
      { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
    ]);

    await wrapper.get(".image-card").trigger("keydown", { key: "Enter" });

    expect(wrapper.emitted("edit")?.[0]).toEqual(["img-1"]);
    expect(wrapper.emitted("copy")).toBeUndefined();
    wrapper.unmount();
  });

  it("shows cancel preview for the active preview image context menu", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
        { id: "img-2", src: "data:image/png;base64,two", createdAt: 2 },
      ],
      { activePreviewId: "img-2" },
    );

    await wrapper.findAll(".image-card")[1].trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["取消预览", "复制", "编辑", "置顶", "置底", "删除"]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "取消预览")?.trigger("click");

    expect(wrapper.emitted("closePreview")?.[0]).toEqual([]);
    expect(wrapper.emitted("preview")).toBeUndefined();
    wrapper.unmount();
  });

  it("shows cancel preview for inactive image context menus while preview is open", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
        { id: "img-2", src: "data:image/png;base64,two", createdAt: 2 },
      ],
      { activePreviewId: "img-2" },
    );

    await wrapper.findAll(".image-card")[0].trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["取消预览", "复制", "编辑", "置顶", "置底", "删除"]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "取消预览")?.trigger("click");

    expect(wrapper.emitted("closePreview")?.[0]).toEqual([]);
    expect(wrapper.emitted("preview")).toBeUndefined();
    wrapper.unmount();
  });

  it("emits preview from the shared image list and highlights the active preview image", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
        { id: "img-2", src: "data:image/png;base64,two", createdAt: 2 },
      ],
      { activePreviewId: "img-2" },
    );

    expect(wrapper.findAll(".image-card")[0].classes()).not.toContain("is-active");
    expect(wrapper.findAll(".image-card")[1].classes()).toContain("is-active");
    await wrapper.findAll(".image-card")[1].trigger("click");

    expect(wrapper.emitted("preview")?.[0]).toEqual(["img-2"]);
    wrapper.unmount();
  });

  it("smoothly scrolls the active preview image into the middle of the shared image list", async () => {
    const scrollIntoView = vi.fn();
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(scrollIntoView);
    const wrapper = mountImagePanel([
      { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
      { id: "img-2", src: "data:image/png;base64,two", createdAt: 2 },
      { id: "img-3", src: "data:image/png;base64,three", createdAt: 3 },
    ]);

    expect(scrollIntoView).not.toHaveBeenCalled();

    await wrapper.setProps({ activePreviewId: "img-2" });
    await nextTick();

    expect(wrapper.findAll(".image-card")[1].classes()).toContain("is-active");
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth", inline: "nearest" });
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    await wrapper.setProps({ activePreviewId: "img-3" });
    await nextTick();

    expect(wrapper.findAll(".image-card")[2].classes()).toContain("is-active");
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "center", behavior: "smooth", inline: "nearest" });
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it.each([
    ["b", "c"],
    ["c", "b"],
  ])("keeps the list still when deleting preview %s automatically selects %s", async (deleted, replacement) => {
    const scroll = vi.fn();
    const images = ["a", "b", "c"].map(id => ({ id, createdAt: 1 }));
    const wrapper = mountImagePanel(images, { activePreviewId: deleted });
    try {
      for (const card of wrapper.findAll(".image-card")) card.element.scrollIntoView = scroll;
      const scroller = wrapper.get(".image-list-scrollbar .n-scrollbar-container").element;
      scroller.scrollTop = 48;
      scroller.scrollTo = vi.fn();
      await wrapper.setProps({
        images: images.filter(image => image.id !== deleted),
        activePreviewId: replacement,
      });
      await nextTick();
      expect(wrapper.classes()).toContain("is-previewing");
      expect(wrapper.get(".image-card.is-active").attributes("data-image-id")).toBe(replacement);
      expect(scroller.scrollTo).toHaveBeenCalledWith({ top: 48, behavior: "instant" });
      expect(scroll).not.toHaveBeenCalled();

      await wrapper.setProps({ activePreviewId: "a" });
      await nextTick();
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll).toHaveBeenCalledWith({ block: "center", behavior: "smooth", inline: "nearest" });
      await wrapper.setProps({ activePreviewId: undefined });
      expect(wrapper.classes()).not.toContain("is-previewing");
    } finally {
      wrapper.unmount();
    }
  });

  it("reveals and briefly highlights each successful paste without changing preview state", async () => {
    vi.useFakeTimers();
    const scrollIntoView = vi.fn();
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(scrollIntoView);
    const wrapper = mountImagePanel(
      [
        { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
        { id: "img-2", src: "data:image/png;base64,two", createdAt: 2 },
      ],
      { activePreviewId: "img-1" },
    );
    const offsetWidth = vi.fn(() => 100);
    Object.defineProperty(wrapper.findAll(".image-card")[1].element, "offsetWidth", {
      configurable: true,
      get: offsetWidth,
    });

    try {
      await wrapper.setProps({ pasteFeedback: { id: "img-2", token: 1 } });
      await nextTick();
      await nextTick();

      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth", inline: "nearest" });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(wrapper.findAll(".image-card")[1].classes()).toContain("is-paste-highlighted");
      expect(wrapper.findAll(".image-card")[0].classes()).toContain("is-active");
      expect(wrapper.emitted("preview")).toBeUndefined();
      expect(offsetWidth).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(400);

      await wrapper.setProps({ pasteFeedback: { id: "img-2", token: 2 } });
      await nextTick();
      await nextTick();

      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      expect(offsetWidth).toHaveBeenCalledTimes(1);
      expect(wrapper.findAll(".image-card")[1].classes()).toContain("is-paste-highlighted");
      expect(wrapper.findAll(".image-card")[0].classes()).toContain("is-active");
      expect(wrapper.emitted("preview")).toBeUndefined();

      await vi.advanceTimersByTimeAsync(400);
      expect(wrapper.findAll(".image-card")[1].classes()).toContain("is-paste-highlighted");

      await vi.advanceTimersByTimeAsync(300);
      expect(wrapper.findAll(".image-card")[1].classes()).not.toContain("is-paste-highlighted");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("does not recenter the active preview image when drag sorting changes image order", async () => {
    const scrollIntoView = vi.fn();
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(scrollIntoView);
    const wrapper = mountImagePanel(
      [
        { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
        { id: "img-2", src: "data:image/png;base64,two", createdAt: 2 },
        { id: "img-3", src: "data:image/png;base64,three", createdAt: 3 },
      ],
      { activePreviewId: "img-2" },
    );

    await nextTick();
    expect(scrollIntoView).not.toHaveBeenCalled();

    await wrapper.setProps({
      images: [
        { id: "img-2", src: "data:image/png;base64,two", createdAt: 2 },
        { id: "img-1", src: "data:image/png;base64,one", createdAt: 1 },
        { id: "img-3", src: "data:image/png;base64,three", createdAt: 3 },
      ],
    });
    await nextTick();

    expect(wrapper.findAll(".image-card")[0].classes()).toContain("is-active");
    expect(scrollIntoView).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("emits copy when an image card is double-clicked", async () => {
    const wrapper = mountImagePanel([{ id: "img-1", src: "data:image/png;base64,one", createdAt: 1 }]);

    await wrapper.get(".image-card").trigger("dblclick");

    expect(wrapper.emitted("copy")?.[0]).toEqual(["img-1"]);
    wrapper.unmount();
  });

  it("emits copy from the real image item dropdown menu", async () => {
    const wrapper = mount(ImagePanel, {
      attachTo: document.body,
      props: {
        title: "截图",
        images: [{ id: "img-1", src: "data:image/png;base64,iVBORw0KGgo=", createdAt: 1 }],
      },
    });

    await wrapper.get(".image-card").trigger("contextmenu");
    await nextTick();
    await nextTick();

    const copyOption = Array.from(document.body.querySelectorAll<HTMLElement>(".n-dropdown-option")).find((option) =>
      option.textContent?.includes("复制"),
    );
    expect(copyOption).toBeTruthy();

    copyOption?.querySelector<HTMLElement>(".n-dropdown-option-body")?.click();
    await nextTick();

    expect(wrapper.emitted("copy")?.[0]).toEqual(["img-1"]);
    wrapper.unmount();
  });

  it("emits browser-external dropped files from the image list", async () => {
    const wrapper = mountImagePanel();
    const image = new File(["img"], "screen.png", { type: "image/png" });
    const text = new File(["note"], "note.txt", { type: "text/plain" });

    await wrapper.get(".image-list").trigger("drop", {
      dataTransfer: {
        files: [image, text],
      },
    });

    expect(wrapper.emitted("dropFiles")?.[0]).toEqual([[image, text], expect.any(HTMLElement), undefined, "image-general"]);
    wrapper.unmount();
  });

  it("emits browser-external dropped files with the target card id when dropped on a card", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,aW1n", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,YmFy", createdAt: 2 },
      { id: "c", src: "data:image/png;base64,Y2F0", createdAt: 3 },
    ]);
    const image = new File(["img"], "screen.png", { type: "image/png" });
    const cards = wrapper.findAll(".image-card");
    const dataTransfer = { types: ["Files"], files: [image] };

    await cards[1].trigger("dragover", { dataTransfer });
    await cards[1].trigger("drop", { dataTransfer });

    expect(wrapper.emitted("dropFiles")).toHaveLength(1);
    expect(wrapper.emitted("dropFiles")?.[0]).toEqual([[image], expect.any(HTMLElement), "b"]);
    wrapper.unmount();
  });

  it("highlights the target card while an external file drag hovers over it", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,aW1n", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,YmFy", createdAt: 2 },
    ]);
    const cards = wrapper.findAll(".image-card");
    const dataTransfer = { types: ["Files"], files: [] };

    await cards[1].trigger("dragover", { dataTransfer });

    expect(cards[1].classes()).toContain("is-drop-target");
    expect(cards[0].classes()).not.toContain("is-drop-target");

    await cards[1].trigger("dragleave", { dataTransfer });

    expect(cards[1].classes()).not.toContain("is-drop-target");
    wrapper.unmount();
  });

  it("replaces the header paste button with a three-dots menu button and puts paste on each group header", async () => {
    const wrapper = mountImagePanel();
    expect(wrapper.find(".image-add-button").exists()).toBe(false);
    expect(wrapper.find(".image-paste-button").exists()).toBe(false);

    const actions = wrapper.get(".image-panel .header-actions");
    const menuButton = wrapper.get(".image-menu-button");
    expect(actions.element.children).toHaveLength(1);
    expect(actions.element.children[0]).toBe(menuButton.element);
    expect(menuButton.attributes("aria-label")).toBe("贴图菜单");
    expect(menuButton.attributes("title")).toBe("贴图菜单");
    expect(menuButton.attributes("aria-haspopup")).toBe("menu");
    expect(menuButton.attributes("aria-expanded")).toBe("false");
    expect(menuButton.classes()).toContain("icon-button");
    expect(menuButton.find(".n-icon").exists()).toBe(true);

    await menuButton.trigger("click");
    expect(menuButton.attributes("aria-expanded")).toBe("true");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "新建分组",
      "粘贴图片",
      "选择本地图片",
      "全部收起",
      "Tips",
    ]);
    wrapper.unmount();
  });

  it("renders a paste quick button on each group heading that appends to that group", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "a", groupId: "g1", src: "data:image/png;base64,a", createdAt: 1 },
        { id: "b", groupId: "g2", src: "data:image/png;base64,b", createdAt: 2 },
      ],
      {
        groups: [
          { id: "g1", title: "参考图" },
          { id: "g2", title: "截图" },
        ],
      },
    );

    const pasteButtons = wrapper.findAll(".image-group-paste-button");
    expect(pasteButtons).toHaveLength(2);
    expect(pasteButtons[1].attributes("aria-label")).toBe("粘贴图片");
    expect(pasteButtons[1].attributes("title")).toBe("粘贴图片");
    expect(pasteButtons[1].classes()).toContain("icon-button");
    expect(pasteButtons[1].classes()).toContain("desk-paste-button");

    await pasteButtons[1].trigger("click");

    expect(wrapper.emitted("paste")?.[0]).toEqual([{
      placement: "append",
      groupId: "g2",
      anchor: pasteButtons[1].element,
    }]);
    wrapper.unmount();
  });

  it("chooses multiple local images in order for the requested group and leaves cancellation untouched", async () => {
    const inputs: HTMLInputElement[] = [];
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) { inputs.push(this); });
    const wrapper = mountImagePanel([{ id: "a", groupId: "g2", src: "data:image/png;base64,a", createdAt: 1 }], {
      groups: [{ id: "g1", title: "参考图" }, { id: "g2", title: "截图", collapsed: true }],
    });
    try {
      const add = wrapper.findAll(".image-group-add-button");
      expect(add).toHaveLength(2);
      expect(add[1].attributes("aria-label")).toBe("选择本地图片");
      expect(add[1].attributes("title")).toBe("选择本地图片");
      const heading = wrapper.findAll(".image-group-heading")[1];
      expect(heading.findAll("button.icon-button").map(button => button.classes()[0])).toEqual([
        "image-group-add-button", "image-group-paste-button", "image-group-menu-button",
      ]);
      await add[1].trigger("click");
      await add[1].trigger("dblclick");
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toMatchObject({ type: "file", accept: "image/*", multiple: true });
      inputs[0].dispatchEvent(new Event("cancel"));
      expect(wrapper.emitted("dropFiles")).toBeUndefined();
      expect(wrapper.emitted("toggleGroupCollapsed")).toBeUndefined();
      expect(wrapper.emitted("paste")).toBeUndefined();
      expect(wrapper.emitted("guide")).toBeUndefined();
      await add[1].trigger("click");
      const files = [new File(["z"], "z.png"), new File(["a"], "a.jpg")];
      Object.defineProperty(inputs[1], "files", { value: files });
      inputs[1].dispatchEvent(new Event("change"));
      expect(wrapper.emitted("dropFiles")).toEqual([[files, add[1].element, undefined, "g2"]]);
      await wrapper.setProps({ language: "en" });
      expect(add[0].attributes("aria-label")).toBe("Choose local image");
    } finally { wrapper.unmount(); }
  });

  it("tracks only the open group menu and keeps local file selection before paste", async () => {
    const wrapper = mountImagePanel([{ id: "a", groupId: "g1", src: "data:image/png;base64,a", createdAt: 1 }], {
      groups: [{ id: "g1", title: "参考图" }, { id: "g2", title: "截图" }],
    });
    try {
      const [a, b] = wrapper.findAll(".image-group-menu-button");
      expect(a.attributes("aria-haspopup")).toBe("menu");
      expect(a.attributes("aria-expanded")).toBe("false");
      await b.trigger("click");
      expect(b.attributes("aria-expanded")).toBe("true");
      expect(a.attributes("aria-expanded")).toBe("false");
      expect(wrapper.get(".image-menu-button").attributes("aria-expanded")).toBe("false");
      expect(wrapper.findAll(".dropdown-option").slice(0, 2).map(option => option.text())).toEqual(["选择本地图片", "粘贴图片"]);
      await b.trigger("click");
      expect(b.attributes("aria-expanded")).toBe("false");
      await wrapper.get(".image-group-heading").trigger("contextmenu");
      expect(a.attributes("aria-expanded")).toBe("true");
      await wrapper.get(".image-card").trigger("contextmenu");
      expect(a.attributes("aria-expanded")).toBe("false");
    } finally { wrapper.unmount(); }
  });

  it("keeps the panel upload menu without adding inline image card actions", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
    ]);
    const actions = wrapper.get(".image-panel .header-actions");
    const children = actions.element.children;

    expect(wrapper.find(".image-upload-button").exists()).toBe(false);
    expect(children).toHaveLength(1);
    expect(children[0]).toBe(wrapper.get(".image-menu-button").element);
    expect(wrapper.find(".count").exists()).toBe(false);

    await wrapper.get(".image-list-scrollbar").trigger("contextmenu");
    const uploadOption = wrapper.findAll(".dropdown-option").find((option) => option.text() === "选择本地图片");
    expect(uploadOption?.exists()).toBe(true);

    expect(wrapper.find('[data-testid="image-card-copy-a"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="image-card-delete-b"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("puts image file data on native thumbnail drags for browser-external drops", async () => {
    const wrapper = mountImagePanel([{ id: "img-1", src: "data:image/png;base64,aW1n", createdAt: 1 }]);
    const setData = vi.fn();
    const add = vi.fn();
    const setDragImage = vi.fn();
    const dataTransfer = {
      effectAllowed: "",
      items: { add },
      setData,
      setDragImage,
    };

    const thumbnail = wrapper.get(".image-card img");
    mockRect(thumbnail.element, { left: 20, top: 100, width: 180, height: 74 });
    dispatchPointer(thumbnail.element, "pointerdown", { clientX: 47, clientY: 138 });
    await thumbnail.trigger("dragstart", { dataTransfer, clientX: 54, clientY: 145 });

    expect(dataTransfer.effectAllowed).toBe("copyMove");
    expect(setData).toHaveBeenCalledWith("DownloadURL", "image/png:mini-desk-image-1.png:data:image/png;base64,aW1n");
    expect(setData).toHaveBeenCalledWith("text/uri-list", "data:image/png;base64,aW1n");
    expect(setData).toHaveBeenCalledWith("text/plain", "data:image/png;base64,aW1n");
    expect(add).toHaveBeenCalledWith(expect.any(File));
    expect(add.mock.calls[0][0].name).toBe("mini-desk-image-1.png");
    expect(add.mock.calls[0][0].type).toBe("image/png");
    expect(setDragImage).toHaveBeenCalledWith(thumbnail.element, 27, 38);
    wrapper.unmount();
  });

  it("leaves thumbnail pointer gestures to the browser for native drag-out", () => {
    const wrapper = mountImagePanel([{ id: "img-1", src: "data:image/png;base64,aW1n", createdAt: 1 }]);
    const thumbnail = wrapper.get(".image-card img").element;
    const pointerDown = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 120 });
    thumbnail.dispatchEvent(pointerDown);
    expect(pointerDown.defaultPrevented).toBe(false);
    window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: 90, clientY: 160 }));
    expect(wrapper.find(".image-drag-preview").exists()).toBe(false);
    wrapper.unmount();
  });

  it("sorts images when a native thumbnail drag drops on another card", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,aW1n", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,YmFy", createdAt: 2 },
    ]);
    const cards = wrapper.findAll(".image-card");
    mockRect(cards[0].element, { left: 20, top: 100, width: 220, height: 74 });
    mockRect(cards[1].element, { left: 20, top: 190, width: 220, height: 74 });
    const dataTransfer = createImageDataTransfer();

    await wrapper.findAll(".image-card img")[0].trigger("dragstart", { dataTransfer });
    await wrapper.findAll(".image-card")[1].trigger("drop", { dataTransfer });

    expect(wrapper.emitted("reorder")?.[0]).toEqual(["a", "b"]);
    expect(wrapper.emitted("dropFiles")).toBeUndefined();
    wrapper.unmount();
  });

  it("opens a gap during a native thumbnail drag and commits the gap position on drop", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,aW1n", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,YmFy", createdAt: 2 },
    ]);
    const [source, target] = wrapper.findAll<HTMLButtonElement>(".image-card");
    mockRect(source.element, { left: 20, top: 100, width: 220, height: 74 });
    mockRect(target.element, { left: 20, top: 190, width: 220, height: 74 });
    const dataTransfer = createImageDataTransfer();
    const previousHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target.element });

    try {
      await source.get("img").trigger("dragstart", { dataTransfer });
      await target.trigger("dragover", { dataTransfer, clientX: 40, clientY: 250 });
      expect(target.element.nextElementSibling?.classList.contains("sort-gap")).toBe(true);
      expect(source.element.style.display).toBe("none");
      expect(wrapper.emitted("reorder")).toBeUndefined();

      await wrapper.get(".image-list").trigger("drop", { dataTransfer });
      expect(wrapper.emitted("reorder")).toEqual([["a", "b"]]);
      expect(wrapper.find(".sort-gap").exists()).toBe(false);
      expect(source.element.style.display).toBe("");

      await source.get("img").trigger("dragstart", { dataTransfer });
      await target.trigger("dragover", { dataTransfer, clientX: 40, clientY: 250 });
      expect(wrapper.find(".sort-gap").exists()).toBe(true);
      await source.get("img").trigger("dragend", { dataTransfer });
      expect(wrapper.find(".sort-gap").exists()).toBe(false);
      expect(source.element.style.display).toBe("");
      expect(wrapper.emitted("reorder")).toHaveLength(1);
    } finally {
      if (previousHitTest) Object.defineProperty(document, "elementFromPoint", previousHitTest);
      else Reflect.deleteProperty(document, "elementFromPoint");
      wrapper.unmount();
    }
  });

  it("does not duplicate an image when an in-panel thumbnail drag drops on the empty list area", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,aW1n", createdAt: 1 },
    ]);
    const dataTransfer = createImageDataTransfer();

    await wrapper.get(".image-card img").trigger("dragstart", { dataTransfer });
    await wrapper.get(".image-list").trigger("drop", { dataTransfer });

    expect(wrapper.emitted("dropFiles")).toBeUndefined();
    expect(wrapper.emitted("reorder")).toBeUndefined();
    wrapper.unmount();
  });

  it("keeps custom pointer drag for image sorting while thumbnails support native browser drag", async () => {
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
    ]);
    const source = readSource("components/ImagePanel.vue");
    const styles = readSource("styles.css");

    expect(source).toContain(`<TransitionGroup :name="groupFocusMorph.isMorphing.value ? undefined : 'image-reorder'" tag="div" class="image-list"`);
    expect(source).toContain('@pointerdown="handleImagePointerDown($event, image, group.id)"');
    expect(source).toContain('draggable="true"');
    expect(source).toContain('@dragstart.stop="handleImageNativeDragStart($event, image, index, group.id)"');
    expect(styles).toMatch(/\.image-reorder-move,[\s\S]*?\.image-reorder-enter-active,[\s\S]*?\.image-reorder-leave-active\s*\{[^}]*transform var\(--motion-medium\) var\(--motion-ease\)/s);
    expect(styles).toMatch(/\.image-card\.is-dragging\s*\{[^}]*opacity: 0\.45/s);

    const cards = wrapper.findAll(".image-card");
    mockRect(cards[0].element, { left: 20, top: 100, width: 220, height: 74 });
    mockRect(cards[1].element, { left: 20, top: 190, width: 220, height: 74 });

    const previousHitTest = document.elementFromPoint;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (_x: number, y: number) => y >= 190 ? cards[1].element : cards[0].element });
    dispatchPointer(cards[0].element, "pointerdown", { clientX: 40, clientY: 120 });
    dispatchPointer(window, "pointermove", { clientX: 42, clientY: 132 });
    await nextTick();

    expect(wrapper.findAll(".image-card")[0].classes()).toContain("is-dragging");
    expect(wrapper.find(".image-drag-preview").exists()).toBe(true);

    dispatchPointer(window, "pointerup", { clientX: 40, clientY: 250 });
    await nextTick();

    expect(wrapper.findAll(".image-card")[0].classes()).not.toContain("is-dragging");
    expect(wrapper.find(".image-drag-preview").exists()).toBe(false);
    expect(wrapper.emitted("reorder")?.[0]).toEqual(["a", "b"]);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: previousHitTest });

    await cards[0].trigger("click");

    expect(wrapper.emitted("preview")).toBeUndefined();
    wrapper.unmount();
  });

  it("smoothly auto-scrolls the image list while dragging near the top or bottom edge", async () => {
    vi.useFakeTimers();
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
      { id: "c", src: "data:image/png;base64,c", createdAt: 3 },
    ]);
    const scrollbar = wrapper.get(".image-list-scrollbar").element as HTMLElement;
    const scrollContainer = scrollbar.querySelector<HTMLElement>(".n-scrollbar-container");
    expect(scrollContainer).toBeTruthy();
    Object.defineProperty(scrollContainer, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(scrollContainer, "clientHeight", { configurable: true, value: 200 });
    mockRect(scrollContainer!, { left: 0, top: 100, width: 240, height: 200 });
    const cards = wrapper.findAll(".image-card");
    mockRect(cards[1].element, { left: 20, top: 170, width: 220, height: 74 });

    try {
      scrollContainer!.scrollTop = 120;
      dispatchPointer(cards[1].element, "pointerdown", { clientX: 40, clientY: 190 });
      dispatchPointer(window, "pointermove", { clientX: 42, clientY: 108 });
      expect(scrollContainer!.scrollTop).toBe(120);
      await vi.advanceTimersByTimeAsync(16);
      expect(scrollContainer!.scrollTop).toBe(112);

      scrollContainer!.scrollTop = 120;
      dispatchPointer(window, "pointermove", { clientX: 42, clientY: 292 });
      await vi.advanceTimersByTimeAsync(16);
      expect(scrollContainer!.scrollTop).toBe(128);

      dispatchPointer(window, "pointerup", { clientX: 42, clientY: 292 });
      scrollContainer!.scrollTop = 120;
      await vi.advanceTimersByTimeAsync(32);
      expect(scrollContainer!.scrollTop).toBe(120);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("scrolls the image list from window wheel events while dragging and pauses edge auto-scroll to avoid jitter", async () => {
    vi.useFakeTimers();
    const wrapper = mountImagePanel([
      { id: "a", src: "data:image/png;base64,a", createdAt: 1 },
      { id: "b", src: "data:image/png;base64,b", createdAt: 2 },
    ]);
    const scrollbar = wrapper.get(".image-list-scrollbar").element as HTMLElement;
    const scrollContainer = scrollbar.querySelector<HTMLElement>(".n-scrollbar-container");
    expect(scrollContainer).toBeTruthy();
    Object.defineProperty(scrollContainer, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(scrollContainer, "clientHeight", { configurable: true, value: 200 });
    mockRect(scrollContainer!, { left: 0, top: 100, width: 240, height: 200 });
    const cards = wrapper.findAll(".image-card");
    mockRect(cards[0].element, { left: 20, top: 120, width: 220, height: 74 });
    const idleWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 80 });

    try {
      scrollContainer!.scrollTop = 120;
      window.dispatchEvent(idleWheel);
      expect(idleWheel.defaultPrevented).toBe(false);
      expect(scrollContainer!.scrollTop).toBe(120);

      dispatchPointer(cards[0].element, "pointerdown", { clientX: 40, clientY: 140 });
      dispatchPointer(window, "pointermove", { clientX: 42, clientY: 108 });
      await vi.advanceTimersByTimeAsync(16);
      expect(scrollContainer!.scrollTop).toBe(112);

      scrollContainer!.scrollTop = 120;
      const draggingWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 80 });
      window.dispatchEvent(draggingWheel);

      expect(draggingWheel.defaultPrevented).toBe(true);
      expect(scrollContainer!.scrollTop).toBe(200);

      const upwardWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -40 });
      window.dispatchEvent(upwardWheel);

      expect(upwardWheel.defaultPrevented).toBe(true);
      expect(scrollContainer!.scrollTop).toBe(160);

      scrollContainer!.scrollTop = 120;
      dispatchPointer(window, "pointermove", { clientX: 42, clientY: 108 });
      await vi.advanceTimersByTimeAsync(16);
      expect(scrollContainer!.scrollTop).toBe(120);

      await vi.advanceTimersByTimeAsync(160);
      dispatchPointer(window, "pointermove", { clientX: 42, clientY: 108 });
      await vi.advanceTimersByTimeAsync(16);
      expect(scrollContainer!.scrollTop).toBe(112);

      dispatchPointer(window, "pointerup", { clientX: 42, clientY: 108 });
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("does not move image cards on hover or keyboard focus", () => {
    const styles = readSource("styles.css");
    const hoverRules = Array.from(styles.matchAll(/\.image-card:hover,\s*\.image-card:focus-visible\s*\{([^}]*)\}/g)).map((match) => match[1]);

    expect(hoverRules.length).toBeGreaterThan(0);
    expect(hoverRules.join("\n")).not.toMatch(/transform\s*:\s*translate/);
  });

  it("canEdit=false 抑制编辑入口：菜单隐藏「编辑」「Tips」，Enter 改发 preview", async () => {
    const wrapper = mountImagePanel(
      [{ id: "img-1", src: "data:image/png;base64,one", createdAt: 1 }],
      { canEdit: false },
    );

    await wrapper.get(".image-card").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["预览", "复制", "置顶", "置底", "删除"]);

    await wrapper.get(".image-card").trigger("keydown", { key: "Enter" });

    expect(wrapper.emitted("edit")).toBeUndefined();
    expect(wrapper.emitted("preview")?.[0]).toEqual(["img-1"]);
    wrapper.unmount();
  });

  it("canEdit=false 时空白区菜单也隐藏 Tips 引导项", async () => {
    const wrapper = mountImagePanel([], { canEdit: false });

    await wrapper.get(".image-list-scrollbar").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "新建分组",
      "粘贴图片",
      "选择本地图片",
      "全部收起",
    ]);
    wrapper.unmount();
  });

  it("hides the panel header in the compact hideHeader form while image cards still render", () => {
    const wrapper = mountImagePanel(
      [{ id: "img-1", src: "data:image/png;base64,one", createdAt: 1 }],
      { hideHeader: true },
    );

    expect(wrapper.find(".panel-header").exists()).toBe(false);
    expect(wrapper.findAll(".image-card")).toHaveLength(1);
    expect(wrapper.get(".image-panel").attributes("aria-labelledby")).toBeUndefined();
    wrapper.unmount();
  });

  it("renders the panel header by default", () => {
    const wrapper = mountImagePanel();

    expect(wrapper.find(".panel-header").exists()).toBe(true);
    expect(wrapper.get(".image-panel").attributes("aria-labelledby")).toBe("image-title");
    wrapper.unmount();
  });
});

describe("image workspace menu", () => {
  it("offers target spaces on images and emits the selected destination", async () => {
    const wrapper = mountImagePanel([{ id: "a", createdAt: 1 }], {
      moveTargets: [{ id: "target", title: "工作空间", lists: [] }],
    });
    await wrapper.get(".image-card").trigger("contextmenu");
    expect(wrapper.get('[data-key="move-workspace"]').text()).toBe("移动到空间");
    await wrapper.get('[data-key="move-ws:target"]').trigger("click");
    expect(wrapper.emitted("moveToWorkspace")).toEqual([["a", "target"]]);
    await wrapper.get(".image-list-scrollbar").trigger("contextmenu");
    expect(wrapper.find('[data-key="move-workspace"]').exists()).toBe(false);
    wrapper.unmount();
  });
  it("uses the English label and hides the menu without other spaces", async () => {
    const wrapper = mountImagePanel([{ id: "a", createdAt: 1 }], { language: "en" });
    await wrapper.get(".image-card").trigger("contextmenu");
    expect(wrapper.find('[data-key="move-workspace"]').exists()).toBe(false);
    await wrapper.setProps({ moveTargets: [{ id: "target", title: "Work", lists: [] }] });
    expect(wrapper.get('[data-key="move-workspace"]').text()).toBe("Move to workspace");
    wrapper.unmount();
  });
});

 it.each(['ctrlKey', 'metaKey'])('sorts a focused image with %s across repeated moves', async (modifier) => {
   const images = ['a', 'b', 'c'].map(id => ({ id, createdAt: 1 }));
   const wrapper = mountImagePanel(images);
   const card = wrapper.findAll('.image-card')[1];
   await card.trigger('keydown', { key: 'ArrowUp', [modifier]: true });
   expect(wrapper.emitted('reorder')).toEqual([['b', 'a']]);
   await wrapper.setProps({ images: [images[1], images[0], images[2]] });
   await card.trigger('keydown', { key: 'ArrowUp', [modifier]: true });
   expect(wrapper.emitted('reorder')).toHaveLength(1);
   await card.trigger('keydown', { key: 'ArrowDown', [modifier]: true });
   expect(wrapper.emitted('reorder')!.at(-1)).toEqual(['b', 'a']);
   await card.trigger('keydown', { key: 'ArrowDown' });
   expect(wrapper.emitted('reorder')).toHaveLength(2);
   wrapper.unmount();
 });

describe("image groups interactions", () => {
  it("renders multiple groups with titles, counts, color dots, collapse toggles, and group menus", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "a", groupId: "g1", src: "data:image/png;base64,a", createdAt: 1 },
        { id: "b", groupId: "g1", src: "data:image/png;base64,b", createdAt: 2 },
        { id: "c", groupId: "g2", src: "data:image/png;base64,c", createdAt: 3 },
      ],
      {
        groups: [
          { id: "g1", title: "参考图", backgroundColor: "#3b82f6", collapsed: false },
          { id: "g2", title: "截图", collapsed: true },
        ],
        moveTargets: [
          { id: "ws-2", title: "工作", lists: [], imageGroups: [{ id: "tg-1", title: "归档" }] },
        ],
      },
    );

    const groups = wrapper.findAll(".image-group");
    expect(groups).toHaveLength(2);
    expect(groups[0].get(".image-group-title").text()).toBe("参考图");
    expect(groups[0].get(".image-group-count").text()).toBe("2");
    expect(groups[0].find(".image-group-color-dot").exists()).toBe(true);
    expect(groups[1].get(".image-group-title").text()).toBe("截图");
    expect(groups[1].get(".image-group-count").text()).toBe("1");
    expect(groups[1].find(".image-group-color-dot").exists()).toBe(false);
    expect(groups[1].classes()).toContain("is-collapsed");

    await groups[0].get(".image-group-collapse-button").trigger("click");
    expect(wrapper.emitted("toggleGroupCollapsed")).toEqual([["g1"]]);

    await groups[0].get(".image-group-menu-button").trigger("click");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toContain("重命名");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toContain("删除分组");
    await wrapper.get('[data-key="color:#22c55e"]').trigger("click");
    expect(wrapper.emitted("saveGroup")?.[0]).toEqual([{ id: "g1", title: "参考图", backgroundColor: "#22c55e" }]);

    await groups[1].get(".image-group-menu-button").trigger("click");
    await wrapper.get('[data-key="delete-group"]').trigger("click");
    expect(wrapper.emitted("deleteGroup")?.[0]?.[0]).toBe("g2");

    await groups[0].get(".image-group-menu-button").trigger("click");
    await wrapper.get('[data-key="move-group-ws:ws-2"]').trigger("click");
    expect(wrapper.emitted("moveGroupToWorkspace")).toEqual([["g1", "ws-2"]]);

    // Image card context menu offers nested target workspace image groups.
    await groups[0].findAll(".image-card")[0].trigger("contextmenu");
    await wrapper.get('[data-key="move-img:ws-2:tg-1"]').trigger("click");
    expect(wrapper.emitted("moveToWorkspace")).toEqual([["a", "ws-2", "tg-1"]]);

    // Header menu collapse all toggles all groups.
    await wrapper.get(".image-menu-button").trigger("click");
    await wrapper.get('[data-key="toggle-all-collapsed"]').trigger("click");
    expect(wrapper.emitted("toggleAllGroupsCollapsed")).toEqual([[true]]);

    wrapper.unmount();
  });

  it("moves an image across groups when dropped onto another group", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "a", groupId: "g1", src: "data:image/png;base64,aW1n", createdAt: 1 },
        { id: "b", groupId: "g2", src: "data:image/png;base64,YmFy", createdAt: 2 },
      ],
      {
        groups: [
          { id: "g1", title: "A" },
          { id: "g2", title: "B" },
        ],
      },
    );

    const groups = wrapper.findAll(".image-group");
    const thumbA = groups[0].get(".image-card img");
    const store: Record<string, string> = {};
    const dataTransfer = {
      effectAllowed: "",
      dropEffect: "",
      types: [] as string[],
      items: { add: vi.fn() },
      setData(type: string, value: string) {
        store[type] = value;
        if (!this.types.includes(type)) this.types.push(type);
      },
      getData(type: string) {
        return store[type] ?? "";
      },
      setDragImage: vi.fn(),
    };

    await thumbA.trigger("dragstart", { dataTransfer });
    await groups[1].trigger("dragover", { dataTransfer });
    expect(groups[1].classes()).toContain("drag-hover");

    await groups[1].trigger("drop", { dataTransfer });
    expect(wrapper.emitted("moveToGroup")).toEqual([["a", "g2", undefined]]);
    wrapper.unmount();
  });

  it("reorders image groups by dragging a group heading onto another group", async () => {
    const wrapper = mountImagePanel(
      [],
      {
        groups: [
          { id: "g1", title: "A" },
          { id: "g2", title: "B" },
        ],
      },
    );

    const groups = wrapper.findAll(".image-group");
    mockRect(groups[1].get(".image-group-heading").element, { left: 0, top: 100, width: 200, height: 36 });
    const dataTransfer = {
      effectAllowed: "",
      dropEffect: "",
      types: ["application/x-mini-desk-image-group"],
      setData: vi.fn(),
      getData: vi.fn(() => "g1"),
    };

    await groups[0].get(".image-group-heading").trigger("dragstart", { dataTransfer });
    await groups[1].trigger("drop", { dataTransfer, clientY: 130 });

    expect(wrapper.emitted("reorderGroups")).toEqual([["g1", "g2", false]]);
    wrapper.unmount();
  });

  it("opens a live sort-gap placeholder inside another group when dragging an image across groups", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "a", groupId: "g1", src: "data:image/png;base64,aW1n", createdAt: 1 },
        { id: "b", groupId: "g2", src: "data:image/png;base64,YmFy", createdAt: 2 },
        { id: "c", groupId: "g2", src: "data:image/png;base64,Y2F0", createdAt: 3 },
      ],
      {
        groups: [
          { id: "g1", title: "A" },
          { id: "g2", title: "B" },
        ],
      },
    );

    const groups = wrapper.findAll(".image-group");
    const cards = wrapper.findAll(".image-card");
    mockRect(groups[0].element, { left: 0, top: 0, width: 200, height: 120 });
    mockRect(groups[1].element, { left: 0, top: 140, width: 200, height: 220 });
    mockRect(cards[0].element, { left: 10, top: 40, width: 180, height: 70 });
    mockRect(cards[1].element, { left: 10, top: 180, width: 180, height: 70 });
    mockRect(cards[2].element, { left: 10, top: 260, width: 180, height: 70 });

    const previousHitTest = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: (_x: number, y: number) => (y >= 260 ? cards[2].element : y >= 180 ? cards[1].element : cards[0].element),
    });

    dispatchPointer(cards[0].element, "pointerdown", { clientX: 50, clientY: 60 });
    dispatchPointer(window, "pointermove", { clientX: 50, clientY: 235 });
    await nextTick();

    const targetList = groups[1].get(".image-list").element;
    const gap = targetList.querySelector(".sort-gap");
    expect(gap).not.toBeNull();
    // Hovered bottom half of card b -> gap sits between card b and card c.
    expect(gap?.previousElementSibling).toBe(cards[1].element);
    expect(gap?.nextElementSibling).toBe(cards[2].element);

    dispatchPointer(window, "pointerup", { clientX: 50, clientY: 235 });
    await nextTick();

    expect(wrapper.find(".sort-gap").exists()).toBe(false);
    expect(wrapper.emitted("moveToGroup")).toEqual([["a", "g2", "b", false]]);
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: previousHitTest });
    wrapper.unmount();
  });

  it("opens a sort-gap placeholder inside an empty target group and highlights a collapsed group heading", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "a", groupId: "g1", src: "data:image/png;base64,aW1n", createdAt: 1 },
      ],
      {
        groups: [
          { id: "g1", title: "A" },
          { id: "g2", title: "Empty" },
          { id: "g3", title: "Collapsed", collapsed: true },
        ],
      },
    );

    const groups = wrapper.findAll(".image-group");
    const cardA = groups[0].get(".image-card");
    const emptyHint = groups[1].get(".image-empty-hint");
    const collapsedHeading = groups[2].get(".image-group-heading");
    mockRect(groups[0].element, { left: 0, top: 0, width: 200, height: 120 });
    mockRect(cardA.element, { left: 10, top: 40, width: 180, height: 70 });
    mockRect(groups[1].element, { left: 0, top: 140, width: 200, height: 100 });
    mockRect(emptyHint.element, { left: 10, top: 180, width: 180, height: 50 });
    mockRect(groups[2].element, { left: 0, top: 260, width: 200, height: 36 });
    mockRect(collapsedHeading.element, { left: 0, top: 260, width: 200, height: 36 });

    const previousHitTest = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: (_x: number, y: number) => (y >= 260 ? collapsedHeading.element : y >= 140 ? emptyHint.element : cardA.element),
    });

    dispatchPointer(cardA.element, "pointerdown", { clientX: 50, clientY: 60 });
    dispatchPointer(window, "pointermove", { clientX: 50, clientY: 195 });
    await nextTick();

    // Empty target group shows the sort-gap inside its list and hides its empty hint via class.
    expect(groups[1].get(".image-list").element.querySelector(".sort-gap")).not.toBeNull();
    expect(groups[1].classes()).toContain("is-sort-preview-filled");

    // Moving onto the collapsed group heading highlights it instead.
    dispatchPointer(window, "pointermove", { clientX: 50, clientY: 275 });
    await nextTick();
    expect(collapsedHeading.classes()).toContain("is-sort-drop-target");

    dispatchPointer(window, "pointerup", { clientX: 50, clientY: 275 });
    await nextTick();
    expect(wrapper.emitted("moveToGroup")).toEqual([["a", "g3"]]);

    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: previousHitTest });
    wrapper.unmount();
  });

  it("supports group fullscreen toggle via context menu, top-right exit button, and Escape key", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "a", src: "data:image/png;base64,a", createdAt: 1, groupId: "g1" },
        { id: "b", src: "data:image/png;base64,b", createdAt: 2, groupId: "g2" },
      ],
      {
        groups: [
          { id: "g1", title: "参考图", collapsed: false },
          { id: "g2", title: "已收起", collapsed: true },
        ],
      },
    );

    // Fullscreen trigger lives in the three-dot menu rather than the list card header.
    expect(wrapper.find('[data-testid="image-group-focus-button"]').exists()).toBe(false);
    await wrapper.findAll(".image-group-menu-button")[1].trigger("click");
    await wrapper.get('[data-key="focus-group"]').trigger("click");
    expect(wrapper.get(".image-panel").classes()).toContain("is-group-fullscreen");
    const groups = wrapper.findAll(".image-group");
    expect(groups[1].classes()).toContain("is-group-focused");
    expect(groups[1].classes()).not.toContain("is-collapsed");
    expect(groups[1].find(".image-group-collapse-button").exists()).toBe(false);
    expect(groups[1].get(".image-group-heading").attributes("draggable")).toBe("false");
    expect(groups[1].find('[data-testid="image-group-exit-focus"]').exists()).toBe(true);
    expect(groups[1].findAll(".image-group-heading button").map(button => button.classes()[0])).toEqual([
      "image-group-focus-button", "image-group-add-button", "image-group-paste-button", "image-group-menu-button",
    ]);

    // Escape exits fullscreen when no image preview is open.
    await wrapper.setProps({ activePreviewId: "b" });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await nextTick();
    expect(wrapper.get(".image-panel").classes()).toContain("is-group-fullscreen");

    await wrapper.setProps({ activePreviewId: undefined });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await nextTick();
    expect(wrapper.get(".image-panel").classes()).not.toContain("is-group-fullscreen");
    expect(wrapper.findAll(".image-group")[1].classes()).toContain("is-collapsed");

    // Re-enter via menu and exit via top-right exit button, then verify deleting focused group auto-exits.
    await wrapper.findAll(".image-group-menu-button")[0].trigger("click");
    await wrapper.get('[data-key="focus-group"]').trigger("click");
    expect(wrapper.findAll(".image-group")[0].classes()).toContain("is-group-focused");
    await wrapper.get('[data-testid="image-group-exit-focus"]').trigger("click");
    expect(wrapper.get(".image-panel").classes()).not.toContain("is-group-fullscreen");

    await wrapper.findAll(".image-group-menu-button")[0].trigger("click");
    await wrapper.get('[data-key="focus-group"]').trigger("click");
    await wrapper.setProps({ groups: [{ id: "g2", title: "已收起", collapsed: true }] });
    await nextTick();
    expect(wrapper.get(".image-panel").classes()).not.toContain("is-group-fullscreen");

    wrapper.unmount();
  });

  it("animates image group fullscreen enter and exit symmetrically with isolated overlays and no TransitionGroup move conflict", async () => {
    const wrapper = mountImagePanel(
      [
        { id: "a", src: "data:image/png;base64,a", createdAt: 1, groupId: "g1" },
        { id: "b", src: "data:image/png;base64,b", createdAt: 2, groupId: "g2" },
      ],
      {
        groups: [
          { id: "g1", title: "参考图", collapsed: false },
          { id: "g2", title: "素材", collapsed: false },
        ],
      },
    );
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
      if (this.classList.contains("image-panel")) return rect(0, 0, 400, 700);
      if (this.classList.contains("image-list-scrollbar")) return rect(10, 48, 380, 636);
      if (this.classList.contains("image-group") && this.dataset.groupId === "g2") {
        return this.classList.contains("is-group-focused") ? rect(10, 48, 380, 636) : rect(10, 260, 380, 160);
      }
      if (this.classList.contains("image-group-heading") && this.closest('.image-group[data-group-id="g2"]')) {
        const focused = this.closest(".image-group")?.classList.contains("is-group-focused");
        return focused ? rect(10, 48, 380, 42) : rect(10, 260, 380, 42);
      }
      if (this.classList.contains("image-group-count") && this.closest('.image-group[data-group-id="g2"]')) {
        const focused = this.closest(".image-group")?.classList.contains("is-group-focused");
        return focused ? rect(286, 58, 18, 20) : rect(312, 270, 18, 20);
      }
      return origGetRect.call(this);
    });

    try {
      await wrapper.findAll(".image-group-menu-button")[1].trigger("click");
      await wrapper.get('[data-key="focus-group"]').trigger("click");
      await nextTick();

      const enterCard = animateCalls.find((c) => c.el.classList.contains("image-group"));
      const enterBackdrop = animateCalls.find((c) => c.el.classList.contains("image-list-scrollbar"));
      const enterCount = animateCalls.find((c) => c.el.classList.contains("image-group-count"));
      const enterExitBtn = animateCalls.find((c) => c.el.classList.contains("image-group-focus-button"));
      expect(enterBackdrop?.el.dataset.focusMorphOverlay).toBe("backdrop");
      expect(enterCard?.options).toEqual({ duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      expect(enterCard?.keyframes).toEqual([
        { transform: "translate(0px, 212px)", clipPath: "inset(0px 0px 476px 0px round var(--desk-card-radius, 14px))" },
        { transform: "translate(0px, 0px)", clipPath: "inset(0px 0px 0px 0px round var(--desk-card-radius, 14px))" },
      ]);
      expect(enterCount?.keyframes).toEqual([
        { transform: "translateX(26px)" },
        { transform: "translateX(0px)" },
      ]);
      expect(enterExitBtn?.keyframes).toEqual([
        { opacity: 0, transform: "scale(0.82)" },
        { opacity: 1, transform: "scale(1)" },
      ]);
      expect(enterCard?.el.classList.contains("image-group-move")).toBe(false);
      expect(wrapper.findAll(".image-card").every((card) => !card.classes().includes("image-reorder-move"))).toBe(true);
      enterCard?.onfinish?.();
      await nextTick();

      animateCalls.length = 0;
      await wrapper.get('[data-testid="image-group-exit-focus"]').trigger("click");
      await nextTick();

      const exitCard = animateCalls.find((c) => c.el.classList.contains("image-group"));
      const exitStage = animateCalls.find((c) => c.el.classList.contains("image-list-scrollbar"));
      const exitCount = animateCalls.find((c) => c.el.classList.contains("image-group-count"));
      const exitFocusBtn = animateCalls.find((c) => c.el.classList.contains("image-group-focus-button"));
      expect(exitCard?.el.dataset.focusMorphOverlay).toBe("focus");
      expect(exitCard?.keyframes).toEqual([...enterCard!.keyframes].reverse());
      expect(exitStage?.keyframes).toEqual([...enterBackdrop!.keyframes].reverse());
      expect(exitCount?.keyframes).toEqual([...enterCount!.keyframes].reverse());
      expect(exitFocusBtn?.keyframes).toEqual([...enterExitBtn!.keyframes].reverse());
      exitCard?.onfinish?.();
    } finally {
      HTMLElement.prototype.animate = origAnimate;
      vi.restoreAllMocks();
      wrapper.unmount();
    }
  });

  it("renders the empty group button with paste/drop copy and tooltip", () => {
    const wrapper = mountImagePanel([], { groups: [{ id: "g1", title: "随手贴" }] });
    try {
      const button = wrapper.get("button.image-empty-hint");
      expect(button.get(".image-empty-hint-label").text()).toBe("粘贴或拖入图片");
      expect(button.attributes("title")).toContain("Ctrl/⌘ + V");
    } finally {
      wrapper.unmount();
    }
  });
});
