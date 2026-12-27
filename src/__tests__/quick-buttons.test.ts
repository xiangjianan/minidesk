import { ruleBodies } from "./helpers/css-rules";
import { flushPromises, mount } from "@vue/test-utils";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import QuickButtons from "../components/QuickButtons.vue";
import {
  assignQuickTagColumn,
  buildVisibleQuickButtonGroups,
  computeQuickColumnCount,
  distributeQuickTagColumns,
  filterVisibleQuickButtonGroups,
  formatQuickCopiedPreview,
  groupQuickButtonsByColumn,
  hasOverloadedVisibleQuickButtonGroup,
  QUICK_BUTTON_OTHER_GROUP_ID,
  reorderQuickButton,
  toggleQuickHiddenVisibility,
} from "../state/quickButtons";
import { normalizeQuickTags } from "../state/storage/normalize";
import { globalSearchQuery, resetGlobalSearch, setGlobalSearch } from "../state/globalSearch";
import type { QuickButton } from "../types";
import { menuDropdownStub } from "./helpers/menu-dropdown-stub";

const buttonStub = {
  template: '<button v-bind="$attrs"><slot /></button>',
};

const checkboxStub = {
  props: ["checked"],
  emits: ["update:checked"],
  template: '<button class="checkbox-stub" type="button" :data-checked="checked ? \'true\' : \'false\'" @click="$emit(\'update:checked\', !checked)"><slot /></button>',
};

const inputStub = {
  methods: { focus(this: { $el: HTMLInputElement }) { this.$el.focus(); }, select(this: { $el: HTMLInputElement }) { this.$el.select(); } },
  props: ["value", "type"],
  emits: ["update:value"],
  template: `
    <textarea
      v-if="type === 'textarea'"
      v-bind="$attrs"
      :value="value"
      @input="$emit('update:value', $event.target.value)"
    />
    <input
      v-else
      v-bind="$attrs"
      :value="value"
      @input="$emit('update:value', $event.target.value)"
    />
  `,
};

const selectStub = {
  props: ["value", "options"],
  emits: ["update:value"],
  template: `
    <select
      v-bind="$attrs"
      :value="value"
      @change="$emit('update:value', $event.target.value)"
    >
      <option v-for="option in options.filter((item) => item.type !== 'divider')" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
  `,
};

const modalStub = {
  props: ["show", "title"],
  template: '<section v-if="show" class="quick-dialog"><h2>{{ title }}</h2><slot /></section>',
};

const persistentModalStub = {
  props: ["show", "title"],
  template: '<section class="quick-dialog" :data-show="show ? \'true\' : \'false\'"><h2>{{ title }}</h2><slot /></section>',
};

function mountQuickButtons(options: Partial<InstanceType<typeof QuickButtons>["$props"]> = {}) {
  return mount(QuickButtons, {
    props: {
      title: "快捷链接",
      buttons: [],
      showHidden: false,
      ...options,
    },
    global: {
      stubs: {
        Button: buttonStub,
        Checkbox: checkboxStub,
        Dropdown: menuDropdownStub,
        Icon: true,
        Input: inputStub,
        Modal: modalStub,
        Select: selectStub,
        NButton: buttonStub,
        NCheckbox: checkboxStub,
        NDropdown: menuDropdownStub,
        NIcon: true,
        NInput: inputStub,
        NModal: modalStub,
        NSelect: selectStub,
      },
    },
    attachTo: document.body,
  });
}

function mountQuickButtonsWithPersistentModal(options: Partial<InstanceType<typeof QuickButtons>["$props"]> = {}) {
  return mount(QuickButtons, {
    props: {
      title: "快捷链接",
      buttons: [],
      showHidden: false,
      ...options,
    },
    global: {
      stubs: {
        Button: buttonStub,
        Checkbox: checkboxStub,
        Dropdown: menuDropdownStub,
        Icon: true,
        Input: inputStub,
        Modal: persistentModalStub,
        Select: selectStub,
        NButton: buttonStub,
        NCheckbox: checkboxStub,
        NDropdown: menuDropdownStub,
        NIcon: true,
        NInput: inputStub,
        NModal: persistentModalStub,
        NSelect: selectStub,
      },
    },
    attachTo: document.body,
  });
}

async function openDialog(wrapper: ReturnType<typeof mountQuickButtons>) {
  await wrapper.findAll(".quick-tag-add-button")[0].trigger("click");
  await wrapper.vm.$nextTick();
}

function readSource(path: string): string {
  return readFileSync(resolve(__dirname, "..", path), "utf8");
}

describe("QuickButtons", () => {
  it("only enables quick group drag when more than one group is visible", async () => {
    const tags = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
    const wrapper = mountQuickButtons({ tags: tags.slice(0, 1) });
    expect(wrapper.get(".quick-tag-heading").attributes("draggable")).toBe("false");
    expect(wrapper.get(".quick-tag-heading").classes()).toContain("is-static");
    await wrapper.setProps({ tags });
    expect(wrapper.findAll(".quick-tag-heading").every((head) => head.attributes("draggable") === "true")).toBe(true);
    wrapper.unmount();
  });

  it("shows the inline add-button row only in empty groups to keep populated groups compact", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "first", title: "常用" }, { id: "last", title: "工作" }],
      buttons: [{ id: "one", title: "链接", value: "https://example.com", type: "link", hidden: false, tagId: "first" }],
    });
    try {
      expect(wrapper.find('[data-tag-id="first"] .quick-add-row').exists()).toBe(false);
      expect(wrapper.get('[data-tag-id="last"] .quick-add-row').text()).toContain("添加快捷按钮");
      await wrapper.setProps({ buttons: [
        { id: "one", title: "链接", value: "https://example.com", type: "link", hidden: false, tagId: "first" },
        { id: "two", title: "文本", value: "内容", type: "text", hidden: false, tagId: "last" },
      ] });
      expect(wrapper.find(".quick-add-row").exists()).toBe(false);
    } finally { wrapper.unmount(); }
  });

  it("opens the group's action dialog from its inline add row", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "work", title: "工作" }] });
    try {
      await wrapper.get('[data-tag-id="work"] .quick-add-row').trigger("click");
      await wrapper.findAll(".quick-form input")[0].setValue("动作");
      await wrapper.findAll(".quick-form input")[1].setValue("https://example.com");
      await wrapper.get("form").trigger("submit");
      expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ tagId: "work", tagTitle: "工作" });
    } finally { wrapper.unmount(); }
  });

  it("keeps the overflow scrollbar visible independently of hover", () => {
    const wrapper = mountQuickButtons();
    expect(wrapper.findComponent({ name: "Scrollbar" }).props("trigger")).toBe("none");
    wrapper.unmount();
  });

  it("keeps the panel title read-only without a rename menu", async () => {
    const wrapper = mountQuickButtons({ buttons: [] });
    await wrapper.get("#quick-title").trigger("dblclick");
    expect(wrapper.findComponent({ name: "EditableTitle" }).exists()).toBe(false);
    await wrapper.get("#quick-title").trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).not.toContain("重命名");
    expect(wrapper.emitted("titleUpdate")).toBeUndefined();
    wrapper.unmount();
  });
  it("renders legacy multi-column tags together in one column", async () => {
    const wrapper = mountQuickButtons({
      tags: [0, 1, 2].map((column) => ({ id: `tag-${column}`, title: `Tag ${column}`, column })),
      buttons: [0, 1, 2].map((column) => ({ id: `button-${column}`, title: `Action ${column}`, value: "https://example.com", type: "link" as const, hidden: false, tagId: `tag-${column}` })),
    });
    await flushPromises();
    expect(wrapper.findAll(".quick-tag-column")).toHaveLength(1);
    expect(wrapper.text()).toContain("Action 0");
    expect(wrapper.text()).toContain("Action 1");
    expect(wrapper.text()).toContain("Action 2");
    expect(wrapper.emitted("columnCountChange")).toBeUndefined();
    wrapper.unmount();
  });
  afterEach(() => {
    resetGlobalSearch();
    Object.assign(navigator, { clipboard: undefined });
  });

  it("does not measure unchanged buttons when a large group collapses", async () => {
    const tags = Array.from({ length: 6 }, (_, i) => ({ id: `tag-${i}`, title: `Tag ${i}`, collapsed: false }));
    const buttons = Array.from({ length: 600 }, (_, i) => ({ id: `button-${i}`, title: `Button ${i}`, value: `value-${i}`, type: "text" as const, hidden: false, tagId: `tag-${Math.floor(i / 100)}` }));
    const wrapper = mount(QuickButtons, {
      props: { title: "Quick", tags, buttons, showHidden: false },
      global: { stubs: { TransitionGroup: false, NIcon: true } },
    });
    let reads = 0;
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("quick-button")) reads++;
      return originalRect.call(this);
    });
    try {
      await wrapper.setProps({ tags: tags.map((tag, i) => ({ ...tag, collapsed: i === 0 })) });
      expect(reads).toBe(0);
      expect(wrapper.findAll(".quick-button")).toHaveLength(600);
      await wrapper.setProps({ buttons: buttons.map((button, i) => i === 0 ? { ...button, title: "Edited action", clicks: 7 } : button) });
      expect(wrapper.get('.quick-button[data-id="button-0"]').text()).toContain("Edited action");
      expect(wrapper.get('.quick-button[data-id="button-0"]').text()).not.toContain("×7");
    } finally {
      spy.mockRestore();
      wrapper.unmount();
    }
  });

  it("omits the search entry from the quick actions header", () => {
    const wrapper = mountQuickButtons({ tags: [], buttons: [] });
    expect(wrapper.find(".quick-search-toggle").exists()).toBe(false);
    expect(wrapper.find(".quick-search-input").exists()).toBe(false);
    wrapper.unmount();
  });

  it("filters buttons globally and force-expands matching groups while a query is active", async () => {
    setGlobalSearch("git");
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [
        { id: "a1", title: "GitHub", value: "https://github.com", type: "link", hidden: false, tagId: "tag-a" },
        { id: "a2", title: "部署", value: "deploy", type: "text", hidden: false, tagId: "tag-a" },
      ],
    });
    await wrapper.vm.$nextTick();
    const buttons = wrapper.findAll(".quick-button");
    expect(buttons.length).toBe(1);
    expect(buttons[0].attributes("title")).toBe("GitHub");
    // 命中时该组内容不收起
    expect(wrapper.find(".quick-tag-content.is-collapsed").exists()).toBe(false);
  });

  it("renders a count badge per tag group and a title tooltip per button", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [
        { id: "a1", title: "GitHub", value: "https://github.com", type: "link", hidden: false, tagId: "tag-a" },
        { id: "a2", title: "部署", value: "deploy", type: "text", hidden: false, tagId: "tag-a" },
      ],
    });
    await wrapper.vm.$nextTick();
    const counts = wrapper.findAll(".quick-tag-count");
    expect(counts.length).toBe(1);
    expect(counts[0].text()).toBe("2");
    const buttons = wrapper.findAll(".quick-button");
    expect(buttons[0].attributes("title")).toBe("GitHub");
    expect(buttons[0].find(".quick-button-label").exists()).toBe(true);
  });

  it("builds visible quick button groups in tag order with untagged buttons last", () => {
    const tags = [
      { id: "tag-a", title: "标签 A" },
      { id: "tag-b", title: "标签 B" },
      { id: "tag-empty", title: "空标签" },
    ];
    const buttons = [
      { id: "hidden", title: "Hidden", value: "hidden", type: "text" as const, hidden: true, tagId: "tag-a" },
      { id: "b", title: "B1", value: "b", type: "text" as const, hidden: false, tagId: "tag-b" },
      { id: "other", title: "Other", value: "other", type: "text" as const, hidden: false },
      { id: "a", title: "A1", value: "a", type: "text" as const, hidden: false, tagId: "tag-a" },
      { id: "orphan", title: "Orphan", value: "orphan", type: "text" as const, hidden: false, tagId: "missing" },
    ];

    const groups = buildVisibleQuickButtonGroups(buttons, tags, false, "其他");

    expect(groups.map((group) => [group.id, group.title, group.reorderable, group.buttons.map((button) => button.id)])).toEqual([
      ["tag-a", "标签 A", true, ["a"]],
      ["tag-b", "标签 B", true, ["b"]],
      ["tag-empty", "空标签", true, []],
      ["__other", "其他", false, ["other", "orphan"]],
    ]);
  });

  it("detects overloaded visible quick button groups while ignoring hidden buttons", () => {
    const tags = [{ id: "tag-a", title: "标签 A" }];
    const visibleButtons = Array.from({ length: 13 }, (_item, index) => ({
      id: `button-${index}`,
      title: `Button ${index}`,
      value: String(index),
      type: "text" as const,
      hidden: false,
      tagId: "tag-a",
    }));
    const hiddenButtons = Array.from({ length: 20 }, (_item, index) => ({
      id: `hidden-${index}`,
      title: `Hidden ${index}`,
      value: String(index),
      type: "text" as const,
      hidden: true,
      tagId: "tag-a",
    }));

    expect(hasOverloadedVisibleQuickButtonGroup([...visibleButtons, ...hiddenButtons], tags, 12)).toBe(true);
    expect(hasOverloadedVisibleQuickButtonGroup([...visibleButtons.slice(0, 12), ...hiddenButtons], tags, 12)).toBe(false);
  });

  it("组构建不为标签组携带 usagePercent（染色下沉到按钮级）", () => {
    const groups = buildVisibleQuickButtonGroups(
      [
        { id: "b1", title: "B1", value: "v", type: "text", hidden: false, tagId: "t1" },
        { id: "b2", title: "B2", value: "v", type: "text", hidden: false },
      ],
      [
        { id: "t1", title: "常用" },
        { id: "t2", title: "闲置" },
      ],
      false,
      "其他",
    );
    expect(groups[0]).toMatchObject({ id: "t1" });
    expect(groups[0]).not.toHaveProperty("usagePercent");
    expect(groups[2]).toMatchObject({ id: QUICK_BUTTON_OTHER_GROUP_ID });
    expect(groups[1]).not.toHaveProperty("usagePercent");
  });

  it("does not display legacy click counts", () => {
    const wrapper = mountQuickButtons({ buttons: [
      { id: "used", title: "Used", value: "a", type: "text", hidden: false, clicks: 10 },
    ] });
    expect(wrapper.find(".quick-button-clicks").exists()).toBe(false);
    expect(wrapper.get('[data-id="used"]').text()).toBe("Used");
    wrapper.unmount();
  });

  it("maps the measured quick panel width to a clamped column count", () => {
    expect(computeQuickColumnCount(0, 5)).toBe(1);
    expect(computeQuickColumnCount(639, 5)).toBe(1);
    expect(computeQuickColumnCount(640, 5)).toBe(2);
    expect(computeQuickColumnCount(960, 5)).toBe(3);
    // 列数永远不超过可见分组数。
    expect(computeQuickColumnCount(2000, 3)).toBe(3);
    expect(computeQuickColumnCount(2000, 1)).toBe(1);
  });

  it("buckets quick tag groups by pinned column and keeps the other group last", () => {
    const groups = [
      { id: "tag-a", title: "A", buttons: [], reorderable: true, collapsed: false, column: 0 },
      { id: "tag-b", title: "B", buttons: [], reorderable: true, collapsed: false, column: 1 },
      { id: "tag-c", title: "C", buttons: [], reorderable: true, collapsed: false, column: 0 },
      { id: QUICK_BUTTON_OTHER_GROUP_ID, title: "其他", buttons: [], reorderable: false, collapsed: false },
    ];

    const buckets = groupQuickButtonsByColumn(groups, 2);
    expect(buckets.map((bucket) => bucket.map((group) => group.id))).toEqual([
      ["tag-a", "tag-c"],
      ["tag-b", QUICK_BUTTON_OTHER_GROUP_ID],
    ]);

    // 超出当前列数的 column 被夹取回最后一列。
    expect(groupQuickButtonsByColumn([{ ...groups[1], column: 9 }], 2).map((bucket) => bucket.map((group) => group.id)))
      .toEqual([[], ["tag-b"]]);
  });

  it("distributes quick tags across columns and assigns dragged tags explicitly", () => {
    const tags = [
      { id: "tag-a", title: "A", column: 0 },
      { id: "tag-b", title: "B", column: 0 },
      { id: "tag-c", title: "C", column: 0 },
      { id: "tag-d", title: "D", column: 0 },
    ];

    const distributed = distributeQuickTagColumns(tags, 2);
    expect(distributed.map((tag) => tag.column)).toEqual([0, 0, 1, 1]);

    // 把 tag-a 拖到第 1 列的空白区：追加到该列末尾，其他标签不动。
    const assigned = assignQuickTagColumn(distributed, "tag-a", 1, null, false);
    expect(assigned.map((tag) => `${tag.id}:${tag.column}`)).toEqual([
      "tag-b:0",
      "tag-c:1",
      "tag-d:1",
      "tag-a:1",
    ]);
  });

  it("groups visible quick buttons by tag order and keeps untagged buttons under other", () => {
    const wrapper = mountQuickButtons({
      tags: [
        { id: "tag-a", title: "标签 A" },
        { id: "tag-b", title: "标签 B" },
      ],
      buttons: [
        { id: "b", title: "B1", value: "b", type: "text", hidden: false, tagId: "tag-b" },
        { id: "other", title: "未分类", value: "other", type: "text", hidden: false },
        { id: "a", title: "A1", value: "a", type: "text", hidden: false, tagId: "tag-a" },
      ],
    });

    expect(wrapper.findAll(".quick-tag-title").map((item) => item.text())).toEqual(["标签 A", "标签 B", "常用"]);
    expect(wrapper.findAll(".quick-tag-group").map((group) => group.findAll(".quick-button-label").map((button) => button.text()))).toEqual([
      ["A1"],
      ["B1"],
      ["未分类"],
    ]);

    wrapper.unmount();
  });

  it("adds from a list plus button without a list picker", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "work", title: "工作" }] });
    await wrapper.get(".quick-tag-add-button").trigger("click");
    expect(wrapper.find(".quick-tag-field").exists()).toBe(false);
    await wrapper.findAll(".quick-form input")[0].setValue("动作");
    await wrapper.findAll(".quick-form input")[1].setValue("https://example.com");
    await wrapper.get("form").trigger("submit");
    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ tagId: "work", tagTitle: "工作" });
    wrapper.unmount();
  });

  it("binds the heading plus to its exact list even when names coincide", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "one", title: "工作" }, { id: "two", title: "工作" }] });
    await wrapper.findAll(".quick-tag-add-button")[1].trigger("click");
    expect(wrapper.find(".quick-tag-field").exists()).toBe(false);
    await wrapper.findAll(".quick-form input")[0].setValue("动作");
    await wrapper.findAll(".quick-form input")[1].setValue("https://example.com");
    await wrapper.get("form").trigger("submit");
    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ tagId: "two" });
    wrapper.unmount();
  });

  it("keeps icons in both sizes and preserves pill actions", async () => {
    const wrapper = mountQuickButtons({ buttons: [
      { id: "a", title: "短标题", value: "v", type: "text", hidden: false, clicks: 3 },
      { id: "b", title: "很长的快捷动作标题用于截断", value: "https://example.com", type: "link", hidden: false },
    ] });
    expect(wrapper.findAll(".quick-button-icon")).toHaveLength(2);
    expect(wrapper.find(".quick-button-kind").exists()).toBe(false);
    await wrapper.setProps({ compact: true });
    expect(wrapper.findAll(".quick-button-icon")).toHaveLength(2);
    expect(wrapper.findAll(".quick-button-label").map(label => label.text())).toEqual(["短标题", "很长的快捷动作标题用于截断"]);
    expect(wrapper.find(".quick-button-clicks").exists()).toBe(false);
    await wrapper.get('.quick-button[data-id="a"]').trigger("click");
    expect(wrapper.emitted("copy")?.[0][0]).toBe("a");
    await wrapper.setProps({ compact: false });
    expect(wrapper.findAll(".quick-button-icon")).toHaveLength(2);
    wrapper.unmount();
  });

  it("marks the quick block compact and flips the size toggle menu label", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "a", title: "A", value: "v", type: "link", hidden: false }],
      compact: true,
    });

    expect(wrapper.get(".quick-block").classes()).toContain("is-compact");

    await wrapper.get(".quick-block").trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toContain("切换为大按钮");

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "切换为大按钮")?.trigger("click");
    expect(wrapper.emitted("toggleCompact")).toHaveLength(1);
    wrapper.unmount();
  });

  it("collapses a persisted quick tag and emits its toggle action", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作", collapsed: true }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
    });

    expect(wrapper.get(".quick-tag-content").classes()).toContain("is-collapsed");
    expect(wrapper.get(".quick-tag-content").attributes("aria-hidden")).toBe("true");
    expect(wrapper.get(".quick-tag-content").attributes()).toHaveProperty("inert");
    expect(wrapper.get(".quick-tag-collapse-button").element.nextElementSibling?.classList.contains("quick-tag-title")).toBe(true);
    expect(wrapper.get(".quick-tag-collapse-button").attributes("aria-expanded")).toBe("false");
    await wrapper.get(".quick-tag-collapse-button").trigger("click");
    expect(wrapper.emitted("toggleTagCollapsed")?.[0]).toEqual(["tag-work"]);
    wrapper.unmount();
  });

  it("collapses the Other group and emits the shared toggle action", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "other", title: "未分类", value: "v", type: "link", hidden: false }],
      otherCollapsed: true,
    });

    expect(wrapper.get(".quick-tag-title").text()).toBe("常用");
    expect(wrapper.get(".quick-tag-content").classes()).toContain("is-collapsed");
    expect(wrapper.get(".quick-tag-content").attributes("aria-hidden")).toBe("true");
    expect(wrapper.get(".quick-tag-collapse-button").attributes("aria-expanded")).toBe("false");
    await wrapper.get(".quick-tag-collapse-button").trigger("click");
    expect(wrapper.emitted("toggleTagCollapsed")?.[0]).toEqual(["__other"]);
    wrapper.unmount();
  });

  it("closes a tag context menu on the first outside click within its heading", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "work", title: "工作" }], buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "work", hidden: false }] });
    await wrapper.get(".quick-tag-heading").trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").length).toBeGreaterThan(0);
    await wrapper.get(".quick-tag-title").trigger("pointerdown");
    expect(wrapper.findAll(".dropdown-option")).toHaveLength(0);
    wrapper.unmount();
  });

  it("extends the area menu with tag movement and deletion", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
      moveTargets: [{ id: "ws-2", title: "生活", lists: [] }],
    });

    await wrapper.get(".quick-tag-heading").trigger("contextmenu");

    const topLevelLabels = wrapper.findAll(".dropdown-option")
      .filter((option) => !String(option.attributes("data-key") ?? "").startsWith("color:") && option.attributes("data-key") !== "color-divider")
      .map((option) => option.text());
    expect(topLevelLabels).toEqual(["新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "查看隐藏", "移动到空间", "生活", "删除分组"]);

    expect(wrapper.find('[data-key="create-list"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("omits add only from the list ellipsis while retaining context-menu actions", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
    });
    await wrapper.get(".quick-tag-heading").trigger("contextmenu");
    const labels = () => wrapper.findAll(".dropdown-option").map(option => option.text());
    const expected = labels();
    await wrapper.get(".quick-tag-group .quick-buttons").trigger("contextmenu");
    expect(labels()).toEqual(expected);
    await wrapper.get(".quick-tag-menu-button").trigger("click");
    expect(labels()).toEqual(expected.filter(label => label !== "新增"));
    await wrapper.get(".quick-block").trigger("contextmenu");
    expect(labels()).not.toContain("删除分组");
    wrapper.unmount();
  });

  it("toggles hidden actions only in the selected tag and retains visibility after normalization", async () => {
    const workspace = { quickTags: [{ id: "a", title: "A" }, { id: "b", title: "B" }], showHiddenQuickButtons: false };
    const buttons: QuickButton[] = ["a", "b"].flatMap(tagId => [
      { id: tagId, title: tagId, value: "v", type: "text", hidden: false, tagId },
      { id: `${tagId}-hidden`, title: `${tagId}-hidden`, value: "v", type: "text", hidden: true, tagId },
    ]);
    const wrapper = mountQuickButtons({ tags: workspace.quickTags, buttons });
    const openTag = (id: string) => wrapper.get(`[data-tag-id="${id}"] .quick-tag-heading`).trigger("contextmenu");
    try {
      await openTag("a");
      await wrapper.get('[data-key="toggle-show-hidden"]').trigger("click");
      expect(wrapper.emitted("toggleShowHidden")?.[0]).toEqual(["a"]);
      toggleQuickHiddenVisibility(workspace, "a");
      await wrapper.setProps({ tags: normalizeQuickTags(JSON.parse(JSON.stringify(workspace.quickTags))) });
      expect(wrapper.findAll(".quick-button").map(button => button.text()).join(" ")).toContain("a-hidden");
      expect(wrapper.findAll(".quick-button").map(button => button.text()).join(" ")).not.toContain("b-hidden");
      await openTag("b");
      expect(wrapper.get('[data-key="toggle-show-hidden"]').text()).toBe("查看隐藏");
      await openTag("a");
      expect(wrapper.get('[data-key="toggle-show-hidden"]').text()).toBe("收起隐藏");
      toggleQuickHiddenVisibility(workspace, "a");
      expect(buildVisibleQuickButtonGroups(buttons, normalizeQuickTags(workspace.quickTags), false, "其他").map(group => group.buttons.length)).toEqual([1, 1]);
      toggleQuickHiddenVisibility(workspace);
      expect(buildVisibleQuickButtonGroups(buttons, workspace.quickTags, workspace.showHiddenQuickButtons, "其他").map(group => group.buttons.length)).toEqual([2, 2]);
      toggleQuickHiddenVisibility(workspace, "b");
      expect(buildVisibleQuickButtonGroups(buttons, normalizeQuickTags(workspace.quickTags), true, "其他").map(group => group.buttons.length)).toEqual([2, 1]);
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps size switching in the area menu and out of list menus", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
      compact: true,
    });
    const openMenu = () => wrapper.get(".quick-tag-heading").trigger("contextmenu");
    await openMenu();
    const topLevelLabels = wrapper.findAll(".dropdown-option")
      .filter((option) => !String(option.attributes("data-key") ?? "").startsWith("color:") && option.attributes("data-key") !== "color-divider")
      .map(option => option.text());
    expect(topLevelLabels).toEqual([
      "新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "查看隐藏", "删除分组",
    ]);
    expect(wrapper.find('[data-key="toggle-tag-collapsed"]').exists()).toBe(false);
    await wrapper.get('[data-key="toggle-show-hidden"]').trigger("click");
    expect(wrapper.emitted("toggleShowHidden")).toHaveLength(1);
    await wrapper.setProps({ showHidden: true });
    await openMenu();
    expect(wrapper.get('[data-key="toggle-show-hidden"]').text()).toBe("收起隐藏");
    expect(wrapper.find('[data-key="toggle-compact"]').exists()).toBe(false);
    await wrapper.get(".quick-tag-menu-button").trigger("click");
    expect(wrapper.find('[data-key="toggle-compact"]').exists()).toBe(false);
    await wrapper.get(".quick-menu-button").trigger("click");
    expect(wrapper.get('[data-key="toggle-compact"]').text()).toBe("切换为大按钮");
    await wrapper.get('[data-key="toggle-compact"]').trigger("click");
    expect(wrapper.emitted("toggleCompact")).toHaveLength(1);
    await openMenu();
    expect(wrapper.find('[data-key="manage-tags"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([".quick-menu-button", ".quick-tag-menu-button"])("toggles the menu with repeated clicks on %s", async selector => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
    });
    const trigger = wrapper.get(selector);
    await trigger.trigger("click");
    expect(wrapper.find(".dropdown-option").exists()).toBe(true);
    await trigger.trigger("click");
    expect(wrapper.find(".dropdown-option").exists()).toBe(false);
    await trigger.trigger("click");
    expect(wrapper.find(".dropdown-option").exists()).toBe(true);
    wrapper.unmount();
  });

  it("labels the group actions and only expands the menu button for the active group", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "a", title: "常用" }, { id: "b", title: "用于项目归档的快捷按钮" }],
      buttons: [{ id: "btn", title: "内容", type: "text", value: "text", tagId: "a", hidden: false }],
    });
    const menus = wrapper.findAll(".quick-tag-menu-button");
    const expanded = () => menus.map(button => button.attributes("aria-expanded"));
    const add = wrapper.get(".quick-tag-add-button");
    expect(wrapper.get('[data-tag-id="b"] .quick-tag-title').attributes("title")).toBe("用于项目归档的快捷按钮");
    expect(add.attributes("title")).toBe("添加快捷按钮");
    await wrapper.setProps({ language: "en" });
    expect(add.attributes("title")).toBe("Add button");
    expect(add.attributes("aria-label")).toBe(add.attributes("title"));
    expect(menus[0].attributes("aria-haspopup")).toBe("menu");
    expect(expanded()).toEqual(["false", "false"]);
    await menus[0].trigger("click");
    expect(expanded()).toEqual(["true", "false"]);
    await menus[0].trigger("click");
    expect(expanded()).toEqual(["false", "false"]);
    await wrapper.get('[data-tag-id="b"] .quick-tag-heading').trigger("contextmenu");
    expect(expanded()).toEqual(["false", "true"]);
    await wrapper.get(".quick-button").trigger("contextmenu");
    expect(expanded()).toEqual(["false", "false"]);
    await wrapper.get(".quick-menu-button").trigger("click");
    expect(expanded()).toEqual(["false", "false"]);
    wrapper.unmount();
  });

  it("emits deleteTagWithButtons from the tag heading menu", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }, { id: "general", title: "常用" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
      moveTargets: [{ id: "ws-2", title: "生活", lists: [] }],
    });

    await wrapper.get(".quick-tag-heading").trigger("contextmenu");

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "删除分组")?.trigger("click");
    expect(wrapper.emitted("deleteTagWithButtons")?.[0]).toEqual(["tag-work", expect.any(HTMLElement)]);
    wrapper.unmount();
  });

  it("opens rename modal and separates card color menu for the selected heading", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "tag-a", title: "甲" }, { id: "tag-b", title: "乙", backgroundColor: "#80aed5" }] });
    await wrapper.findAll(".quick-tag-heading")[1].trigger("contextmenu");
    await wrapper.get('[data-key="edit-tag"]').trigger("click");
    expect(wrapper.get(".quick-list-dialog").text()).toContain("重命名");
    expect(wrapper.find(".quick-list-dialog .quick-list-colors").exists()).toBe(false);
    expect((wrapper.get(".quick-list-dialog input").element as HTMLInputElement).value).toBe("乙");
    await wrapper.get(".quick-list-dialog input").setValue("丙");
    await wrapper.get(".quick-list-dialog form").trigger("submit");
    expect(wrapper.emitted("saveTag")?.[0]).toEqual([{ id: "tag-b", title: "丙", backgroundColor: "#80aed5" }]);

    await wrapper.findAll(".quick-tag-heading")[1].trigger("contextmenu");
    await wrapper.get('[data-key="color:clear"]').trigger("click");
    expect(wrapper.emitted("saveTag")?.[1]).toEqual([{ id: "tag-b", title: "乙", backgroundColor: null }]);
    wrapper.unmount();
  });

  it("does not focus any rename input when tag management opens from the panel menu", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "甲" }, { id: "tag-b", title: "乙" }],
    });

    await wrapper.get(".quick-menu-button").trigger("click");
    await wrapper.get('.dropdown-option[data-key="create-list"]').trigger("click");
    await wrapper.vm.$nextTick();

    const rowInputs = wrapper.findAll(".quick-tag-manager-row .quick-tag-name-input");
    expect(rowInputs.map((input) => input.element)).not.toContain(document.activeElement);
    wrapper.unmount();
  });

  it("does not start tag renaming when the collapse icon is double-clicked", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
    });

    await wrapper.get(".quick-tag-collapse-button").trigger("dblclick");

    expect(wrapper.find(".quick-tag-title-input").exists()).toBe(false);
    expect(wrapper.get(".quick-tag-title").text()).toBe("工作");
    wrapper.unmount();
  });

  it("defines a height and opacity transition for tag content", () => {
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    expect(styles).toMatch(/\.quick-tag-content\s*\{[^}]*display:\s*grid[^}]*grid-template-rows:\s*1fr[^}]*transition:/s);
    expect(styles).toMatch(/\.quick-tag-heading \+ \.quick-tag-content\s*\{[^}]*margin-top:\s*2px/s);
    expect(styles).toMatch(/\.quick-tag-content\.is-collapsed\s*\{[^}]*grid-template-rows:\s*0fr[^}]*margin-top:\s*0[^}]*opacity:\s*0/s);
    expect(styles).toMatch(/\.quick-tag-group\s*\{[^}]*gap:\s*0/s);
    expect(styles).toMatch(/\.quick-tag-groups\s*\{[^}]*gap:\s*3px/s);
    expect(styles).toMatch(/\.quick-tag-clip > \.quick-buttons\s*\{[^}]*flex:\s*0 0 auto/s);
    expect(styles).toMatch(/\.quick-tag-clip > \.quick-buttons\s*\{[^}]*padding-top:\s*4px/s);
    expect(styles).toMatch(/\.quick-tag-clip > \.quick-buttons\s*\{[^}]*padding-bottom:\s*6px/s);
    expect(styles).not.toMatch(/\.quick-tag-content\.is-collapsed > \.quick-buttons\s*\{[^}]*padding-top:\s*0/s);
  });

  it("keeps externally revealed hidden actions dimmed during their enter transition", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "hidden", title: "Hidden", value: "v", type: "text", hidden: true }],
      showHidden: false,
    });
    await wrapper.setProps({ showHidden: true });
    await wrapper.vm.$nextTick();
    expect(wrapper.get(".quick-button").classes()).toContain("is-hidden");
    const styles = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    expect(styles).toMatch(/\.quick-button\.is-hidden\s*\{[^}]*opacity:\s*0\.42\s*!important/s);
    wrapper.unmount();
  });

  it("keeps an edited action in its current list without showing grouping controls", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "work", title: "工作" }], buttons: [{ id: "a", title: "动作", value: "v", type: "text", tagId: "work", hidden: false }] });
    await wrapper.get(".quick-button").trigger("contextmenu");
    await wrapper.get('[data-key="edit"]').trigger("click");
    expect(wrapper.find(".quick-tag-field").exists()).toBe(false);
    expect(wrapper.find(".quick-tag-new-inline-input").exists()).toBe(false);
    await wrapper.get("form").trigger("submit");
    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ id: "a", tagId: "work" });
    wrapper.unmount();
  });

  it("disables deleting the final list", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "general", title: "常用" }] });
    await wrapper.get(".quick-tag-heading").trigger("contextmenu");
    await wrapper.get('[data-key="delete-tag"]').trigger("click");
    expect(wrapper.emitted("deleteTagWithButtons")).toBeUndefined();
    wrapper.unmount();
  });

  it("keeps the tag manager layout from creating horizontal scrolling", () => {
    const styles = readSource("styles.css");

    expect(styles).toMatch(/\.quick-tag-manager\s*\{[^}]*overflow-x: hidden/s);
    expect(styles).toMatch(/\.quick-tag-manager-list\s*\{[^}]*overflow-x: hidden/s);
    expect(ruleBodies(styles, ".quick-tag-manager-row").join("\n")).toContain("min-width: 0");
    expect(styles).toMatch(/\.quick-tag-manager-body\s*\{[^}]*padding: 3px/s);
    expect(styles).toMatch(/\.quick-tag-add-row\s*\{[^}]*padding: 3px/s);
  });

  it("emits a tag column assignment when a quick tag heading is dropped on another tag", async () => {
    const wrapper = mountQuickButtons({
      tags: [
        { id: "tag-a", title: "标签 A" },
        { id: "tag-b", title: "标签 B" },
      ],
      buttons: [
        { id: "a", title: "A1", value: "a", type: "text", hidden: false, tagId: "tag-a" },
        { id: "b", title: "B1", value: "b", type: "text", hidden: false, tagId: "tag-b" },
      ],
    });

    await wrapper.findAll(".quick-tag-heading")[0].trigger("dragstart");
    await wrapper.findAll(".quick-tag-heading")[1].trigger("drop");

    expect(wrapper.emitted("assignTagColumn")?.[0]).toEqual(["tag-a", 0, "tag-b", true]);
    const heading = wrapper.findAll(".quick-tag-heading")[1];
    const bounds = vi.spyOn(heading.element, "getBoundingClientRect").mockReturnValue({ top: 100, height: 42 } as DOMRect);
    await wrapper.findAll(".quick-tag-heading")[0].trigger("dragstart");
    await heading.trigger("drop", { clientY: 135 });
    expect(wrapper.emitted("assignTagColumn")?.[1]).toEqual(["tag-a", 0, "tag-b", false]);
    bounds.mockRestore();


    wrapper.unmount();
  });

  it("emits a tag move when a quick button is dropped on another tag heading", async () => {
    const wrapper = mountQuickButtons({
      tags: [
        { id: "tag-a", title: "标签 A" },
        { id: "tag-b", title: "标签 B" },
      ],
      buttons: [
        { id: "a", title: "A1", value: "a", type: "text", hidden: false, tagId: "tag-a" },
        { id: "b", title: "B1", value: "b", type: "text", hidden: false, tagId: "tag-b" },
      ],
    });

    await wrapper.findAll(".quick-button")[0].trigger("dragstart");
    await wrapper.findAll(".quick-tag-heading")[1].trigger("drop");

    expect(wrapper.emitted("moveToTag")?.[0]).toEqual(["a", "tag-b"]);

    wrapper.unmount();
  });

  it("emits a tag move when a quick button is dropped on another tag area", async () => {
    const wrapper = mountQuickButtons({
      tags: [
        { id: "tag-a", title: "标签 A" },
        { id: "tag-b", title: "标签 B" },
      ],
      buttons: [
        { id: "a", title: "A1", value: "a", type: "text", hidden: false, tagId: "tag-a" },
        { id: "b", title: "B1", value: "b", type: "text", hidden: false, tagId: "tag-b" },
      ],
    });

    await wrapper.findAll(".quick-button")[0].trigger("dragstart");
    await wrapper.findAll(".quick-tag-group")[1].trigger("drop");

    expect(wrapper.emitted("moveToTag")?.[0]).toEqual(["a", "tag-b"]);

    wrapper.unmount();
  });

  it("emits an untagged move when a quick button is dropped on the other tag area", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "标签 A" }],
      buttons: [
        { id: "a", title: "A1", value: "a", type: "text", hidden: false, tagId: "tag-a" },
        { id: "other", title: "未分类", value: "other", type: "text", hidden: false },
      ],
    });

    await wrapper.findAll(".quick-button")[0].trigger("dragstart");
    await wrapper.findAll(".quick-tag-group")[1].trigger("drop");

    expect(wrapper.emitted("moveToTag")?.[0]).toEqual(["a", undefined]);

    wrapper.unmount();
  });

  it("exports quick action content for copying to the notebook while retaining internal moves", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "a", title: "标题", value: "按钮实际内容", type: "text", hidden: false }],
    });
    const dataTransfer = { effectAllowed: "", dropEffect: "", setData: vi.fn(), types: ["application/x-quick-text"] };
    await wrapper.get(".quick-button").trigger("dragstart", { dataTransfer });
    expect(dataTransfer.effectAllowed).toBe("copyMove");
    expect(dataTransfer.setData).toHaveBeenCalledWith("application/x-quick-text", "按钮实际内容");
    await wrapper.get(".quick-block").trigger("dragover", { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("move");
    wrapper.unmount();
  });

  it.each(["area", "group", "button"])("copies a reminder into a quick action when dropped on the %s", async (target) => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "a", title: "A", value: "a", type: "text", hidden: false, tagId: "tag-work" }],
    });
    const dataTransfer = {
      types: ["application/x-todo-id", "application/x-todo-text"],
      files: [],
      dropEffect: "none",
      getData: (type: string) => type === "application/x-todo-text" ? "需要处理的提醒" : "",
    };
    const dropTarget = wrapper.get(target === "area" ? ".quick-block" : target === "group" ? ".quick-tag-group" : ".quick-button");
    await dropTarget.trigger("dragover", { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("copy");
    expect(wrapper.get(".quick-tag-group").classes().includes("drag-hover")).toBe(true);
    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");
    await dropTarget.trigger("drop", { dataTransfer });
    expect(wrapper.emitted("save")).toEqual([[{
      title: "需要处理的提醒", value: "需要处理的提醒", type: "text",
      tagTitle: target !== "area" ? "工作" : undefined,
    }]]);
    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");
    wrapper.unmount();
  });

  it.each([true, false])("highlights the first list over blank space (existing other group: %s)", async (hasOther) => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "work", title: "工作" }],
      buttons: [
        { id: "a", title: "A", value: "a", type: "text", hidden: false, tagId: "work" },
        ...(hasOther ? [{ id: "b", title: "B", value: "b", type: "text" as const, hidden: false }] : []),
      ],
    });
    const dataTransfer = { types: ["text/plain"], getData: () => "记事本文字" };
    await wrapper.get('[data-tag-id="work"]').trigger("dragover", { dataTransfer });
    await wrapper.get(".quick-block").trigger("dragover", { dataTransfer });
    expect(wrapper.get('[data-tag-id="work"]').classes()).toContain("drag-hover");
    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");
    await wrapper.get(".quick-block").trigger("drop", { dataTransfer });
    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ value: "记事本文字", tagTitle: undefined });
    expect(wrapper.findAll(".quick-tag-group.drag-hover")).toHaveLength(0);
    if (!hasOther) expect(wrapper.find('[data-tag-id="__other"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("uses the sort target border only for a collapsed text drop target", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "first", title: "工作", collapsed: true }, { id: "second", title: "生活", collapsed: false }], buttons: [] });
    const dataTransfer = { types: ["text/plain"], getData: () => "文字" };
    const closed = wrapper.get('[data-tag-id="first"] .quick-tag-heading');
    const open = wrapper.get('[data-tag-id="second"] .quick-tag-heading');
    await closed.trigger("dragover", { dataTransfer });
    expect(closed.classes()).toContain("is-sort-drop-target");
    await open.trigger("dragover", { dataTransfer });
    expect(closed.classes()).not.toContain("is-sort-drop-target");
    expect(open.classes()).not.toContain("is-sort-drop-target");
    wrapper.unmount();
  });

  it("highlights only the target tag and keeps the highlight when moving between its children", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "first", title: "工作" }, { id: "second", title: "生活" }],
      buttons: [
        { id: "a", title: "A", value: "a", type: "text", hidden: false, tagId: "first" },
        { id: "b", title: "B", value: "b", type: "text", hidden: false, tagId: "second" },
      ],
    });
    const groups = wrapper.findAll(".quick-tag-group");
    const dataTransfer = { types: ["text/plain"], getData: () => "笔记文字" };
    await groups[0].get(".quick-tag-heading").trigger("dragover", { dataTransfer });
    expect(groups[0].classes()).toContain("drag-hover");
    expect(groups[1].classes()).not.toContain("drag-hover");
    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");
    await groups[0].get(".quick-tag-heading").trigger("dragleave", { relatedTarget: groups[0].get(".quick-tag-content").element });
    expect(groups[0].classes()).toContain("drag-hover");
    await groups[1].trigger("dragover", { dataTransfer });
    expect(groups[0].classes()).not.toContain("drag-hover");
    expect(groups[1].classes()).toContain("drag-hover");
    await groups[1].trigger("dragleave", { relatedTarget: null });
    expect(wrapper.findAll(".quick-tag-group.drag-hover")).toHaveLength(0);
    wrapper.unmount();
  });

  it("accepts an external text/plain drop and creates a text quick button", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "a", title: "A", value: "a", type: "text", hidden: false }],
    });
    const dataTransfer = {
      types: ["text/plain"],
      files: [],
      getData: (type: string) => (type === "text/plain" ? "随便一段文字" : ""),
    };

    await wrapper.get(".quick-block").trigger("dragover", { dataTransfer });
    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");

    await wrapper.get(".quick-block").trigger("drop", { dataTransfer });

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "随便一段文字",
      value: "随便一段文字",
      type: "text",
    });

    wrapper.unmount();
  });

  it("creates an app quick button when a custom URL scheme is dropped", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "a", title: "A", value: "a", type: "text", hidden: false }],
    });
    const dataTransfer = {
      types: ["text/plain"],
      files: [],
      getData: (type: string) => (type === "text/plain" ? "wechat://chat" : ""),
    };

    await wrapper.get(".quick-block").trigger("drop", { dataTransfer });

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "wechat://chat",
      value: "wechat://chat",
      type: "app",
    });

    wrapper.unmount();
  });

  it("creates a link quick button when a URL is pasted from the list context menu", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("https://example.com/page"), writeText: vi.fn() } });
    const wrapper = mountQuickButtons({ buttons: [], tags: [{ id: "work", title: "工作" }] });

    await wrapper.get(".quick-tag-heading").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();
    await wrapper.vm.$nextTick();

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "example.com",
      value: "https://example.com/page",
      type: "link",
    });

    wrapper.unmount();
  });

  it("uses the first 25 characters when a pasted URL cannot be parsed", async () => {
    const value = "https://[invalid-url-with-a-long-path";
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue(value) } });
    const wrapper = mountQuickButtons({ buttons: [], tags: [{ id: "work", title: "工作" }] });

    await wrapper.get(".quick-tag-heading").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await flushPromises();

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: value.slice(0, 25), value, type: "link",
    });
    wrapper.unmount();
  });

  it("creates a text quick button when plain text is pasted from the list context menu", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue("一段普通文本"), writeText: vi.fn() } });
    const wrapper = mountQuickButtons({ buttons: [], tags: [{ id: "work", title: "工作" }] });

    await wrapper.get(".quick-tag-heading").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "粘贴")?.trigger("click");
    await Promise.resolve();
    await wrapper.vm.$nextTick();

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "一段普通文本",
      value: "一段普通文本",
      type: "text",
    });

    wrapper.unmount();
  });

  it("accepts an external text/uri-list drop without text/plain (Windows drag scenario)", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "a", title: "A", value: "a", type: "text", hidden: false }],
    });
    const dataTransfer = {
      types: ["text/uri-list"],
      files: [],
      getData: (type: string) => (type === "text/uri-list" ? "https://example.com/page" : ""),
    };

    await wrapper.get(".quick-block").trigger("dragover", { dataTransfer });
    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");

    await wrapper.get(".quick-block").trigger("drop", { dataTransfer });

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "example.com",
      value: "https://example.com/page",
      type: "link",
    });

    wrapper.unmount();
  });

  it("creates a tagged quick button when external text is dropped on a tag group", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [
        { id: "tagged", title: "T", value: "t", type: "text", hidden: false, tagId: "tag-work" },
        { id: "other", title: "未分类", value: "o", type: "text", hidden: false },
      ],
    });
    const dataTransfer = {
      types: ["text/uri-list"],
      files: [],
      getData: (type: string) => (type === "text/uri-list" ? "https://example.com/page" : ""),
    };

    await wrapper.findAll(".quick-tag-group")[0].trigger("drop", { dataTransfer });

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "example.com",
      value: "https://example.com/page",
      type: "link",
      tagTitle: "工作",
    });

    wrapper.unmount();
  });

  it("creates an untagged quick button when external text is dropped on the other group", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [
        { id: "tagged", title: "T", value: "t", type: "text", hidden: false, tagId: "tag-work" },
        { id: "other", title: "未分类", value: "o", type: "text", hidden: false },
      ],
    });
    const dataTransfer = {
      types: ["text/plain"],
      files: [],
      getData: (type: string) => (type === "text/plain" ? "一段外部文字" : ""),
    };

    await wrapper.findAll(".quick-tag-group")[1].trigger("drop", { dataTransfer });

    const savePayload = wrapper.emitted("save")?.[0][0] as Record<string, unknown>;
    expect(savePayload).toMatchObject({ title: "一段外部文字", value: "一段外部文字", type: "text" });
    expect(savePayload.tagTitle).toBeUndefined();

    wrapper.unmount();
  });

  it("clears the tag background after an external text drop on a tag group", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "tagged", title: "T", value: "t", type: "text", hidden: false, tagId: "tag-work" }],
    });
    const dataTransfer = {
      types: ["text/plain"],
      files: [],
      getData: (type: string) => (type === "text/plain" ? "外部文字" : ""),
    };

    await wrapper.get(".quick-tag-group").trigger("dragover", { dataTransfer });
    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");

    expect(wrapper.get(".quick-tag-group").classes()).toContain("drag-hover");
    await wrapper.findAll(".quick-tag-group")[0].trigger("drop", { dataTransfer });
    expect(wrapper.get(".quick-tag-group").classes()).not.toContain("drag-hover");

    expect(wrapper.get(".quick-block").classes()).not.toContain("drag-hover");

    wrapper.unmount();
  });

  it("emits a declutter prompt when one quick tag has more than twelve visible buttons", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: Array.from({ length: 13 }, (_, index) => ({
        id: `quick-${index}`,
        title: `按钮 ${index + 1}`,
        value: `https://example.com/${index}`,
        type: "link" as const,
        hidden: false,
        tagId: "tag-work",
      })),
    });

    await wrapper.get(".quick-block").trigger("click");

    expect(wrapper.emitted("declutter")?.[0]).toEqual([expect.any(HTMLElement)]);

    wrapper.unmount();
  });

  it("emits a declutter prompt when the other quick tag has more than twelve visible buttons", async () => {
    const wrapper = mountQuickButtons({
      buttons: Array.from({ length: 13 }, (_, index) => ({
        id: `quick-${index}`,
        title: `按钮 ${index + 1}`,
        value: `https://example.com/${index}`,
        type: "link" as const,
        hidden: false,
      })),
    });

    await wrapper.get(".quick-block").trigger("click");

    expect(wrapper.emitted("declutter")?.[0]).toEqual([expect.any(HTMLElement)]);

    wrapper.unmount();
  });

  it("does not show a declutter prompt when more than twelve visible quick buttons are split across tags", async () => {
    const wrapper = mountQuickButtons({
      tags: [
        { id: "tag-a", title: "标签 A" },
        { id: "tag-b", title: "标签 B" },
      ],
      buttons: [
        ...Array.from({ length: 7 }, (_, index) => ({
          id: `a-${index}`,
          title: `A ${index + 1}`,
          value: `https://example.com/a/${index}`,
          type: "link" as const,
          hidden: false,
          tagId: "tag-a",
        })),
        ...Array.from({ length: 7 }, (_, index) => ({
          id: `b-${index}`,
          title: `B ${index + 1}`,
          value: `https://example.com/b/${index}`,
          type: "link" as const,
          hidden: false,
          tagId: "tag-b",
        })),
      ],
    });

    await wrapper.get(".quick-block").trigger("click");

    expect(wrapper.emitted("declutter")).toBeUndefined();
    expect(wrapper.emitted("guide")?.[0]).toEqual(["quickButtons", expect.any(HTMLElement)]);

    wrapper.unmount();
  });

  it("ignores hidden quick buttons when deciding whether to show the declutter prompt", async () => {
    const wrapper = mountQuickButtons({
      buttons: [
        ...Array.from({ length: 12 }, (_, index) => ({
          id: `quick-${index}`,
          title: `按钮 ${index + 1}`,
          value: `https://example.com/${index}`,
          type: "link" as const,
          hidden: false,
        })),
        { id: "hidden", title: "隐藏", value: "https://example.com/hidden", type: "link" as const, hidden: true },
      ],
    });

    await wrapper.get(".quick-block").trigger("click");

    expect(wrapper.emitted("declutter")).toBeUndefined();

    wrapper.unmount();
  });

  it("keeps the add/edit dialog open when clicking outside the modal card", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    expect(wrapper.find(".quick-dialog").exists()).toBe(true);

    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await wrapper.vm.$nextTick();

    expect(wrapper.find(".quick-dialog").exists()).toBe(true);

    wrapper.unmount();
  });

  it("closes the add dialog without saving when cancel is clicked", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    expect(wrapper.findAll(".dialog-actions button").map(button => button.text())).toEqual(["取消", "保存"]);
    await wrapper.get(".quick-dialog-cancel").trigger("click");

    expect(wrapper.find(".quick-dialog").exists()).toBe(false);
    expect(wrapper.emitted("save")).toBeUndefined();
    wrapper.unmount();
  });

  it("does not save a quick link when the title is empty", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-form input")[1].setValue("https://example.com");
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")).toBeUndefined();
    expect(wrapper.find(".quick-dialog").exists()).toBe(true);

    wrapper.unmount();
  });

  it("does not save a quick link when the link text is empty", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-form input")[0].setValue("示例链接");
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")).toBeUndefined();
    expect(wrapper.find(".quick-dialog").exists()).toBe(true);

    wrapper.unmount();
  });

  it("shows mutually exclusive link, text, API, and app type segments with link selected by default", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);

    const options = wrapper.findAll(".quick-type-segment");
    expect(wrapper.findAll(".quick-form input")[0].attributes("placeholder")).toBe("输入按钮名称");
    expect(wrapper.findAll(".quick-form input")[1].attributes("placeholder")).toBe("输入链接地址");
    expect(options.map((option) => option.text())).toEqual(["链接", "复制文本", "打开应用", "接口调用"]);
    expect(options.map((option) => option.attributes("aria-checked"))).toEqual(["true", "false", "false", "false"]);
    expect(wrapper.get(".quick-form").text()).toContain("链接地址");

    await options[1].trigger("click");
    expect(wrapper.get(".quick-form").text()).toContain("要复制的文字");
    expect(wrapper.get(".quick-form textarea").attributes("placeholder")).toBe("输入要复制的文字");

    await options[2].trigger("click");
    expect(wrapper.get(".quick-form").text()).toContain("应用协议");
    expect(wrapper.findAll(".quick-form input")[1].attributes("placeholder")).toBe("输入应用协议");

    await options[3].trigger("click");
    await wrapper.vm.$nextTick();

    expect(options.map((option) => option.attributes("aria-checked"))).toEqual(["false", "false", "false", "true"]);
    expect(wrapper.get(".quick-form").text()).toContain("请求链接");
    expect(wrapper.findAll(".quick-form input")[1].attributes("placeholder")).toBe("输入请求链接");

    wrapper.unmount();
  });

  it("fills the title and scheme when an app preset is selected", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-type-segment")[2].trigger("click");
    await wrapper.get(".quick-app-preset-select").setValue("wechat://");
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "微信",
      value: "wechat://",
      type: "app",
    });

    wrapper.unmount();
  });

  it("syncs the title with the shortcut name while creating an app action", async () => {
    const wrapper = mountQuickButtons();
    await openDialog(wrapper);
    await wrapper.findAll(".quick-type-segment")[2].trigger("click");
    await wrapper.get(".quick-app-preset-select").setValue("shortcuts://run-shortcut?name=");
    const inputs = wrapper.findAll(".quick-form input");
    await inputs[1].setValue("shortcuts://run-shortcut?name=打开购物列表");
    expect((inputs[0].element as HTMLInputElement).value).toBe("打开购物列表");
    expect((wrapper.get(".quick-app-preset-select").element as HTMLSelectElement).value).toBe("shortcuts://run-shortcut?name=");
    await inputs[1].setValue("shortcuts://run-shortcut?name=%E6%99%9A%E9%97%B4%E5%A4%8D%E7%9B%98&input=text");
    expect((inputs[0].element as HTMLInputElement).value).toBe("晚间复盘");
    await wrapper.get("form").trigger("submit.prevent");
    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ title: "晚间复盘", type: "app" });
    wrapper.unmount();
  });

  it("fills the request shape when the GET JSON API template is selected", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-type-segment")[3].trigger("click"); // 接口调用
    await wrapper.get(".quick-api-template-getJson").trigger("click");
    await wrapper.findAll(".quick-form input")[0].setValue("获取用户");
    await wrapper.findAll(".quick-form input")[1].setValue("https://api.example.test/users");
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "获取用户",
      value: "https://api.example.test/users",
      type: "api",
      apiMethod: "GET",
      apiHeaders: [{ key: "Content-Type", value: "application/json" }],
      apiBodyType: "none",
      apiBody: "",
    });

    wrapper.unmount();
  });

  it("fills a JSON body when the POST JSON API template is selected", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-type-segment")[3].trigger("click"); // 接口调用
    await wrapper.get(".quick-api-template-postJson").trigger("click");
    await wrapper.findAll(".quick-form input")[0].setValue("创建用户");
    await wrapper.findAll(".quick-form input")[1].setValue("https://api.example.test/users");
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      type: "api",
      apiMethod: "POST",
      apiHeaders: [{ key: "Content-Type", value: "application/json" }],
      apiBodyType: "json",
      apiBody: "{}",
    });

    wrapper.unmount();
  });

  it("saves a custom app scheme typed directly into the scheme field", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-type-segment")[2].trigger("click");
    await wrapper.findAll(".quick-form input")[0].setValue("我的应用");
    await wrapper.findAll(".quick-form input")[1].setValue("myapp://open");
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "我的应用",
      value: "myapp://open",
      type: "app",
    });

    wrapper.unmount();
  });

  it("collects multiple API headers as key-value pairs", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-type-segment")[3].trigger("click");
    await wrapper.findAll(".quick-form input")[0].setValue("创建用户");
    await wrapper.findAll(".quick-form input")[1].setValue("https://api.example.test/users");
    await wrapper.get(".quick-api-method-select").setValue("POST");
    await wrapper.get(".quick-api-body-type-select").setValue("json");
    await wrapper.get(".quick-api-header-key").setValue("Authorization");
    await wrapper.get(".quick-api-header-value").setValue("Bearer test");
    await wrapper.get(".quick-api-add-header").trigger("click");
    await wrapper.findAll(".quick-api-header-key")[1].setValue("X-Trace-Id");
    await wrapper.findAll(".quick-api-header-value")[1].setValue("abc");
    await wrapper.get("textarea").setValue('{"name":"Kun"}');
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "创建用户",
      value: "https://api.example.test/users",
      type: "api",
      apiMethod: "POST",
      apiHeaders: [
        { key: "Authorization", value: "Bearer test" },
        { key: "X-Trace-Id", value: "abc" },
      ],
      apiBodyType: "json",
      apiBody: '{"name":"Kun"}',
    });

    wrapper.unmount();
  });

  it("uses a multiline editor for copy-text quick buttons", async () => {
    const wrapper = mountQuickButtons();

    await openDialog(wrapper);
    await wrapper.findAll(".quick-type-segment")[1].trigger("click");
    await wrapper.findAll(".quick-form input")[0].setValue("片段");
    await wrapper.get("textarea").setValue("第一行\n第二行");
    await wrapper.get("form").trigger("submit.prevent");

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({
      title: "片段",
      value: "第一行\n第二行",
      type: "text",
    });

    wrapper.unmount();
  });

  it("selects the button title when editing from the context menu", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "a", title: "示例标题", value: "https://example.com", type: "link", hidden: false }],
    });
    await wrapper.get(".quick-button").trigger("contextmenu");
    await wrapper.get('[data-key="edit"]').trigger("click");
    await wrapper.vm.$nextTick();
    const input = wrapper.get(".quick-form input").element as HTMLInputElement;
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    wrapper.unmount();
  });

  it("keeps edit actions mounted while the dialog closes after saving", async () => {
    const wrapper = mountQuickButtonsWithPersistentModal({
      buttons: [{ id: "a", title: "示例", value: "https://example.com", type: "link", hidden: false }],
    });

    await wrapper.get(".quick-button").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑")?.trigger("click");
    expect(wrapper.find(".quick-dialog-cancel").exists()).toBe(true);

    await wrapper.get("form").trigger("submit.prevent");
    await wrapper.vm.$nextTick();

    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ id: "a", title: "示例" });
    expect(wrapper.get(".quick-dialog").attributes("data-show")).toBe("false");
    expect(wrapper.find(".quick-dialog-cancel").exists()).toBe(true);
    expect(wrapper.find(".quick-dialog-submit").exists()).toBe(true);

    wrapper.unmount();
  });

  it("opens the usage guide from the blank quick-button area context menu", async () => {
    const wrapper = mountQuickButtons();

    await wrapper.get(".quick-buttons").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "Tips")?.trigger("click");

    expect(wrapper.emitted("guide")?.[0]).toEqual(["quickButtons", expect.any(HTMLElement), true]);
    wrapper.unmount();
  });

  it("keeps blank-area and toolbar menus identical", async () => {
    const headerWrapper = mountQuickButtons();

    await headerWrapper.get(".quick-menu-button").trigger("click");
    expect(headerWrapper.findAll(".dropdown-option").map((option) => option.text())[0]).toBe("新建分组");
    expect(headerWrapper.find('[data-key="add"]').exists()).toBe(false);
    headerWrapper.unmount();

    const areaWrapper = mountQuickButtons();

    await areaWrapper.get(".quick-buttons").trigger("contextmenu");
    const areaKeys = areaWrapper.findAll(".dropdown-option").map(option => option.attributes("data-key"));
    await areaWrapper.get(".quick-menu-button").trigger("click");
    expect(areaWrapper.findAll(".dropdown-option").map(option => option.attributes("data-key"))).toEqual(areaKeys);
    expect(areaKeys).not.toContain("add");
    expect(areaKeys[0]).toBe("create-list");
    await areaWrapper.get('[data-key="create-list"]').trigger("click");
    expect(areaWrapper.get(".quick-list-dialog").text()).toContain("新建分组");
    areaWrapper.unmount();
  });

  it("opens the list dialog from the header menu and creates a list without a default color", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "general", title: "常用" }] });
    await wrapper.get(".quick-menu-button").trigger("click");
    await wrapper.get('.dropdown-option[data-key="create-list"]').trigger("click");
    expect(wrapper.get(".quick-list-dialog").text()).toContain("新建分组");
    expect(wrapper.get(".quick-list-dialog .quick-dialog-submit").attributes("disabled")).toBeDefined();
    expect(wrapper.get(".quick-list-dialog .quick-color-none").attributes("aria-pressed")).toBe("true");
    await wrapper.get(".quick-list-dialog input").setValue("常用");
    expect(wrapper.get(".quick-list-dialog .quick-dialog-submit").attributes("disabled")).toBeUndefined();
    expect(wrapper.find('.quick-list-dialog [role="alert"]').exists()).toBe(false);
    await wrapper.get(".quick-list-dialog form").trigger("submit");
    expect(wrapper.get('.quick-list-dialog [role="alert"]').text()).toBe("分组重名了");
    await wrapper.get(".quick-list-dialog input").setValue("工作");
    expect(wrapper.get(".quick-list-dialog .quick-dialog-submit").attributes("disabled")).toBeUndefined();
    await wrapper.get(".quick-list-dialog form").trigger("submit");
    expect(wrapper.emitted("saveTag")?.[0]).toEqual([{ id: undefined, title: "工作", backgroundColor: null }]);
    expect(wrapper.find(".quick-form").exists()).toBe(false);
    wrapper.unmount();
  });

  it("toggles collapse only from the collapse icon and does not rename inline on double-clicking its heading", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
    });

    await wrapper.get(".quick-tag-heading").trigger("click");
    await wrapper.get(".quick-tag-heading").trigger("dblclick");
    expect(wrapper.find(".quick-tag-title-input").exists()).toBe(false);
    expect(wrapper.emitted("toggleTagCollapsed")).toBeUndefined();
    expect(wrapper.emitted("saveTag")).toBeUndefined();

    await wrapper.get(".quick-tag-collapse-button").trigger("click");
    expect(wrapper.emitted("toggleTagCollapsed")).toEqual([["tag-work"]]);
    wrapper.unmount();
  });

  it("keeps an empty quick-button area visually blank without rendering an empty box", async () => {
    const wrapper = mountQuickButtons();

    expect(wrapper.find(".empty-hint").exists()).toBe(false);

    await wrapper.get(".quick-buttons").trigger("click");

    expect(wrapper.emitted("guide")?.[0]).toEqual(["quickButtons", expect.any(HTMLElement)]);
    expect(wrapper.find(".quick-dialog").exists()).toBe(false);
    wrapper.unmount();
  });

  it("does not offer renaming from the header bar", async () => {
    const wrapper = mountQuickButtons();

    await wrapper.get(".panel-header").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).not.toContain("重命名");

    expect(wrapper.find(".title-edit-input").exists()).toBe(false);
    wrapper.unmount();
  });

  it("keeps hidden visibility in list menus only", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "hidden-1", title: "隐藏项", value: "value", type: "text", hidden: true }],
      showHidden: false,
    });

    expect(wrapper.find('[aria-label="新增快捷链接"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="显示全部快捷链接"]').exists()).toBe(false);

    await wrapper.get(".quick-menu-button").trigger("click");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "新建分组",
      "全部收起",
      "切换为紧凑按钮",
      "Tips",
    ]);

    await wrapper.get('[data-key="toggle-all-collapsed"]').trigger("click");
    expect(wrapper.emitted("toggleAllTagsCollapsed")?.[0]).toEqual([true]);
    await wrapper.setProps({
      tags: [{ id: "other", title: "其他", collapsed: true }],
      otherCollapsed: true,
    });
    await wrapper.get(".quick-menu-button").trigger("click");
    expect(wrapper.get('[data-key="toggle-all-collapsed"]').text()).toBe("全部展开");
    await wrapper.get('[data-key="toggle-all-collapsed"]').trigger("click");
    expect(wrapper.emitted("toggleAllTagsCollapsed")?.[1]).toEqual([false]);

    await wrapper.get(".quick-menu-button").trigger("click");
    expect(wrapper.find('[data-key="toggle-show-hidden"]').exists()).toBe(false);
    expect(wrapper.emitted("toggleShowHidden")).toBeUndefined();
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "切换为紧凑按钮")?.trigger("click");
    expect(wrapper.emitted("toggleCompact")).toHaveLength(1);

    await wrapper.setProps({ showHidden: true, tags: [{ id: "other", title: "其他", collapsed: false }], otherCollapsed: false });
    await wrapper.get(".quick-menu-button").trigger("click");
    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual([
      "新建分组",
      "全部收起",
      "切换为紧凑按钮",
      "Tips",
    ]);

    wrapper.unmount();
  });

  it("highlights the right-clicked button until its menu closes", async () => {
    const wrapper = mountQuickButtons({
      buttons: [
        { id: "first", title: "First", value: "a", type: "link", hidden: false },
        { id: "second", title: "Second", value: "b", type: "link", hidden: false },
      ],
    });
    const buttons = wrapper.findAll(".quick-button");
    await buttons[0].trigger("contextmenu");
    expect(buttons[0].classes()).toContain("is-menu-selected");
    expect(buttons[1].classes()).not.toContain("is-menu-selected");
    await buttons[1].trigger("contextmenu");
    expect(buttons[0].classes()).not.toContain("is-menu-selected");
    expect(buttons[1].classes()).toContain("is-menu-selected");
    await wrapper.get('[data-key="copy-link"]').trigger("click");
    expect(buttons[1].classes()).not.toContain("is-menu-selected");
    wrapper.unmount();
  });

  it("offers copy-link in the context menu for link quick buttons and emits copyLink", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "quick-1", title: "链接", value: "https://example.com", type: "link", hidden: false }],
    });

    await wrapper.get(".quick-button").trigger("contextmenu");

    expect(wrapper.findAll(".dropdown-option").map((option) => option.text())).toEqual(["新建", "复制标题", "复制链接", "粘贴", "编辑", "设为隐藏", "删除"]);

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "复制链接")?.trigger("click");

    expect(wrapper.emitted("copyLink")?.[0]).toEqual(["quick-1", expect.any(HTMLElement)]);

    wrapper.unmount();
  });

  it("offers copy-text above copy-link and emits copyText for link quick buttons", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "quick-1", title: "链接", value: "https://example.com", type: "link", hidden: false }],
    });

    await wrapper.get(".quick-button").trigger("contextmenu");

    const labels = wrapper.findAll(".dropdown-option").map((option) => option.text());
    expect(labels.indexOf("复制标题")).toBeLessThan(labels.indexOf("复制链接"));

    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "复制标题")?.trigger("click");

    expect(wrapper.emitted("copyText")?.[0]).toEqual(["quick-1", expect.any(HTMLElement)]);

    wrapper.unmount();
  });

  it.each([
    ["text", "复制内容", "Copy content", "第一行\n第二行"],
    ["api", "复制请求链接", "Copy request URL", "https://example.com/api"],
    ["app", "复制应用协议", "Copy app scheme", "shortcuts://run-shortcut?name=Demo"],
  ] as const)("offers title and property copy actions for %s buttons in both languages", async (type, valueLabel, englishValueLabel, value) => {
    for (const language of ["zh", "en"] as const) {
      const wrapper = mountQuickButtons({
        language,
        buttons: [{ id: "quick-1", title: "标题", value, type, hidden: false }],
      });
      const titleLabel = language === "zh" ? "复制标题" : "Copy title";
      const contentLabel = language === "zh" ? valueLabel : englishValueLabel;
      await wrapper.get(".quick-button").trigger("contextmenu");
      const options = wrapper.findAll(".dropdown-option");
      expect(options.slice(1, 3).map((option) => option.text())).toEqual([titleLabel, contentLabel]);
      await options.find((option) => option.text() === titleLabel)!.trigger("click");
      expect(wrapper.emitted("copyText")?.[0]).toEqual(["quick-1", expect.any(HTMLElement)]);
      await wrapper.get(".quick-button").trigger("contextmenu");
      await wrapper.findAll(".dropdown-option").find((option) => option.text() === contentLabel)!.trigger("click");
      expect(wrapper.emitted("copyLink")?.[0]).toEqual(["quick-1", expect.any(HTMLElement)]);
      expect(wrapper.emitted("copy")).toBeUndefined();
      wrapper.unmount();
    }
  });

  it("emits delete from the quick-button context menu", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "quick-1", title: "片段", value: "第一行\n第二行", type: "text", hidden: false }],
    });

    await wrapper.get(".quick-button").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "删除")?.trigger("click");

    expect(wrapper.emitted("delete")?.[0]).toEqual(["quick-1", expect.any(HTMLElement)]);

    wrapper.unmount();
  });

  it("shows cancel instead of delete in the edit dialog", async () => {
    const wrapper = mountQuickButtons({
      title: "快捷按钮",
      showHidden: true,
      buttons: [{ id: "a", title: "链接", value: "https://example.com", type: "link", hidden: false }],
    });

    await wrapper.get(".quick-button").trigger("contextmenu");
    await wrapper.findAll(".dropdown-option").find((option) => option.text() === "编辑")?.trigger("click");

    expect(wrapper.text()).toContain("取消");
    expect(wrapper.text()).not.toContain("删除");
    expect(wrapper.find(".quick-dialog").exists()).toBe(true);

    await wrapper.findAll("button").find((button) => button.text() === "取消")?.trigger("click");

    expect(wrapper.find(".quick-dialog").exists()).toBe(false);
    expect(wrapper.emitted("delete")).toBeUndefined();

    wrapper.unmount();
  });

  it.each([
    ["1", 110, true, "23145"],
    ["1", 135, false, "23415"],
    ["5", 110, true, "12354"],
    ["5", 135, false, "12345"],
  ])("sorts %s around the target midpoint at %s", async (sourceId, clientY, before, expected) => {
    const buttons: QuickButton[] = ["1", "2", "3", "4", "5"].map(id => ({ id, title: id, value: id, type: "text", hidden: false }));
    const wrapper = mountQuickButtons({ buttons });
    const rows = wrapper.findAll(".quick-button");
    vi.spyOn(rows[3].element, "getBoundingClientRect").mockReturnValue({ top: 100, height: 40 } as DOMRect);
    await rows[Number(sourceId) - 1].trigger("dragstart");
    await rows[3].trigger("drop", { clientY });
    expect(wrapper.emitted("reorder")?.[0]).toEqual([sourceId, "4", before]);
    reorderQuickButton(buttons, sourceId, "4", before);
    expect(buttons.map(button => button.id).join("")).toBe(expected);
    wrapper.unmount();
  });

  it.each([[110, true], [135, false]])("preserves drop side across tags at %s", async (clientY, before) => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "a", title: "A" }, { id: "b", title: "B" }],
      buttons: [
        { id: "1", title: "1", value: "1", type: "text", hidden: false, tagId: "a" },
        { id: "2", title: "2", value: "2", type: "text", hidden: false, tagId: "b" },
      ],
    });
    const rows = wrapper.findAll(".quick-button");
    vi.spyOn(rows[1].element, "getBoundingClientRect").mockReturnValue({ top: 100, height: 40 } as DOMRect);
    await rows[0].trigger("dragstart");
    await rows[1].trigger("drop", { clientY });
    expect(wrapper.emitted("moveToTag")?.[0]).toEqual(["1", "b", "2", before]);
    wrapper.unmount();
  });

  it("animates quick-button position changes while drag sorting", async () => {
    const wrapper = mountQuickButtons({
      buttons: [
        { id: "a", title: "A", value: "a", type: "text", hidden: false },
        { id: "b", title: "B", value: "b", type: "text", hidden: false },
      ],
    });
    const source = readSource("components/QuickButtons.vue");
    const styles = readSource("styles.css");

    expect(source).toContain(':css="false"');
    expect(source).toContain('onQuickBeforeMove');
    expect(styles).toMatch(/\.quick-block\s*\{[^}]*display: flex/s);
    expect(styles).toMatch(/\.quick-block\s*\{[^}]*overflow: hidden/s);
    expect(styles).toMatch(/\.quick-buttons\s*\{[^}]*padding: 10px 10px 16px/s);
    expect(styles).toMatch(/\.quick-button\.is-dragging\s*\{[^}]*opacity: 0\.45/s);

    await wrapper.findAll(".quick-button")[0].trigger("dragstart");
    expect(wrapper.findAll(".quick-button")[0].classes()).toContain("is-dragging");

    await wrapper.findAll(".quick-button")[1].trigger("drop", { clientY: 0 });
    expect(wrapper.emitted("reorder")?.[0]).toEqual(["a", "b", true]);

    await wrapper.findAll(".quick-button")[0].trigger("dragend");
    expect(wrapper.findAll(".quick-button")[0].classes()).not.toContain("is-dragging");
    wrapper.unmount();
  });

  it("uses the reminder grid transition without nested height animations on collapse", async () => {
    const tag = { id: "work", title: "工作", collapsed: false };
    const wrapper = mountQuickButtons({
      buttons: [{ id: "a", title: "A", value: "a", type: "text", hidden: false, tagId: "work" }],
      tags: [tag],
    });
    const content = wrapper.get(".quick-tag-content").element as HTMLElement;
    const area = wrapper.get(".quick-tag-groups").element as HTMLElement;
    const animate = vi.fn();
    content.animate = animate;
    area.animate = animate;
    await wrapper.setProps({ tags: [{ ...tag, collapsed: true }] });
    expect(wrapper.get(".quick-tag-content").attributes("inert")).toBeDefined();
    await wrapper.setProps({ tags: [tag] });
    expect(animate).not.toHaveBeenCalled();
    expect(wrapper.find(".quick-tag-clip > .quick-buttons").exists()).toBe(true);
    wrapper.unmount();
  });

  it("animates tag and area heights when adding and deleting quick buttons", async () => {
    const a: QuickButton = { id: "a", title: "A", value: "a", type: "text", hidden: false, tagId: "work" };
    const b: QuickButton = { ...a, id: "b", title: "B" };
    const wrapper = mountQuickButtons({ buttons: [a], tags: [{ id: "work", title: "工作" }] });
    const elements = [wrapper.get(".quick-tag-groups").element, wrapper.get(".quick-tag-content").element] as HTMLElement[];
    let height = 50;
    const cancels = elements.map(() => vi.fn());
    const animations = elements.map((element, index) => {
      vi.spyOn(element, "getBoundingClientRect").mockImplementation(() => ({ height }) as DOMRect);
      const animate = vi.fn(() => ({ cancel: cancels[index], finished: new Promise(() => {}) }) as unknown as Animation);
      element.animate = animate;
      return animate;
    });
    // The rendered children determine the final size after Vue applies props.
    for (const element of elements) {
      vi.spyOn(element, "getBoundingClientRect").mockImplementation(() => ({
        height: element.querySelectorAll(".quick-button").length === 2 ? 92 : height,
      }) as DOMRect);
    }
    await wrapper.setProps({ buttons: [a, b] });
    for (const animate of animations) expect(animate).toHaveBeenLastCalledWith(
      [{ height: "50px" }, { height: "92px" }], expect.objectContaining({ duration: 200 }),
    );
    await wrapper.setProps({ buttons: [a] });
    for (const animate of animations) expect(animate).toHaveBeenLastCalledWith(
      [{ height: "92px" }, { height: "50px" }], expect.objectContaining({ duration: 200 }),
    );
    for (const cancel of cancels) expect(cancel).toHaveBeenCalledOnce();
    wrapper.unmount();
    for (const cancel of cancels) expect(cancel).toHaveBeenCalledTimes(2);
  });

  it("标签头普通粘贴直接落位到所在标签，不调用智能处理", async () => {
    const polish = vi.fn(async () => ({ button: { title: "github.com", value: "https://github.com", type: "link" as const } }));
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [{ id: "a1", title: "GitHub", value: "https://github.com", type: "link", hidden: false, tagId: "tag-a" }],
      polish,
    });
    await wrapper.vm.$nextTick();

    const smart = wrapper.get(".quick-tag-heading .desk-paste-button");
    expect(smart.attributes("aria-label")).toBe("粘贴");
    expect(smart.element.nextElementSibling?.classList.contains("quick-tag-focus-button")).toBe(true);
    expect(smart.element.previousElementSibling?.classList.contains("quick-tag-add-button")).toBe(true);

    Object.assign(navigator, { clipboard: { readText: vi.fn(async () => "https://github.com") } });
    await smart.trigger("click");
    await flushPromises();

    expect(polish).not.toHaveBeenCalled();
    expect(wrapper.emitted("save")?.[0]?.[1]).toBe(true);
    expect(wrapper.emitted("save")?.[0]?.[0]).toEqual({ title: "github.com", value: "https://github.com", type: "link", tagTitle: "工作" });
    expect(wrapper.emitted("polishMessage")).toBeUndefined();
  });

  it("顶部菜单不提供粘贴，列表菜单保留普通和智能粘贴", async () => {
    const wrapper = mountQuickButtons({ polish: vi.fn(), tags: [{ id: "work", title: "工作" }] });
    expect(wrapper.find(".header-actions .desk-paste-button").exists()).toBe(false);
    expect(wrapper.find(".quick-add-button").exists()).toBe(false);
    await wrapper.get(".quick-menu-button").trigger("click");
    expect(wrapper.find('.dropdown-option[data-key="paste"]').exists()).toBe(false);
    expect(wrapper.find('.dropdown-option[data-key="smart-paste"]').exists()).toBe(false);
    await wrapper.get(".quick-tag-menu-button").trigger("click");
    expect(wrapper.find('.dropdown-option[data-key="paste"]').exists()).toBe(true);
    expect(wrapper.find('.dropdown-option[data-key="smart-paste"]').exists()).toBe(true);
    const listKeys = wrapper.findAll(".dropdown-option").map(option => option.attributes("data-key"));
    await wrapper.get(".quick-tag-heading").trigger("contextmenu");
    expect(wrapper.findAll(".dropdown-option").map(option => option.attributes("data-key"))).toEqual(listKeys);
    expect(listKeys.indexOf("add")).toBeLessThan(listKeys.indexOf("paste"));
    wrapper.unmount();
  });

  it("空列表和仅含隐藏动作的列表始终显示", async () => {
    const wrapper = mountQuickButtons({ tags: [{ id: "general", title: "常用" }, { id: "work", title: "工作" }] });
    const titles = () => wrapper.findAll(".quick-tag-title").map(item => item.text());
    expect(titles()).toEqual(["常用", "工作"]);
    await wrapper.setProps({ buttons: [{ id: "a", title: "A", value: "v", type: "text", hidden: true, tagId: "work" }] });
    expect(titles()).toEqual(["常用", "工作"]);
    expect(wrapper.findAll(".quick-tag-add-button")).toHaveLength(2);
    await wrapper.setProps({ showHidden: true });
    expect(titles()).toEqual(["常用", "工作"]);
    wrapper.unmount();
  });

  it("未注入 polish 时标签头、顶部与右键菜单都不出现智能粘贴入口", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [{ id: "a1", title: "GitHub", value: "https://github.com", type: "link", hidden: false, tagId: "tag-a" }],
    });
    await wrapper.vm.$nextTick();
    expect(wrapper.get(".quick-tag-heading .desk-paste-button").attributes("aria-label")).toBe("粘贴");
    expect(wrapper.find(".header-actions .desk-paste-button").exists()).toBe(false);

    await wrapper.get(".quick-tag-content").trigger("contextmenu");
    expect(wrapper.find('.dropdown-option[data-key="smart-paste"]').exists()).toBe(false);
  });

  it("按钮菜单在复制后提供新建和粘贴，并粘贴到按钮所在列表", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [{ id: "a1", title: "App", value: "shortcuts://demo", type: "app", hidden: false, tagId: "tag-a" }],
      polish: vi.fn(),
    });
    await wrapper.get(".quick-button").trigger("contextmenu");
    const keys = wrapper.findAll(".dropdown-option").map((option) => option.attributes("data-key"));
    expect(keys.slice(0, 1)).toEqual(["add"]);
    expect(keys.slice(keys.indexOf("copy-link"), keys.indexOf("copy-link") + 3)).toEqual(["copy-link", "paste", "smart-paste"]);
    Object.assign(navigator, { clipboard: { readText: vi.fn(async () => "https://github.com") } });
    await wrapper.get('[data-key="paste"]').trigger("click");
    await flushPromises();
    expect(wrapper.emitted("save")?.[0]?.[0]).toEqual({ title: "github.com", value: "https://github.com", type: "link", tagTitle: "工作" });
    wrapper.unmount();
  });

  it("空白区右键菜单在「粘贴」下方提供智能粘贴并按所在标签落位", async () => {
    const polish = vi.fn(async () => ({ button: { title: "部署命令", value: "npm run deploy", type: "text" as const } }));
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [{ id: "a1", title: "GitHub", value: "https://github.com", type: "link", hidden: false, tagId: "tag-a" }],
      polish,
    });
    await wrapper.get(".quick-tag-content").trigger("contextmenu");

    const options = wrapper.findAll(".dropdown-option");
    const pasteIndex = options.findIndex((option) => option.attributes("data-key") === "paste");
    const smartIndex = options.findIndex((option) => option.attributes("data-key") === "smart-paste");
    expect(pasteIndex).toBeGreaterThan(-1);
    expect(smartIndex).toBe(pasteIndex + 1);

    Object.assign(navigator, { clipboard: { readText: vi.fn(async () => "npm run deploy") } });
    await options[smartIndex].trigger("click");
    await flushPromises();

    expect(wrapper.emitted("save")?.[0]?.[0]).toEqual({ title: "部署命令", value: "npm run deploy", type: "text", tagTitle: "工作" });
  });

  it("智能粘贴失败时退化为普通粘贴语义并提示", async () => {
    const polish = vi.fn(async () => null);
    // 空看板只有无标题的 __empty 占位组（无标签头）：放一个未分类按钮让「其他」组头渲染，
    // 走非真实标签落位（tagTitle: ""）。
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [{ id: "other-1", title: "未分类", value: "v", type: "link", hidden: false }],
      polish,
    });
    await wrapper.vm.$nextTick();

    Object.assign(navigator, { clipboard: { readText: vi.fn(async () => "https://github.com") } });
    await wrapper.get(".quick-tag-menu-button").trigger("click");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await flushPromises();

    expect(wrapper.emitted("save")?.[0]?.[0]).toEqual({ title: "github.com", value: "https://github.com", type: "link", tagTitle: "工作" });
    expect(wrapper.emitted("polishMessage")?.map((call) => call[0])).toEqual(["working", "fallback"]);
  });

  it("智能粘贴进行中防重：二次选择菜单不重复发起", async () => {
    const polish = vi.fn(() => new Promise<never>(() => undefined)); // 永不 resolve
    // 同上：空看板无标签头，放一个未分类按钮让「其他」组头渲染。
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [{ id: "other-1", title: "未分类", value: "v", type: "link", hidden: false }],
      polish,
    });
    await wrapper.vm.$nextTick();

    Object.assign(navigator, { clipboard: { readText: vi.fn(async () => "文本") } });
    await wrapper.get(".quick-tag-menu-button").trigger("click");
    const smart = wrapper.get('[data-key="smart-paste"]');
    await smart.trigger("click");
    await wrapper.vm.$nextTick();

    await wrapper.get(".quick-tag-menu-button").trigger("click");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    expect(polish).toHaveBeenCalledTimes(1);
  });

  it("流程中按钮数组被结构性替换（切空间/清空）时丢弃迟到结果", async () => {
    type QuickButtonPolishSuccess = { button: { title: string; value: string; type: "link" } };
    let resolvePolish: (value: QuickButtonPolishSuccess) => void = () => undefined;
    const polish = vi.fn(() => new Promise<QuickButtonPolishSuccess>((resolve) => { resolvePolish = resolve; }));
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-a", title: "工作" }],
      buttons: [{ id: "a1", title: "GitHub", value: "https://github.com", type: "link", hidden: false, tagId: "tag-a" }],
      polish,
    });
    await wrapper.vm.$nextTick();

    Object.assign(navigator, { clipboard: { readText: vi.fn(async () => "https://github.com") } });
    await wrapper.get(".quick-tag-menu-button").trigger("click");
    await wrapper.get('[data-key="smart-paste"]').trigger("click");
    await wrapper.vm.$nextTick();

    // 模拟切空间：buttons 换新数组引用
    await wrapper.setProps({ buttons: [{ id: "b1", title: "别的", value: "x", type: "text", hidden: false }] });
    resolvePolish({ button: { title: "迟到按钮", value: "https://github.com", type: "link" } });
    await flushPromises();

    expect(wrapper.emitted("save")).toBeUndefined();
    // 气泡仍走完 done（与提醒/便签面板口径一致：结果丢弃但流程提示完成）
    expect(wrapper.emitted("polishMessage")?.map((call) => call[0])).toEqual(["working", "done"]);
  });
});

describe("formatQuickCopiedPreview", () => {
  it("collapses whitespace and trims the copied text", () => {
    expect(formatQuickCopiedPreview("  hello   world  ")).toBe("hello world");
  });

  it("returns short text unchanged aside from trimming", () => {
    expect(formatQuickCopiedPreview("已复制内容")).toBe("已复制内容");
  });

  it("truncates long text with an ellipsis", () => {
    const long = "a".repeat(200);
    const preview = formatQuickCopiedPreview(long);
    expect(preview).toBe(`${"a".repeat(30)}…`);
    expect(formatQuickCopiedPreview("😀".repeat(31))).toBe(`${"😀".repeat(30)}…`);
  });
});

describe("filterVisibleQuickButtonGroups", () => {
  const groups = [
    { id: "tag-a", title: "工作", buttons: [
      { id: "a1", title: "GitHub", value: "https://github.com", type: "link" as const, hidden: false },
      { id: "a2", title: "部署", value: "deploy-prod", type: "text" as const, hidden: false },
    ], reorderable: true, collapsed: false },
    { id: "tag-b", title: "生活", buttons: [
      { id: "b1", title: "外卖", value: "waimai", type: "text" as const, hidden: false },
    ], reorderable: true, collapsed: true },
  ];

  it("returns groups unchanged when normalized query is empty", () => {
    expect(filterVisibleQuickButtonGroups(groups, "")).toEqual(groups);
  });

  it("keeps a whole group (force-expanded) when the tag title matches", () => {
    const result = filterVisibleQuickButtonGroups(groups, "工");
    expect(result.map((g) => g.id)).toEqual(["tag-a"]);
    expect(result[0].buttons.map((b) => b.id)).toEqual(["a1", "a2"]);
    expect(result[0].collapsed).toBe(false);
  });

  it("keeps only matching buttons and force-expands when a button matches by title", () => {
    const result = filterVisibleQuickButtonGroups(groups, "git");
    expect(result.map((g) => g.id)).toEqual(["tag-a"]);
    expect(result[0].buttons.map((b) => b.id)).toEqual(["a1"]);
    expect(result[0].collapsed).toBe(false);
  });

  it("matches by value when title does not match", () => {
    const result = filterVisibleQuickButtonGroups(groups, "deploy");
    expect(result[0].buttons.map((b) => b.id)).toEqual(["a2"]);
  });

  it("drops groups with no matches", () => {
    const result = filterVisibleQuickButtonGroups(groups, "zzz");
    expect(result).toEqual([]);
  });
});

describe("QuickButtons 跨空间移动", () => {
  it("按钮右键菜单可将按钮移动到其他空间", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "btn-1", title: "搜索", value: "https://example.com", type: "link", hidden: false }],
      tags: [],
      moveTargets: [{ id: "ws-b", title: "B 空间", lists: [], quickGroups: [{ id: "group-b", title: "目标分组" }] }],
    });
    await wrapper.get(".quick-button").trigger("contextmenu");
    expect(wrapper.get('[data-key="move-button-ws:ws-b"]').text()).toContain("B 空间");
    await wrapper.get('[data-key="move-button:ws-b:group-b"]').trigger("click");
    expect(wrapper.emitted("moveButtonToWorkspace")?.[0]).toEqual(["btn-1", "ws-b", "group-b"]);
    wrapper.unmount();
  });

  it("标签头右键菜单可将标签移动到其他空间", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "btn-1", title: "搜索", value: "https://example.com", type: "link", tagId: "tag-1", hidden: false }],
      tags: [{ id: "tag-1", title: "常用" }],
      moveTargets: [{ id: "ws-b", title: "B 空间", lists: [] }],
    });
    await wrapper.get(".quick-tag-title").trigger("contextmenu");
    await wrapper.get('[data-key="move-ws:ws-b"]').trigger("click");
    expect(wrapper.emitted("moveTagToWorkspace")?.[0]).toEqual(["tag-1", "ws-b"]);
    wrapper.unmount();
  });

  it("没有其他空间时不渲染移动菜单项", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "btn-1", title: "搜索", value: "https://example.com", type: "link", hidden: false }],
      tags: [],
    });
    await wrapper.get(".quick-button").trigger("contextmenu");
    expect(wrapper.findAll('[data-key^="move-ws:"]')).toHaveLength(0);
    wrapper.unmount();
  });

  it("列表加号沿用所在标签作为默认标签", async () => {
    const wrapper = mountQuickButtons({
      tags: [{ id: "tag-work", title: "工作" }],
      buttons: [{ id: "b1", title: "Btn", value: "v", type: "link", tagId: "tag-work", hidden: false }],
    });
    await wrapper.get(".quick-tag-add-button").trigger("click");
    expect(wrapper.find(".quick-tag-field").exists()).toBe(false);
    await wrapper.findAll(".quick-form input")[0].setValue("新动作");
    await wrapper.findAll(".quick-form input")[1].setValue("https://example.com");
    await wrapper.get("form").trigger("submit.prevent");
    expect(wrapper.emitted("save")?.[0][0]).toMatchObject({ title: "新动作", tagTitle: "工作" });
    wrapper.unmount();
  });

  it("没有其他空间时标签头菜单仍打开且不含移动项", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "btn-1", title: "搜索", value: "https://example.com", type: "link", tagId: "tag-1", hidden: false }],
      tags: [{ id: "tag-1", title: "常用" }],
    });
    await wrapper.get(".quick-tag-title").trigger("contextmenu");
    expect(wrapper.findAll('[data-key^="move-ws:"]')).toHaveLength(0);
    expect(wrapper.find('[data-key="move-tag"]').exists()).toBe(false);
    const topLevelLabels = wrapper.findAll(".dropdown-option")
      .filter((option) => !String(option.attributes("data-key") ?? "").startsWith("color:") && option.attributes("data-key") !== "color-divider")
      .map((option) => option.text());
    expect(topLevelLabels).toEqual(["新建", "粘贴", "重命名", "卡片颜色", "全屏显示", "查看隐藏", "删除分组"]);
    expect(wrapper.find('[data-key="create-list"]').exists()).toBe(false);
    expect(wrapper.get('[data-key="delete-tag"]').text()).toBe("删除分组");
    wrapper.unmount();
  });

  it("有其他空间时右键其他伪分组头仍回落区域菜单", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "btn-1", title: "搜索", value: "https://example.com", type: "link", hidden: false }],
      tags: [],
      moveTargets: [{ id: "ws-b", title: "B 空间", lists: [] }],
    });
    await wrapper.get(".quick-tag-menu-button").trigger("click");
    const labels = () => wrapper.findAll(".dropdown-option").map(option => option.text());
    const expected = labels();
    expect(expected[0]).toBe("新建分组");
    expect(wrapper.get(".quick-tag-menu-button").attributes("aria-expanded")).toBe("true");
    expect(wrapper.get(".quick-menu-button").attributes("aria-expanded")).toBe("false");
    expect(expected).not.toContain("新增");
    expect(expected).not.toContain("删除分组");
    await wrapper.get(".quick-tag-title").trigger("contextmenu");
    expect(labels()).toEqual(expected);
    expect(labels()[0]).toBe("新建分组");
    expect(wrapper.findAll('[data-key^="move-ws:"]')).toHaveLength(0);
    expect(wrapper.find('[data-key="move-tag"]').exists()).toBe(false);
    expect(wrapper.find('[data-key="add"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("点击父项「移动到空间」本身不触发移动事件（真 naive-ui 仅展开子级）", async () => {
    const wrapper = mountQuickButtons({
      buttons: [{ id: "btn-1", title: "搜索", value: "https://example.com", type: "link", tagId: "tag-1", hidden: false }],
      tags: [{ id: "tag-1", title: "常用" }],
      moveTargets: [{ id: "ws-b", title: "B 空间", lists: [] }],
    });
    await wrapper.get(".quick-button").trigger("contextmenu");
    await wrapper.get('[data-key="move-button"]').trigger("click");
    expect(wrapper.emitted("moveButtonToWorkspace")).toBeUndefined();

    await wrapper.get(".quick-tag-title").trigger("contextmenu");
    await wrapper.get('[data-key="move-tag"]').trigger("click");
    expect(wrapper.emitted("moveTagToWorkspace")).toBeUndefined();
    wrapper.unmount();
  });

  it("shows a colored dot left of the group title only when a group color is set, and keeps tinted buttons subtle", () => {
    const wrapper = mountQuickButtons({
      buttons: [
        { id: "b1", title: "有颜色按钮", value: "https://a.example", type: "link", tagId: "colored", hidden: false },
        { id: "b2", title: "无颜色按钮", value: "https://b.example", type: "link", tagId: "plain", hidden: false },
      ],
      tags: [
        { id: "colored", title: "工作", backgroundColor: "#3b82f6" },
        { id: "plain", title: "日常" },
      ],
    });
    expect(wrapper.get('.quick-tag-group[data-tag-id="colored"]').find(".quick-tag-color-dot").exists()).toBe(true);
    expect(wrapper.get('.quick-tag-group[data-tag-id="plain"]').find(".quick-tag-color-dot").exists()).toBe(false);
    const deskCss = readFileSync(resolve(process.cwd(), "src/desk.css"), "utf8");
    expect(deskCss).toContain("color-mix(in srgb, var(--quick-list-color) 7%, rgba(255, 255, 255, 0.90))");
    expect(deskCss).toContain("color-mix(in srgb, var(--quick-list-color) 10%, rgba(34, 36, 44, 0.72))");
    wrapper.unmount();
  });

  it("keeps a scrolled sticky quick group header anchored at top and clips scrolled-past buttons on collapse", async () => {
    vi.useFakeTimers();
    const wrapper = mountQuickButtons({
      buttons: [
        { id: "b1", title: "按钮1", value: "https://a.example", type: "link", tagId: "g1", hidden: false },
        { id: "b2", title: "按钮2", value: "https://b.example", type: "link", tagId: "g2", hidden: false },
      ],
      tags: [
        { id: "g1", title: "分组一", collapsed: false },
        { id: "g2", title: "分组二", collapsed: false },
      ],
    });
    try {
      const scrollContainer = wrapper.get(".quick-buttons-scrollbar .n-scrollbar-container").element as HTMLElement;
      const group = wrapper.get('.quick-tag-group[data-tag-id="g2"]').element as HTMLElement;
      const buttons = group.querySelector<HTMLElement>(".quick-buttons")!;
      const clip = group.querySelector<HTMLElement>(".quick-tag-clip")!;

      scrollContainer.scrollTop = 320;
      vi.spyOn(scrollContainer, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
      vi.spyOn(group, "getBoundingClientRect").mockReturnValue({ top: -10 } as DOMRect);
      vi.spyOn(clip, "getBoundingClientRect").mockReturnValue({ height: 240 } as DOMRect);

      await wrapper.get('.quick-tag-group[data-tag-id="g2"] .quick-tag-collapse-button').trigger("click");
      expect(wrapper.emitted("toggleTagCollapsed")?.[0]).toEqual(["g2"]);
      expect(scrollContainer.scrollTop).toBe(210);
      expect(buttons.style.marginTop).toBe("-110px");

      await vi.advanceTimersByTimeAsync(260);
      expect(buttons.style.marginTop).toBe("");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("supports quick tag group fullscreen toggle via context menu, top-right exit button, and Escape key", async () => {
    const wrapper = mountQuickButtons({
      tags: [
        { id: "g1", title: "常用", collapsed: false },
        { id: "g2", title: "开发", collapsed: true },
      ],
      buttons: [
        { id: "b1", title: "文档", value: "https://example.com", type: "link", tagId: "g1", hidden: false },
        { id: "b2", title: "命令", value: "npm test", type: "text", tagId: "g2", hidden: false },
      ],
    });

    const maximize = wrapper.get('.quick-tag-group[data-tag-id="g2"] [data-testid="quick-tag-focus-button"]');
    expect(maximize.attributes("aria-label")).toBe("全屏显示");
    await maximize.trigger("click");

    expect(wrapper.get(".quick-block").classes()).toContain("is-group-fullscreen");
    const g2 = wrapper.get('.quick-tag-group[data-tag-id="g2"]');
    expect(g2.classes()).toContain("is-group-focused");
    expect(g2.find(".quick-tag-collapse-button").exists()).toBe(false);
    expect(g2.get(".quick-tag-content").classes()).not.toContain("is-collapsed");
    expect(g2.get(".quick-tag-heading").attributes("draggable")).toBe("false");
    expect(g2.find('[data-testid="quick-tag-exit-focus"]').exists()).toBe(true);
    expect(g2.findAll(".quick-tag-heading > button").map(button => button.element)).toEqual([
      g2.get(".quick-tag-add-button").element, g2.get(".desk-paste-button").element,
      g2.get(".quick-tag-focus-button").element, g2.get(".quick-tag-menu-button").element,
    ]);

    // Click exit fullscreen button restores collapsed state.
    await g2.get('[data-testid="quick-tag-exit-focus"]').trigger("click");
    expect(wrapper.get(".quick-block").classes()).not.toContain("is-group-fullscreen");
    expect(g2.get(".quick-tag-content").classes()).toContain("is-collapsed");

    // Context menu enters fullscreen and Escape exits it.
    await wrapper.get('.quick-tag-group[data-tag-id="g1"] .quick-tag-menu-button').trigger("click");
    await wrapper.get('[data-key="focus-tag"]').trigger("click");
    expect(wrapper.get('.quick-tag-group[data-tag-id="g1"]').classes()).toContain("is-group-focused");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.get(".quick-block").classes()).not.toContain("is-group-fullscreen");

    wrapper.unmount();
  });

  it("animates quick tag fullscreen enter and exit symmetrically with isolated overlays and no TransitionGroup move conflict", async () => {
    const wrapper = mountQuickButtons({
      tags: [
        { id: "g1", title: "常用", collapsed: false },
        { id: "g2", title: "开发", collapsed: false },
      ],
      buttons: [
        { id: "b1", title: "文档", value: "https://example.com", type: "link", tagId: "g1", hidden: false },
        { id: "b2", title: "命令", value: "npm test", type: "text", tagId: "g2", hidden: false },
      ],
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
      if (this.classList.contains("quick-block")) return rect(0, 0, 400, 700);
      if (this.classList.contains("quick-buttons-scrollbar")) return rect(10, 48, 380, 636);
      if (this.classList.contains("quick-tag-group") && this.dataset.tagId === "g2") {
        return this.classList.contains("is-group-focused") ? rect(10, 48, 380, 636) : rect(10, 240, 380, 140);
      }
      if (this.classList.contains("quick-tag-heading") && this.closest('.quick-tag-group[data-tag-id="g2"]')) {
        const focused = this.closest(".quick-tag-group")?.classList.contains("is-group-focused");
        return focused ? rect(10, 48, 380, 42) : rect(10, 240, 380, 42);
      }
      if (this.classList.contains("quick-tag-add-button") && this.closest('.quick-tag-group[data-tag-id="g2"]')) {
        const focused = this.closest(".quick-tag-group")?.classList.contains("is-group-focused");
        return focused ? rect(290, 54, 30, 30) : rect(290, 246, 30, 30);
      }
      if (this.classList.contains("quick-tag-count") && this.closest('.quick-tag-group[data-tag-id="g2"]')) {
        const focused = this.closest(".quick-tag-group")?.classList.contains("is-group-focused");
        return focused ? rect(240, 54, 20, 30) : rect(270, 246, 20, 30);
      }
      return origGetRect.call(this);
    });

    try {
      await wrapper.get('.quick-tag-group[data-tag-id="g2"] .quick-tag-menu-button').trigger("click");
      await wrapper.get('[data-key="focus-tag"]').trigger("click");
      await wrapper.vm.$nextTick();

      const enterCard = animateCalls.find((c) => c.el.classList.contains("quick-tag-group"));
      const enterBackdrop = animateCalls.find((c) => c.el.classList.contains("quick-buttons-scrollbar"));
      const enterAddBtn = animateCalls.find((c) => c.el.classList.contains("quick-tag-add-button"));
      const enterCount = animateCalls.find((c) => c.el.classList.contains("quick-tag-count"));
      const enterExitBtn = animateCalls.find((c) => c.el.classList.contains("quick-tag-focus-button"));
      expect(enterBackdrop?.el.dataset.focusMorphOverlay).toBe("backdrop");
      expect(enterCard?.options).toEqual({ duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      expect(enterCard?.keyframes).toEqual([
        { transform: "translate(0px, 192px)", clipPath: "inset(0px 0px 496px 0px round var(--desk-card-radius, 14px))" },
        { transform: "translate(0px, 0px)", clipPath: "inset(0px 0px 0px 0px round var(--desk-card-radius, 14px))" },
      ]);
      expect(enterAddBtn).toBeUndefined();
      expect(enterCount?.keyframes).toEqual([
        { transform: "translateX(30px)" },
        { transform: "translateX(0px)" },
      ]);
      expect(enterExitBtn?.options?.fill).toBe("backwards");
      expect(enterExitBtn?.keyframes).toEqual([
        { opacity: 0, transform: "scale(0.82)" },
        { opacity: 1, transform: "scale(1)" },
      ]);
      expect(enterCard?.el.classList.contains("quick-tag-group-move")).toBe(false);
      enterCard?.onfinish?.();
      await wrapper.vm.$nextTick();

      animateCalls.length = 0;
      await wrapper.get('[data-testid="quick-tag-exit-focus"]').trigger("click");
      await wrapper.vm.$nextTick();

      const exitCard = animateCalls.find((c) => c.el.classList.contains("quick-tag-group"));
      const exitStage = animateCalls.find((c) => c.el.classList.contains("quick-buttons-scrollbar"));
      const exitAddBtn = animateCalls.find((c) => c.el.classList.contains("quick-tag-add-button"));
      const exitCount = animateCalls.find((c) => c.el.classList.contains("quick-tag-count"));
      const exitFocusBtn = animateCalls.find((c) => c.el.classList.contains("quick-tag-focus-button"));
      expect(exitCard?.el.dataset.focusMorphOverlay).toBe("focus");
      expect(exitCard?.keyframes).toEqual([...enterCard!.keyframes].reverse());
      expect(exitStage?.keyframes).toEqual([...enterBackdrop!.keyframes].reverse());
      expect(exitAddBtn).toBeUndefined();
      expect(exitCount?.keyframes).toEqual([
        { transform: "translateX(0px)" },
        { transform: "translateX(30px)" },
      ]);
      expect(exitFocusBtn?.keyframes).toEqual([
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.82)" },
      ]);
      exitCard?.onfinish?.();
    } finally {
      HTMLElement.prototype.animate = origAnimate;
      vi.restoreAllMocks();
      wrapper.unmount();
    }
  });
});
