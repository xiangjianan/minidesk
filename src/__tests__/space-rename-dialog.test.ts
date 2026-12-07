import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import SpaceRenameDialog from "../components/SpaceRenameDialog.vue";

describe("notebook group name validation", () => {
  it.each(["zh", "en"] as const)("shows a duplicate only after saving (%s)", async (language) => {
    const wrapper = mount(SpaceRenameDialog, {
      props: { language, spaces: [{ id: "a", title: "Work" }] },
      global: { stubs: {
        Modal: { props: ["show"], template: '<section v-if="show"><slot /></section>' },
        Input: { methods: { focus() {} }, props: ["value"], emits: ["update:value"], template: '<input :value="value" @input="$emit(\'update:value\', $event.target.value)" />' },
        Button: { template: '<button><slot /></button>' },
        NModal: { props: ["show"], template: '<section v-if="show"><slot /></section>' },
        NInput: { methods: { focus() {} }, props: ["value"], emits: ["update:value"], template: '<input :value="value" @input="$emit(\'update:value\', $event.target.value)" />' },
        NButton: { template: '<button><slot /></button>' },
      } },
    });
    await wrapper.vm.openCreate();
    await wrapper.get('input:not([type="color"])').setValue("Work");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get(".space-rename-confirm").attributes("disabled")).toBeUndefined();
    await wrapper.get("form").trigger("submit");
    expect(wrapper.emitted("confirm")).toBeUndefined();
    expect(wrapper.get('[role="alert"]').text()).toBe(language === "zh" ? "分组重名了" : "A group with this name already exists");
    await wrapper.get('input:not([type="color"])').setValue("Personal");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    await wrapper.get("form").trigger("submit");
    expect(wrapper.emitted("confirm")?.[0]?.[0]).toMatchObject({ title: "Personal" });
    wrapper.unmount();
  });
});
