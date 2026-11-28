<script setup lang="ts">
import { beginDragDelete } from "../utils/dragDelete";
import { NotesAreaIcon as DocumentTextOutline } from "../utils/areaIcons";
import SmartPasteIcon from "./SmartPasteIcon.vue";
import ContextMenu from "./ContextMenu.vue";
import { TITLE_MAX_LENGTH, limitTitle } from "../state/titleLimits";
import { setStickySelection } from "../utils/caret";
import { computed, h, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { NIcon, NScrollbar } from "naive-ui";
import {
  Plus as AddOutline,
  Pencil as CreateOutline,
  ArrowLeftRight as SwapHorizontalOutline,
  Trash2 as TrashOutline,
  CircleHelp as HelpCircleOutline,
  Ellipsis,
  Smartphone,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pin,
  Palette,
  LayoutGrid as GridOutline,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
} from "lucide-vue-next";
import type { DropdownOption } from "naive-ui";
import type { AppLanguage, GuideKey, LineItem, WorkspaceMoveTarget, WorkspaceSpace } from "../types";
import { getUiText } from "../state/i18n";
import { createExclusiveContextMenu } from "../utils/contextMenu";
import { renderIcon, CopyActionIcon as CopyOutline, PasteActionIcon as ClipboardOutline } from "../utils/dropdownIcons";
import { appendContinuingListFormat, editorStateFromLines } from "../utils/textEditor";
import { copyTextToClipboard } from "../utils/clipboard";
import { isImeComposing } from "../utils/ime";
import { QUICK_COLORS } from "../state/quickColors";
import { computePanelColumnCount, distributeColumns, normalizeSpaceMaxColumns, SPACE_COLUMN_LIMIT_OPTIONS } from "../state/columns";
import type { PolishKind, PolishResult, PolishStyle } from "../sync/polishClient";
import type { SmartPastePhase } from "../utils/smartPaste";
import TextPanel from "./TextPanel.vue";

interface TextPanelExpose {
  focusEditor: () => void;
  appendSmartPaste: () => Promise<void>;
  appendPaste: () => Promise<void>;
  scrollToEnd: () => void;
}

const SPACE_MULTI_COLUMN_THRESHOLD = 600;
const SPACE_COLUMN_TARGET_WIDTH = 300;

const COLOR_LABEL_KEYS = [
  "colorBlue",
  "colorGreen",
  "colorAmber",
  "colorPurple",
  "colorPink",
  "colorTeal",
  "colorRed",
  "colorIndigo",
] as const;

const props = withDefaults(defineProps<{
  spaces: WorkspaceSpace[];
  inboxNoteTarget?: string;
  activeSpaceId: string;
  dirtySpaceIds?: string[];
  editSpaceId?: string | null;
  maxColumns?: number;
  language?: AppLanguage;
  moveTargets?: WorkspaceMoveTarget[];
  polish?: (kind: PolishKind, text: string, style?: PolishStyle) => Promise<PolishResult>;
}>(), {
  maxColumns: 1,
  language: "zh",
  moveTargets: () => [],
});

const emit = defineEmits<{
  activate: [id: string];
  create: [];
  rename: [id: string, title: string];
  editDone: [id: string];
  update: [id: string, lines: LineItem[]];
  delete: [id: string];
  reorder: [dragId: string, targetId: string];
  toggleCollapse: [id: string, collapsed: boolean];
  toggleAllCollapsed: [collapsed: boolean];
  togglePin: [id: string];
  updateColor: [id: string, color: string | null];
  updateMaxColumns: [count: number];
  focus: [key: GuideKey, element: HTMLElement];
  blur: [];
  guide: [key: GuideKey, anchor: HTMLElement, immediate?: boolean];
  moveSpaceToWorkspace: [spaceId: string, workspaceId: string];
  polishMessage: [phase: SmartPastePhase, message: string, anchor: HTMLElement | undefined];
  dropTodo: [payload: string, targetSpaceId?: string];
}>();

const panelRef = ref<HTMLElement | null>(null);
const editingSpaceId = ref<string | null>(null);
const editingTitle = ref("");
const titleComposing = ref(false);
const draggedSpaceId = ref<string | null>(null);
const todoDropHover = ref(false);
const dragHoverCardId = ref<string | null>(null);
const dragSortCardId = ref<string | null>(null);
const focusedSpaceId = ref<string | null>(null);
const menu = ref<{ x: number; y: number; spaceId: string; anchor?: HTMLElement; cardMenu?: boolean } | null>(null);
const smartPastePending = ref(false);
const measuredColumnCount = ref(1);
let measuredPanelWidth = 0;
let panelResizeObserver: ResizeObserver | undefined;

const focusedTextPanelRef = ref<TextPanelExpose | null>(null);
const textPanelRefs = new Map<string, TextPanelExpose>();
function setTextPanelRef(id: string, instance: unknown): void {
  if (!id) return;
  if (instance && typeof instance === "object" && "focusEditor" in instance) {
    textPanelRefs.set(id, instance as TextPanelExpose);
  } else {
    textPanelRefs.delete(id);
  }
}

function getTextPanel(id: string): TextPanelExpose | undefined {
  if (focusedSpaceId.value === id && focusedTextPanelRef.value) {
    return focusedTextPanelRef.value;
  }
  return textPanelRefs.get(id);
}

const uiText = computed(() => getUiText(props.language));
const exclusiveMenu = createExclusiveContextMenu(closeMenu, () => menu.value?.anchor);

const orderedSpaces = computed(() => {
  const pinned: WorkspaceSpace[] = [];
  const regular: WorkspaceSpace[] = [];
  for (const space of props.spaces) {
    if (space.pinned) pinned.push(space);
    else regular.push(space);
  }
  return [...pinned, ...regular];
});

const activeSpace = computed(() =>
  props.spaces.find((space) => space.id === (focusedSpaceId.value ?? props.activeSpaceId)) ?? props.spaces[0],
);

const focusedSpace = computed(() =>
  focusedSpaceId.value ? props.spaces.find((space) => space.id === focusedSpaceId.value) ?? null : null,
);

const canDeleteSpaces = computed(() => props.spaces.length > 1);

const normalizedMaxColumns = computed(() => normalizeSpaceMaxColumns(props.maxColumns));

const effectiveColumnCount = computed(() =>
  Math.max(1, Math.min(normalizedMaxColumns.value, measuredColumnCount.value, Math.max(1, orderedSpaces.value.length))),
);

const columnGroups = computed<WorkspaceSpace[][]>(() => {
  const count = effectiveColumnCount.value;
  if (count <= 1) return [orderedSpaces.value];
  const distributed = distributeColumns(
    orderedSpaces.value.map((space) => ({ id: space.id, column: 0, space })),
    count,
  );
  const columns: WorkspaceSpace[][] = Array.from({ length: count }, () => []);
  for (const entry of distributed) {
    const colIndex = Math.max(0, Math.min(count - 1, entry.column ?? 0));
    columns[colIndex].push(entry.space);
  }
  return columns.filter((col) => col.length > 0);
});

const allCollapsed = computed(() =>
  props.spaces.length > 0 && props.spaces.every((space) => isSpaceCollapsed(space)),
);

function isSpaceCollapsed(space: WorkspaceSpace): boolean {
  return space.collapsed !== false;
}

function getSpace(id: string): WorkspaceSpace | undefined {
  return props.spaces.find((space) => space.id === id);
}

function getSpaceLineCount(space: WorkspaceSpace): number {
  const nonEmpty = space.lines.filter((line) => line.text.trim().length > 0);
  if (nonEmpty.length === 0) return 0;
  return space.lines.length;
}

function getSpacePreview(space: WorkspaceSpace): string {
  const nonEmpty = space.lines
    .map((line) => line.text.trim())
    .filter(Boolean);
  if (nonEmpty.length === 0) return "";
  return nonEmpty.slice(0, 2).join(" · ");
}

function getCardEditorHeight(space: WorkspaceSpace): string {
  const charsPerLine = effectiveColumnCount.value > 1 ? 22 : 28;
  const visualLines = space.lines.reduce((total, line) => {
    const len = line.text.length + line.indent * 4;
    return total + Math.max(1, Math.ceil(len / charsPerLine));
  }, 0);
  const height = Math.min(260, Math.max(96, visualLines * 26 + 34));
  return `${height}px`;
}

function refreshColumnCount(): void {
  const count = computePanelColumnCount(
    measuredPanelWidth,
    orderedSpaces.value.length,
    SPACE_MULTI_COLUMN_THRESHOLD,
    SPACE_COLUMN_TARGET_WIDTH,
  );
  if (count !== measuredColumnCount.value) measuredColumnCount.value = count;
}

watch(() => props.spaces, (nextSpaces) => {
  if (focusedSpaceId.value && !nextSpaces.some((space) => space.id === focusedSpaceId.value)) {
    focusedSpaceId.value = null;
  }
  refreshColumnCount();
}, { deep: false });

function handleWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  if (!focusedSpaceId.value || editingSpaceId.value || menu.value || isImeComposing(event)) return;
  event.preventDefault();
  exitFocus();
}

onMounted(() => {
  exclusiveMenu.mount();
  window.addEventListener("keydown", handleWindowKeydown);
  if (panelRef.value && typeof ResizeObserver !== "undefined") {
    measuredPanelWidth = panelRef.value.getBoundingClientRect().width;
    refreshColumnCount();
    panelResizeObserver = new ResizeObserver((entries) => {
      measuredPanelWidth = entries[0]?.contentRect.width ?? 0;
      refreshColumnCount();
    });
    panelResizeObserver.observe(panelRef.value);
  }
});

onUnmounted(() => {
  exclusiveMenu.unmount();
  window.removeEventListener("keydown", handleWindowKeydown);
  panelResizeObserver?.disconnect();
  panelResizeObserver = undefined;
});

function buildSpaceMoveOptions(): DropdownOption[] {
  if (props.moveTargets.length === 0) return [];
  return [{
    label: uiText.value.common.moveToWorkspace,
    key: "move-space",
    icon: renderIcon(SwapHorizontalOutline),
    disabled: props.spaces.length <= 1,
    children: props.moveTargets.map((target) => ({ label: target.title, key: `move-ws:${target.id}` })),
  }];
}

function buildColumnLimitMenu(): DropdownOption {
  return {
    label: uiText.value.space.maxColumns,
    key: "max-columns",
    icon: renderIcon(GridOutline),
    children: SPACE_COLUMN_LIMIT_OPTIONS.map((count) => ({
      key: `max-columns:${count}`,
      label: uiText.value.space.columnLimit.replace("{count}", String(count)),
      icon: count === normalizedMaxColumns.value ? renderIcon(Check) : undefined,
    })),
  };
}

function buildSpaceColorOptions(space: WorkspaceSpace | undefined): DropdownOption[] {
  const current = space?.backgroundColor;
  return [
    ...QUICK_COLORS.map((color, index) => ({
      key: `color:${color}`,
      label: uiText.value.space[COLOR_LABEL_KEYS[index]],
      icon: () => h("span", {
        class: ["space-color-swatch", { "is-selected": current === color }],
        style: { "--space-card-color": color },
      }),
    })),
    { type: "divider", key: "color-divider" },
    {
      key: "color:clear",
      label: uiText.value.space.clearColor,
      icon: !current ? renderIcon(Check) : undefined,
    },
  ];
}

const menuOptions = computed<DropdownOption[]>(() => {
  if (menu.value && !menu.value.cardMenu) {
    const options: DropdownOption[] = [
      { label: uiText.value.space.create, key: "create", icon: renderIcon(AddOutline) },
      { label: uiText.value.common.paste, key: "paste", icon: renderIcon(ClipboardOutline), disabled: !activeSpace.value },
      ...(props.polish ? [{ label: uiText.value.common.smartPaste, key: "smart-paste", icon: renderIcon(SmartPasteIcon), disabled: !activeSpace.value || smartPastePending.value }] : []),
    ];
    if (!focusedSpace.value && props.spaces.length > 0) {
      options.push({
        label: allCollapsed.value ? uiText.value.space.expandAll : uiText.value.space.collapseAll,
        key: "toggle-all-collapsed",
        icon: renderIcon(allCollapsed.value ? ChevronsUpDown : ChevronsDownUp),
      });
      options.push(buildColumnLimitMenu());
    }
    options.push({ label: uiText.value.common.tips, key: "guide", icon: renderIcon(HelpCircleOutline) });
    return options;
  }

  const targetSpace = menu.value ? getSpace(menu.value.spaceId) : undefined;
  const isFocusedTarget = Boolean(targetSpace && focusedSpaceId.value === targetSpace.id);
  return [
    {
      label: isFocusedTarget ? uiText.value.space.exitFocus : uiText.value.space.focus,
      key: isFocusedTarget ? "exit-focus" : "focus",
      icon: renderIcon(isFocusedTarget ? Minimize2 : Maximize2),
    },
    {
      label: targetSpace?.pinned ? uiText.value.space.unpin : uiText.value.space.pin,
      key: "toggle-pin",
      icon: renderIcon(Pin),
    },
    { label: uiText.value.common.rename, key: "edit", icon: renderIcon(CreateOutline) },
    {
      label: uiText.value.space.color,
      key: "color",
      icon: renderIcon(Palette),
      children: buildSpaceColorOptions(targetSpace),
    },
    { label: uiText.value.space.copy, key: "copy", icon: renderIcon(CopyOutline) },
    { label: uiText.value.common.paste, key: "card-paste", icon: renderIcon(ClipboardOutline) },
    ...(props.polish ? [{ label: uiText.value.common.smartPaste, key: "card-smart-paste", icon: renderIcon(SmartPasteIcon), disabled: smartPastePending.value }] : []),
    ...buildSpaceMoveOptions(),
    { label: uiText.value.common.delete, key: "delete", disabled: !canDeleteSpaces.value, icon: renderIcon(TrashOutline, true) },
  ];
});

function handleRename(spaceId: string, title: string): void {
  emit("rename", spaceId, title);
}

function handleUpdate(spaceId: string, lines: LineItem[]): void {
  emit("update", spaceId, lines);
}

async function runPasteOnSpace(spaceId: string, mode: "paste" | "smart-paste"): Promise<void> {
  const space = getSpace(spaceId);
  if (!space) return;
  if (!focusedSpaceId.value && isSpaceCollapsed(space)) {
    emit("toggleCollapse", spaceId, false);
    await nextTick();
  }
  const panel = getTextPanel(spaceId);
  if (!panel) return;
  if (mode === "paste") {
    await panel.appendPaste();
    return;
  }
  if (smartPastePending.value) return;
  smartPastePending.value = true;
  try {
    await panel.appendSmartPaste();
  } finally {
    smartPastePending.value = false;
  }
}

async function copySpaceContent(spaceId: string): Promise<void> {
  const space = getSpace(spaceId);
  if (!space) return;
  const { text } = editorStateFromLines(space.lines);
  await copyTextToClipboard(text);
}

function enterFocus(id: string): void {
  closeMenu();
  focusedSpaceId.value = id;
  emit("activate", id);
  void nextTick(() => {
    getTextPanel(id)?.focusEditor();
  });
}

function exitFocus(): void {
  closeMenu();
  focusedSpaceId.value = null;
}

function toggleCardCollapse(space: WorkspaceSpace, focusAfterExpand = false): void {
  cancelEditingForSpace(space.id);
  closeMenu();
  exclusiveMenu.notifyOpen();
  const nextCollapsed = !isSpaceCollapsed(space);
  emit("activate", space.id);
  emit("toggleCollapse", space.id, nextCollapsed);
  if (!nextCollapsed && focusAfterExpand) {
    void nextTick(() => {
      getTextPanel(space.id)?.focusEditor();
    });
  }
}

function expandAndFocusCard(space: WorkspaceSpace): void {
  cancelEditingForSpace(space.id);
  closeMenu();
  emit("activate", space.id);
  if (isSpaceCollapsed(space)) {
    emit("toggleCollapse", space.id, false);
  }
  void nextTick(() => {
    getTextPanel(space.id)?.focusEditor();
  });
}

function startTitleEdit(id: string): void {
  const space = getSpace(id);
  if (!space) return;
  closeMenu();
  titleComposing.value = false;
  editingSpaceId.value = id;
  editingTitle.value = space.title;
  void nextTick(() => {
    const input = panelRef.value?.querySelector<HTMLInputElement>(".space-tab-edit-input")
      ?? document.querySelector<HTMLInputElement>(".space-tab-edit-input");
    if (!input || editingSpaceId.value !== id || !input.isConnected) return;
    input.focus({ preventScroll: true });
    setStickySelection(input, 0, input.value.length);
  });
}

watch(
  () => props.editSpaceId,
  (id) => {
    if (!id) return;
    if (!props.spaces.some((space) => space.id === id)) return;
    startTitleEdit(id);
  },
  { immediate: true },
);

function commitTitleEdit(focusEditorAfterCommit = false): void {
  const id = editingSpaceId.value;
  if (!id) return;
  const title = limitTitle(editingTitle.value);
  const shouldFocusEditor = focusEditorAfterCommit && props.editSpaceId === id;
  titleComposing.value = false;
  editingSpaceId.value = null;
  editingTitle.value = "";
  if (title) emit("rename", id, title);
  emit("editDone", id);
  if (shouldFocusEditor) {
    void nextTick(() => {
      getTextPanel(id)?.focusEditor();
    });
  }
}

function cancelTitleEdit(): void {
  const id = editingSpaceId.value;
  titleComposing.value = false;
  editingSpaceId.value = null;
  editingTitle.value = "";
  if (id) emit("editDone", id);
}

function cancelEditingForSpace(id: string): void {
  if (editingSpaceId.value && editingSpaceId.value !== id) cancelTitleEdit();
}

watch(() => props.activeSpaceId, cancelEditingForSpace);

function handleTitleEditEnter(event: KeyboardEvent): void {
  if (titleComposing.value || isImeComposing(event)) return;
  event.preventDefault();
  commitTitleEdit(true);
}

function openCardMenu(event: MouseEvent, id: string, anchorButton?: HTMLElement): void {
  event.preventDefault();
  event.stopPropagation();
  if (anchorButton && event.type === "click" && menu.value?.anchor === anchorButton) {
    closeMenu();
    return;
  }
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  if (anchorButton && event.type === "click") {
    const rect = anchorButton.getBoundingClientRect();
    menu.value = { x: rect.left, y: rect.bottom, spaceId: id, anchor: anchorButton, cardMenu: true };
    return;
  }
  menu.value = { x: event.clientX, y: event.clientY, spaceId: id, cardMenu: true };
}

function openHeaderMenu(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.type === "click" && menu.value?.anchor === event.currentTarget) {
    closeMenu();
    return;
  }
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  const anchor = event.currentTarget as HTMLElement;
  const rect = anchor.getBoundingClientRect();
  menu.value = {
    x: event.type === "click" ? rect.left : event.clientX,
    y: event.type === "click" ? rect.bottom : event.clientY,
    spaceId: activeSpace.value?.id ?? "",
    anchor,
    cardMenu: false,
  };
}

function openStageBlankMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest(".space-card, button, input, textarea")) return;
  openHeaderMenu(event);
}

function closeMenu(): void {
  menu.value = null;
}

function handleMenuSelect(key: string): void {
  const current = menu.value;
  if (!current) return;
  if (key === "color" || key === "max-columns" || key === "move-space") return;
  closeMenu();
  if (key === "create") {
    focusedSpaceId.value = null;
    emit("create");
    return;
  }
  if (key === "toggle-all-collapsed") {
    emit("toggleAllCollapsed", !allCollapsed.value);
    return;
  }
  if (key.startsWith("max-columns:")) {
    const count = Number(key.slice("max-columns:".length));
    if (Number.isInteger(count)) emit("updateMaxColumns", normalizeSpaceMaxColumns(count));
    return;
  }
  if (!current.cardMenu) {
    const targetId = activeSpace.value?.id;
    if (key === "paste" && targetId) void runPasteOnSpace(targetId, "paste");
    if (key === "smart-paste" && targetId) void runPasteOnSpace(targetId, "smart-paste");
    if (key === "guide" && current.anchor) emit("guide", "workspace", current.anchor, true);
    return;
  }
  if (key === "focus") {
    enterFocus(current.spaceId);
    return;
  }
  if (key === "exit-focus") {
    exitFocus();
    return;
  }
  if (key === "toggle-pin") {
    emit("togglePin", current.spaceId);
    return;
  }
  if (key === "edit") {
    startTitleEdit(current.spaceId);
    return;
  }
  if (key === "copy") {
    void copySpaceContent(current.spaceId);
    return;
  }
  if (key === "card-paste") {
    void runPasteOnSpace(current.spaceId, "paste");
    return;
  }
  if (key === "card-smart-paste") {
    void runPasteOnSpace(current.spaceId, "smart-paste");
    return;
  }
  if (key === "color:clear") {
    emit("updateColor", current.spaceId, null);
    return;
  }
  if (key.startsWith("color:")) {
    emit("updateColor", current.spaceId, key.slice("color:".length));
    return;
  }
  if (key.startsWith("move-ws:")) {
    emit("moveSpaceToWorkspace", current.spaceId, key.slice("move-ws:".length));
    return;
  }
  if (key === "delete" && canDeleteSpaces.value) {
    emit("delete", current.spaceId);
  }
}

function handleCardDragStart(event: DragEvent, id: string): void {
  if ((event.target as HTMLElement | null)?.closest("input, textarea, button")) {
    event.preventDefault();
    return;
  }
  draggedSpaceId.value = id;
  if (!event.dataTransfer) return;
  beginDragDelete(() => emit("delete", id));
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-space-id", id);
  event.dataTransfer.setDragImage?.(event.currentTarget as Element, 0, 0);
}

function handleCardDragEnd(): void {
  draggedSpaceId.value = null;
  dragSortCardId.value = null;
  dragHoverCardId.value = null;
}

function handleCardDragOver(event: DragEvent, id: string): void {
  if (draggedSpaceId.value) {
    if (draggedSpaceId.value === id) return;
    event.preventDefault();
    dragSortCardId.value = id;
    return;
  }
  const types = Array.from(event.dataTransfer?.types ?? []);
  if (types.some((type) => ["application/x-todo-id", "text/plain", "application/x-todo-text", "application/x-quick-text"].includes(type))) {
    event.preventDefault();
    if (event.dataTransfer && types.includes("application/x-todo-id")) {
      event.dataTransfer.dropEffect = "copy";
    }
    dragHoverCardId.value = id;
  }
}

function handleCardDragLeave(event: DragEvent, id: string): void {
  const next = event.relatedTarget;
  const scope = event.currentTarget;
  if (next instanceof Node && scope instanceof Node && scope.contains(next)) return;
  if (dragHoverCardId.value === id) dragHoverCardId.value = null;
  if (dragSortCardId.value === id) dragSortCardId.value = null;
}

function handleCardDrop(event: DragEvent, id: string): void {
  const dragId = draggedSpaceId.value;
  dragHoverCardId.value = null;
  dragSortCardId.value = null;
  todoDropHover.value = false;
  if (dragId) {
    if (dragId === id) return;
    event.preventDefault();
    event.stopPropagation();
    emit("reorder", dragId, id);
    return;
  }
  const todoPayload = event.dataTransfer?.getData("application/x-todo-id");
  if (todoPayload) {
    event.preventDefault();
    event.stopPropagation();
    emit("dropTodo", todoPayload, id);
    void nextTick(() => getTextPanel(id)?.scrollToEnd());
    return;
  }
  const transfer = event.dataTransfer;
  const text = transfer?.getData("application/x-todo-text") || transfer?.getData("application/x-quick-text") || transfer?.getData("text/plain");
  const space = getSpace(id);
  if (!text?.trim() || !space) return;
  event.preventDefault();
  event.stopPropagation();
  emit("update", id, appendContinuingListFormat(space.lines, text));
  if (isSpaceCollapsed(space)) emit("toggleCollapse", id, false);
}

/** 提醒事项拖到笔记本空白区域：高亮面板，落点追加到当前便签。 */
function handlePanelTodoDragOver(event: DragEvent): void {
  if (draggedSpaceId.value) return;
  const types = Array.from(event.dataTransfer?.types ?? []);
  if (!types.includes("application/x-todo-id")) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  todoDropHover.value = true;
}

function handlePanelTodoDragLeave(event: DragEvent): void {
  const next = event.relatedTarget;
  const scope = event.currentTarget;
  if (next instanceof Node && scope instanceof Node && scope.contains(next)) return;
  todoDropHover.value = false;
}

function handlePanelTodoDrop(event: DragEvent): void {
  todoDropHover.value = false;
  const payload = event.dataTransfer?.getData("application/x-todo-id");
  if (!payload) return;
  event.preventDefault();
  event.stopPropagation();
  const targetId = focusedSpaceId.value ?? activeSpace.value?.id;
  emit("dropTodo", payload, targetId);
  if (targetId) {
    void nextTick(() => getTextPanel(targetId)?.scrollToEnd());
  }
}

function handleHeaderPaste(): void {
  const targetId = activeSpace.value?.id;
  if (!targetId) return;
  void runPasteOnSpace(targetId, "paste");
}
</script>

<template>
  <section
    ref="panelRef"
    class="panel space-panel"
    :class="{ 'drag-hover': todoDropHover && !dragHoverCardId, 'is-focus-mode': Boolean(focusedSpace) }"
    :aria-label="uiText.space.panel"
    @dragover="handlePanelTodoDragOver"
    @dragleave="handlePanelTodoDragLeave"
    @drop="handlePanelTodoDrop"
    @drop.capture="todoDropHover = false"
  >
    <div class="panel-header desk-zone-heading" @contextmenu.stop.prevent="openHeaderMenu($event)">
      <h2><NIcon :component="DocumentTextOutline" /><span>{{ uiText.desk.notes }}</span></h2>
      <div class="header-actions" @contextmenu.stop>
        <button
          class="icon-button space-add-button"
          type="button"
          :aria-label="uiText.space.add"
          :title="uiText.space.add"
          @click.stop="focusedSpaceId = null; emit('create')"
        >
          <NIcon :component="AddOutline" />
        </button>
        <button
          v-if="activeSpace"
          class="icon-button desk-paste-button"
          type="button"
          :aria-label="uiText.common.paste"
          :title="uiText.common.paste"
          @mousedown.prevent
          @click.stop="handleHeaderPaste"
        >
          <NIcon :component="ClipboardOutline" />
        </button>
        <button
          class="icon-button"
          type="button"
          data-testid="notebook-menu"
          :aria-label="uiText.space.menu"
          :title="uiText.space.menu"
          @click.stop="openHeaderMenu"
        >
          <NIcon :component="Ellipsis" />
        </button>
      </div>
    </div>

    <!-- Fullscreen Focus Mode -->
    <div
      v-if="focusedSpace"
      class="space-focus-shell"
      :class="{ 'has-card-color': Boolean(focusedSpace.backgroundColor), 'is-drop-target': dragHoverCardId === focusedSpace.id }"
      :style="focusedSpace.backgroundColor ? { '--space-card-color': focusedSpace.backgroundColor } : undefined"
      :data-space-card-id="focusedSpace.id"
      @dragover="handleCardDragOver($event, focusedSpace.id)"
      @dragleave="handleCardDragLeave($event, focusedSpace.id)"
      @drop="handleCardDrop($event, focusedSpace.id)"
    >
      <div
        class="space-focus-head"
        :data-space-tab-id="focusedSpace.id"
        @contextmenu.stop.prevent="openCardMenu($event, focusedSpace.id)"
      >
        <button
          class="space-focus-back"
          type="button"
          data-testid="space-exit-focus"
          :aria-label="uiText.space.exitFocus"
          :title="uiText.space.exitFocus"
          @click.stop="exitFocus"
        >
          <NIcon :component="Minimize2" />
          <span>{{ uiText.space.exitFocus }}</span>
        </button>

        <span class="space-card-dot" aria-hidden="true" />

        <input
          v-if="editingSpaceId === focusedSpace.id"
          v-model="editingTitle"
          :maxlength="TITLE_MAX_LENGTH"
          class="space-tab-edit-input space-card-title-input"
          :aria-label="uiText.space.editName"
          @compositionstart="titleComposing = true"
          @compositionend="titleComposing = false"
          @keydown.enter="handleTitleEditEnter"
          @keydown.esc.prevent="cancelTitleEdit"
          @blur="commitTitleEdit()"
        />
        <span
          v-else
          class="space-card-title"
          @dblclick.stop="startTitleEdit(focusedSpace.id)"
        >{{ focusedSpace.title }}</span>

        <Smartphone
          v-if="focusedSpace.id === inboxNoteTarget"
          class="inbox-target-icon"
          :aria-label="uiText.app.inboxPair"
          :title="uiText.app.inboxPair"
          data-testid="inbox-note-indicator"
        />
        <Transition name="space-unsaved">
          <span
            v-if="dirtySpaceIds?.includes(focusedSpace.id)"
            class="space-unsaved-dot"
            :title="uiText.space.unsaved"
            :aria-label="uiText.space.unsaved"
          />
        </Transition>

        <div class="space-card-actions" @click.stop @contextmenu.stop>
          <button
            class="icon-button space-card-action-btn"
            :class="{ 'is-pinned': focusedSpace.pinned }"
            type="button"
            :aria-label="focusedSpace.pinned ? uiText.space.unpin : uiText.space.pin"
            :title="focusedSpace.pinned ? uiText.space.unpin : uiText.space.pin"
            @click="emit('togglePin', focusedSpace.id)"
          >
            <NIcon :component="Pin" />
          </button>
          <button
            class="icon-button space-card-action-btn"
            type="button"
            :aria-label="uiText.space.menu"
            :title="uiText.space.menu"
            @click="openCardMenu($event, focusedSpace.id, $event.currentTarget as HTMLElement)"
          >
            <NIcon :component="Ellipsis" />
          </button>
        </div>
      </div>

      <div class="space-focus-body">
        <TextPanel
          ref="focusedTextPanelRef"
          :key="focusedSpace.id"
          class="space-text-panel"
          :title-id="`space-${focusedSpace.id}-title`"
          :title="focusedSpace.title"
          :lines="focusedSpace.lines"
          :placeholder="uiText.desk.notesEmpty"
          :language="props.language"
          hide-header
          delegate-blank-context-menu
          @title-update="(_titleId, title) => focusedSpace && handleRename(focusedSpace.id, title)"
          @update="(lines) => focusedSpace && handleUpdate(focusedSpace.id, lines)"
          @focus="emit('focus', 'workspace', $event)"
          @guide="(anchor, immediate) => emit('guide', 'workspace', anchor, immediate)"
          @blank-context-menu="openHeaderMenu"
          :polish="props.polish"
          @polish-message="(phase, message, anchor) => emit('polishMessage', phase, message, anchor)"
          @blur="emit('blur')"
        />
      </div>
    </div>

    <!-- Card Stack Mode -->
    <div
      v-else
      class="space-cards-stage"
      role="list"
      :aria-label="uiText.space.list"
      @contextmenu="openStageBlankMenu"
    >
      <NScrollbar class="space-cards-scrollbar" trigger="hover">
        <div
          class="space-card-columns"
          :style="{ '--space-columns': effectiveColumnCount }"
        >
        <div
          v-for="(column, colIndex) in columnGroups"
          :key="colIndex"
          class="space-card-column"
        >
          <article
            v-for="space in column"
            :key="space.id"
            class="space-card"
            :class="{
              'is-collapsed': isSpaceCollapsed(space),
              'is-active': space.id === activeSpaceId,
              'is-pinned': Boolean(space.pinned),
              'has-card-color': Boolean(space.backgroundColor),
              'is-menu-selected': Boolean(menu && menu.cardMenu && menu.spaceId === space.id),
              'is-dragging': draggedSpaceId === space.id,
              'is-sort-drop-target': dragSortCardId === space.id,
              'is-drop-target': dragHoverCardId === space.id,
            }"
            :style="space.backgroundColor ? { '--space-card-color': space.backgroundColor } : undefined"
            role="listitem"
            :data-space-card-id="space.id"
            @dragover="handleCardDragOver($event, space.id)"
            @dragleave="handleCardDragLeave($event, space.id)"
            @drop="handleCardDrop($event, space.id)"
          >
            <div
              class="space-card-head"
              :data-space-tab-id="space.id"
              draggable="true"
              :aria-expanded="!isSpaceCollapsed(space)"
              @pointerdown.left="cancelEditingForSpace(space.id)"
              @click="toggleCardCollapse(space)"
              @contextmenu.stop.prevent="openCardMenu($event, space.id)"
              @dragstart="handleCardDragStart($event, space.id)"
              @dragend="handleCardDragEnd"
            >
              <span class="space-card-chevron" aria-hidden="true">
                <NIcon :component="ChevronRight" />
              </span>

              <span class="space-card-dot" aria-hidden="true" />

              <input
                v-if="editingSpaceId === space.id"
                v-model="editingTitle"
                :maxlength="TITLE_MAX_LENGTH"
                class="space-tab-edit-input space-card-title-input"
                :aria-label="uiText.space.editName"
                @click.stop
                @compositionstart="titleComposing = true"
                @compositionend="titleComposing = false"
                @keydown.enter="handleTitleEditEnter"
                @keydown.esc.prevent="cancelTitleEdit"
                @blur="commitTitleEdit()"
              />
              <span
                v-else
                class="space-card-title"
                @dblclick.stop="startTitleEdit(space.id)"
              >{{ space.title }}</span>

              <div class="space-card-meta">
                <Smartphone
                  v-if="space.id === inboxNoteTarget"
                  class="inbox-target-icon"
                  :aria-label="uiText.app.inboxPair"
                  :title="uiText.app.inboxPair"
                  data-testid="inbox-note-indicator"
                />
                <span
                  v-if="space.pinned"
                  class="space-card-pin-indicator"
                  :title="uiText.space.pin"
                  aria-hidden="true"
                >
                  <NIcon :component="Pin" />
                </span>
                <Transition name="space-unsaved">
                  <span
                    v-if="dirtySpaceIds?.includes(space.id)"
                    class="space-unsaved-dot"
                    :title="uiText.space.unsaved"
                    :aria-label="uiText.space.unsaved"
                  />
                </Transition>
                <span v-if="isSpaceCollapsed(space) && getSpaceLineCount(space) > 0" class="space-card-line-count">
                  {{ uiText.space.lineCount.replace("{count}", String(getSpaceLineCount(space))) }}
                </span>
              </div>

              <div class="space-card-actions" @click.stop @contextmenu.stop>
                <button
                  class="icon-button space-card-action-btn"
                  type="button"
                  data-testid="space-focus-button"
                  :aria-label="uiText.space.focus"
                  :title="uiText.space.focus"
                  @click="enterFocus(space.id)"
                >
                  <NIcon :component="Maximize2" />
                </button>
                <button
                  class="icon-button space-card-action-btn"
                  type="button"
                  data-testid="space-card-menu-button"
                  :aria-label="uiText.space.menu"
                  :title="uiText.space.menu"
                  @click="openCardMenu($event, space.id, $event.currentTarget as HTMLElement)"
                >
                  <NIcon :component="Ellipsis" />
                </button>
              </div>
            </div>

            <div
              v-if="isSpaceCollapsed(space)"
              class="space-card-preview"
              :class="{ 'is-empty': !getSpacePreview(space) }"
              @click="expandAndFocusCard(space)"
            >
              {{ getSpacePreview(space) || uiText.space.emptyPreview }}
            </div>

            <div
              v-else
              class="space-card-body"
              :style="{ '--space-card-editor-height': getCardEditorHeight(space) }"
              @pointerdown="space.id !== activeSpaceId && emit('activate', space.id)"
            >
              <TextPanel
                :ref="(el) => setTextPanelRef(space.id, el)"
                :key="space.id"
                class="space-text-panel"
                :title-id="`space-${space.id}-title`"
                :title="space.title"
                :lines="space.lines"
                :placeholder="uiText.desk.notesEmpty"
                :language="props.language"
                hide-header
                delegate-blank-context-menu
                @title-update="(_titleId, title) => handleRename(space.id, title)"
                @update="(lines) => handleUpdate(space.id, lines)"
                @focus="emit('activate', space.id); emit('focus', 'workspace', $event)"
                @guide="(anchor, immediate) => emit('guide', 'workspace', anchor, immediate)"
                @blank-context-menu="openHeaderMenu"
                :polish="props.polish"
                @polish-message="(phase, message, anchor) => emit('polishMessage', phase, message, anchor)"
                @blur="emit('blur')"
              />
            </div>
          </article>
        </div>
      </div>
      </NScrollbar>
    </div>

    <ContextMenu
      v-if="menu"
      :x="menu.x"
      :y="menu.y"
      :options="menuOptions"
      :polish-labels="true"
      @select="handleMenuSelect"
      @clickoutside="exclusiveMenu.handleClickOutside"
    />
  </section>
</template>
