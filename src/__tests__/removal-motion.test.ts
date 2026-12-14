import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { expect, it, vi } from "vitest";
import { useRemovalMotion } from "../composables/useRemovalMotion";
import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";

const Panel = defineComponent({
  props: { ids: { type: Array<string>, required: true } },
  setup(props) {
    const root = ref<HTMLElement | null>(null);
    useRemovalMotion(root, () => props.ids.length, "article");
    return () => h("div", { ref: root }, [
      h("section", { class: "todo-column" }, props.ids.map(id => h("article", { key: id }, id))),
    ]);
  },
});

it("moves only the following sibling even when the entire list shifts during removal", async () => {
  const wrapper = mount(Panel, { attachTo: document.body, props: { ids: ["a", "b", "c"] } });
  try {
    const list = wrapper.get("section").element;
    const top = () => list.children.length === 3 ? 100 : 160;
    list.getBoundingClientRect = () => new DOMRect(0, top(), 100, 180);
    const animations = wrapper.findAll("article").map(({ element }) => {
      element.getBoundingClientRect = () => new DOMRect(0, top() + Array.from(list.children).indexOf(element) * 60, 100, 60);
      return element.animate = vi.fn(() => ({ cancel: vi.fn() } as unknown as Animation));
    });
    await wrapper.setProps({ ids: ["a", "c"] });
    expect(animations[0]).not.toHaveBeenCalled();
    expect(animations[1]).not.toHaveBeenCalled();
    expect(animations[2]).toHaveBeenCalledWith(
      [{ transform: "translateY(60px)" }, { transform: "translateY(0)" }],
      { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE },
    );
  } finally {
    wrapper.unmount();
  }
});

it("holds the scroll position at the bottom and releases the inset when scrolling up", async () => {
  const wrapper = mount(Panel, { attachTo: document.body, props: { ids: ["a", "b", "c"] } });
  try {
    const list = wrapper.get("section").element;
    let top = 150;
    Object.defineProperties(list, {
      clientHeight: { value: 300 },
      scrollTop: {
        get: () => Math.min(top, list.children.length * 60 - 30 + (parseFloat(list.style.paddingBottom) || 0)),
        set: (value: number) => { top = value; },
      },
    });
    await wrapper.setProps({ ids: ["a", "c"] });
    expect(list.scrollTop).toBe(150);
    list.scrollTop = 90;
    list.dispatchEvent(new Event("scroll"));
    expect(list.style.paddingBottom).toBe("");
  } finally {
    wrapper.unmount();
  }
});
