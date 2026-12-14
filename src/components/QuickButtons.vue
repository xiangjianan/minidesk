<script setup lang="ts">
import { useRemovalMotion } from "../composables/useRemovalMotion";
import { useGroupPip } from "../composables/useGroupPip";
import { beginDragDelete } from "../utils/dragDelete";
import { QuickAreaIcon as FlashOutline } from "../utils/areaIcons";
import SmartPasteIcon from "./SmartPasteIcon.vue";
import GroupPipHeader from "./GroupPipHeader.vue";
import ContextMenu from "./ContextMenu.vue";
import QuickListDialog from "./QuickListDialog.vue";
import MemoTransitionGroup from "./MemoTransitionGroup";
import { TITLE_MAX_LENGTH, limitTitle } from "../state/titleLimits";
import { setStickySelection } from "../utils/caret";
import { installPointerSort } from "../utils/pointerSort";
import { isGroupDropBefore } from "../utils/groupDrop";
import { createStickyCollapseController } from "../utils/stickyCollapse";
import { createGroupFocusMorph } from "../utils/groupFocusMorph";
import { isImeComposing } from "../utils/ime";
import { MOTION_DURATION_FAST, MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";
import { computed, h, nextTick, onBeforeUpdate, onMounted, onUnmounted, onUpdated, reactive, ref, watch } from "vue";
import type { Component, ComponentPublicInstance, VNode } from "vue";
import { NButton, NIcon, NInput, NModal, NScrollbar, NSelect } from "naive-ui";
import {
  Plus as AddOutline,
  LayoutGrid as AppsOutline,
  ChevronDown as ChevronDownOutline,
  ChevronsDownUp,
  ChevronsUpDown,
  CloudUpload as CloudUploadOutline,
  Pencil as CreateOutline,
  FileText as DocumentTextOutline,
  EyeOff as EyeOffOutline,
  Eye as EyeOutline,
  CircleHelp as HelpCircleOutline,
  Link as LinkOutline,
  LoaderCircle,
  Maximize2,
  PictureInPicture2,
  Minimize2,
  Maximize2 as ResizeOutline,
  ArrowLeftRight as SwapHorizontalOutline,
  Trash2 as TrashOutline,
  Ellipsis,
} from "lucide-vue-next";
import type { DropdownOption } from "naive-ui";
import type { AppLanguage, GuideKey, QuickApiBodyType, QuickApiHeader, QuickApiMethod, QuickButton, QuickButtonType, QuickTag, WorkspaceMoveTarget } from "../types";
import { GUIDE_MENU_OPTION } from "../state/defaults";
import { getIconHeadingText, getUiText } from "../state/i18n";
import type { QuickButtonGroup } from "../state/quickButtons";
import { buildVisibleQuickButtonGroups, filterVisibleQuickButtonGroups, groupQuickButtonsByColumn, hasOverloadedVisibleQuickButtonGroup, QUICK_BUTTON_OTHER_GROUP_ID, QUICK_BUTTON_EMPTY_GROUP_ID, QUICK_DENSITY_THRESHOLD } from "../state/quickButtons";
import { findQuickAppPresetByScheme, getQuickAppPresetHint, getQuickAppPresetTitle, getQuickShortcutName, QUICK_APP_PRESETS } from "../state/quickApps";
import { findQuickApiTemplate, QUICK_API_TEMPLATES } from "../state/quickApiTemplates";
import { globalSearchNormalized, globalSearchQuery } from "../state/globalSearch";
import { createExclusiveContextMenu, headingMenuPosition } from "../utils/contextMenu";
import type { PolishKind, PolishResult, PolishStyle } from "../sync/polishClient";
import { quickSmartPasteMessages, runQuickSmartPaste } from "../utils/smartPaste";
import type { SmartPastePhase } from "../utils/smartPaste";
import { probeClipboardForTextPaste } from "../utils/clipboard";
import { renderIcon, CopyActionIcon as CopyOutline, PasteActionIcon as ClipboardOutline } from "../utils/dropdownIcons";
import { buildCardColorMenuOption, parseCardColorMenuKey } from "../utils/cardColorMenu";
import { createDragAutoScroll, findDragScrollContainer } from "../utils/dragScroll";
import HighlightText from "./HighlightText.vue";

const props = withDefaults(defineProps<{
  workspaceId?: string;
  pendingApiIds?: ReadonlySet<string>;
  title: string;
  buttons: QuickButton[];
  tags?: QuickTag[];
  showHidden: boolean;
  otherCollapsed?: boolean;
  /** true = 小图标胶囊；false = 带图标的单行按钮。 */
  compact?: boolean;
  language?: AppLanguage;
  /** 智能粘贴调用（内部完成配对码管理）；未注入时不渲染智能粘贴入口。 */
  polish?: (kind: PolishKind, text: string, style?: PolishStyle) => Promise<PolishResult>;
  moveTargets?: WorkspaceMoveTarget[];
}>(), {
  tags: () => [],
  otherCollapsed: false,
  compact: false,
  language: "zh",
  moveTargets: () => [],
});

const emit = defineEmits<{
  titleUpdate: [id: string, value: string];
  save: [payload: { tagId?: string; id?: string; title: string; value: string; type: QuickButtonType; tagTitle?: string; apiMethod?: QuickApiMethod; apiHeaders?: QuickApiHeader[]; apiBodyType?: QuickApiBodyType; apiBody?: string }, revealAfterPaste?: boolean];
  delete: [id: string, anchor?: HTMLElement];
  copy: [id: string, anchor?: HTMLElement];
  copyText: [id: string, anchor?: HTMLElement];
  copyLink: [id: string, anchor?: HTMLElement];
  toggleHidden: [id: string];
  toggleShowHidden: [tagId?: string];
  toggleCompact: [];
  reorder: [dragId: string, targetId: string, insertBefore: boolean];
  moveToTag: [buttonId: string, tagId?: string, targetId?: string, insertBefore?: boolean];
  saveTag: [payload: { id?: string; title: string; backgroundColor?: string | null }];
  toggleTagCollapsed: [id: string];
  toggleAllTagsCollapsed: [collapsed: boolean];
  deleteTag: [id: string, anchor?: HTMLElement];
  deleteTagWithButtons: [tagId: string, anchor?: HTMLElement];
  guide: [key: GuideKey, anchor: HTMLElement, immediate?: boolean];
  declutter: [anchor: HTMLElement];
  moveButtonToWorkspace: [buttonId: string, workspaceId: string, tagId: string];
  moveTagToWorkspace: [tagId: string, workspaceId: string];
  columnCountChange: [count: number];
  assignTagColumn: [draggedId: string, targetColumn: number, anchorId: string | null, insertBefore: boolean];
  polishMessage: [phase: SmartPastePhase, message: string, anchor: HTMLElement | undefined];
}>();

const dialogOpen = ref(false);
const dialogTarget = ref<HTMLElement>();
const titleInput = ref<InstanceType<typeof NInput> | null>(null);
const listCreateDialog = ref<InstanceType<typeof QuickListDialog> | null>(null);
const editingId = ref<string | undefined>();
type QuickApiHeaderFormRow = QuickApiHeader & { id: string };

let headerRowId = 0;

function createHeaderRow(key = "", value = ""): QuickApiHeaderFormRow {
  headerRowId += 1;
  return { id: `header-${headerRowId}`, key, value };
}

function createHeaderRows(headers: QuickApiHeader[] | undefined): QuickApiHeaderFormRow[] {
  const rows = (headers ?? []).map((header) => createHeaderRow(header.key, header.value));
  return rows.length ? rows : [createHeaderRow()];
}

const form = reactive<{ title: string; value: string; tagTitle: string; tagId: string; type: QuickButtonType; apiMethod: QuickApiMethod; apiHeaders: QuickApiHeaderFormRow[]; apiBodyType: QuickApiBodyType; apiBody: string }>({
  title: "",
  value: "",
  tagTitle: "",
  tagId: "",
  type: "link",
  apiMethod: "GET",
  apiHeaders: [createHeaderRow()],
  apiBodyType: "none",
  apiBody: "",
});
const menu = ref<{ x: number; y: number; id?: string; anchor?: HTMLElement; tagTitle?: string; tagId?: string } | null>(null);
const openTagMenuId = computed(() => {
  const current = menu.value;
  if (!current || current.id || current.anchor?.ownerDocument !== document) return null;
  // The untagged group shares the area menu, but has its own trigger.
  return current.tagId ?? current.anchor.closest<HTMLElement>(".quick-tag-group")?.dataset.tagId ?? null;
});
const smartPastePending = ref(false);
// 卸载守卫：清空数据 bump boardEpoch 整树 remount 后旧实例 props 已冻结，引用比较不再变化，
// 必须单独拦截（与 TodoPanel 的 landingLists 守卫同口径）。
let isUnmounted = false;
onUnmounted(() => {
  isUnmounted = true;
});
const draggingId = ref<string | null>(null);
const draggingTagId = ref<string | null>(null);
const dragScroll = createDragAutoScroll({ wheelPauseMs: 240 });
const editingTagId = ref<string | null>(null);
const inlineTagDraft = ref("");
let inlineRenameInput: HTMLInputElement | null = null;
const dragHoverGroupId = ref<string | null>(null);
const leavingHiddenIds = new Set<string>();
const uiText = computed(() => getUiText(props.language));
const guideMenuOption = computed<DropdownOption>(() => ({ ...GUIDE_MENU_OPTION, label: uiText.value.common.tips }));
const exclusiveMenu = createExclusiveContextMenu(closeMenu, () => menu.value?.anchor);
const apiMethodOptions = computed(() =>
  ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map((method) => ({ label: method, value: method })),
);
const apiBodyTypeOptions = computed(() => [
  { label: uiText.value.quick.bodyNone, value: "none" },
  { label: uiText.value.quick.bodyJson, value: "json" },
  { label: uiText.value.quick.bodyText, value: "text" },
  { label: uiText.value.quick.bodyForm, value: "form" },
]);
const appPresetOptions = computed(() => [
  { label: uiText.value.quick.commonApp, value: "" },
  ...QUICK_APP_PRESETS.map((preset) => {
    const title = getQuickAppPresetTitle(preset, props.language);
    const hint = getQuickAppPresetHint(preset, props.language);
    return { label: hint ? `${title}（${hint}）` : title, value: preset.scheme };
  }),
]);
const selectedAppScheme = computed(() => {
  const preset = findQuickAppPresetByScheme(form.value);
  return preset ? preset.scheme : "";
});


onMounted(exclusiveMenu.mount);
onUnmounted(exclusiveMenu.unmount);


const groupedButtons = computed(() => {
  const base = buildVisibleQuickButtonGroups(props.buttons, props.tags, props.showHidden, uiText.value.quick.otherTag, props.otherCollapsed);
  const groups = filterVisibleQuickButtonGroups(base, globalSearchNormalized.value);
  if (!props.tags.length && dragHoverGroupId.value === QUICK_BUTTON_OTHER_GROUP_ID && !groups.some((group) => group.id === QUICK_BUTTON_OTHER_GROUP_ID)) {
    return [...groups.filter((group) => group.id !== QUICK_BUTTON_EMPTY_GROUP_ID), {
      id: QUICK_BUTTON_OTHER_GROUP_ID, title: uiText.value.quick.otherTag,
      buttons: [], reorderable: false, collapsed: false,
    }];
  }
  return groups;
});

// Quick actions always use one column, including legacy pinned tag layouts.
const panelRef = ref<HTMLElement | null>(null);
const stickyCollapse = createStickyCollapseController();
const focusedGroupId = defineModel<string | null>("fullscreenId", { default: null });
const groupFocusMorph = createGroupFocusMorph({
  getPanel: () => panelRef.value,
  getStage: () => panelRef.value?.querySelector<HTMLElement>('.quick-buttons-scrollbar:not([aria-hidden="true"])') ?? null,
  findCard: (id) => Array.from(panelRef.value?.querySelectorAll<HTMLElement>(".quick-tag-group[data-tag-id]") ?? [])
    .find((el) => el.dataset.tagId === id && !el.closest('[aria-hidden="true"]')) ?? null,
  cardAttr: "data-tag-id",
  getScrollContainers: () => {
    const container = panelRef.value?.querySelector<HTMLElement>('.quick-buttons-scrollbar:not([aria-hidden="true"]) > .n-scrollbar-container');
    return container ? [container] : [];
  },
  headSelector: ".quick-tag-heading",
  titleSelector: ".quick-tag-title",
  dotSelector: ".quick-tag-color-dot",
  chevronSelector: ".quick-tag-collapse-button",
  exitFocusSelector: ".quick-tag-focus-button",
  actionsSelectors: [".quick-tag-count", ".quick-tag-add-button", ".desk-paste-button", ".quick-tag-menu-button"],
});

function isGroupFocused(groupId: string): boolean {
  return focusedGroupId.value === groupId;
}

function enterGroupFocus(groupId: string): void {
  closeMenu();
  if (pipId.value === groupId) closePip();
  if (focusedGroupId.value === groupId) return;
  groupFocusMorph.enter(groupId, () => {
    focusedGroupId.value = groupId;
  });
}

function exitGroupFocus(): void {
  closeMenu();
  const exitingId = focusedGroupId.value;
  if (!exitingId) return;
  groupFocusMorph.exit(exitingId, () => {
    focusedGroupId.value = null;
  });
}

function toggleGroupFocus(groupId: string): void {
  if (focusedGroupId.value === groupId) exitGroupFocus();
  else enterGroupFocus(groupId);
}

function handleFocusEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (!focusedGroupId.value || dialogOpen.value || menu.value || editingTagId.value || isImeComposing(event)) return;
  event.preventDefault();
  exitGroupFocus();
}

let disposePointerSort: (() => void) | undefined;
onMounted(() => {
  window.addEventListener("keydown", handleFocusEscape);
  if (panelRef.value) disposePointerSort = installPointerSort(panelRef.value, ".quick-button, .quick-tag-heading", dragScroll.pauseForWheel);
});
onUnmounted(() => {
  window.removeEventListener("keydown", handleFocusEscape);
  disposePointerSort?.();
  stickyCollapse.dispose();
  groupFocusMorph.cleanup();
});

watch(groupedButtons, (groups) => {
  if (focusedGroupId.value && !groups.some((group) => group.id === focusedGroupId.value)) {
    groupFocusMorph.cleanup();
    focusedGroupId.value = null;
  }
}, { immediate: true });

const columnCount = 1;
// Group visible groups into explicit column buckets by their pinned `column`.
// Array order within a bucket = vertical order; 其他/空态 groups land last.
const removingRows = useRemovalMotion(panelRef, () => groupedButtons.value.length, ".quick-tag-column > .quick-tag-group");

const groupsByColumn = computed<QuickButtonGroup[][]>(() => groupQuickButtonsByColumn(groupedButtons.value, columnCount));
// Ignore layout-only changes, but include every button field so immutable
// replacement, edits, usage counts and drop payloads never retain stale data.
const buttonContentSignatures = computed(() => Object.fromEntries(
  groupedButtons.value.map(group => [group.id, JSON.stringify(group.buttons)]),
));

const buttonLayoutSignature = computed(() => JSON.stringify([
  props.compact,
  groupedButtons.value.map((group) => [group.id, group.collapsed, group.buttons.map((button) => [button.id, button.title])]),
]));
let renderedButtonLayout = buttonLayoutSignature.value;
const collapseSignature = () => JSON.stringify(groupedButtons.value.map(group => [group.id, group.collapsed]));
let renderedCollapseLayout = collapseSignature();
const quickHeights = new Map<HTMLElement, number>();
const quickHeightAnimations = new Map<HTMLElement, Animation>();

onBeforeUpdate(() => {
  if (groupFocusMorph.isMorphing.value) {
    quickHeights.clear();
    return;
  }
  if (renderedButtonLayout === buttonLayoutSignature.value) return;
  renderedButtonLayout = buttonLayoutSignature.value;
  const collapseChanged = renderedCollapseLayout !== collapseSignature();
  renderedCollapseLayout = collapseSignature();
  // CSS grid owns collapse, exactly as in TodoPanel. Never animate the parent
  // height too: nested height animations make the following groups bounce.
  if (collapseChanged) {
    for (const animation of quickHeightAnimations.values()) animation.cancel();
    quickHeightAnimations.clear();
    quickHeights.clear();
    return;
  }
  // Capture every current height before cancelling an interrupted animation.
  for (const element of panelRef.value?.querySelectorAll<HTMLElement>(".quick-tag-groups, .quick-tag-content") ?? []) {
    quickHeights.set(element, element.getBoundingClientRect().height);
  }
  for (const animation of quickHeightAnimations.values()) animation.cancel();
  quickHeightAnimations.clear();
});

onUpdated(() => {
  // Measure all final sizes before starting animations, so a group's animation
  // does not affect the measurement of the whole quick-actions area.
  const changes = [...quickHeights].filter(([element]) => element.isConnected)
    .map(([element, from]) => ({ element, from, to: element.getBoundingClientRect().height }));
  quickHeights.clear();
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  for (const { element, from, to } of changes) {
    if (Math.abs(from - to) < 0.5 || !element.animate) continue;
    const animation = element.animate(
      [{ height: `${from}px` }, { height: `${to}px` }],
      { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE },
    );
    quickHeightAnimations.set(element, animation);
    void animation.finished.catch(() => {}).then(() => {
      if (quickHeightAnimations.get(element) === animation) quickHeightAnimations.delete(element);
    });
  }
});

onUnmounted(() => {
  for (const animation of quickHeightAnimations.values()) animation.cancel();
  quickHeightAnimations.clear();
  quickHeights.clear();
});

function clampColumn(column: number): number {
  return Math.max(0, Math.min(column, columnCount - 1));
}

/** 显示列：真实标签读自身 column；其他/空态组固定最后一列。 */
function getGroupColumn(groupId: string): number {
  const group = groupedButtons.value.find((item) => item.id === groupId);
  if (!group) return 0;
  return group.column === undefined ? columnCount - 1 : clampColumn(group.column);
}
const canSubmit = computed(() => {
  if (form.title.trim().length === 0 || form.value.trim().length === 0) return false;
  if (form.type !== "api") return true;
  return form.apiBodyType === "none" || form.apiBody.trim().length > 0;
});
const moveMenuChildren = computed<DropdownOption[]>(() =>
  props.moveTargets.map((target) => ({ label: target.title, key: `move-ws:${target.id}` })),
);
const moveButtonMenuChildren = computed<DropdownOption[]>(() =>
  props.moveTargets.map((target) => ({
    label: target.title,
    key: `move-button-ws:${target.id}`,
    disabled: !target.quickGroups?.length,
    children: (target.quickGroups ?? []).map((group) => ({ label: group.title, key: `move-button:${target.id}:${group.id}` })),
  })),
);
const collapsibleGroups = computed(() =>
  groupedButtons.value.filter((group) => group.id !== QUICK_BUTTON_EMPTY_GROUP_ID),
);
const allTagsCollapsed = computed(() =>
  collapsibleGroups.value.length > 0 && collapsibleGroups.value.every((group) => Boolean(group.collapsed)),
);
const areaMenuOptions = computed<DropdownOption[]>(() => [
  { label: uiText.value.quick.newList, key: "create-list", icon: renderIcon(AddOutline) },
  { label: uiText.value.common.create, key: "add", icon: renderIcon(AddOutline) },
  { label: uiText.value.common.paste, key: "paste", icon: renderIcon(ClipboardOutline) },
  ...(props.polish
    ? [{ label: uiText.value.common.smartPaste, key: "smart-paste", icon: renderIcon(SmartPasteIcon) }]
    : []),
  { label: props.showHidden ? uiText.value.quick.hideHidden : uiText.value.quick.showHidden, key: "toggle-show-hidden", icon: renderIcon(props.showHidden ? EyeOffOutline : EyeOutline) },
  ...(collapsibleGroups.value.length > 0
    ? [{
        label: allTagsCollapsed.value ? uiText.value.space.expandAll : uiText.value.space.collapseAll,
        key: "toggle-all-collapsed",
        icon: renderIcon(allTagsCollapsed.value ? ChevronsUpDown : ChevronsDownUp),
      }]
    : []),
  { label: props.compact ? uiText.value.quick.largeButtons : uiText.value.quick.compactButtons, key: "toggle-compact", icon: renderIcon(ResizeOutline) },
  { ...guideMenuOption.value, icon: renderIcon(HelpCircleOutline) },
]);
const { pipSupported, pipId, pipTarget, togglePip, closePip } = useGroupPip(
  () => props.workspaceId, () => groupedButtons.value, "quick-tag-group", getGroupColor,
);

const menuOptions = computed<DropdownOption[]>(() => {
  if (menu.value?.tagId && !menu.value.id) {
    const tag = props.tags.find(item => item.id === menu.value?.tagId);
    const showHidden = tag?.showHidden ?? props.showHidden;
    const isFocusedTarget = Boolean(tag && focusedGroupId.value === tag.id && pipId.value !== tag.id);
    return [
      { label: uiText.value.common.rename, key: "edit-tag", icon: renderIcon(CreateOutline) },
      buildCardColorMenuOption(tag?.backgroundColor, uiText.value),
      ...(pipSupported ? [{
        label: pipId.value === tag?.id ? uiText.value.space.returnFromPopOut : uiText.value.space.popOut,
        key: "toggle-pip",
        icon: renderIcon(PictureInPicture2),
      }] : []),
      {
        label: isFocusedTarget ? uiText.value.common.exitFullscreen : uiText.value.common.fullscreen,
        key: isFocusedTarget ? "exit-focus-tag" : "focus-tag",
        icon: renderIcon(isFocusedTarget ? Minimize2 : Maximize2),
      },
      { label: showHidden ? uiText.value.quick.hideHidden : uiText.value.quick.showHidden, key: "toggle-show-hidden", icon: renderIcon(showHidden ? EyeOffOutline : EyeOutline) },
      ...areaMenuOptions.value.filter((option) => ["add", "paste", "smart-paste"].includes(String(option.key))),
      ...(moveMenuChildren.value.length > 0
        ? [{
            label: uiText.value.common.moveToWorkspace,
            key: "move-tag",
            icon: renderIcon(SwapHorizontalOutline),
            children: moveMenuChildren.value,
          }]
        : []),
      { label: uiText.value.quick.deleteTag, key: "delete-tag", disabled: props.tags.length <= 1, icon: renderIcon(TrashOutline, true) },
    ];
  }
  const button = props.buttons.find((item) => item.id === menu.value?.id);
  if (!menu.value?.id) return areaMenuOptions.value.filter(option =>
    !["add", "paste", "smart-paste", "toggle-show-hidden"].includes(String(option.key)),
  );

  return [
    ...areaMenuOptions.value.filter((option) => option.key === "add"),
    { label: uiText.value.common.edit, key: "edit", icon: renderIcon(CreateOutline) },
    { label: button?.hidden ? uiText.value.quick.show : uiText.value.quick.hide, key: "toggle-hidden", icon: renderIcon(button?.hidden ? EyeOutline : EyeOffOutline) },
    ...(button
      ? [
          { label: uiText.value.quick.copyTitle, key: "copy-text", icon: renderIcon(DocumentTextOutline) },
          { label: button.type === "text" ? uiText.value.quick.copyContent : button.type === "api" ? uiText.value.quick.copyRequestUrl : button.type === "app" ? uiText.value.quick.copyAppScheme : uiText.value.quick.copyLink, key: "copy-link", icon: renderIcon(CopyOutline) },
        ]
      : []),
    ...areaMenuOptions.value.filter((option) => ["paste", "smart-paste"].includes(String(option.key))),
    ...(moveMenuChildren.value.length > 0
      ? [{
          label: uiText.value.common.moveToWorkspace,
          key: "move-button",
          icon: renderIcon(SwapHorizontalOutline),
          children: moveButtonMenuChildren.value,
        }]
      : []),
    { label: uiText.value.common.delete, key: "delete", icon: renderIcon(TrashOutline, true) },
  ];
});

function openAdd(anchor?: HTMLElement, tagTitle = "", tagId?: string): void {
  if (anchor && anchor === anchor.ownerDocument.activeElement) anchor.blur();
  editingId.value = undefined;
  form.title = "";
  form.value = "";
  const list = props.tags.find(tag => tag.id === tagId) ?? props.tags.find(tag => tag.title === tagTitle) ?? props.tags[0];
  form.tagTitle = list?.title ?? "";
  form.tagId = list?.id ?? "";
  form.type = "link";
  form.apiMethod = "GET";
  form.apiHeaders = [createHeaderRow()];
  form.apiBodyType = "none";
  form.apiBody = "";
  dialogTarget.value = anchor && anchor.ownerDocument !== document ? anchor.ownerDocument.body : undefined;
  dialogOpen.value = true;
  if (anchor) emit("guide", "addQuick", anchor);
}

function openEdit(id: string, anchor?: HTMLElement): void {
  const button = props.buttons.find((item) => item.id === id);
  if (!button) return;
  editingId.value = id;
  form.title = button.title;
  form.value = button.value;
  form.tagTitle = getQuickTagTitle(button.tagId);
  form.tagId = button.tagId ?? props.tags[0]?.id ?? "";
  form.type = button.type;
  form.apiMethod = button.apiMethod ?? "GET";
  form.apiHeaders = createHeaderRows(button.apiHeaders);
  form.apiBodyType = button.apiBodyType ?? "none";
  form.apiBody = button.apiBody ?? "";
  dialogTarget.value = anchor && anchor.ownerDocument !== document ? anchor.ownerDocument.body : undefined;
  dialogOpen.value = true;
  menu.value = null;
  void nextTick(() => {
    titleInput.value?.focus();
    titleInput.value?.select();
  });
}

function setInlineRenameInput(el: Element | ComponentPublicInstance | null): void {
  inlineRenameInput = el instanceof HTMLInputElement ? el : null;
}

function startInlineTagRename(groupId: string, groupTitle: string): void {
  if (!isRealTagGroup(groupId)) return;
  editingTagId.value = groupId;
  inlineTagDraft.value = groupTitle;
  void nextTick(() => {
    inlineRenameInput?.focus();
    if (inlineRenameInput) setStickySelection(inlineRenameInput, 0, inlineRenameInput.value.length);
  });
}

function commitInlineTagRename(): void {
  const id = editingTagId.value;
  if (!id) return;
  const title = limitTitle(inlineTagDraft.value);
  editingTagId.value = null;
  const tag = props.tags.find((item) => item.id === id);
  if (tag && title && title !== tag.title) emit("saveTag", { id, title });
}

function cancelInlineTagRename(): void {
  editingTagId.value = null;
}

function getQuickTagTitle(tagId?: string): string {
  if (!tagId) return "";
  return props.tags.find((tag) => tag.id === tagId)?.title ?? "";
}


function setQuickType(type: QuickButtonType): void {
  form.type = type;
  if (type !== "api") {
    form.apiHeaders = [createHeaderRow()];
    form.apiBodyType = "none";
    form.apiBody = "";
  } else if (form.apiHeaders.length === 0) {
    form.apiHeaders = [createHeaderRow()];
  }
}


function selectAppPreset(scheme: string): void {
  if (!scheme) return;
  const preset = QUICK_APP_PRESETS.find((item) => item.scheme === scheme);
  if (!preset) return;
  form.value = preset.scheme;
  form.title = getQuickAppPresetTitle(preset, props.language);
}

function updateQuickValue(value: string): void {
  form.value = value;
  if (editingId.value || form.type !== "app") return;
  const shortcutName = getQuickShortcutName(value);
  if (shortcutName) form.title = shortcutName;
}

function selectApiTemplate(key: string): void {
  const template = findQuickApiTemplate(key);
  if (!template) return;
  form.apiMethod = template.method;
  form.apiHeaders = createHeaderRows(template.headers);
  form.apiBodyType = template.bodyType;
  form.apiBody = template.body;
}

function addApiHeader(): void {
  form.apiHeaders.push(createHeaderRow());
}

function removeApiHeader(id: string): void {
  form.apiHeaders = form.apiHeaders.filter((header) => header.id !== id);
  if (form.apiHeaders.length === 0) form.apiHeaders = [createHeaderRow()];
}

function getApiHeadersPayload(): QuickApiHeader[] {
  return form.apiHeaders
    .map((header) => ({ key: header.key.trim(), value: header.value.trim() }))
    .filter((header) => header.key.length > 0);
}

function submit(): void {
  if (!canSubmit.value) return;

  emit("save", {
    id: editingId.value,
    title: form.title.trim(),
    value: form.value,
    type: form.type,
    tagTitle: form.tagTitle.trim(),
    tagId: form.tagId || undefined,
    ...(form.type === "api"
      ? { apiMethod: form.apiMethod, apiHeaders: getApiHeadersPayload(), apiBodyType: form.apiBodyType, apiBody: form.apiBody }
      : {}),
  });
  closeDialog();
}

function closeDialog(): void {
  dialogOpen.value = false;
}

function openMenu(event: MouseEvent, id: string): void {
  event.preventDefault();
  event.stopPropagation();
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  const tagId = props.buttons.find((button) => button.id === id)?.tagId;
  menu.value = { x: event.clientX, y: event.clientY, id, tagId, tagTitle: getQuickTagTitle(tagId), anchor: event.currentTarget as HTMLElement };
}

function openAreaMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const button = target.closest("button");
  if (target.closest("input, textarea, .quick-button") || button) return;
  const group = target.closest<HTMLElement>(".quick-tag-group");
  const tagId = group?.dataset.tagId;
  if (tagId && isRealTagGroup(tagId)) {
    openTagMenu(event, tagId);
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = { x: event.clientX, y: event.clientY, anchor: event.currentTarget as HTMLElement };
}

/** 标签菜单仅管理当前标签及其内容。 */
function openTagMenu(event: MouseEvent, tagId: string, fromToolbar = false): void {
  const target = event.target as HTMLElement;
  if (!fromToolbar && target.closest("button, input, textarea")) return;
  if (!isRealTagGroup(tagId)) return;
  if (fromToolbar && menu.value?.anchor === event.currentTarget) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = { ...headingMenuPosition(event), anchor: event.currentTarget as HTMLElement, tagId, tagTitle: props.tags.find((tag) => tag.id === tagId)?.title };
}

function openHeaderMenu(event: MouseEvent): void {
  if (menu.value?.anchor === event.currentTarget) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = { ...headingMenuPosition(event), anchor: event.currentTarget as HTMLElement };
}



watch(pipId, () => {
  if (menu.value?.anchor && menu.value.anchor.ownerDocument !== document) closeMenu();
  if (dialogTarget.value) {
    closeDialog();
    dialogTarget.value = undefined;
  }
});

function closeMenu(): void {
  menu.value = null;
}

function handleMenuSelect(key: string): void {
  if (!menu.value) return;
  const { id, anchor, tagTitle, tagId } = menu.value;
  closeMenu();
  if (key.startsWith("move-button:")) {
    for (const target of props.moveTargets) {
      for (const group of target.quickGroups ?? []) {
        if (key === `move-button:${target.id}:${group.id}` && id) emit("moveButtonToWorkspace", id, target.id, group.id);
      }
    }
    return;
  }
  if (key.startsWith("move-ws:")) {
    const workspaceId = key.slice("move-ws:".length);
    if (tagId && !id) emit("moveTagToWorkspace", tagId, workspaceId);
    return;
  }
  if (key === "color") return;
  const colorChoice = parseCardColorMenuKey(key);
  if (colorChoice !== undefined && tagId) {
    const tag = props.tags.find(item => item.id === tagId);
    if (tag) emit("saveTag", { id: tag.id, title: tag.title, backgroundColor: colorChoice });
    return;
  }
  if (key === "edit-tag" && tagId) {
    void listCreateDialog.value?.open(anchor, props.tags.find(tag => tag.id === tagId));
    return;
  }
  if (key === "toggle-pip" && tagId) {
    void togglePip(tagId);
    return;
  }
  if (key === "focus-tag" && tagId) {
    enterGroupFocus(tagId);
    return;
  }
  if (key === "exit-focus-tag") {
    exitGroupFocus();
    return;
  }
  if (key === "delete-tag") {
    if (tagId && props.tags.length > 1) emit("deleteTagWithButtons", tagId, anchor);
    return;
  }
  if (key === "add") {
    openAdd(anchor, tagTitle, tagId);
    return;
  }
  if (key === "toggle-show-hidden") {
    handleToggleShowHidden(anchor, tagId);
    return;
  }
  if (key === "toggle-compact") {
    emit("toggleCompact");
    return;
  }
  if (key === "toggle-all-collapsed") {
    emit("toggleAllTagsCollapsed", !allTagsCollapsed.value);
    return;
  }
  if (key === "create-list") {
    void listCreateDialog.value?.open(anchor);
    return;
  }
  if (key === "paste") {
    void pasteQuick(tagTitle, anchor);
    return;
  }
  if (key === "smart-paste") {
    void runQuickSmartPasteFlow(tagTitle, anchor);
    return;
  }
  if (key === "guide" && anchor) emit("guide", "quickButtons", anchor, true);
  if (!id) return;
  if (key === "copy-text") emit("copyText", id, anchor);
  if (key === "copy-link") emit("copyLink", id, anchor);
  if (key === "edit") openEdit(id, anchor);
  if (key === "toggle-hidden") {
    const btn = props.buttons.find((b) => b.id === id);
    if (btn && !btn.hidden) leavingHiddenIds.add(id);
    emit("toggleHidden", id);
  }
  if (key === "delete") emit("delete", id, anchor);
}

function handleAreaClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea, .quick-button, .header-actions")) return;
  const anchor = event.currentTarget as HTMLElement;
  if (hasOverloadedVisibleGroup.value) {
    emit("declutter", anchor);
    return;
  }
  emit("guide", "quickButtons", anchor);
}

const hasOverloadedVisibleGroup = computed(() =>
  hasOverloadedVisibleQuickButtonGroup(props.buttons, props.tags, QUICK_DENSITY_THRESHOLD),
);

function handleToggleShowHidden(anchor?: HTMLElement, tagId?: string): void {
  emit("toggleShowHidden", tagId);
  if (anchor) emit("guide", "toggleHiddenQuick", anchor);
}

function handleTagDragStart(event: DragEvent, id: string): void {
  if (groupedButtons.value.length <= 1) {
    event.preventDefault();
    return;
  }
  draggingTagId.value = id;
  const anchor = event.currentTarget as HTMLElement;
  beginDragDelete(() => emit("deleteTagWithButtons", id, anchor));
}

function handleQuickButtonDragStart(event: DragEvent, button: QuickButton): void {
  draggingId.value = button.id;
  if (!event.dataTransfer) return;
  const anchor = event.currentTarget as HTMLElement;
  beginDragDelete(() => emit("delete", button.id, anchor));
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData("application/x-quick-text", button.value);
}

function handleQuickDragOver(event: DragEvent): void {
  const types = Array.from(event.dataTransfer?.types ?? []);
  const hasText = types.includes("text/plain") || types.includes("text/uri-list") || types.includes("application/x-todo-text");
  if (hasText && !types.includes("Files")) {
    event.preventDefault();
    event.dataTransfer!.dropEffect = "copy";
    dragHoverGroupId.value = (event.target as HTMLElement | null)?.closest<HTMLElement>(".quick-tag-group")?.dataset.tagId ?? props.tags[0]?.id ?? QUICK_BUTTON_OTHER_GROUP_ID;
  }
  if (draggingId.value || draggingTagId.value) {
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    dragScroll.update(findDragScrollContainer(event.target, "quick-buttons-scrollbar"), event.clientY);
  }
}

function handleQuickDragLeave(event?: DragEvent): void {
  if (dragHoverGroupId.value === null) return;
  const nextTarget = event?.relatedTarget;
  if (nextTarget instanceof HTMLElement && panelRef.value?.contains(nextTarget)) {
    dragHoverGroupId.value = nextTarget.closest<HTMLElement>(".quick-tag-group")?.dataset.tagId ?? props.tags[0]?.id ?? QUICK_BUTTON_OTHER_GROUP_ID;
    return;
  }
  dragHoverGroupId.value = null;
}

function handleQuickDragEnd(): void {
  handleQuickDragLeave();
  dragScroll.stop();
}

function readQuickDropText(transfer: DataTransfer | null): string {
  if (!transfer) return "";
  const todoText = transfer.getData("application/x-todo-text");
  if (todoText.trim()) return todoText;
  const plain = transfer.getData("text/plain");
  if (plain.trim()) return plain;
  // Windows often exposes dragged URLs only as text/uri-list (no text/plain flavor).
  const uriList = transfer.getData("text/uri-list");
  if (uriList.trim()) {
    const firstUrl = uriList.split(/\r?\n/).find((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith("#");
    });
    if (firstUrl) return firstUrl.trim();
  }
  return "";
}

function classifyQuickText(rawText: string): { title: string; value: string; type: QuickButtonType } {
  const text = rawText.trim();
  const isWebUrl = /^https?:\/\//.test(text);
  const isAppScheme = /^[a-z][a-z0-9+.\-]*:\/\//i.test(text) && !isWebUrl;
  const title = isWebUrl
    ? (() => { try { return new URL(text).hostname; } catch { return text.slice(0, 25); } })()
    : text.slice(0, 20);
  const type: QuickButtonType = isWebUrl ? "link" : isAppScheme ? "app" : "text";
  return { title, value: text, type };
}

function buildQuickDropPayload(rawText: string, groupId?: string): { title: string; value: string; type: QuickButtonType; tagTitle?: string } {
  const tagTitle = groupId && isRealTagGroup(groupId)
    ? props.tags.find((tag) => tag.id === groupId)?.title
    : undefined;
  return { ...classifyQuickText(rawText), tagTitle };
}

async function pasteQuick(tagTitle?: string, anchor?: HTMLElement): Promise<void> {
  const probe = await probeClipboardForTextPaste(anchor?.ownerDocument.defaultView ?? undefined);
  if (probe.kind !== "text") {
    const message = probe.kind === "image" ? uiText.value.app.pasteImageClipboard : uiText.value.app.pasteEmptyClipboard;
    emit("polishMessage", "fallback", message, anchor ?? panelRef.value ?? undefined);
    return;
  }
  const trimmed = probe.text.trim();
  if (!trimmed) return;
  emit("save", { ...classifyQuickText(trimmed), tagTitle }, true);
}

/** 快捷动作智能粘贴：剪贴板 → 服务端生成按钮 → 落位；失败退化为普通粘贴语义（classifyQuickText）。
 *  落位前比对 buttons 引用丢弃迟到结果（切工作区/结构性替换），与提醒区 landingLists 守卫同口径。 */
async function runQuickSmartPasteFlow(tagTitle: string | undefined, anchor?: HTMLElement): Promise<void> {
  if (!props.polish || smartPastePending.value) return;
  smartPastePending.value = true;
  const landingButtons = props.buttons;
  try {
    await runQuickSmartPaste({
      kind: "quick",
      polish: props.polish,
      messages: quickSmartPasteMessages(uiText.value),
      anchor,
      insert: (button) => {
        if (isUnmounted || props.buttons !== landingButtons) return;
        emit("save", { ...button, tagTitle });
      },
      fallbackButton: classifyQuickText,
      notify: (phase, message, anchor) => emit("polishMessage", phase, message, anchor),
    });
  } finally {
    smartPastePending.value = false;
  }
}

function handleExternalQuickDrop(event: DragEvent, groupId: string): boolean {
  if (draggingId.value || draggingTagId.value) return false;
  // Inner drops stop bubbling, so clear the target highlight here too.
  dragHoverGroupId.value = null;
  const text = readQuickDropText(event.dataTransfer);
  if (!text.trim()) return false;
  if (groupedButtons.value.find((group) => group.id === groupId)?.collapsed) emit("toggleTagCollapsed", groupId);
  emit("save", buildQuickDropPayload(text, groupId));
  return true;
}

function handleQuickDrop(event: DragEvent): void {
  event.preventDefault();
  dragHoverGroupId.value = null;
  const text = readQuickDropText(event.dataTransfer);
  if (!text.trim()) return;
  emit("save", buildQuickDropPayload(text));
}

const MOVE_DURATION = MOTION_DURATION_MEDIUM;

function onQuickBeforeEnter(el: Element): void {
  const e = el as HTMLElement;
  if (!e.closest(".is-sort-committing")) e.style.opacity = "0";
}

function onQuickEnter(el: Element, done: () => void): void {
  const e = el as HTMLElement;
  if (e.closest(".is-sort-committing")) { done(); return; }
  requestAnimationFrame(() => {
    e.style.transition = `opacity ${MOTION_DURATION_FAST}ms ${MOTION_EASE}, transform ${MOTION_DURATION_MEDIUM}ms ${MOTION_EASE}`;
    e.style.opacity = e.classList.contains("is-hidden") ? "0.42" : "1";
  });
  setTimeout(done, MOTION_DURATION_MEDIUM);
}

function onQuickAfterEnter(el: Element): void {
  const e = el as HTMLElement;
  e.style.transition = "";
  e.style.opacity = "";
}

function onQuickBeforeLeave(el: Element): void {
  const e = el as HTMLElement;
  const id = e.dataset.id;
  if (id && leavingHiddenIds.has(id)) {
    e.style.display = "none";
    leavingHiddenIds.delete(id);
  }
}

function onQuickLeave(el: Element, done: () => void): void {
  done();
}

function onQuickAfterLeave(el: Element): void {
  const e = el as HTMLElement;
  e.style.display = "";
}

function onQuickBeforeMove(el: Element): void {
  const e = el as HTMLElement;
  e.style.transition = `transform ${MOVE_DURATION}ms ${MOTION_EASE}`;
}

function onQuickMove(el: Element, done: () => void): void {
  setTimeout(done, MOVE_DURATION);
}

function onQuickAfterMove(el: Element): void {
  const e = el as HTMLElement;
  e.style.transition = "";
}

function onTagDrop(event: DragEvent, groupId: string): void {
  if (draggingId.value && isQuickButtonTargetGroup(groupId)) {
    const targetTagId = getGroupTagId(groupId);
    if (getQuickButtonTagId(draggingId.value) !== targetTagId) emit("moveToTag", draggingId.value, targetTagId);
    return;
  }
  if (handleExternalQuickDrop(event, groupId)) return;
  if (!draggingTagId.value || draggingTagId.value === groupId || !isRealTagGroup(groupId)) return;
  // 标签落位与提醒列表一致：根据标题中线判断前后位置。
  emit("assignTagColumn", draggingTagId.value, getGroupColumn(groupId), groupId, isGroupDropBefore(event, ".quick-tag-group", ".quick-tag-heading"));
}

/**
 * 列空白区（不属于任何标签组的区域）承接标签拖放：加入该列并追加到列尾。
 * 仅在拖标签时放行 dragover——否则外部文本/按钮拖拽会被标记成可放置，
 * drop 又不处理，浏览器会执行默认动作（如跳转拖入的 URL）。
 */
function handleColumnDragOver(event: DragEvent): void {
  if (!draggingTagId.value) return;
  event.preventDefault();
}

function handleColumnDrop(event: DragEvent, columnIndex: number): void {
  if (!draggingTagId.value) return;
  event.preventDefault();
  event.stopPropagation();
  emit("assignTagColumn", draggingTagId.value, clampColumn(columnIndex), null, false);
}

function handleTagDragOver(event: DragEvent, groupId: string): void {
  const types = Array.from(event.dataTransfer?.types ?? []);
  const isExternalText = !draggingId.value && !draggingTagId.value
    && !types.includes("Files")
    && (types.includes("text/plain") || types.includes("text/uri-list") || types.includes("application/x-todo-text"));
  if (isExternalText) {
    event.preventDefault();
    return;
  }
  if (!isQuickButtonTargetGroup(groupId) && !isRealTagGroup(groupId)) return;
  if (!draggingId.value && !draggingTagId.value) return;
  if (draggingTagId.value && !isRealTagGroup(groupId)) return;
  event.preventDefault();
}

function getQuickButtonTagId(id: string): string | undefined {
  return props.buttons.find((button) => button.id === id)?.tagId;
}

function isRealTagGroup(groupId: string): boolean {
  return props.tags.some((tag) => tag.id === groupId);
}

function isQuickButtonTargetGroup(groupId: string): boolean {
  return groupId === "__other" || isRealTagGroup(groupId);
}

function getGroupTagId(groupId: string): string | undefined {
  return groupId === "__other" ? undefined : groupId;
}

function getGroupColor(groupId: string): string | undefined {
  return props.tags.find((tag) => tag.id === groupId)?.backgroundColor;
}

function handleToggleTagCollapsed(group: QuickButtonGroup): void {
  const nextCollapsed = !group.collapsed;
  if (nextCollapsed) {
    const scrollContainer = panelRef.value?.querySelector<HTMLElement>(".quick-buttons-scrollbar .n-scrollbar-container");
    const card = Array.from(panelRef.value?.querySelectorAll<HTMLElement>(".quick-tag-group[data-tag-id]") ?? [])
      .find((el) => el.dataset.tagId === group.id);
    stickyCollapse.prepare(group.id, {
      scrollContainer,
      card,
      body: card?.querySelector<HTMLElement>(".quick-buttons"),
      contentBox: card?.querySelector<HTMLElement>(".quick-tag-clip"),
    });
  } else {
    stickyCollapse.clear(group.id);
  }
  emit("toggleTagCollapsed", group.id);
}

function handleQuickButtonDrop(event: DragEvent, targetButtonId: string, targetGroupId: string): void {
  dragHoverGroupId.value = null;
  if (handleExternalQuickDrop(event, targetGroupId)) return;
  // 标签拖到某个按钮上松手：与提醒列表一致回落为该组的列落位（按钮自身的
  // drop 带 .stop，不回落会被直接吞掉）。
  if (!draggingId.value && draggingTagId.value) {
    if (draggingTagId.value !== targetGroupId && isRealTagGroup(targetGroupId)) {
      emit("assignTagColumn", draggingTagId.value, getGroupColumn(targetGroupId), targetGroupId, isGroupDropBefore(event, ".quick-tag-group", ".quick-tag-heading"));
    }
    return;
  }
  if (!draggingId.value || draggingId.value === targetButtonId) return;
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const insertBefore = event.clientY <= bounds.top + bounds.height / 2;
  if (isQuickButtonTargetGroup(targetGroupId)) {
    const targetTagId = getGroupTagId(targetGroupId);
    if (getQuickButtonTagId(draggingId.value) !== targetTagId) {
      emit("moveToTag", draggingId.value, targetTagId, targetButtonId, insertBefore);
      return;
    }
  }
  emit("reorder", draggingId.value, targetButtonId, insertBefore);
}

function handleQuickGroupDrop(event: DragEvent, groupId: string): void {
  if (draggingId.value && isQuickButtonTargetGroup(groupId)) {
    const targetTagId = getGroupTagId(groupId);
    if (getQuickButtonTagId(draggingId.value) !== targetTagId) emit("moveToTag", draggingId.value, targetTagId);
    return;
  }
  if (handleExternalQuickDrop(event, groupId)) return;
  onTagDrop(event, groupId);
}
</script>

<template>
  <section
    ref="panelRef"
    class="split-block quick-block"
    :class="{
      'is-compact': compact,
      'is-group-fullscreen': Boolean(focusedGroupId),
      'is-focus-morphing': groupFocusMorph.isMorphing.value,
    }"
    @click="handleAreaClick"
    @pointerdown.capture="menu && exclusiveMenu.handleClickOutside($event)"
    @contextmenu="openAreaMenu"
    @dragover="handleQuickDragOver"
    @dragleave="handleQuickDragLeave"
    @drop="handleQuickDrop"
    @dragend="handleQuickDragEnd"
  >
    <div class="panel-header desk-zone-heading">
      <h2 id="quick-title">
        <NIcon :component="FlashOutline" />
        <span>{{ getIconHeadingText(title, 'quick') }}</span>
      </h2>
      <div class="header-actions">
        <button
          type="button"
          class="quick-menu-button icon-button"
          aria-haspopup="menu"
          :aria-expanded="Boolean(menu && !menu.id && !menu.tagId && !openTagMenuId)"
          :aria-label="uiText.quick.menu"
          :title="uiText.quick.menu"
          @click="openHeaderMenu"
        >
          <NIcon :component="Ellipsis" />
        </button>
      </div>
    </div>

    <NScrollbar class="quick-buttons-scrollbar" trigger="none" :aria-label="uiText.quick.list" @click="closeMenu" @contextmenu="openAreaMenu">
      <div
        class="quick-tag-groups"
        :class="{ 'is-multi-column': columnCount > 1 }"
        :style="columnCount > 1 ? { gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` } : undefined"
      >
        <TransitionGroup
          v-for="(bucket, columnIndex) in groupsByColumn"
          :key="columnIndex"
          tag="div"
          class="quick-tag-column" :move-class="removingRows() ? 'removal-move' : undefined"
          :name="groupFocusMorph.isMorphing.value ? undefined : 'quick-tag-group'"
          @dragover="handleColumnDragOver"
          @drop="handleColumnDrop($event, columnIndex)"
        >
        <section
          v-for="group in bucket"
          :key="group.id"
          class="quick-tag-group"
          :class="{
            'is-empty': group.id === QUICK_BUTTON_EMPTY_GROUP_ID,
            'drag-hover': dragHoverGroupId === group.id,
            'is-group-focused': isGroupFocused(group.id),
          }"
          :style="getGroupColor(group.id) ? { '--quick-list-color': getGroupColor(group.id) } : undefined"
          :data-tag-id="group.id"
          @dragover="handleTagDragOver($event, group.id)"
          @drop.stop.prevent="handleQuickGroupDrop($event, group.id)"
        >
          <div
            v-if="group.title"
            class="quick-tag-heading"
            :class="{
              'is-dragging': draggingTagId === group.id,
              'is-static': !group.reorderable || groupedButtons.length <= 1 || isGroupFocused(group.id),
              'is-editing': editingTagId === group.id,
              'is-sort-drop-target': group.collapsed && !isGroupFocused(group.id) && dragHoverGroupId === group.id,
            }"
            :draggable="group.reorderable && groupedButtons.length > 1 && editingTagId !== group.id && !isGroupFocused(group.id)"
            @contextmenu="openTagMenu($event, group.id)"
            @dragstart="group.reorderable && !isGroupFocused(group.id) && handleTagDragStart($event, group.id)"
            @dragover="handleTagDragOver($event, group.id)"
            @drop.stop.prevent="onTagDrop($event, group.id)"
            @dragend="draggingTagId = null"
          >
            <button
              v-if="group.id !== QUICK_BUTTON_EMPTY_GROUP_ID && !isGroupFocused(group.id)"
              type="button"
              class="quick-tag-collapse-button"
              :class="{ 'is-collapsed': group.collapsed }"
              :aria-label="group.collapsed ? uiText.quick.expandTag : uiText.quick.collapseTag"
              :aria-expanded="!group.collapsed"
              @mousedown.prevent
              @click.stop="handleToggleTagCollapsed(group)"
              @dblclick.stop
            >
              <NIcon :component="ChevronDownOutline" />
            </button>
            <span v-if="getGroupColor(group.id)" class="group-color-dot quick-tag-color-dot" aria-hidden="true" />
            <input
              v-if="editingTagId === group.id"
              :ref="setInlineRenameInput"
              v-model="inlineTagDraft"
              :maxlength="TITLE_MAX_LENGTH"
              class="quick-tag-title-input"
              :placeholder="uiText.quick.tagName"
              autocomplete="off"
              @keydown.enter.prevent="commitInlineTagRename"
              @keydown.esc.prevent="cancelInlineTagRename"
              @blur="commitInlineTagRename"
            />
            <span v-else class="quick-tag-title" :title="group.title">{{ group.title }}</span>

            <span v-if="editingTagId !== group.id" class="quick-tag-count">{{ group.buttons.length }}</span>
            <button
              v-if="isGroupFocused(group.id) && group.title && editingTagId !== group.id && group.id !== QUICK_BUTTON_EMPTY_GROUP_ID"
              type="button"
              class="quick-tag-focus-button icon-button"
              data-testid="quick-tag-exit-focus"
              :aria-label="uiText.common.exitFullscreen"
              :title="uiText.common.exitFullscreen"
              @mousedown.prevent
              @click.stop="exitGroupFocus()"
              @dblclick.stop
            >
              <NIcon :component="Minimize2" />
            </button>
            <button
              v-if="group.title && editingTagId !== group.id"
              type="button"
              class="quick-tag-add-button"
              :aria-label="uiText.quick.addInTag"
              :title="uiText.quick.addInTag"
              @mousedown.prevent
              @click.stop="openAdd($event.currentTarget as HTMLElement, isRealTagGroup(group.id) ? group.title : '', group.id)"
              @dblclick.stop
            >
              <NIcon :component="AddOutline" />
            </button>
            <button
              v-if="group.title && editingTagId !== group.id"
              type="button"
              class="icon-button desk-paste-button"
              :aria-label="uiText.common.paste"
              :title="uiText.common.paste"
              @mousedown.prevent
              @click.stop="pasteQuick(isRealTagGroup(group.id) ? group.title : '', $event.currentTarget as HTMLElement)"
              @dblclick.stop
            >
              <NIcon :component="ClipboardOutline" />
            </button>
            <button
              v-if="group.title && editingTagId !== group.id"
              type="button"
              class="quick-tag-menu-button icon-button"
              :aria-label="uiText.quick.menu"
              aria-haspopup="menu"
              :aria-expanded="openTagMenuId === group.id"
              :title="uiText.quick.menu"
              @mousedown.prevent
              @click.stop="isRealTagGroup(group.id) ? openTagMenu($event, group.id, true) : openHeaderMenu($event)"
              @dblclick.stop
            >
              <NIcon :component="Ellipsis" />
            </button>
          </div>
          <button v-if="pipId === group.id" type="button" class="space-pip-placeholder" @click.stop="closePip">
            {{ uiText.space.floatingPlaceholder }}
          </button>
          <Teleport :disabled="pipId !== group.id" :to="pipId === group.id ? pipTarget : 'body'">
            <GroupPipHeader
              v-if="pipId === group.id"
              :title="group.title"
              :add-label="uiText.quick.addInTag"
              :paste-label="uiText.common.paste"
              :menu-label="uiText.quick.menu"
              @add="openAdd($event, group.title, group.id)"
              @paste="pasteQuick(group.title, $event)"
              @menu="openTagMenu($event, group.id, true)"
              @contextmenu="openTagMenu($event, group.id)"
            />
          <div
            class="quick-tag-content"
            @contextmenu="pipId === group.id && openTagMenu($event, group.id)"
            :class="{ 'is-collapsed': group.collapsed && !isGroupFocused(group.id) && pipId !== group.id }"
            :aria-hidden="group.collapsed && !isGroupFocused(group.id) && pipId !== group.id"
            :inert="group.collapsed && !isGroupFocused(group.id) && pipId !== group.id"
          >
            <div class="quick-tag-clip">
            <MemoTransitionGroup
              :memo="[buttonContentSignatures[group.id], pendingApiIds, compact, group.buttons.some(button => button.id === draggingId) ? draggingId : null, globalSearchQuery, uiText]"
              :css="false"
              tag="div"
              class="quick-buttons"
              @before-enter="onQuickBeforeEnter"
              @enter="onQuickEnter"
              @after-enter="onQuickAfterEnter"
              @before-leave="onQuickBeforeLeave"
              @leave="onQuickLeave"
              @after-leave="onQuickAfterLeave"
              @before-move="onQuickBeforeMove"
              @move="onQuickMove"
              @after-move="onQuickAfterMove"
            >
              <button
                v-for="button in group.buttons"
                :key="button.id"
                class="quick-button"
                :class="{ 'is-hidden': button.hidden, 'is-copy': button.type === 'text', 'is-api': button.type === 'api', 'is-app': button.type === 'app', 'is-dragging': draggingId === button.id, 'is-menu-selected': menu?.id === button.id }"
                :data-id="button.id"
                :disabled="pendingApiIds?.has(button.id)"
                :aria-busy="pendingApiIds?.has(button.id) || undefined"
                :title="button.title"
                type="button"
                draggable="true"
                @click="emit('copy', button.id, $event.currentTarget as HTMLElement)"
                @contextmenu.stop="openMenu($event, button.id)"
                @dragstart="handleQuickButtonDragStart($event, button)"
                @dragover.prevent
                @drop.stop.prevent="handleQuickButtonDrop($event, button.id, group.id)"
                @dragend="draggingId = null"
              >
                <NIcon v-if="pendingApiIds?.has(button.id)" class="quick-button-icon quick-api-spinner" :component="LoaderCircle" />
                <NIcon v-else-if="button.type === 'text'" class="quick-button-icon" :component="CopyOutline" />
                <NIcon v-else-if="button.type === 'api'" class="quick-button-icon" :component="CloudUploadOutline" />
                <NIcon v-else-if="button.type === 'app'" class="quick-button-icon" :component="AppsOutline" />
                <NIcon v-else class="quick-button-icon" :component="LinkOutline" />
                <span class="quick-button-content">
                  <HighlightText class="quick-button-label" :text="button.title" :query="globalSearchQuery" />
                </span>
              </button>
            </MemoTransitionGroup>
            <button
              v-if="!globalSearchNormalized && group.title && group.buttons.length === 0"
              type="button"
              class="quick-add-row"
              :aria-label="uiText.quick.addInTag"
              :title="uiText.common.create"
              @click.stop="openAdd($event.currentTarget as HTMLElement, isRealTagGroup(group.id) ? group.title : '', group.id)"
            >
              <NIcon :component="AddOutline" />
              <span class="quick-add-row-label">{{ uiText.quick.addInTag }}</span>
            </button>
            </div>
          </div>
          </Teleport>
        </section>
        </TransitionGroup>
      </div>
    </NScrollbar>

    <ContextMenu v-if="menu" :to="pipTarget?.contains(menu.anchor ?? null) ? pipTarget.ownerDocument.body : undefined" :x="menu.x" :y="menu.y" :options="menuOptions"
      :polish-labels="true"
      @select="handleMenuSelect" @clickoutside="exclusiveMenu.handleClickOutside" />

    <NModal
      v-model:show="dialogOpen"
      :to="dialogTarget"
      preset="card"
      class="quick-dialog"
      :mask-closable="false"
      :title="editingId ? uiText.quick.dialogEdit : uiText.quick.dialogAdd"
    >
      <form class="quick-form" @submit.prevent="submit">
        <label>
          <span>{{ uiText.quick.title }}</span>
          <NInput ref="titleInput" v-model:value="form.title" :placeholder="uiText.quick.titlePlaceholder" autocomplete="off" />
        </label>
        <div class="quick-type-options quick-type-segmented" role="radiogroup" :aria-label="uiText.quick.dialogAdd">
          <button
            type="button"
            role="radio"
            class="quick-type-segment"
            :class="{ 'is-active': form.type === 'link' }"
            :aria-checked="form.type === 'link'"
            data-type="link"
            @click="setQuickType('link')"
          >
            <NIcon :component="LinkOutline" :size="14" />
            <span>{{ uiText.quick.linkType }}</span>
          </button>
          <button
            type="button"
            role="radio"
            class="quick-type-segment"
            :class="{ 'is-active': form.type === 'text' }"
            :aria-checked="form.type === 'text'"
            data-type="text"
            @click="setQuickType('text')"
          >
            <NIcon :component="CopyOutline" :size="14" />
            <span>{{ uiText.quick.textType }}</span>
          </button>
          <button
            type="button"
            role="radio"
            class="quick-type-segment"
            :class="{ 'is-active': form.type === 'app' }"
            :aria-checked="form.type === 'app'"
            data-type="app"
            @click="setQuickType('app')"
          >
            <NIcon :component="AppsOutline" :size="14" />
            <span>{{ uiText.quick.appType }}</span>
          </button>
          <button
            type="button"
            role="radio"
            class="quick-type-segment"
            :class="{ 'is-active': form.type === 'api' }"
            :aria-checked="form.type === 'api'"
            data-type="api"
            @click="setQuickType('api')"
          >
            <NIcon :component="CloudUploadOutline" :size="14" />
            <span>{{ uiText.quick.apiType }}</span>
          </button>
        </div>
        <label v-if="form.type === 'app'">
          <span>{{ uiText.quick.commonApp }}</span>
          <NSelect
            :to="dialogTarget"
            :value="selectedAppScheme"
            class="quick-app-preset-select"
            :options="appPresetOptions"
            @update:value="selectAppPreset"
          />
        </label>
        <label>
          <span>{{ form.type === "api" ? uiText.quick.requestUrl : form.type === "link" ? uiText.quick.linkAddress : form.type === "app" ? uiText.quick.appScheme : uiText.quick.copyText }}</span>
          <NInput
            :value="form.value"
            :placeholder="form.type === 'api' ? uiText.quick.requestUrlPlaceholder : form.type === 'link' ? uiText.quick.linkAddressPlaceholder : form.type === 'app' ? uiText.quick.appSchemePlaceholder : uiText.quick.copyTextPlaceholder"
            @update:value="updateQuickValue"
            :type="form.type === 'text' ? 'textarea' : 'text'"
            autocomplete="off"
            :autosize="form.type === 'text' ? { minRows: 4, maxRows: 8 } : undefined"
          />
        </label>
        <template v-if="form.type === 'api'">
          <div class="quick-api-templates">
            <span class="quick-api-templates-label">{{ uiText.quick.apiTemplates.label }}</span>
            <button
              v-for="template in QUICK_API_TEMPLATES"
              :key="template.key"
              type="button"
              :class="['quick-api-template', `quick-api-template-${template.key}`]"
              @click="selectApiTemplate(template.key)"
            >
              {{ uiText.quick.apiTemplates[template.key] }}
            </button>
          </div>
          <label>
            <span>{{ uiText.quick.requestMethod }}</span>
            <NSelect :to="dialogTarget" v-model:value="form.apiMethod" class="quick-api-method-select" :options="apiMethodOptions" />
          </label>
          <label>
            <span>{{ uiText.quick.requestHeaders }}</span>
            <div class="quick-api-headers">
              <div
                v-for="header in form.apiHeaders"
                :key="header.id"
                class="quick-api-header-row"
              >
                <NInput
                  v-model:value="header.key"
                  class="quick-api-header-key"
                  :placeholder="uiText.quick.requestHeaderKey"
                  autocomplete="off"
                />
                <NInput
                  v-model:value="header.value"
                  class="quick-api-header-value"
                  :placeholder="uiText.quick.requestHeaderValue"
                  autocomplete="off"
                />
                <button
                  type="button"
                  class="quick-api-remove-header icon-button is-delete"
                  :aria-label="uiText.quick.removeRequestHeader"
                  @click="removeApiHeader(header.id)"
                >
                  <NIcon :component="TrashOutline" />
                </button>
              </div>
              <NButton class="quick-api-add-header" type="default" @click="addApiHeader">{{ uiText.quick.addRequestHeader }}</NButton>
            </div>
          </label>
          <label>
            <span>{{ uiText.quick.requestBodyType }}</span>
            <NSelect :to="dialogTarget" v-model:value="form.apiBodyType" class="quick-api-body-type-select" :options="apiBodyTypeOptions" />
          </label>
          <label v-if="form.apiBodyType !== 'none'">
            <span>{{ uiText.quick.requestBody }}</span>
            <NInput
              v-model:value="form.apiBody"
              type="textarea"
              autocomplete="off"
              :autosize="{ minRows: 5, maxRows: 10 }"
            />
          </label>
        </template>
        <div class="dialog-actions">
          <NButton class="quick-dialog-action quick-dialog-cancel" type="default" @click="closeDialog">{{ uiText.common.cancel }}</NButton>
          <NButton class="quick-dialog-action quick-dialog-submit" attr-type="submit" type="primary" :disabled="!canSubmit">{{ uiText.common.save }}</NButton>
        </div>
      </form>
    </NModal>

    <QuickListDialog ref="listCreateDialog" :language="language" :tags="tags" @confirm="emit('saveTag', $event)" />
  </section>
</template>
