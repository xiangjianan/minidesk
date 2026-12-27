import { defineComponent } from "vue";
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import SettingsMenu from "../components/SettingsMenu.vue";

const dropdownStub = defineComponent({
  props: ["options", "show", "menuProps"],
  emits: ["select", "update:show"],
  methods: {
    isChecked(option: { props?: { "aria-checked"?: boolean } }) {
      return option.props?.["aria-checked"] === true;
    },
    labelText(option: { label?: string | (() => { children?: Array<{ children?: string }> }) }) {
      return typeof option.label === "function" ? option.label()?.children?.[0]?.children : option.label;
    },
  },
  template: `
    <div>
      <slot />
      <template v-for="option in options" :key="option.key">
        <button
          class="dropdown-option"
          :class="{ 'is-selected': isChecked(option) }"
          :data-key="option.key"
          :disabled="option.disabled"
          type="button"
          @click="!option.disabled && $emit('select', option.key)"
        >
          {{ typeof option.label === "function" ? option.key : option.label }}
        </button>
        <button
          v-for="child in option.children || []"
          :key="child.key"
          class="dropdown-option dropdown-child-option"
          :class="{ 'is-selected': isChecked(child) }"
          :data-key="child.key"
          type="button"
          @click="$emit('select', child.key); $emit('update:show', false)"
        >
          {{ labelText(child) }}
        </button>
      </template>
    </div>
  `,
});

const uploadStub = defineComponent({
  name: "Upload",
  props: {
    accept: String,
    max: Number,
    defaultUpload: Boolean,
    showFileList: Boolean,
  },
  emits: ["update:file-list"],
  template: '<div class="upload-stub"><slot /></div>',
});

type VNodeLike = { type: unknown; props?: { class?: string; "aria-label"?: string }; children?: unknown };

// The version option's label is a render function returning a root span whose
// children hold the version text and (when updating) the badge vnode.
function findVersionBadge(wrapper: ReturnType<typeof mount>) {
  const dropdown = wrapper.findAllComponents(dropdownStub)[2];
  const options = dropdown.props("options") as Array<{ key: string; label?: () => VNodeLike }>;
  const versionOption = options.find((option) => option.key === "version");
  const nodes = (versionOption?.label?.()?.children ?? []) as VNodeLike[];
  return nodes.find((node) => node?.props?.class === "settings-version-badge");
}

describe("SettingsMenu", () => {
  it("hides AI and phone pairing and keeps one divider in the offline build", async () => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.0", updateAvailable: false, companionGifTheme: "none", aiEnabled: false, offline: true },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    for (const key of ["toggle-ai", "pair-inbox"]) {
      expect(wrapper.find(`[data-key="${key}"]`).exists()).toBe(false);
    }
    const options = wrapper.findAllComponents(dropdownStub)[2].props("options") as Array<{ key: string; type?: string }>;
    const gifIndex = options.findIndex(option => option.key === "gif-theme");
    const helpIndex = options.findIndex(option => option.key === "shortcut-help");
    expect(options.slice(gifIndex + 1, helpIndex).map(option => option.type)).toEqual(["divider"]);
    expect(wrapper.emitted("toggleAi")).toBeUndefined();
    expect(wrapper.emitted("pairInbox")).toBeUndefined();
    for (const key of ["version", "suggest"]) {
      const button = wrapper.get(`[data-key="${key}"]`);
      expect(button.attributes("disabled")).toBeUndefined();
      await button.trigger("click");
    }
    expect(wrapper.emitted("checkUpdate")).toHaveLength(1);
    expect(wrapper.emitted("suggest")).toHaveLength(1);
    wrapper.unmount();
  });

  it.each(["zh", "en"] as const)("guides cleanup through both data menu levels in %s", async (language) => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.0", updateAvailable: false, companionGifTheme: "none", orphanCount: 2, language },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const dropdown = wrapper.findAllComponents(dropdownStub)[2];
    type Option = { key: string; label: string | (() => VNodeLike); children?: Option[] };
    const getOptions = () => dropdown.props("options") as Option[];
    const data = () => getOptions().find(option => option.key === "data")!;
    const storage = () => data().children!.find(option => option.key === "storage-usage")!;
    const nodes = (option: Option) => (typeof option.label === "function" ? option.label().children : []) as VNodeLike[];
    expect(nodes(data()).find(node => node.props?.class === "settings-cleanup-dot")?.props?.["aria-label"])
      .toBe(language === "zh" ? "存储占用（可清理 2 项）" : "Storage usage (2 to clean up)");
    expect(nodes(storage()).find(node => node.props?.class === "settings-cleanup-dot")).toBeDefined();
    await wrapper.find('[data-key="storage-usage"]').trigger("click");
    expect(wrapper.emitted("storageUsage")).toHaveLength(1);
    await wrapper.setProps({ orphanCount: 0 });
    expect(typeof data().label).toBe("string");
    expect(typeof storage().label).toBe("string");
    wrapper.unmount();
  });

  it("keeps settings open when AI is toggled", async () => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.0", updateAvailable: false, companionGifTheme: "none" },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const settings = wrapper.findAllComponents(dropdownStub)[2];
    settings.vm.$emit("update:show", true);
    await wrapper.vm.$nextTick();
    const ai = () => settings.props("options").find((option: { key: string }) => option.key === "toggle-ai");
    expect(ai().props).toMatchObject({ role: "menuitemcheckbox", "aria-checked": false });
    expect(ai().icon().props.class).toContain("settings-ai-switch");
    await wrapper.find('[data-key="toggle-ai"]').trigger("click");
    await wrapper.setProps({ aiEnabled: true });
    expect(ai().props["aria-checked"]).toBe(true);
    settings.vm.$emit("update:show", false);
    await wrapper.vm.$nextTick();
    expect(settings.props("show")).toBe(true);
    expect(wrapper.emitted("toggleAi")?.[0]).toEqual([expect.any(HTMLElement)]);
    wrapper.unmount();
  });

  it("spins the update icon only while a check is running", async () => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.0", updateAvailable: false, updateChecking: false, companionGifTheme: "none" },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const iconClass = () => {
      const options = wrapper.findAllComponents(dropdownStub)[2].props("options") as Array<{ key: string; icon?: () => { children?: { default?: () => { props?: { class?: string; "aria-label"?: string } } } } }>;
      return options.find(option => option.key === "version")?.icon?.().children?.default?.().props?.class;
    };
    expect(iconClass()).not.toContain("settings-update-spinning");
    await wrapper.setProps({ updateChecking: true });
    expect(iconClass()).toContain("settings-update-spinning");
    await wrapper.setProps({ updateChecking: false });
    expect(iconClass()).not.toContain("settings-update-spinning");
    wrapper.unmount();
  });

  it.each(["zh", "en"] as const)("places visible areas and appearance left of settings and permits repeated toggles in %s", async (language) => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.0", updateAvailable: false, companionGifTheme: "none", language,
        zoneVisibility: { assets: true, notes: true, tasks: false, workspace: true } },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const [zones, appearance, settings] = wrapper.findAllComponents(dropdownStub);
    expect((settings.props("options") as Array<{ key: string }>).slice(0, 4).map(option => option.key))
      .toEqual(["data", "language", "gif-theme", "preferences-divider"]);
    expect((settings.props("options") as Array<{key: string}>).map(option => option.key))
      .not.toEqual(expect.arrayContaining(["appearance", "zone-visibility"]));
    expect(wrapper.get('[data-testid="zone-visibility-trigger"]').attributes("aria-label")).toBe(language === "zh" ? "显示区域" : "Visible areas");
    expect(wrapper.get('[data-testid="zone-visibility-trigger"]').element.compareDocumentPosition(wrapper.get('[data-testid="appearance-controls"]').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(wrapper.get('[data-testid="appearance-controls"]').element.compareDocumentPosition(wrapper.get('.settings-trigger').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    zones.vm.$emit("update:show", true);
    await wrapper.vm.$nextTick();
    for (const zone of ["assets", "notes", "tasks", "workspace"] as const) {
      zones.vm.$emit("select", `zone:${zone}`);
      zones.vm.$emit("update:show", false);
      await wrapper.vm.$nextTick();
      expect(zones.props("show")).toBe(true);
    }
    expect(wrapper.emitted("toggleZone")).toEqual([["assets"], ["notes"], ["tasks"], ["workspace"]]);
    await wrapper.setProps({ zoneVisibility: { assets: false, notes: true, tasks: true, workspace: true } });
    const zoneOptions = zones.props("options") as Array<{ key: string; icon?: () => unknown; props?: { "aria-checked": boolean }; render?: () => { children?: string } }>;
    expect(zoneOptions.filter(option => option.key.startsWith("zone:")).every(option => typeof option.icon === "function")).toBe(true);
    expect(zoneOptions.find(option => option.key === "zone:assets")?.props?.["aria-checked"]).toBe(false);
    expect(zoneOptions.find(option => option.key === "zone:tasks")?.props?.["aria-checked"]).toBe(true);
    expect(zoneOptions.map(option => option.key)).toEqual(["zone:assets", "zone:notes", "zone:tasks", "zone:workspace"]);
    appearance.vm.$emit("update:show", true);
    await wrapper.vm.$nextTick();
    expect(zones.props("show")).toBe(false);
    appearance.vm.$emit("select", "theme:dark");
    await wrapper.vm.$nextTick();
    expect(wrapper.emitted("theme")).toEqual([["dark"]]);
    expect(wrapper.findAllComponents(dropdownStub)).toHaveLength(3);
    settings.vm.$emit("update:show", true);
    await wrapper.vm.$nextTick();
    expect(zones.props("show")).toBe(false);
    expect(appearance.props("show")).toBe(false);
    wrapper.unmount();
  });

  it.each(["zh", "en"] as const)("offers explicit and system appearance in %s", async (language) => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.0", updateAvailable: false, companionGifTheme: "none", theme: "dark", language },
      global: { stubs: {
        Dropdown: dropdownStub,
        NDropdown: dropdownStub,
        Badge: { template: "<span><slot /></span>" },
        NBadge: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
        NButton: { template: "<button><slot /></button>" },
        Icon: { template: "<span />" },
        NIcon: { template: "<span />" },
      } },
    });
    const button = wrapper.get('[data-testid="appearance-controls"]');
    const appearance = wrapper.findAllComponents(dropdownStub)[1];
    expect(wrapper.findAll('.appearance-button')).toHaveLength(1);
    expect(button.attributes("data-theme-mode")).toBe("dark");
    const optionKeys = (appearance.props("options") as Array<{ key: string }>).map((option) => option.key);
    expect(optionKeys).toEqual(["theme:light", "theme:dark", "theme:auto"]);
    for (const mode of ["auto", "light", "dark"] as const) {
      appearance.vm.$emit("select", `theme:${mode}`);
      await wrapper.setProps({ theme: mode });
      expect(button.attributes("data-theme-mode")).toBe(mode);
      expect(wrapper.find('[data-testid="appearance-system-icon"]').exists()).toBe(mode === "auto");
    }
    expect(wrapper.emitted("theme")).toEqual([["auto"], ["light"], ["dark"]]);

  });

  it("groups data actions under one icon menu", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.38",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });

    expect(wrapper.find('[data-key="data"]').text()).toBe("数据");
    const dataOption = (wrapper.findAllComponents(dropdownStub)[2].props("options") as Array<{ key: string; children?: Array<{ key: string; render?: () => { children?: string } }> }>).find((option) => option.key === "data");
    expect(dataOption?.children?.find((child) => child.key === "data-storage-hint")?.render?.().children).toContain("数据保存在当前浏览器");
    expect(wrapper.findAll('[data-key="create-workspace"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-key="import"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-key="export-workspace"]')).toHaveLength(1);
    expect(wrapper.find('[data-key="clear-data"]').text()).toBe("清空当前空间");
    expect(wrapper.find('[data-key="import"]').classes()).toContain("dropdown-child-option");
    expect(wrapper.find('[data-key="export-workspace"]').classes()).toContain("dropdown-child-option");
    expect(wrapper.find('[data-key="clear-data"]').classes()).toContain("dropdown-child-option");

    await wrapper.find('[data-key="clear-data"]').trigger("click");

    expect(wrapper.emitted("clearData")?.[0]).toEqual([expect.any(HTMLElement)]);
  });

  it("keeps icons on the data menu, its child actions, and the promoted inbox entry", () => {
    const source = readFileSync(resolve(__dirname, "../components/SettingsMenu.vue"), "utf8");

    expect(source).toContain("ServerOutline");
    expect(source).toContain("TrashOutline");
    expect(source).toMatch(/key:\s*"data"[\s\S]*?icon:\s*renderIcon\(ServerOutline\)/);
    expect(source).toMatch(/key:\s*"import"[\s\S]*?icon:\s*renderIcon\(CloudUploadOutline\)/);
    expect(source).toMatch(/key:\s*"export-workspace"[\s\S]*?icon:\s*renderIcon\(CloudDownloadOutline\)/);
    expect(source).toMatch(/key:\s*"clear-data"[\s\S]*?icon:\s*renderIcon\(TrashOutline,\s*true\)/);
    expect(source).toMatch(/key:\s*"pair-inbox"[\s\S]*?icon:\s*renderIcon\(PhonePortraitOutline\)/);
  });

  it("pairs a phone from the settings menu for the active workspace", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.38",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });

    // Top-level entry renamed 手机速记, placed below GIF theme in the settings menu.
    expect(wrapper.find('[data-key="pair-inbox"]').text()).toBe("手机速记");
    expect(wrapper.find('[data-key="pair-inbox"]').classes()).not.toContain("dropdown-child-option");
    const keys = wrapper.findAll(".dropdown-option").map((option) => option.attributes("data-key"));
    // 一级菜单：数据 → 语言 → GIF 主题 → 手机速记 → 快捷键 → 提建议 → 关于。
    const order = ["data", "language", "gif-theme", "pair-inbox", "shortcut-help", "suggest", "about"].map((key) => keys.indexOf(key));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));

    await wrapper.find('[data-key="pair-inbox"]').trigger("click");

    expect(wrapper.emitted("pairInbox")?.[0]).toEqual([expect.any(HTMLElement)]);
  });

  it("adds a suggestion action that emits from the settings menu", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.11",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toContain("提建议");

    await wrapper.find('[data-key="suggest"]').trigger("click");

    expect(wrapper.emitted("suggest")?.[0]).toEqual([expect.any(HTMLElement)]);
  });

  it.each(["about", "version", "language:en"])("keeps the menu open after selecting %s", async (key) => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.29", updateAvailable: false, companionGifTheme: "none" },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const settings = wrapper.findAllComponents(dropdownStub)[2];
    settings.vm.$emit("update:show", true);
    await wrapper.vm.$nextTick();
    settings.vm.$emit("select", key);
    settings.vm.$emit("update:show", false);
    await wrapper.vm.$nextTick();
    expect(settings.props("show")).toBe(true);
    expect(wrapper.emitted(key === "about" ? "about" : key === "version" ? "checkUpdate" : "language")).toHaveLength(1);
    settings.vm.$emit("update:show", false);
    await wrapper.vm.$nextTick();
    expect(settings.props("show")).toBe(false);
  });

  it.each([["zh", "检查更新"], ["en", "Check for updates"]] as const)("aligns and localizes the version row in %s", (language, label) => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.29", updateAvailable: false, companionGifTheme: "none", language },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub } },
    });
    const options = wrapper.findAllComponents(dropdownStub)[2].props("options") as Array<{ key: string; icon?: () => unknown; label?: () => VNodeLike }>;
    const option = options.find((item) => item.key === "version");
    expect(option?.icon).toBeTypeOf("function");
    const nodes = option?.label?.()?.children as VNodeLike[];
    expect(nodes[0].children).toBe(label);
    expect(nodes[1].children).toBe("v1.1.29");
  });

  it("点击版本号检查更新（无更新时也可点）", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.11",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });

    await wrapper.find('[data-key="version"]').trigger("click");

    expect(wrapper.emitted("checkUpdate")).toHaveLength(1);
  });

  it("有更新时点击版本号检查更新而非直接更新", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.11",
        updateAvailable: true,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });

    await wrapper.find('[data-key="version"]').trigger("click");

    expect(wrapper.emitted("checkUpdate")).toHaveLength(1);
    expect(wrapper.emitted("update")).toBeUndefined();
  });

  it("有更新时版本号右侧显示「有更新」红色角标而非小红点", () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.11",
        updateAvailable: true,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });

    const badge = findVersionBadge(wrapper);
    expect(badge?.children).toBeNull();
    expect(badge?.props?.["aria-label"]).toBe("有更新");

    const quiet = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.11",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });
    expect(findVersionBadge(quiet)).toBeUndefined();
  });

  it("英文下更新红点有无障碍提示", () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.11",
        updateAvailable: true,
        companionGifTheme: "hermes",
        language: "en",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });

    expect(findVersionBadge(wrapper)?.props?.["aria-label"]).toBe("New");
  });

  it("shows help and shortcut copy from the settings menu", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.41",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });

    expect(wrapper.find('[data-key="shortcut-help"]').text()).toBe("帮助与快捷键");

    await wrapper.find('[data-key="shortcut-help"]').trigger("click");

    expect(wrapper.emitted("shortcutHelp")).toHaveLength(1);
  });

  it("renders companion GIF theme choices and marks the current choice", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.18",
        updateAvailable: false,
        companionGifTheme: "none",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });

    expect(wrapper.find('[data-key="gif-theme"]').text()).toBe("GIF 主题");
    expect(wrapper.findAll('[data-key^="gif-theme:"]').map((item) => item.attributes("data-key"))).toEqual([
      "gif-theme:none",
      "gif-theme:cat",
      "gif-theme:hermes",
      "gif-theme:ikun",
      "gif-theme:custom",
    ]);
    expect(wrapper.find('[data-key="gif-theme:cat"]').text()).toBe("像素猫");
    expect(wrapper.find('[data-key="gif-theme:hermes"]').text()).toBe("云霞");
    expect(wrapper.find('[data-key="gif-theme:ikun"]').text()).toBe("篮球");
    expect(wrapper.find('[data-key="gif-theme:custom"]').text()).toBe("自定义");
    expect(wrapper.find('[data-key="gif-theme:none"]').text()).toBe("不显示 GIF");
    expect(wrapper.find('[data-key="gif-theme:none"]').classes()).toContain("is-selected");
    const gifOptions = (wrapper.findAllComponents(dropdownStub)[2].props("options") as any[]).find((option) => option.key === "gif-theme").children;
    expect(gifOptions.every((option: any) => typeof option.icon === "function")).toBe(true);
    const previews = gifOptions.slice(1, 4).map((option: any) => option.icon().props.style);
    expect(new Set(previews.map((style: any) => style["--still"])).size).toBe(3);
    for (const style of previews) {
      expect(style["--still"]).toMatch(/\.(png|jpg)/);
      expect(style["--motion"]).toContain(".gif");
    }
    expect(gifOptions.find((option: any) => option.key === "gif-theme:none").label().children[1]?.props.class).toBe("settings-zone-check");
    expect(gifOptions.find((option: any) => option.key === "gif-theme:cat").label().children[1]).toBeNull();
    await wrapper.setProps({ language: "en" });
    expect(wrapper.findAll('[data-key^="gif-theme:"]').map((item) => item.text())).toEqual(["No GIF", "Pixel Cat", "Yunxia", "Basketball", "Custom"]);
    expect(wrapper.find('[data-key="gif-theme:hermes"]').classes()).not.toContain("is-selected");
  });

  it("emits the selected companion GIF theme", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.18",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });

    await wrapper.find('[data-key="gif-theme:ikun"]').trigger("click");

    expect(wrapper.emitted("gifTheme")?.[0]).toEqual(["ikun", expect.any(HTMLElement)]);
  });

  it("opens the saved custom GIF dialog with previews while switching back to custom", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.38",
        updateAvailable: false,
        companionGifTheme: "hermes",
        hasCustomCompanionGif: true,
        customCompanionGif: {
          light: "data:image/gif;base64,light",
          dark: "data:image/gif;base64,dark",
        },
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });

    await wrapper.find('[data-key="gif-theme:custom"]').trigger("click");

    expect(wrapper.emitted("gifTheme")?.[0]).toEqual(["custom", expect.any(HTMLElement)]);
    expect(wrapper.find(".gif-theme-custom-dialog").exists()).toBe(true);
    expect(wrapper.findAll(".gif-theme-custom-preview img").map((img) => img.attributes("src"))).toEqual([
      "data:image/gif;base64,light",
      "data:image/gif;base64,dark",
    ]);
  });

  it("requests a companion message for an empty custom GIF", async () => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.0.19", updateAvailable: false, companionGifTheme: "hermes", language: "zh" },
      global: { stubs: { Dropdown: dropdownStub, NDropdown: dropdownStub, teleport: true, NBadge: { template: "<span><slot /></span>" }, NButton: { template: "<button><slot /></button>" }, NIcon: { template: "<span />" } } },
    });
    await wrapper.find('[data-key="gif-theme:custom"]').trigger("click");
    await wrapper.get(".gif-theme-custom-confirm").trigger("click");
    expect(wrapper.emitted("customGifMissing")).toHaveLength(1);
    expect(wrapper.emitted("customGif")).toBeUndefined();
    expect(wrapper.find(".gif-theme-custom-dialog").exists()).toBe(true);
  });

  it("opens a custom GIF upload dialog and emits selected GIF files", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.19",
        updateAvailable: false,
        companionGifTheme: "hermes",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });
    const light = new File(["light"], "light.gif", { type: "image/gif" });
    const dark = new File(["dark"], "dark.gif", { type: "image/gif" });

    await wrapper.find('[data-key="gif-theme:custom"]').trigger("click");
    const actions = wrapper.get(".gif-theme-custom-dialog .dialog-actions").findAll("button");
    expect(actions.map((button) => button.text())).toEqual(["取消", "保存"]);
    expect(actions[0].classes()).toContain("quick-dialog-action");
    expect(actions[1].classes()).toContain("quick-dialog-submit");
    const uploads = wrapper.findAllComponents(uploadStub);
    expect(uploads).toHaveLength(2);
    expect(uploads[0].props("accept")).toBe("image/gif,.gif");
    expect(uploads[0].props("max")).toBe(1);
    expect(uploads[0].props("defaultUpload")).toBe(false);
    await uploads[0].vm.$emit("update:file-list", [{ file: light }]);
    await uploads[1].vm.$emit("update:file-list", [{ file: dark }]);
    await wrapper.get(".gif-theme-custom-confirm").trigger("click");

    expect(wrapper.emitted("customGif")?.[0]).toEqual([
      { light, dark },
      expect.any(HTMLElement),
    ]);
    expect(wrapper.find(".gif-theme-custom-dialog").exists()).toBe(false);
  });

  it("replaces the custom GIF preview immediately without showing upload filenames", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.19",
        updateAvailable: false,
        companionGifTheme: "hermes",
        customCompanionGif: {
          light: "data:image/gif;base64,old-light",
        },
        hasCustomCompanionGif: true,
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
          NUpload: uploadStub,
          Upload: uploadStub,
        },
      },
    });
    const light = new File(["new-light"], "new-light.gif", { type: "image/gif" });

    await wrapper.find('[data-key="gif-theme:custom"]').trigger("click");
    const uploads = wrapper.findAllComponents(uploadStub);
    expect(uploads[0].props("showFileList")).toBe(false);
    expect(uploads[1].props("showFileList")).toBe(false);

    await uploads[0].vm.$emit("update:file-list", [{ file: light }]);
    await wrapper.vm.$nextTick();

    const lightPreview = wrapper.findAll(".gif-theme-custom-preview img")[0];
    expect(lightPreview.attributes("src")).not.toBe("data:image/gif;base64,old-light");
    expect(lightPreview.attributes("src")).toMatch(/^blob:/);
  });

  it("renders a language switch and emits the selected language", async () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.25",
        updateAvailable: false,
        companionGifTheme: "ikun",
        language: "zh",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });

    expect(wrapper.find('[data-key="language"]').text()).toBe("语言 / Language");
    expect(wrapper.find('[data-key="language:zh"]').classes()).toContain("is-selected");
    const languageOptions = (wrapper.findAllComponents(dropdownStub)[2].props("options") as any[]).find((option) => option.key === "language").children;
    expect(languageOptions[0].icon).toBeTypeOf("function");
    expect(languageOptions[1].icon).toBeUndefined();
    expect(wrapper.find('[data-key="language:en"]').text()).toBe("English");

    await wrapper.find('[data-key="language:en"]').trigger("click");

    expect(wrapper.emitted("language")?.[0]).toEqual(["en", expect.any(HTMLElement)]);
  });

  it("uses a globe icon for the language menu group", () => {
    const source = readFileSync(resolve(__dirname, "../components/SettingsMenu.vue"), "utf8");

    expect(source).toContain("GlobeOutline");
    expect(source).toContain('key: "language"');
    expect(source).toMatch(/key:\s*"language"[\s\S]*?icon:\s*renderIcon\(GlobeOutline\)/);
  });

  it("uses Chinese as the language switch label while English is active", () => {
    const wrapper = mount(SettingsMenu, {
      props: {
        appVersion: "1.0.25",
        updateAvailable: false,
        companionGifTheme: "ikun",
        language: "en",
      },
      global: {
        stubs: {
          Dropdown: dropdownStub,
          NDropdown: dropdownStub,
          teleport: true,
          NBadge: { template: "<span><slot /></span>" },
          NButton: { template: "<button><slot /></button>" },
          NIcon: { template: "<span />" },
        },
      },
    });

    expect(wrapper.find('[data-key="language"]').text()).toBe("语言 / Language");
    expect(wrapper.find('[data-key="language:en"]').classes()).toContain("is-selected");
  });

  it("tags all header dropdown menus so a peeking hidden header stays open while hovering them", () => {
    const wrapper = mount(SettingsMenu, {
      props: { appVersion: "1.1.61", updateAvailable: false, companionGifTheme: "none" },
      global: { stubs: { NDropdown: dropdownStub, NBadge: { template: "<span><slot /></span>" }, NIcon: { template: "<span />" } } },
    });
    const dropdowns = wrapper.findAllComponents(dropdownStub);
    expect(dropdowns).toHaveLength(3);
    for (const dropdown of dropdowns) {
      const menuProps = dropdown.props("menuProps") as (() => Record<string, unknown>) | undefined;
      expect(typeof menuProps).toBe("function");
      expect(menuProps!()).toHaveProperty("data-header-peek-popup");
    }
  });
});
