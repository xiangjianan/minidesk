<script setup lang="ts">
import GroupViewButtons from "./GroupViewButtons.vue";
import { useRemovalMotion } from "../composables/useRemovalMotion";
import { useGroupPip } from "../composables/useGroupPip";
import { beginDragDelete, cancelDragDelete } from "../utils/dragDelete";
import { RemindersAreaIcon as CheckboxOutline } from "../utils/areaIcons";
import SmartPasteIcon from "./SmartPasteIcon.vue";
import GroupPipHeader from "./GroupPipHeader.vue";
import ContextMenu from "./ContextMenu.vue";
import { readAllRemindersTask, rememberAllRemindersTask } from "../state/layoutPrefs";
import { TITLE_MAX_LENGTH } from "../state/titleLimits";
import { createTodoDragPreview, visibleDragSteps } from "../utils/todoDragPreview";
import { installPointerSort } from "../utils/pointerSort";
import { isGroupDropBefore } from "../utils/groupDrop";
import { createStickyCollapseController } from "../utils/stickyCollapse";
import { createGroupFocusMorph } from "../utils/groupFocusMorph";
import TodoRow from "./TodoRow.vue";
import CurrentTask from "./CurrentTask.vue";
import TodoTaskDialog from "./TodoTaskDialog.vue";
import TodoListCreateDialog from "./TodoListCreateDialog.vue";
import { computed, h, nextTick, onMounted, onUnmounted, onUpdated, ref, shallowReactive, watch } from "vue";
import type { Component, VNode } from "vue";
import {
  CircleAlert as AlertCircleOutline,
  Plus as AddOutline,
  AlarmClock as AlarmOutline,
  CheckCheck as CheckmarkDoneOutline,
  ChevronDown as ChevronDownOutline,
  ChevronsDownUp,
  ChevronsUpDown,
  Pencil as CreateOutline,
  EyeOff as EyeOffOutline,
  Eye as EyeOutline,
  CircleHelp as HelpCircleOutline,
  Link as LinkOutline,
  LayoutGrid as GridOutline,
  Maximize2,
  PictureInPicture2,
  Minimize2,
  Bell as NotificationsOutline,
  Scissors as CutOutline,
  Star,
  Star as StarOutline,
  ArrowLeftRight as SwapHorizontalOutline,
  Trash2 as TrashOutline,
  Ellipsis,
  Smartphone,
  Play, Square, ListPlus, ListMinus,
} from "lucide-vue-next";
import { NDatePicker, NIcon, NModal, NButton } from "naive-ui";
import type { DropdownOption } from "naive-ui";
import { DEFAULT_TODO_LISTS, GUIDE_MENU_OPTION } from "../state/defaults";
import { LEGACY_TODO_TITLE_IDS } from "../state/storage";
import { getDisplayTodoListTitle, getIconHeadingText, getUiText } from "../state/i18n";
import {
  formatNotifyPresetTimeValue,
  getDefaultNotifyDateTimeValue,
  getNotifyDisplay,
  getNotifyPresets,
  normalizeNotifyPresetTimes,
  normalizeNotifyPresetMinutes,
  parseNotifyPresetTime,
  isValidNotifyAt,
  withDefaultNotifyTime,
  type NotifyDisplay,
  type NotifyPresetDay,
} from "../state/deadlines";
import { createDragAutoScroll, findDragScrollContainer } from "../utils/dragScroll";
import type {
  DraggedTodo,
  GuideKey,
  AppLanguage,
  TodoCompletedVisibility,
  TodoItem,
  TodoListConfig,
  TodoListId,
  TodoMap,
  TodoPeriod,
  TodoStarChange,
  WorkspaceMoveTarget,
} from "../types";
import { canStartTodo, indexChildren, TODO_DENSITY_THRESHOLD, countOverdueTodos, formatOverdueBadgeCount, getOrderedTodos, getTodoDropMoveTarget, getTodoReorderTarget, todoKey } from "../state/todos";
import { clampCaret } from "../utils/caret";
import { splitDroppedTodoText } from "../utils/textEditor";
import { copySelection, copyTextToClipboard, getSelectionRange, probeClipboardForTextPaste } from "../utils/clipboard";
import { createExclusiveContextMenu, headingMenuPosition } from "../utils/contextMenu";
import { renderIcon, CopyActionIcon as CopyOutline, PasteActionIcon as ClipboardOutline } from "../utils/dropdownIcons";
import { buildCardColorMenuOption, parseCardColorMenuKey } from "../utils/cardColorMenu";
import { isImeComposing } from "../utils/ime";
import type { PolishKind, PolishResult, PolishStyle, PolishTodoItem } from "../sync/polishClient";
import { runSmartPaste, smartPasteMessages, runSelectionPolish, selectionPolishMessages } from "../utils/smartPaste";
import type { SmartPastePhase } from "../utils/smartPaste";
import { POLISH_STYLE_ENTRIES } from "../state/polishStyles";
import SparklesOutlineIcon from "./SparklesOutlineIcon.vue";
import EditableTitle from "./EditableTitle.vue";
import TodoRowsTransition from "./TodoRowsTransition";
import { computePanelColumnCount, normalizeTodoMaxColumns, TODO_COLUMN_LIMIT_OPTIONS } from "../state/columns";
import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";

const props = withDefaults(defineProps<{
  workspaceId?: string;
  todoLists?: TodoListConfig[];
  inboxTodoListId?: string;
  maxColumns?: number;
  notifyPresetTimes?: string[];
  notifyPresetMinutes?: number[];
  todos: TodoMap;
  titles: Record<string, string>;
  showCompleted?: TodoCompletedVisibility;
  editListId?: TodoListId | null;
  notificationFlashKeys?: string[];
  language?: AppLanguage;
  moveTargets?: WorkspaceMoveTarget[];
  polish?: (kind: PolishKind, text: string, style?: PolishStyle) => Promise<PolishResult>;
}>(), {
  maxColumns: 1,
  notificationFlashKeys: () => [],
  language: "zh",
  moveTargets: () => [],
});

const emit = defineEmits<{
  titleUpdate: [id: string, value: string];
  createList: [anchor?: HTMLElement, title?: string, backgroundColor?: string | null];
  updateListTitle: [listId: TodoListId, title: string, backgroundColor?: string | null];
  toggleListCollapsed: [listId: TodoListId, collapsed: boolean];
  toggleAllListsCollapsed: [collapsed: boolean];
  toggleListCompact: [listId: TodoListId, compact: boolean];
  deleteList: [listId: TodoListId, anchor?: HTMLElement];
  columnCountChange: [count: number];
  maxColumnsChange: [count: number];
  notifyPresetTimesChange: [times: string[]];
  notifyPresetMinutesChange: [minutes: number[]];
  assignListColumn: [draggedId: TodoListId, targetColumn: number, anchorId: TodoListId | null, insertBefore: boolean];
  create: [period: TodoPeriod, afterId?: string, parentId?: string, source?: "current"];
  current: [period: TodoPeriod, id?: string];
  details: [period: TodoPeriod, id: string, changes: Pick<TodoItem, "folded">];
  nest: [period: TodoPeriod, id: string, parentId?: string];
  treeDrop: [source: DraggedTodo, period: TodoPeriod, beforeId?: string, parentId?: string];
  update: [period: TodoPeriod, id: string, text: string];
  split: [period: TodoPeriod, id: string, before: string, after: string];
  complete: [period: TodoPeriod, id: string, done: boolean, anchor?: HTMLElement];
  star: [change: TodoStarChange];
  notify: [period: TodoPeriod, id: string, notifyAt: number | undefined, anchor?: HTMLElement];
  remove: [period: TodoPeriod, id: string, anchor?: HTMLElement];
  clearCompleted: [period: TodoPeriod, anchor?: HTMLElement];
  clearAllCompleted: [anchor?: HTMLElement];
  toggleCompletedVisibility: [period: TodoPeriod, showCompleted: boolean];
  focusEmpty: [period: TodoPeriod, id: string];
  blurEmpty: [period: TodoPeriod, id: string];
  blur: [];
  move: [dragged: DraggedTodo, destinationPeriod: TodoPeriod, targetId?: string];
  createFromText: [period: TodoPeriod, items: string[] | PolishTodoItem[], afterId?: string];
  focus: [element: HTMLElement];
  guide: [key: GuideKey, anchor: HTMLElement, immediate?: boolean];
  declutter: [anchor: HTMLElement];
  moveListToWorkspace: [listId: TodoListId, workspaceId: string];
  moveTodoToWorkspace: [period: TodoPeriod, todoId: string, workspaceId: string, listId: TodoListId];
  polishMessage: [phase: SmartPastePhase, message: string, anchor: HTMLElement | undefined];
}>();

type TodoEditor = HTMLInputElement | HTMLTextAreaElement;
const focusedListId = ref<TodoListId | null>(null);
const menu = ref<{
  x: number;
  y: number;
  period: TodoListId;
  id?: string;
  anchor?: HTMLElement;
  target?: TodoEditor;
  selection?: { start: number; end: number; text: string; baseline: string };
  sectionActions?: boolean;
  fromToolbar?: boolean;
  pasteAtCaret?: boolean;
} | null>(null);
const menuTarget = computed(() => {
  const doc = menu.value?.anchor?.ownerDocument;
  return doc && doc !== document ? doc.body : undefined;
});
const openListMenuId = computed(() => {
  const current = menu.value;
  return current?.sectionActions && current.anchor?.ownerDocument === document ? current.period : null;
});
const dragged = ref<DraggedTodo | null>(null);
const todoDragScroll = createDragAutoScroll({ wheelPauseMs: 240 });
const draggedListId = ref<TodoListId | null>(null);
const panelRef = ref<HTMLElement | null>(null);
// Teleports and responsive columns settle after mounting. Initial placement
// must not be treated as a user-triggered row or collapse animation.
let initialLayoutPending = true;
let initialLayoutFrame = 0;
let disposePointerSort: (() => void) | undefined;
const stickyCollapse = createStickyCollapseController();
onMounted(() => {
  if (panelRef.value) disposePointerSort = installPointerSort(panelRef.value, ".todo-drag-handle, .todo-heading", todoDragScroll.pauseForWheel);
});
onUnmounted(() => {
  disposePointerSort?.();
  stickyCollapse.dispose();
});

// Measured content width of the todo panel, kept in sync via ResizeObserver.
let measuredPanelWidth = 0;
const editingListTitleIds = ref<Set<TodoListId>>(new Set());
const editingTodoKey = ref<string | null>(null);
const selectedMenuTodoKey = ref<string | null>(null);
const dragHoverListId = ref<TodoListId | null>(null);
const notifyPickerRef = ref<HTMLElement | null>(null);
const notifyPicker = ref<{
  period: TodoPeriod;
  id: string;
  anchor: HTMLElement;
  x: number;
  y: number;
} | null>(null);
const notifyPickerDrafts = ref<Record<string, number>>({});
// Quick deadline presets refresh each time the picker opens so the relative
// durations and today-vs-tomorrow time slots stay current.
const presetEditor = ref<{ group: "relative" | "time"; index: number } | null>(null);
const presetEditorOpen = ref(false);
const presetTimeEditorRef = ref<HTMLElement | null>(null);
const presetDay = ref<NotifyPresetDay>("today");
const presetTimeDraft = ref("");
const presetDurationUnit = ref<"minutes" | "hours">("minutes");
const presetDurationValue = ref<number | null>(null);
const presetDurationMinutes = computed(() => {
  const value = presetDurationValue.value;
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const minutes = presetDurationUnit.value === "hours" ? Math.round(value * 60) : value;
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 10080 ? minutes : null;
});
function setDurationUnit(unit: "minutes" | "hours"): void {
  if (unit === presetDurationUnit.value) return;
  const minutes = presetDurationMinutes.value;
  presetDurationUnit.value = unit;
  if (minutes !== null) presetDurationValue.value = unit === "hours" ? Number((minutes / 60).toFixed(4)) : minutes;
}
function stepDuration(amount: number): void {
  const maximum = presetDurationUnit.value === "hours" ? 168 : 10080;
  const minimum = presetDurationUnit.value === "hours" ? 1 / 60 : 1;
  presetDurationValue.value = Number(Math.max(minimum, Math.min(maximum, (presetDurationValue.value ?? 0) + amount)).toFixed(4));
}
const presetHour = computed({
  get: () => presetTimeDraft.value.slice(0, 2),
  set: (hour: string) => { presetTimeDraft.value = `${hour}:${presetTimeDraft.value.slice(3, 5)}`; },
});
const presetMinute = computed({
  get: () => presetTimeDraft.value.slice(3, 5),
  set: (minute: string) => { presetTimeDraft.value = `${presetTimeDraft.value.slice(0, 2)}:${minute}`; },
});
function editPreset(group: "relative" | "time", index: number): void {
  presetEditor.value = { group, index };
  const parsedTime = parseNotifyPresetTime(normalizeNotifyPresetTimes(props.notifyPresetTimes)[index])
    ?? { day: "today" as const, hour: 9, minute: 0, time: "09:00" };
  presetDay.value = parsedTime.day;
  presetTimeDraft.value = parsedTime.time;
  const minutes = normalizeNotifyPresetMinutes(props.notifyPresetMinutes)[index];
  presetDurationUnit.value = minutes % 60 === 0 ? "hours" : "minutes";
  presetDurationValue.value = presetDurationUnit.value === "hours" ? minutes / 60 : minutes;
  presetEditorOpen.value = true;
  if (group === "time") {
    void nextTick(() => window.requestAnimationFrame(() => centerNotifyTimeColumns(presetTimeEditorRef.value)));
  }
}
function handlePresetTimeKeydown(event: KeyboardEvent, unit: "hour" | "minute"): void {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  event.preventDefault();
  const value = unit === "hour" ? presetHour : presetMinute;
  const count = unit === "hour" ? 24 : 60;
  value.value = formatNotifyTimeUnit((Number(value.value) + (event.key === "ArrowUp" ? -1 : 1) + count) % count);
  void nextTick(() => centerNotifyTimeColumns(presetTimeEditorRef.value));
}
function savePreset(): void {
  const editor = presetEditor.value;
  if (!editor) return;
  if (editor.group === "time") {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(presetTimeDraft.value)) return;
    const times = normalizeNotifyPresetTimes(props.notifyPresetTimes);
    times[editor.index] = formatNotifyPresetTimeValue(presetDay.value, presetTimeDraft.value);
    emit("notifyPresetTimesChange", times);
  } else {
    const value = presetDurationMinutes.value;
    if (value === null || !Number.isInteger(value) || value < 1 || value > 10080) return;
    const minutes = normalizeNotifyPresetMinutes(props.notifyPresetMinutes);
    minutes[editor.index] = value;
    emit("notifyPresetMinutesChange", minutes);
  }
  presetEditorOpen.value = false;
}
function formatTimePresetLabel(index: number): string {
  const raw = normalizeNotifyPresetTimes(props.notifyPresetTimes)[index];
  const parsed = parseNotifyPresetTime(raw);
  if (!parsed) return raw;
  return parsed.day === "tomorrow" ? `${uiText.value.todo.notifyPresets.tomorrowShort} ${parsed.time}` : parsed.time;
}
function durationLabel(minutes: number): string {
  const en = props.language === "en";
  if (minutes % 60 === 0) return en ? `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}` : `${minutes / 60} 小时`;
  return en ? `${minutes} min` : `${minutes} 分钟`;
}
const notifyPresets = computed(() => {
  if (!notifyPicker.value) return [];
  return getNotifyPresets(new Date(), props.notifyPresetTimes, props.notifyPresetMinutes);
});
const relativeNotifyPresets = computed(() => notifyPresets.value.filter((preset) => preset.group === "relative"));
const timeNotifyPresets = computed(() => notifyPresets.value.filter((preset) => preset.group === "time"));
const listCreateDialogRef = ref<InstanceType<typeof TodoListCreateDialog> | null>(null);
const pendingDoneReorderIds = ref<string[]>([]);
const COMPLETION_DELAY_MS = 2000;
let reorderTimer: number | undefined;
let reorderRemaining = COMPLETION_DELAY_MS;
let reorderStartedAt: number | undefined;
let focusedTodoKey: string | null = null;
const lastTodoCarets = new Map<string, number>();
const lastTodoSelections = new Map<string, { start: number; end: number }>();
const todoSectionRefs = new Map<TodoListId, HTMLElement>();
const uiText = computed(() => getUiText(props.language));
const guideMenuOption = computed<DropdownOption>(() => ({ ...GUIDE_MENU_OPTION, label: uiText.value.common.tips }));
const exclusiveMenu = createExclusiveContextMenu(closeMenu, () => menu.value?.anchor);
const effectiveTodoLists = computed(() => {
  const lists = props.todoLists ?? DEFAULT_TODO_LISTS.map((list) => ({
    ...list,
    title: getFallbackListTitle(list),
  }));
  return lists.map((list) => ({
    ...list,
    title: getDisplayTodoListTitle(list, props.language),
  }));
});
const removingLists = useRemovalMotion(panelRef, () => effectiveTodoLists.value.length, ".todo-column > .todo-section");

const allListsCollapsed = computed(() =>
  effectiveTodoLists.value.length > 0 && effectiveTodoLists.value.every((list) => Boolean(list.collapsed)),
);
// Number of masonry columns: derived from the measured panel width and clamped
// to the list count so a few lists never leave empty columns. 1 = single column.
const columnCount = ref(1);
const allocatedColumnCount = ref(1);
function refreshColumnCount(): void {
  const next = Math.min(normalizeTodoMaxColumns(props.maxColumns), computeColumnCount(measuredPanelWidth, effectiveTodoLists.value.length));
  allocatedColumnCount.value = Math.max(allocatedColumnCount.value, next);
  columnCount.value = next;
}
watch([() => effectiveTodoLists.value.length, () => props.maxColumns], refreshColumnCount);
watch(columnCount, (next) => emit("columnCountChange", next));
// Keep each list under one stable keyed Teleport so changing columns moves its
// existing DOM instead of unmounting and recreating every reminder and icon.
const columnElements = shallowReactive<Record<number, HTMLElement | null>>({});
let columnGutterObserver: ResizeObserver | undefined;
function syncColumnGutters(): void {
  for (const column of Object.values(columnElements)) {
    if (!column) continue;
    const gutter = Math.max(0, column.offsetWidth - column.clientWidth);
    const value = `${gutter}px`;
    if (column.style.getPropertyValue("--todo-scrollbar-width") !== value) {
      column.style.setProperty("--todo-scrollbar-width", value);
    }
  }
}
function updateColumnMask(event: Event): void {
  const column = event.currentTarget as HTMLElement;
  column.classList.toggle("is-scrolled", column.scrollTop > 0);
}

function setColumnElement(index: number, element: Element | null): void {
  const previous = columnElements[index];
  if (previous === element) return;
  if (previous) columnGutterObserver?.unobserve(previous);
  columnElements[index] = element as HTMLElement | null;
  if (element) columnGutterObserver?.observe(element);
}

// Capture positions before list order, columns, or completed visibility changes.
// Stable Teleports preserve editing state; animate their destinations with FLIP.
let listPositionsBeforeReorder: Map<TodoListId, DOMRect> | null = null;
const listReorderAnimations = new Map<TodoListId, Animation>();
watch(
  () => effectiveTodoLists.value.map((list) => `${list.id}:${list.column ?? 0}:${isCompletedVisible(list.id)}`).join("|"),
  (next, previous) => {
    if (removingLists() || panelRef.value?.classList.contains("is-sort-committing")) {
      listPositionsBeforeReorder = null;
      return;
    }
    // Appending a list does not move existing sections. Avoid forcing layout
    // of every off-screen reminder list just to discover zero animation deltas.
    if (columnCount.value === 1 && previous && next.startsWith(`${previous}|`)) return;
    listPositionsBeforeReorder = new Map(
      [...todoSectionRefs].map(([id, element]) => [id, element.getBoundingClientRect()]),
    );
  },
  { flush: "pre" },
);
onUnmounted(() => {
  for (const animation of listReorderAnimations.values()) animation.cancel();
});

// Teleport keyed reordering moves source anchors, not the destination content.
// Reconcile only list sections (never individual rows) with the stored order.
onUpdated(() => {
  syncColumnGutters();
  // Pointer sorting temporarily owns section order, including its landing gap.
  // Reconciling Teleports here would push that gap below the stored sections.
  if (panelRef.value?.querySelector(".todo-column > .sort-gap")) return;
  const positions = new Map<number, number>();
  for (const list of effectiveTodoLists.value) {
    const columnIndex = clampColumn(list.column ?? 0);
    const column = columnElements[columnIndex];
    const section = todoSectionRefs.get(list.id);
    if (!column || !section || section.parentElement !== column) continue;
    const position = positions.get(columnIndex) ?? 0;
    const anchor = column.children[position] ?? null;
    if (anchor !== section) column.insertBefore(section, anchor);
    positions.set(columnIndex, position + 1);
  }
  const previousPositions = listPositionsBeforeReorder;
  listPositionsBeforeReorder = null;
  // CSS transition suppression does not disable Web Animations. The drag
  // preview has already moved the sections, so never replay this FLIP on drop.
  if (panelRef.value?.classList.contains("is-sort-committing")) {
    for (const animation of listReorderAnimations.values()) animation.cancel();
    listReorderAnimations.clear();
    return;
  }
  if (!previousPositions) return;
  for (const animation of listReorderAnimations.values()) animation.cancel();
  listReorderAnimations.clear();
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  // Read every destination before starting animations, which change styles.
  const currentPositions = new Map(
    [...previousPositions.keys()].flatMap((id) => {
      const section = todoSectionRefs.get(id);
      return section?.animate ? [[id, section.getBoundingClientRect()] as const] : [];
    }),
  );
  for (const [id, previous] of previousPositions) {
    const section = todoSectionRefs.get(id);
    if (!section?.animate) continue;
    const current = currentPositions.get(id);
    if (!current) continue;
    const dx = previous.left - current.left;
    const dy = previous.top - current.top;
    if (!dx && !dy) continue;
    const animation = section.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }],
      { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE },
    );
    listReorderAnimations.set(id, animation);
    animation.onfinish = () => {
      if (listReorderAnimations.get(id) === animation) listReorderAnimations.delete(id);
    };
  }
});
function columnLimitMenu(): DropdownOption {
  return {
    label: uiText.value.todo.maxColumns,
    key: "max-columns",
    icon: renderIcon(GridOutline),
    children: TODO_COLUMN_LIMIT_OPTIONS.map((count) => ({
      key: `max-columns:${count}`,
      label: uiText.value.todo.columnLimit.replace("{count}", String(count)),
      icon: count === normalizeTodoMaxColumns(props.maxColumns) ? renderIcon(CheckmarkDoneOutline) : undefined,
    })),
  };
}

const { pipSupported, pipId, pipTarget, togglePip, closePip } = useGroupPip(
  () => props.workspaceId, () => effectiveTodoLists.value, "todo-section", id => getListById(id)?.backgroundColor,
);

const menuOptions = computed<DropdownOption[]>(() => {
  if (menu.value?.sectionActions) {
    const list = getListById(menu.value.period);
    if (!list) return [guideMenuOption.value];
    const isFocusedTarget = fullscreenListId.value === list.id && pipId.value !== list.id;
    return [
      { label: uiText.value.common.rename, key: "edit-list", icon: renderIcon(CreateOutline) },
      buildCardColorMenuOption(list.backgroundColor, uiText.value),
      ...(pipSupported ? [{
        label: pipId.value === list.id ? uiText.value.space.returnFromPopOut : uiText.value.space.popOut,
        key: "toggle-pip",
        icon: renderIcon(PictureInPicture2),
      }] : []),
      {
        label: isFocusedTarget ? uiText.value.common.exitFullscreen : uiText.value.common.fullscreen,
        key: isFocusedTarget ? "exit-focus-list" : "focus-list",
        icon: renderIcon(isFocusedTarget ? Minimize2 : Maximize2),
      },
      { label: isCompletedVisible(list.id) ? uiText.value.todo.hideCompleted : uiText.value.todo.showCompleted, key: "toggle-completed", icon: renderIcon(isCompletedVisible(list.id) ? EyeOffOutline : EyeOutline) },
      { label: uiText.value.common.create, key: "create", icon: renderIcon(AddOutline) },
      { label: uiText.value.common.paste, key: "paste", icon: renderIcon(ClipboardOutline) },
      ...(props.polish
        ? [{ label: uiText.value.common.smartPaste, key: "smart-paste", icon: renderIcon(SmartPasteIcon) }]
        : []),
      { label: uiText.value.todo.clearCompleted, key: "clear-completed", icon: renderIcon(CheckmarkDoneOutline) },
      ...buildListMoveOptions(),
      { label: uiText.value.todo.deleteList, key: "delete-list", disabled: effectiveTodoLists.value.length <= 1, icon: renderIcon(TrashOutline, true) },
    ];
  }
  const options: DropdownOption[] = [];
  const todo = getMenuTodo();
  if (!menu.value?.id) {
    options.push({ label: uiText.value.todo.newList, key: "create-list", icon: renderIcon(AddOutline) });
    if (effectiveTodoLists.value.length > 0) {
      options.push({
        label: allListsCollapsed.value ? uiText.value.space.expandAll : uiText.value.space.collapseAll,
        key: "toggle-all-collapsed",
        icon: renderIcon(allListsCollapsed.value ? ChevronsUpDown : ChevronsDownUp),
      });
    }
  }
  if (menu.value?.id) {
    if (menu.value.target && menu.value.selection?.text) options.push({ label: uiText.value.common.cut, key: "cut", disabled: todo?.done === true, icon: renderIcon(CutOutline) });
    options.push({ label: uiText.value.common.copy, key: "copy", icon: renderIcon(CopyOutline) });
    if (canPasteTodoText(menu.value.period)) {
      // 普通粘贴在聚焦时写入选区；失焦及智能粘贴继续新增提醒。
      options.push({ label: uiText.value.common.paste, key: "paste", icon: renderIcon(ClipboardOutline) });
      if (props.polish) {
        options.push({ label: uiText.value.common.smartPaste, key: "smart-paste", icon: renderIcon(SmartPasteIcon) });
      }
    }
    if (props.polish && todo?.text.trim()) {
      options.push({
        label: uiText.value.common.smartPolish,
        key: "smart-polish",
        icon: renderIcon(SparklesOutlineIcon, false, 14),
        children: POLISH_STYLE_ENTRIES.map(({ key, labelKey }) => ({ label: uiText.value.common[labelKey], key })),
      });
    }
    if (todo && !todo.done && todo.text.trim()) {
      if (!todo.parentId) {
        options.push({ label: todo.current ? uiText.value.todo.stop : uiText.value.todo.start, key: "current", icon: renderIcon(todo.current ? Square : Play) });
      }
      options.push(todo.parentId
        ? { label: uiText.value.todo.lift, key: "lift", icon: renderIcon(ListMinus) }
        : { label: uiText.value.todo.addChild, key: "add-child", icon: renderIcon(ListPlus) });
    }
    options.push({
      label: isValidNotifyAt(todo?.notifyAt) ? uiText.value.todo.editNotify : uiText.value.todo.setNotify,
      key: "notify",
      icon: renderIcon(NotificationsOutline),
    });
    options.push({ label: todo?.starred ? uiText.value.todo.unpin : uiText.value.todo.pin, key: "star", icon: renderIcon(todo?.starred ? Star : StarOutline) });
    options.push(...buildTodoMoveOptions());
    options.push({ label: uiText.value.common.delete, key: "delete", icon: renderIcon(TrashOutline, true) });
  }
  if (!menu.value?.id) options.push(columnLimitMenu());
  if (!menu.value?.id) options.push({ label: uiText.value.todo.clearAllCompleted, key: "clear-all-completed", icon: renderIcon(CheckmarkDoneOutline) });
  if (!menu.value?.id) options.push({ ...guideMenuOption.value, icon: renderIcon(HelpCircleOutline) });
  return options;
});

/** 列表级「移动到空间」子菜单；仅一个列表时禁用，无目标空间时不渲染。 */
function buildListMoveOptions(): DropdownOption[] {
  if (props.moveTargets.length === 0) return [];
  return [{
    label: uiText.value.common.moveToWorkspace,
    key: "move-list",
    icon: renderIcon(SwapHorizontalOutline),
    disabled: effectiveTodoLists.value.length <= 1,
    children: props.moveTargets.map((target) => ({ label: target.title, key: `move-list-ws:${target.id}` })),
  }];
}

/** 条目级「移动到空间 → 列表」三级子菜单；无目标空间时不渲染。
 * 中间键 `move-todo-ws:*` 仅用于展开与禁用展示，刻意不参与路由。 */
function buildTodoMoveOptions(): DropdownOption[] {
  if (props.moveTargets.length === 0) return [];
  return [{
    label: uiText.value.common.moveToWorkspace,
    key: "move-todo",
    icon: renderIcon(SwapHorizontalOutline),
    children: props.moveTargets.map((target) => ({
      label: target.title,
      key: `move-todo-ws:${target.id}`,
      disabled: target.lists.length === 0,
      children: target.lists.map((list) => ({ label: list.title, key: `move-todo:${target.id}:${list.id}` })),
    })),
  }];
}

const todayFocusTitleId = "today-focus-title";
const DEADLINE_CLOCK_INTERVAL_MS = 60_000;
const DEADLINE_EDITOR_OFFSET = 8;
const NOTIFY_PICKER_WIDTH = 456;
const NOTIFY_PICKER_HEIGHT = 360;
const NOTIFY_HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const NOTIFY_MINUTES = Array.from({ length: 60 }, (_, minute) => minute);
const NOTIFY_TIME_LOOP_CYCLES = 5;
const NOTIFY_TIME_LOOP_MIDDLE_CYCLE = Math.floor(NOTIFY_TIME_LOOP_CYCLES / 2);
const NOTIFY_LOOPED_HOURS = createNotifyTimeLoopOptions(NOTIFY_HOURS);
const NOTIFY_LOOPED_MINUTES = createNotifyTimeLoopOptions(NOTIFY_MINUTES);
const deadlineNow = ref(Date.now());
const deadlineClockTimer = ref<number | undefined>();
const resettingNotifyTimeColumns = new WeakSet<HTMLElement>();
const centeringTimeColumns = new Map<HTMLElement, number>();

// Layout metadata (column/title/collapse) must not invalidate reminder content.
const contentTodoLists = computed<{ id: TodoListId }[]>((previous) => {
  const next = effectiveTodoLists.value.map(({ id }) => ({ id }));
  const ids = new Set(next.map((list) => list.id));
  return previous && previous.length === next.length && previous.every((list) => ids.has(list.id))
    ? previous
    : next;
});

// Read the row fields explicitly so both immutable updates and in-place edits
// invalidate the memo, while changing only column assignments keeps it stable.
const todoRenderSignatures = computed<Record<TodoListId, unknown[][]>>((previous) => Object.fromEntries(
  contentTodoLists.value.map(({ id }) => {
    const next = getTodos(id).map(todo => [todo.id, todo.text, todo.done, todo.starred, todo.notifyAt, todo.parentId, todo.folded, todo.current]);
    const cached = previous?.[id];
    return [id, cached && cached.length === next.length && next.every((fields, index) =>
      fields.every((value, field) => value === cached[index]?.[field]),
    ) ? cached : next];
  }),
));

const ordered = computed(() =>
  Object.fromEntries(
    contentTodoLists.value.map((list) => {
      const period = list.id;
      const deferredIds = getDeferredTodoIds(period);
      return [period, getOrderedTodos(getTodos(period), deferredIds)];
    }),
  ) as TodoMap,
);

const taskDialog = ref<InstanceType<typeof TodoTaskDialog>>();
const taskFocused = ref(false);
const children = computed(() => Object.fromEntries(contentTodoLists.value.map(({ id }) => [id, indexChildren(getTodos(id))])));
const currentCard = ref<InstanceType<typeof CurrentTask>>();
const currentTask = computed(() => {
  for (const { id: period } of contentTodoLists.value) {
    const task = getTodos(period).find(item => item.current && !item.done);
    if (task) return {
      period, task,
      parent: task.parentId ? getTodoById(period, task.parentId) : undefined,
      steps: children.value[period].get(task.id) ?? [],
    };
  }
});
function setTaskFocus(focused: boolean) {
  taskFocused.value = focused;
  rememberAllRemindersTask(props.workspaceId, focused ? undefined : currentTask.value?.task.id);
}
function leaveTaskFocus() { setTaskFocus(false); }
defineExpose({ leaveTaskFocus });
// Reopening a workspace restores its choice. Starting or stopping a task
// within that workspace resets the choice, even when restarting the same task.
watch([() => props.workspaceId, () => currentTask.value?.task.id], ([workspace, id], [previousWorkspace]) => {
  if (workspace && workspace !== previousWorkspace) {
    taskFocused.value = Boolean(id && readAllRemindersTask(workspace) !== id);
  } else {
    setTaskFocus(Boolean(id));
  }
}, { immediate: true });
const showLists = computed(() => !taskFocused.value || currentCard.value?.poppedOut === true);

// Animate the incoming view only. The outgoing rows immediately stop receiving clicks.
watch([showLists, () => currentTask.value?.task.id, () => props.workspaceId],
  ([lists, , workspace], [, , previousWorkspace], onCleanup) => {
    if (workspace !== previousWorkspace || currentCard.value?.poppedOut ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const view = panelRef.value?.querySelector<HTMLElement>(
      lists ? ":scope > .todo-content-scroll" : ":scope > .current-task",
    );
    if (!view?.animate) return;
    const animation = view.animate(
      [{ opacity: 0, translate: lists ? "0 -8px" : "0 8px" }, { opacity: 1, translate: "0 0" }],
      { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE },
    );
    onCleanup(() => animation.cancel());
  }, { flush: "post" });

function removeTask(period: string, task: TodoItem, anchor?: HTMLElement) {
  const remove = () => emit("remove", period, task.id, anchor);
  if (children.value[period]?.has(task.id)) taskDialog.value?.open("delete", task, anchor, remove);
  else remove();
}

function toggleSteps(period: string, task: TodoItem) {
  emit("details", period, task.id, { folded: !task.folded });
}

const periodStats = computed(() =>
  Object.fromEntries(
    contentTodoLists.value.map((list) => {
      const period = list.id;
      const todos = getTodos(period);
      const total = todos.filter(todo => !todo.parentId).length;
      const done = todos.filter(todo => !todo.parentId && todo.done).length;
      return [period, `${done}/${total}`];
    }),
  ) as Record<TodoListId, string>,
);

type TodayFocusEntry = { period: TodoListId; todo: TodoItem; index: number; deferredDone: boolean };
type NotifyTimeLoopOption = { key: string; value: number; cycle: number; isScrollAnchor: boolean };

const todayFocus = computed(() => {
  const entries: TodayFocusEntry[] = contentTodoLists.value.flatMap((list) => {
    const deferredIds = getDeferredTodoIds(list.id);
    return (ordered.value[list.id] ?? [])
      .filter((todo) => todo.starred && !todo.current && (!todo.done || isCompletedVisible(list.id) || deferredIds.has(todo.id)))
      .map((todo) => ({ period: list.id, todo, index: 0, deferredDone: deferredIds.has(todo.id) }));
  });
  entries.forEach((entry, index) => {
    entry.index = index;
  });
  return entries.sort(compareTodayFocusEntries).map(({ period, todo }) => ({ period, todo }));
});

const pickerInPopOut = computed(() => notifyPicker.value && notifyPicker.value.anchor.ownerDocument !== document);
const notifyPickerStyle = computed(() => {
  if (!notifyPicker.value) return {};
  return {
    left: `${notifyPicker.value.x}px`,
    top: `${notifyPicker.value.y}px`,
  };
});

const notifyDisplays = computed<Map<TodoItem, NotifyDisplay>>((previous) => {
  const displays = new Map<TodoItem, NotifyDisplay>();
  const now = deadlineNow.value;
  contentTodoLists.value.forEach((list) => {
    getTodos(list.id).forEach((todo) => {
      const display = getNotifyDisplay(todo.notifyAt, now, props.language);
      if (display) displays.set(todo, display);
    });
  });
  if (previous?.size === displays.size && [...displays].every(([todo, display]) => {
    const old = previous.get(todo);
    return old?.label === display.label && old.compactLabel === display.compactLabel && old.urgency === display.urgency;
  })) return previous;
  return displays;
});

const foldedParents = computed(() => Object.fromEntries(
  contentTodoLists.value.map(({ id }) => [id, new Set(getTodos(id).filter(todo => todo.folded).map(todo => todo.id))]),
));

const visibleOrdered = computed(() =>
  Object.fromEntries(
    contentTodoLists.value.map((list) => {
      const period = list.id;
      const deferredIds = getDeferredTodoIds(period);
      const folded = foldedParents.value[period];
      return [
        period,
        ordered.value[period].filter(todo => {
          if (todo.parentId && folded.has(todo.parentId)) return false;
          return isCompletedVisible(period) || !todo.done || deferredIds.has(todo.id);
        }),
      ];
    }),
  ) as TodoMap,
);

type TodoListEntry =
  | { type: "divider"; id: string; period: TodoListId }
  | { type: "todo"; todo: TodoItem };

const listEntries = computed<Record<TodoListId, TodoListEntry[]>>((previous) =>
  Object.fromEntries(
    contentTodoLists.value.map((list) => {
      const period = list.id;
      const next = buildTodoListEntries(period, visibleOrdered.value[period] ?? [], getDeferredTodoIds(period));
      const cached = previous?.[period];
      // Other lists keep their VNodes when one list changes. New todo objects
      // still invalidate the cache, even when their IDs/text happen to match.
      const unchanged = cached?.length === next.length && next.every((entry, index) => {
        const old = cached[index];
        return entry.type === "todo" ? old?.type === "todo" && old.todo === entry.todo
          : old?.type === "divider" && old.id === entry.id && old.period === entry.period;
      });
      return [period, unchanged ? cached : next];
    }),
  ) as Record<TodoListId, TodoListEntry[]>,
);

// Width below which the panel stays single-column (= 2 × the target column width).
const TODO_MULTI_COLUMN_THRESHOLD = 680;
const TODO_COLUMN_TARGET_WIDTH = 340;
let columnResizeObserver: ResizeObserver | undefined;

/**
 * Map a measured panel content width to a column count: 1 below the threshold,
 * then +1 column per additional TODO_COLUMN_TARGET_WIDTH, clamped to the number
 * of lists (so few lists never leave empty columns).
 */
function computeColumnCount(width: number, listCount: number): number {
  return computePanelColumnCount(width, listCount, TODO_MULTI_COLUMN_THRESHOLD, TODO_COLUMN_TARGET_WIDTH);
}

let isUnmounted = false;
const fullscreenListId = defineModel<string | null>("fullscreenId", { default: null });
const fullscreenColumnIndex = computed<number>(() => {
  if (!fullscreenListId.value) return 0;
  const list = effectiveTodoLists.value.find((item) => item.id === fullscreenListId.value);
  return clampColumn(list?.column ?? 0);
});
const listFocusMorph = createGroupFocusMorph({
  getPanel: () => panelRef.value,
  getStage: () => panelRef.value?.querySelector<HTMLElement>('.todo-content-scroll:not([aria-hidden="true"])') ?? null,
  findCard: (id) => Array.from(panelRef.value?.querySelectorAll<HTMLElement>(".todo-section[data-list-id]") ?? [])
    .find((el) => el.dataset.listId === id && !el.closest('[aria-hidden="true"]')) ?? null,
  cardAttr: "data-list-id",
  getScrollContainers: () => Object.values(columnElements).filter((el): el is HTMLElement => Boolean(el)),
  headSelector: ".todo-heading",
  cornerBadgeSelector: ".todo-overdue-badge",
  titleSelector: "h3",
  dotSelector: ".todo-color-dot",
  chevronSelector: ".todo-collapse-button",
  exitFocusSelector: ".todo-heading-focus-button",
  actionsSelectors: [".todo-count", ".todo-heading-add-button", ".group-pip-button", ".desk-paste-button", ".todo-section-menu-button"],
});

function isListFullscreen(listId: TodoListId): boolean {
  return fullscreenListId.value === listId;
}

function enterListFocus(listId: TodoListId): void {
  closeMenu();
  if (pipId.value === listId) closePip();
  if (fullscreenListId.value === listId) return;
  listFocusMorph.enter(listId, () => {
    fullscreenListId.value = listId;
  });
}

function exitListFocus(): void {
  closeMenu();
  const exitingId = fullscreenListId.value;
  if (!exitingId) return;
  listFocusMorph.exit(exitingId, () => {
    fullscreenListId.value = null;
  });
}

function toggleListFocus(listId: TodoListId): void {
  if (fullscreenListId.value === listId) exitListFocus();
  else enterListFocus(listId);
}

function handleFocusEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (!showLists.value && !isImeComposing(event) && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    leaveTaskFocus();
    return;
  }
  if (!fullscreenListId.value || menu.value || notifyPicker.value || editingTodoKey.value || editingListTitleIds.value.size > 0 || isImeComposing(event)) return;
  event.preventDefault();
  exitListFocus();
}

watch(effectiveTodoLists, (lists) => {
  if (fullscreenListId.value && !lists.some((list) => list.id === fullscreenListId.value)) {
    listFocusMorph.cleanup();
    fullscreenListId.value = null;
  }
}, { immediate: true });

onMounted(() => {
  exclusiveMenu.mount();
  refreshNotifyNow();
  document.addEventListener("pointerdown", handleFloatingEditorOutsidePointerDown, true);
  window.addEventListener("focus", refreshNotifyNow);
  window.addEventListener("keydown", handleFocusEscape);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  deadlineClockTimer.value = window.setInterval(refreshNotifyNow, DEADLINE_CLOCK_INTERVAL_MS);
  if (typeof ResizeObserver !== "undefined") {
    columnGutterObserver = new ResizeObserver(syncColumnGutters);
    for (const column of Object.values(columnElements)) {
      if (column) columnGutterObserver.observe(column);
    }
  }
  initialLayoutFrame = window.requestAnimationFrame(() => {
    initialLayoutFrame = window.requestAnimationFrame(() => {
      initialLayoutPending = false;
      for (const section of todoSectionRefs.values()) section.classList.remove("is-initial-layout");
    });
  });
  syncColumnGutters();
  // Track the panel's content width so the column count reacts to window resize,
  // workbench resizer drags, and zone show/hide (none of which fire window resize).
  if (panelRef.value && typeof ResizeObserver !== "undefined") {
    columnResizeObserver = new ResizeObserver((entries) => {
      measuredPanelWidth = entries[0]?.contentRect.width ?? 0;
      // Pixel changes within the same column breakpoint must not rerender every row.
      refreshColumnCount();
    });
    columnResizeObserver.observe(panelRef.value);
  }
});

onUnmounted(() => {
  isUnmounted = true;
  window.cancelAnimationFrame(initialLayoutFrame);
  exclusiveMenu.unmount();
  stopReorderTimer();
  listFocusMorph.cleanup();
  document.removeEventListener("pointerdown", handleFloatingEditorOutsidePointerDown, true);
  window.removeEventListener("focus", refreshNotifyNow);
  window.removeEventListener("keydown", handleFocusEscape);
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  window.clearInterval(deadlineClockTimer.value);
  columnGutterObserver?.disconnect();
  columnGutterObserver = undefined;
  columnResizeObserver?.disconnect();
  columnResizeObserver = undefined;
  hoverScrollCleanup.forEach((cancel) => cancel());
  hoverScrollCleanup.clear();
});

function refreshNotifyNow(): void {
  deadlineNow.value = Date.now();
}

function handleVisibilityChange(): void {
  if (document.visibilityState === "visible") refreshNotifyNow();
}

function handleColumnBlankClick(event: MouseEvent, column: number): void {
  const list = effectiveTodoLists.value.filter(list => clampColumn(list.column ?? 0) === column).at(-1);
  if (!list || list.collapsed) return;
  handleListClick(event, list.id);
}

let filledTodoBeforePointerDown: HTMLInputElement | null = null;

function handlePanelPointerDown(event: PointerEvent): void {
  if (menu.value) exclusiveMenu.handleClickOutside(event);
  const active = document.activeElement;
  const target = event.target as HTMLElement;
  filledTodoBeforePointerDown = active instanceof HTMLInputElement
    && panelRef.value?.contains(active)
    && active.matches(".todo-input, .today-focus-input")
    && active.value.trim()
    && !target.closest("button, input, textarea, .todo-item, .today-focus-item, .todo-completed-divider")
    ? active : null;
}

function handleListClick(event: MouseEvent, period: TodoPeriod): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea, .todo-item, .todo-completed-divider")) return;
  event.stopPropagation();
  const active = document.activeElement;
  const filledInput = filledTodoBeforePointerDown ?? (active instanceof HTMLInputElement
    && panelRef.value?.contains(active)
    && active.matches(".todo-input, .today-focus-input")
    && active.value.trim() ? active : null);
  filledTodoBeforePointerDown = null;
  if (filledInput) {
    filledInput.blur();
    return;
  }
  if (isListFullscreen(period) || pipId.value === period) emit("create", period);
}

/**
 * 标题右侧加号：列表收起时先展开再新增。收起的内容仍在 DOM 但被
 * aria-hidden + inert 隐藏——直接新增会把空提醒塞进看不见的列表里，
 * 且 createTodo 的 nextTick 聚焦对 inert 输入框静默失败。
 */
function handleHeadingAddClick(list: TodoListConfig, anchor?: HTMLElement): void {
  if (anchor) emitDeclutterPrompt(list.id, anchor);
  if (list.collapsed) {
    stickyCollapse.clear(list.id);
    emit("toggleListCollapsed", list.id, false);
  }
  emit("create", list.id);
}

function handleToggleListCollapsed(list: TodoListConfig): void {
  const nextCollapsed = !list.collapsed;
  if (nextCollapsed) {
    const section = todoSectionRefs.get(list.id);
    stickyCollapse.prepare(list.id, {
      scrollContainer: section?.closest<HTMLElement>(".todo-column"),
      card: section,
      stickyHeading: section?.querySelector<HTMLElement>(".todo-heading-sticky"),
      body: section?.querySelector<HTMLElement>(".todo-list"),
      contentBox: section?.querySelector<HTMLElement>(".todo-list-scrollbar"),
    });
  } else {
    stickyCollapse.clear(list.id);
  }
  emit("toggleListCollapsed", list.id, nextCollapsed);
}

function handleTodoTextDrop(event: DragEvent, period: TodoPeriod): void {
  dragHoverListId.value = null;
  if (draggedListId.value) {
    event.preventDefault();
    event.stopPropagation();
    const targetList = getListById(period);
    emit("assignListColumn", draggedListId.value, targetList ? clampColumn(targetList.column ?? 0) : 0, period, isGroupDropBefore(event, ".todo-section", ".todo-heading"));
    draggedListId.value = null;
    return;
  }
  if (dragged.value) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length > 0) return;
  const texts = splitDroppedTodoText(event.dataTransfer?.getData("application/x-quick-text") || event.dataTransfer?.getData("text/plain") || "");
  if (texts.length === 0) return;
  event.preventDefault();
  event.stopPropagation();
  if (getListById(period)?.collapsed) emit("toggleListCollapsed", period, false);
  emit("createFromText", period, texts);
}

function handleTodoItemDrop(event: DragEvent, period: TodoPeriod, targetId: string): void {
  if (!dragged.value) {
    handleTodoTextDrop(event, period);
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (dragged.value.period === period && dragged.value.id === targetId) return;
  const parent = dropParent(period, event.currentTarget as HTMLElement, event.clientY);
  const before = parent === targetId ? undefined : getTodoItemDropTargetId(event, period, targetId);
  if (parent || children.value[period]?.size || children.value[dragged.value.period]?.size) {
    emit("treeDrop", dragged.value, period, before, parent);
  } else emitTodoDropMove(dragged.value, period, before);
}

function handleTodoSectionDrop(event: DragEvent, period: TodoPeriod): void {
  if (dragged.value) {
    event.preventDefault();
    event.stopPropagation();
    // A closed list accepts the item at its end; clipped child geometry is
    // irrelevant when the user deliberately drops on its heading.
    emitTodoDropMove(dragged.value, period, getListById(period)?.collapsed ? undefined : getTodoDropTargetId(event, period));
    return;
  }
  handleTodoTextDrop(event, period);
}

function handleListSectionDrop(event: DragEvent, list: TodoListConfig): void {
  if (draggedListId.value) {
    event.preventDefault();
    event.stopPropagation();
    // Join the target column, before or after its heading midpoint.
    emit("assignListColumn", draggedListId.value, clampColumn(list.column ?? 0), list.id, isGroupDropBefore(event, ".todo-section", ".todo-heading"));
    draggedListId.value = null;
    return;
  }
  handleTodoSectionDrop(event, list.id);
}

/**
 * Drop a list into a column's blank space (no list under the cursor): join that
 * column, appended after its last list. Dropping a step in this outer space
 * lifts it beside its original parent without guessing another list.
 */
function handleColumnDrop(event: DragEvent, columnIndex: number): void {
  const source = dragged.value;
  if (source && getTodoById(source.period, source.id)?.parentId) {
    event.preventDefault();
    event.stopPropagation();
    emit("nest", source.period, source.id);
    return;
  }
  if (!draggedListId.value) return;
  event.preventDefault();
  event.stopPropagation();
  emit("assignListColumn", draggedListId.value, columnIndex, null, false);
  draggedListId.value = null;
}

function clampColumn(column: number): number {
  return Math.max(0, Math.min(column, columnCount.value - 1));
}

function handleListDragStart(event: DragEvent, listId: TodoListId): void {
  const target = event.target as HTMLElement | null;
  if (effectiveTodoLists.value.length <= 1 || isListTitleEditing(listId)) {
    event.preventDefault();
    return;
  }
  if (target?.closest("input, textarea, .title-edit-input, .todo-section-menu-button, .todo-collapse-button")) {
    event.preventDefault();
    return;
  }
  draggedListId.value = listId;
  const anchor = event.currentTarget as HTMLElement;
  beginDragDelete(() => emit("deleteList", listId, anchor));
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-todo-list-id", listId);
  }
}

function handleSectionGuideClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea, .todo-list")) return;
  emit("guide", "todos", event.currentTarget as HTMLElement);
}

function handleEnter(event: KeyboardEvent, period: TodoPeriod, todo: TodoItem): void {
  if (!isTodoEditable(period, todo)) return;
  if (isImeComposing(event)) return;
  event.preventDefault();
  if (!event.shiftKey) {
    emit("create", period, todo.id);
    return;
  }
  const input = event.currentTarget as HTMLInputElement;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  const before = input.value.slice(0, start);
  const after = input.value.slice(end);
  emit("split", period, todo.id, before, after);
}

function getAdjacentTodoInput(currentInput: HTMLInputElement, direction: -1 | 1): HTMLInputElement | null {
  const list = currentInput.closest<HTMLElement>(".todo-list, .today-focus-list");
  if (!list) return null;
  const inputs = Array.from(list.querySelectorAll<HTMLInputElement>("input.todo-input, input.today-focus-input"));
  const index = inputs.indexOf(currentInput);
  if (index < 0) return null;
  return inputs[index + direction] ?? null;
}

function getTodoInputIdentity(input: TodoEditor): { period: TodoPeriod; id: string } | null {
  const id = input.dataset.todoId;
  const period = input.dataset.period ?? input.closest<HTMLElement>(".todo-section")?.dataset.period;
  if (!id || !period) return null;
  return { period: period as TodoPeriod, id };
}

function revealTodoRow(input: HTMLInputElement | undefined): void {
  input?.closest(".todo-item, .today-focus-item")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function handleTodoArrowKey(event: KeyboardEvent, period: TodoPeriod, todo: TodoItem, allowReorder = false): void {
  if (isImeComposing(event)) return;
  if ((event.currentTarget as Element).tagName === "TEXTAREA") return;
  const direction: -1 | 1 | 0 = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
  if (direction === 0) return;
  const input = event.currentTarget as HTMLInputElement;
  // Ctrl/Cmd+Up/Down 在普通列表里移动条目顺序；今日聚焦区（allowReorder=false）
  // 是跨列表置顶视图，回落为普通焦点移动。Shift 组合保留给扩展选择。
  if (allowReorder && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
    handleTodoReorder(event, input, period, todo, direction);
    return;
  }
  const target = getAdjacentTodoInput(input, direction);
  if (!target) return;
  event.preventDefault();
  const caret = input.selectionStart ?? input.value.length;
  const identity = getTodoInputIdentity(target);
  if (identity) {
    const targetTodo = getTodoById(identity.period, identity.id);
    if (targetTodo && !targetTodo.done) editingTodoKey.value = todoKey(identity.period, identity.id);
  }
  void nextTick(() => {
    target.focus({ preventScroll: true });
    revealTodoRow(target);
    restoreTodoCaret(target, caret);
  });
}

function restoreTodoCaret(input: TodoEditor, caret: number): void {
  void nextTick(() => {
    const position = clampCaret(caret, input.value.length);
    input.setSelectionRange(position, position);
  });
}

/**
 * Ctrl/Cmd+Up/Down：在同一视觉分组内移动条目，焦点与光标随行保留。
 * 真实浏览器里 Vue patch / TransitionGroup FLIP 动画期间可能瞬时 blur，
 * blur 会清掉 editingTodoKey 使输入框变 readonly；因此 nextTick 里重查当前
 * 渲染节点并重申编辑态，再恢复焦点与光标，保证连续移动不掉焦。重查按
 * dataset.todoId 匹配，id 含引号/反斜杠等特殊字符（手改导入数据）也安全。
 */
function handleTodoReorder(event: KeyboardEvent, input: HTMLInputElement, period: TodoPeriod, todo: TodoItem, direction: -1 | 1): void {
  if (input.readOnly) return;
  const rows = input.closest(".current-steps") ? currentTask.value?.steps : visibleOrdered.value[period];
  const target = getTodoReorderTarget(rows ?? [], todo.id, direction);
  if (!target) return;
  event.preventDefault();
  const caret = input.selectionStart ?? input.value.length;
  // 在换序动画开始前把目标位置带入视口，动画中的当前行仍在旧位置。
  // 用 dataset 匹配，避免把导入数据中可能含引号等特殊字符的 id 拼进选择器。
  const list = input.closest(".todo-list");
  const findInput = (id: string) => Array.from(list?.querySelectorAll<HTMLInputElement>("input.todo-input") ?? [])
    .find((candidate) => candidate.dataset.todoId === id);
  revealTodoRow(findInput(target.targetId));
  if (!todo.done) editingTodoKey.value = todoKey(period, todo.id);
  emitTodoMove({ period, id: todo.id }, period, target.targetId);
  // ++ 必须放在 emitTodoMove 之后：该链路同步穿到 persistNow 的
  // localStorage.setItem（无 try/catch），配额溢出抛错时若已 ++ 而
  // nextTick 未注册，守卫会永久卡在 1，吞掉此后所有真实 blur。要吞的
  // blur 最早也发生在 handler 返回后的 flush 里，这里上闸足够早。
  todoReorderBlurGuard++;
  void nextTick(() => {
    const moved = findInput(todo.id) ?? input;
    if (!todo.done) editingTodoKey.value = todoKey(period, todo.id);
    moved.focus({ preventScroll: true });
    restoreTodoCaret(moved, caret);
    // 必须在 focus() 之后递减：focus() 抢占他人焦点会同步派发 blur，
    // 同样要吞；挪到 focus() 之前会静默回归。
    todoReorderBlurGuard--;
  });
}

// 上移换序时被物理搬动的恰是焦点行：Vue patch 把它摘离 DOM 的瞬间浏览器
// 会派发 blur。这个 blur 里清 focusedListId/editingTodoKey 不仅是旧失焦
// bug 的源头，还会在同一 flush 里追加一次渲染，把 TransitionGroup 的
// prevChildren 清空，onUpdated 的 FLIP 排序动画因此被整体跳过（上移生
// 硬、下移正常）。用非响应式计数器把这类换序自身造成的 blur 整个吞掉；
// 真实用户 blur 都发生在宏任务里，不会落进这个微任务级窗口。计数器而
// 非布尔值：同一宏任务内嵌套换序（++→++→回调→回调）窗口语义仍正确。
let todoReorderBlurGuard = 0;

/** Ctrl/Cmd+Left/Right 跳到提醒文本的行首/行尾（单行输入，无列表标记）。 */
function handleTodoHorizontalArrow(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || isImeComposing(event)) return;
  const input = event.currentTarget as TodoEditor;
  if (input.readOnly) return;
  event.preventDefault();
  const position = event.key === "ArrowLeft" ? 0 : input.value.length;
  input.setSelectionRange(position, position);
}

function handleTodoTab(event: KeyboardEvent, period: TodoPeriod, todo: TodoItem): void {
  if (isImeComposing(event)) return;
  event.preventDefault();
  const input = event.currentTarget as HTMLInputElement;
  if (todo.done) return;
  const caret = input.selectionStart ?? 0;
  if (event.shiftKey) {
    if (todo.parentId) emit("nest", period, todo.id);
    else if (todo.text.startsWith("    ")) {
      // A legacy indent was stored as literal spaces. Only remove it on explicit outdent.
      emit("update", period, todo.id, todo.text.slice(4));
      restoreTodoCaret(input, Math.max(0, caret - 4));
      return;
    } else return;
  } else {
    if (todo.parentId || children.value[period].has(todo.id)) return;
    const rows = visibleOrdered.value[period];
    const previous = rows[rows.findIndex(item => item.id === todo.id) - 1];
    if (!previous) return;
    const parentId = previous.parentId ?? previous.id;
    const parent = getTodoById(period, parentId);
    if (!parent || parent.done || !parent.text.trim()) return;
    emit("nest", period, todo.id, parentId);
  }
  todoReorderBlurGuard++;
  nextTick(() => {
    input.focus({ preventScroll: true });
    restoreTodoCaret(input, caret);
    todoReorderBlurGuard--;
  });
}

function getTodoLink(todo: TodoItem): string | undefined {
  const match = todo.text.match(/https?:\/\/[^\s<>"']+/i)?.[0];
  return match?.replace(/[),.;!?，。；！？]+$/, "");
}

function handleChecked(period: TodoPeriod, id: string, checked: boolean, anchor?: HTMLElement): void {
  const task = getTodoById(period, id);
  const unfinishedSteps = children.value[period]?.get(id)?.some(item => !item.done);
  if (task && checked && (task.current || unfinishedSteps)) {
    if (anchor?.tagName === "INPUT") (anchor as HTMLInputElement).checked = task.done;
    taskDialog.value?.open(unfinishedSteps ? "finish" : "finishCurrent", task, anchor, () => {
      if (getTodoById(period, id)?.done === false) applyChecked(period, id, true);
    });
    return;
  }
  applyChecked(period, id, checked);
}

function applyChecked(period: TodoPeriod, id: string, checked: boolean): void {
  const pending = new Set(pendingDoneReorderIds.value);
  if (checked) {
    pending.add(todoKey(period, id));
    // completeTodo checks the whole family. Defer only newly completed rows
    // so previously hidden steps don't flash back into the list.
    for (const step of children.value[period]?.get(id) ?? []) {
      if (!step.done) pending.add(todoKey(period, step.id));
    }
  } else {
    pending.delete(todoKey(period, id));
    const parentId = getTodoById(period, id)?.parentId;
    if (parentId) pending.delete(todoKey(period, parentId));
  }
  pendingDoneReorderIds.value = [...pending];
  stopReorderTimer();
  reorderRemaining = COMPLETION_DELAY_MS;
  resumePendingReorder();
  emit("complete", period, id, checked, todoSectionRefs.get(period));
}

function handleInputBlur(period: TodoPeriod, id: string): void {
  // 换序 patch 摘下焦点行时派发的瞬时 blur：吞掉（见 todoReorderBlurGuard
  // 声明处注释），焦点与编辑态在同一个交互内就会恢复。
  if (todoReorderBlurGuard > 0) return;
  // Hiding the source for a pointer drag can blur its focused input. That is
  // temporary layout, not an instruction to clean up an empty reminder.
  if (dragged.value) return;
  const key = todoKey(period, id);
  if (focusedTodoKey === key) focusedTodoKey = null;
  resumePendingReorder();
  focusedListId.value = null;
  if (editingTodoKey.value === todoKey(period, id)) editingTodoKey.value = null;
  emit("blurEmpty", period, id);
  emit("blur");
}

// IME composition fires a burst of input events per committed word; suppressing
// update emits during composition keeps the parent's debounced saves (and its
// undo snapshots) from churning on intermediate pinyin states.
const todoComposing = ref(false);

function handleInputComposition(event: CompositionEvent): void {
  todoComposing.value = event.type === "compositionstart";
  if (todoComposing.value) return;
  // Chromium delivers the session's final `input` (holding the committed text)
  // BEFORE `compositionend`, so the template's composing guard swallowed it.
  // Emit the committed value here or state never sees it: the row then reads
  // as empty on blur and the empty-row cleanup deletes the user's text. The
  // text comparison keeps Safari (real input after compositionend) from
  // emitting the same value twice.
  const input = event.target as TodoEditor | null;
  const identity = input ? getTodoInputIdentity(input) : null;
  if (input && identity && getTodoById(identity.period, identity.id)?.text !== input.value) {
    emit("update", identity.period, identity.id, input.value);
  }
}

function handleInputFocus(period: TodoPeriod, todo: TodoItem, event: FocusEvent): void {
  if ((event.currentTarget as Element).tagName === "INPUT") stopHoverScroll(event.currentTarget as HTMLInputElement);
  focusedTodoKey = todoKey(period, todo.id);
  pausePendingReorder(focusedTodoKey);
  focusedListId.value = period;
  if (!todo.done && !todo.text.trim()) {
    editingTodoKey.value = todoKey(period, todo.id);
    emit("focusEmpty", period, todo.id);
  }
  const anchor = todoSectionRefs.get(period) ?? (event.currentTarget as HTMLElement);
  emit("focus", anchor);
  emitDeclutterPrompt(period, anchor);
}

// Hover-driven horizontal marquee for todo inputs whose text overflows the row.
// Animates the input's native scrollLeft, then resets on mouse leave. It never
// runs while the input is focused/editing so it can't fight the caret, and it
// auto-stops the moment focus lands on the input.
const hoverScrollCleanup = new Map<HTMLInputElement, () => void>();
const HOVER_SCROLL_SPEED = 0.05; // px per ms (~50px/s, comfortable reading pace)
const HOVER_SCROLL_PAUSE_START = 2000;
const HOVER_SCROLL_PAUSE_END = 760;

function startHoverScroll(input: HTMLInputElement | null): void {
  if (!input) return;
  if (input.ownerDocument.activeElement === input) return;
  const overflow = input.scrollWidth - input.clientWidth;
  if (overflow <= 1) return;
  stopHoverScroll(input);
  // Drop the ellipsis while scrolling so the full text is visible, not "...".
  input.classList.add("is-marquee");

  // Render gradient text in a clipped mirror: native input scrolling can leave
  // background-clip:text frozen in browsers. Keep the input for editing/accessibility.
  const row = input.closest<HTMLElement>(".today-focus-item, .todo-item");
  const colored = row && (row.classList.contains("today-focus-item") || row.classList.contains("is-starred"))
    && !(row.classList.contains("deadline-overdue") && !row.classList.contains("is-done"));
  let mirror: HTMLSpanElement | undefined;
  let mirrorText: HTMLSpanElement | undefined;
  if (colored) {
    mirror = document.createElement("span");
    mirror.className = "todo-marquee-mirror";
    mirror.setAttribute("aria-hidden", "true");
    mirror.style.left = `${input.offsetLeft}px`;
    mirror.style.top = `${input.offsetTop}px`;
    mirror.style.width = `${input.offsetWidth}px`;
    mirror.style.height = `${input.offsetHeight}px`;
    const style = getComputedStyle(input);
    mirror.style.paddingLeft = style.paddingLeft;
    mirror.style.paddingRight = style.paddingRight;
    mirror.style.font = style.font;
    // Compact list inputs are 32px tall; pinned inputs are 34px. Copy the
    // resolved metrics explicitly instead of relying on the font shorthand.
    mirror.style.lineHeight = style.lineHeight;
    mirror.style.fontSize = style.fontSize;
    mirror.style.fontFamily = style.fontFamily;
    mirror.style.fontWeight = style.fontWeight;
    mirror.style.letterSpacing = style.letterSpacing;
    mirrorText = document.createElement("span");
    mirrorText.className = "todo-marquee-text";
    mirrorText.textContent = input.value;
    mirror.append(mirrorText);
    row.append(mirror);
    input.classList.add("has-marquee-mirror");
  }

  const maxScroll = overflow;
  const travel = maxScroll / HOVER_SCROLL_SPEED;
  const cycle = HOVER_SCROLL_PAUSE_START + travel + HOVER_SCROLL_PAUSE_END + travel;

  let raf = 0;
  let cancelled = false;
  let origin = 0;

  const tick = (now: number) => {
    if (cancelled || !input.isConnected || input.ownerDocument.activeElement === input) return;
    if (!origin) origin = now;
    const t = (now - origin) % cycle;
    let x: number;
    if (t < HOVER_SCROLL_PAUSE_START) {
      x = 0;
    } else if (t < HOVER_SCROLL_PAUSE_START + travel) {
      x = ((t - HOVER_SCROLL_PAUSE_START) / travel) * maxScroll;
    } else if (t < HOVER_SCROLL_PAUSE_START + travel + HOVER_SCROLL_PAUSE_END) {
      x = maxScroll;
    } else {
      x = maxScroll * (1 - (t - HOVER_SCROLL_PAUSE_START - travel - HOVER_SCROLL_PAUSE_END) / travel);
    }
    input.scrollLeft = x;
    if (mirrorText) {
      mirrorText.style.transform = `translateX(${-x}px)`;
      // Deadlines can expire while hovered; the mirror follows the row state.
      mirror?.classList.toggle("is-overdue", Boolean(row?.classList.contains("deadline-overdue") && !row.classList.contains("is-done")));
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  hoverScrollCleanup.set(input, () => {
    cancelled = true;
    if (raf) cancelAnimationFrame(raf);
    mirror?.remove();
    input.classList.remove("has-marquee-mirror");
  });
}

function stopHoverScroll(input: HTMLInputElement | null): void {
  if (!input) return;
  const cancel = hoverScrollCleanup.get(input);
  if (cancel) {
    cancel();
    hoverScrollCleanup.delete(input);
  }
  input.classList.remove("is-marquee");
  // Don't yank the scroll position while the user is actively editing.
  if (input.ownerDocument.activeElement === input) return;
  input.scrollLeft = 0;
}

function handleTodoHover(event: MouseEvent, enter: boolean): void {
  const row = event.currentTarget as HTMLElement | null;
  const input = row?.querySelector<HTMLInputElement>("input.todo-input, input.today-focus-input") ?? null;
  if (enter) startHoverScroll(input);
  else stopHoverScroll(input);
}

function emitDeclutterPrompt(period: TodoPeriod, anchor: HTMLElement): void {
  if ((visibleOrdered.value[period] ?? []).length < TODO_DENSITY_THRESHOLD) return;
  emit("declutter", anchor);
}

function stopReorderTimer(): void {
  if (reorderTimer !== undefined) window.clearTimeout(reorderTimer);
  reorderTimer = undefined;
  reorderStartedAt = undefined;
}

function pausePendingReorder(key: string): void {
  if (!pendingDoneReorderIds.value.includes(key) || reorderStartedAt === undefined) return;
  reorderRemaining = Math.max(0, reorderRemaining - (Date.now() - reorderStartedAt));
  stopReorderTimer();
}

function resumePendingReorder(): void {
  if (pendingDoneReorderIds.value.length === 0 || reorderStartedAt !== undefined) return;
  if (focusedTodoKey && pendingDoneReorderIds.value.includes(focusedTodoKey)) return;
  reorderStartedAt = Date.now();
  reorderTimer = window.setTimeout(() => {
    stopReorderTimer();
    pendingDoneReorderIds.value = [];
    reorderRemaining = COMPLETION_DELAY_MS;
  }, reorderRemaining);
}

function openMenu(event: MouseEvent, period: TodoPeriod, id: string): void {
  event.preventDefault();
  event.stopPropagation();
  selectedMenuTodoKey.value = todoKey(period, id);
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  const focused = (event.currentTarget as HTMLElement).querySelector<TodoEditor>(".todo-input");
  const todo = getTodoById(period, id);
  if (todo && focused && isTodoEditable(period, todo)) {
    const range = getSelectionRange(focused);
    menu.value = { x: event.clientX, y: event.clientY, period, id, anchor: focused, target: focused, pasteAtCaret: true, selection: { ...range, text: focused.value.slice(range.start, range.end), baseline: todo.text } };
  } else {
    menu.value = { x: event.clientX, y: event.clientY, period, id, anchor: event.currentTarget as HTMLElement };
  }
}

function openTodoTextMenu(event: MouseEvent, period: TodoPeriod, todo: TodoItem): void {
  const target = event.currentTarget as TodoEditor;
  event.preventDefault();
  event.stopPropagation();
  selectedMenuTodoKey.value = todoKey(period, todo.id);
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  const pasteAtCaret = isTodoEditable(period, todo);
  const range = pasteAtCaret ? getSelectionRange(target) : getTodoSelectionRange(period, todo.id, target);
  menu.value = {
    x: event.clientX,
    y: event.clientY,
    period,
    id: todo.id,
    anchor: target,
    target,
    pasteAtCaret,
    selection: { ...range, text: target.value.slice(range.start, range.end), baseline: todo.text },
  };
}

function openSectionMenu(event: MouseEvent, period: TodoPeriod): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea, .todo-item")) return;
  event.preventDefault();
  event.stopPropagation();
  selectedMenuTodoKey.value = null;
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = {
    x: event.clientX,
    y: event.clientY,
    period,
    anchor: event.currentTarget as HTMLElement,
    sectionActions: true,
  };
}

// Blank panel space (e.g. below fully-collapsed lists) also opens a menu, so
// 新建列表 stays reachable without expanding anything. Sections and the
// today-focus area own their context menus; clicks that reach this handler
// from inside them are the native-menu cases their own guards allow through.
function openPanelMenu(event: MouseEvent, fromToolbar = false): void {
  if (fromToolbar && menu.value?.anchor === event.currentTarget) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  const target = event.target as HTMLElement;
  if (!fromToolbar && target.closest(".todo-section, .today-focus-section, button, input, textarea, [contenteditable]")) return;
  const period = effectiveTodoLists.value[0]?.id;
  if (!period) return;
  event.preventDefault();
  event.stopPropagation();
  selectedMenuTodoKey.value = null;
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  // `period` only satisfies the menu shape — with no id/sectionActions the
  // rendered options are list-agnostic (new list / column limit / Tips).
  menu.value = { ...headingMenuPosition(event), period, anchor: event.currentTarget as HTMLElement, fromToolbar };
}

function openSectionActions(event: MouseEvent, period: TodoListId): void {
  if (event.type === "click" && menu.value?.anchor === event.currentTarget) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  selectedMenuTodoKey.value = null;
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = {
    ...headingMenuPosition(event),
    period,
    anchor: event.currentTarget as HTMLElement,
    sectionActions: true,
  };
}

function openHeadingActions(event: MouseEvent, period: TodoListId): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea, .title-edit-input")) return;
  openSectionActions(event, period);
}



watch(pipId, () => {
  if (menu.value?.anchor && menu.value.anchor.ownerDocument !== document) closeMenu();
});

function closeMenu(): void {
  menu.value = null;
  selectedMenuTodoKey.value = null;
}

function openCreateListDialog(anchor?: HTMLElement): void {
  void listCreateDialogRef.value?.open(anchor);
}

function handleListTitleUpdate(listId: TodoListId, value: string, backgroundColor?: string | null): void {
  setListTitleEditing(listId, false);
  if (!props.todoLists) {
    const legacyTitleId = LEGACY_TODO_TITLE_IDS[listId];
    if (legacyTitleId) {
      emit("titleUpdate", legacyTitleId, value);
      return;
    }
  }
  if (backgroundColor !== undefined) emit("updateListTitle", listId, value, backgroundColor);
  else emit("updateListTitle", listId, value);
}

function setListTitleEditing(listId: TodoListId, editing: boolean): void {
  const next = new Set(editingListTitleIds.value);
  if (editing) next.add(listId);
  else next.delete(listId);
  editingListTitleIds.value = next;
}

function isListTitleEditing(listId: TodoListId): boolean {
  return editingListTitleIds.value.has(listId);
}

function startTodo(period: TodoPeriod, todo: TodoItem): void {
  if (canStartTodo(todo)) emit("current", period, todo.id);
}

function handleStarClick(event: MouseEvent, period: TodoPeriod, todo: TodoItem): void {
  event.preventDefault();
  event.stopPropagation();
  emit("star", { period, id: todo.id, starred: !todo.starred, anchor: event.currentTarget as HTMLElement });
}

function handleNotifyClick(event: MouseEvent, period: TodoPeriod, todo: TodoItem): void {
  event.preventDefault();
  event.stopPropagation();
  openNotifyPicker(period, todo.id, event.currentTarget as HTMLElement);
}

function handleTodoDragStart(event: DragEvent, period: TodoPeriod, todo: TodoItem): void {
  dragged.value = { period, id: todo.id };
  if (!event.dataTransfer) return;
  const anchor = event.currentTarget as HTMLElement;
  beginDragDelete(() => removeTask(period, todo, anchor));
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData("application/x-todo-id", `${period}:${todo.id}`);
  event.dataTransfer.setData("application/x-todo-text", todo.text);
  const dragPreview = anchor.closest<HTMLElement>(".todo-item");
  if (!dragPreview) return;
  // Native dragging (Alt or a floating window) bypasses pointer sorting.
  const steps = event.isTrusted ? visibleDragSteps(dragPreview) : [];
  if (!steps.length) {
    event.dataTransfer.setDragImage?.(dragPreview, 0, 0);
    return;
  }
  const preview = createTodoDragPreview(dragPreview, steps);
  const rect = dragPreview.getBoundingClientRect();
  preview.style.left = `${rect.left}px`;
  preview.style.top = `${rect.top}px`;
  dragPreview.ownerDocument.body.append(preview);
  event.dataTransfer.setDragImage?.(preview, event.clientX - rect.left, event.clientY - rect.top);
  requestAnimationFrame(() => preview.remove());
}

function openNotifyPicker(period: TodoPeriod, id: string, anchor?: HTMLElement): void {
  if (!anchor) return;
  const key = todoKey(period, id);
  const position = getNotifyPickerPosition(anchor);
  notifyPickerDrafts.value = {
    ...notifyPickerDrafts.value,
    [key]: getNotifyPickerInitialValue(getTodoById(period, id)),
  };
  selectedMenuTodoKey.value = null;
  notifyPicker.value = { period, id, anchor, ...position };
  void nextTick(() => {
    window.requestAnimationFrame(() => scrollNotifyTimePickerActiveItems());
  });
}

function scrollNotifyTimePickerActiveItems(animated = false): void {
  centerNotifyTimeColumns(notifyPickerRef.value, animated);
}

function centerNotifyTimeColumns(container: HTMLElement | null, animated = false): void {
  container
    ?.querySelectorAll<HTMLElement>(".notify-time-column")
    .forEach((column) => {
      const active = column.querySelector<HTMLElement>(".notify-time-option.is-scroll-anchor")
        ?? column.querySelector<HTMLElement>(".notify-time-option.is-active");
      if (!active) return;
      // Center the active option. Use layout-only properties (offsetTop/offsetHeight/clientHeight)
      // so the calc is immune to the floating-pop enter transform, which would skew getBoundingClientRect.
      // .notify-time-column is position:relative, so offsetTop is relative to the column's content origin.
      const target = Math.max(0, active.offsetTop - Math.round((column.clientHeight - active.offsetHeight) / 2));
      if (animated && typeof column.scrollTo === "function") {
        // Guard against the infinite-loop snap interrupting the smooth animation.
        window.clearTimeout(centeringTimeColumns.get(column));
        centeringTimeColumns.set(column, window.setTimeout(() => centeringTimeColumns.delete(column), 500));
        column.scrollTo({ top: target, behavior: "smooth" });
        return;
      }
      column.scrollTop = target;
    });
}

function createNotifyTimeLoopOptions(values: number[]): NotifyTimeLoopOption[] {
  return Array.from({ length: values.length * NOTIFY_TIME_LOOP_CYCLES }, (_, index) => {
    const cycle = Math.floor(index / values.length);
    const value = values[index % values.length];
    return {
      key: `${cycle}-${value}`,
      value,
      cycle,
      isScrollAnchor: cycle === NOTIFY_TIME_LOOP_MIDDLE_CYCLE,
    };
  });
}

function handleNotifyTimeColumnScroll(event: Event, valueCount: number): void {
  const column = event.currentTarget;
  if (!(column instanceof HTMLElement) || resettingNotifyTimeColumns.has(column) || centeringTimeColumns.has(column)) return;
  const option = column.querySelector<HTMLElement>(".notify-time-option");
  const optionHeight = option?.offsetHeight ?? 0;
  if (optionHeight <= 0) return;
  const cycleHeight = valueCount * optionHeight;
  const scrollWithinCycle = column.scrollTop % cycleHeight;
  const shouldResetToMiddle = column.scrollTop < cycleHeight * 0.5
    || column.scrollTop > cycleHeight * (NOTIFY_TIME_LOOP_CYCLES - 1.5);
  if (!shouldResetToMiddle) return;
  resettingNotifyTimeColumns.add(column);
  column.scrollTop = (NOTIFY_TIME_LOOP_MIDDLE_CYCLE * cycleHeight) + scrollWithinCycle;
  window.requestAnimationFrame(() => resettingNotifyTimeColumns.delete(column));
}

function getNotifyPickerInitialValue(todo?: TodoItem): number {
  if (isValidNotifyAt(todo?.notifyAt)) return todo.notifyAt;
  // New todo: today defaults to the next whole hour, per the date-aware rule.
  return withDefaultNotifyTime(Date.now());
}

function getNotifyPickerValue(): number {
  const picker = notifyPicker.value;
  if (!picker) return getDefaultNotifyDateTimeValue();
  const todo = getTodoById(picker.period, picker.id);
  const key = todoKey(picker.period, picker.id);
  return notifyPickerDrafts.value[key] ?? getNotifyPickerInitialValue(todo);
}

function updateNotifyPickerDate(value: number | null): void {
  const picker = notifyPicker.value;
  if (!picker || value === null) return;
  const key = todoKey(picker.period, picker.id);
  // Only the date changes — keep the selected hour:minute intact.
  const next = preserveNotifyTimeOnDateChange(getNotifyPickerValue(), value);
  notifyPickerDrafts.value = { ...notifyPickerDrafts.value, [key]: next };
}

function preserveNotifyTimeOnDateChange(currentValue: number, nextValue: number): number {
  const current = new Date(currentValue);
  const next = new Date(nextValue);
  next.setHours(current.getHours(), current.getMinutes(), current.getSeconds(), current.getMilliseconds());
  return next.getTime();
}

function applyNotifyPickerToday(): void {
  const picker = notifyPicker.value;
  if (!picker) return;
  const key = todoKey(picker.period, picker.id);
  const next = withDefaultNotifyTime(Date.now());
  notifyPickerDrafts.value = { ...notifyPickerDrafts.value, [key]: next };
  void nextTick(() => {
    window.requestAnimationFrame(() => scrollNotifyTimePickerActiveItems(true));
  });
}

function getNotifyPickerHour(): number {
  return new Date(getNotifyPickerValue()).getHours();
}

function getNotifyPickerMinute(): number {
  return new Date(getNotifyPickerValue()).getMinutes();
}

function formatNotifyTimeUnit(value: number): string {
  return String(value).padStart(2, "0");
}

function updateNotifyPickerTime(unit: "hour" | "minute", value: number): void {
  const picker = notifyPicker.value;
  if (!picker) return;
  const key = todoKey(picker.period, picker.id);
  const current = new Date(getNotifyPickerValue());
  if (unit === "hour") current.setHours(value);
  else current.setMinutes(value);
  current.setSeconds(0, 0);
  const next = current.getTime();
  notifyPickerDrafts.value = { ...notifyPickerDrafts.value, [key]: next };
}

function applyNotifyTimePreset(index: number): void {
  const picker = notifyPicker.value;
  if (!picker) return;
  const parsed = parseNotifyPresetTime(normalizeNotifyPresetTimes(props.notifyPresetTimes)[index]);
  if (!parsed) return;
  const now = new Date();
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + (parsed.day === "tomorrow" ? 1 : 0),
    parsed.hour,
    parsed.minute,
    0,
    0,
  );
  confirmNotifyPicker(target.getTime());
}

function confirmNotifyPicker(value: number | null): void {
  const picker = notifyPicker.value;
  if (!picker || value === null) return;
  const key = todoKey(picker.period, picker.id);
  emit("notify", picker.period, picker.id, value, picker.anchor);
  notifyPicker.value = null;
  removeNotifyPickerDraft(key);
}

function clearNotifyPicker(): void {
  const picker = notifyPicker.value;
  if (!picker) return;
  const key = todoKey(picker.period, picker.id);
  emit("notify", picker.period, picker.id, undefined, picker.anchor.closest<HTMLElement>(".todo-section") ?? picker.anchor);
  notifyPicker.value = null;
  removeNotifyPickerDraft(key);
}

function closeNotifyPicker(): void {
  const picker = notifyPicker.value;
  if (picker) removeNotifyPickerDraft(todoKey(picker.period, picker.id));
  notifyPicker.value = null;
}

/** 把浮层坐标夹取进视口，四周各留 DEADLINE_EDITOR_OFFSET 的边距。 */
function clampToViewport(position: number, viewportSize: number, elementSize: number): number {
  const maxPosition = Math.max(DEADLINE_EDITOR_OFFSET, viewportSize - elementSize - DEADLINE_EDITOR_OFFSET);
  return Math.min(Math.max(DEADLINE_EDITOR_OFFSET, position), maxPosition);
}

function getNotifyPickerPosition(anchor: HTMLElement): { x: number; y: number } {
  const rect = anchor.getBoundingClientRect();
  const view = anchor.ownerDocument.defaultView ?? window;
  const viewportWidth = view.innerWidth || document.documentElement.clientWidth || NOTIFY_PICKER_WIDTH;
  const viewportHeight = view.innerHeight || document.documentElement.clientHeight || NOTIFY_PICKER_HEIGHT;
  const preferredY = rect.bottom + DEADLINE_EDITOR_OFFSET;
  const fallbackY = rect.top - NOTIFY_PICKER_HEIGHT - DEADLINE_EDITOR_OFFSET;
  const maxY = Math.max(DEADLINE_EDITOR_OFFSET, viewportHeight - NOTIFY_PICKER_HEIGHT - DEADLINE_EDITOR_OFFSET);
  return {
    x: clampToViewport(rect.left, viewportWidth, NOTIFY_PICKER_WIDTH),
    y: preferredY <= maxY ? preferredY : clampToViewport(fallbackY, viewportHeight, NOTIFY_PICKER_HEIGHT),
  };
}

function removeNotifyPickerDraft(key: string): void {
  if (!(key in notifyPickerDrafts.value)) return;
  const { [key]: _removed, ...nextDrafts } = notifyPickerDrafts.value;
  notifyPickerDrafts.value = nextDrafts;
}

// PiP has its own event target. Clean up its picker when the window closes.
watch(() => notifyPicker.value?.anchor.ownerDocument, (doc, _, onCleanup) => {
  if (!doc || doc === document) return;
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || presetEditorOpen.value || isImeComposing(event)) return;
    event.preventDefault();
    closeNotifyPicker();
  }
  doc.addEventListener("pointerdown", handleFloatingEditorOutsidePointerDown, true);
  doc.addEventListener("keydown", closeOnEscape);
  doc.defaultView?.addEventListener("pagehide", closeNotifyPicker);
  onCleanup(() => {
    doc.removeEventListener("pointerdown", handleFloatingEditorOutsidePointerDown, true);
    doc.removeEventListener("keydown", closeOnEscape);
    doc.defaultView?.removeEventListener("pagehide", closeNotifyPicker);
  });
});

function handleFloatingEditorOutsidePointerDown(event: PointerEvent): void {
  const target = event.target;
  if (!(target as Element | null)?.closest) return;
  if (notifyPicker.value && !presetEditorOpen.value && !notifyPickerRef.value?.contains(target as Node) && !(target as HTMLElement).closest?.(".todo-notify-button")) {
    closeNotifyPicker();
  }
}

async function handleMenuSelect(key: string): Promise<void> {
  if (!menu.value) return;
  const { period, id, anchor, target, x, y, pasteAtCaret, selection } = menu.value;
  if (key === "clear-all-completed") {
    closeMenu();
    emit("clearAllCompleted", anchor);
    return;
  }
  if (key === "toggle-all-collapsed") {
    closeMenu();
    emit("toggleAllListsCollapsed", !allListsCollapsed.value);
    return;
  }
  if (key.startsWith("max-columns:")) {
    const count = normalizeTodoMaxColumns(Number(key.slice("max-columns:".length)));
    closeMenu();
    if (count !== normalizeTodoMaxColumns(props.maxColumns)) emit("maxColumnsChange", count);
    return;
  }
  const style = POLISH_STYLE_ENTRIES.find((entry) => entry.key === key)?.style;
  if (style && id) {
    const todo = getMenuTodo();
    if (!todo?.text.trim()) return;
    const selection = menu.value.selection?.text.trim()
      ? menu.value.selection
      : { start: 0, end: todo.text.length, text: todo.text, baseline: todo.text };
    const input = target ?? anchor?.querySelector<TodoEditor>(".todo-input, .today-focus-input") ?? undefined;
    closeMenu();
    await polishTodoSelection(period, id, input, selection, style);
    return;
  }
  if (key.startsWith("move-list-ws:")) {
    closeMenu();
    emit("moveListToWorkspace", period, key.slice("move-list-ws:".length));
    return;
  }
  if (key.startsWith("move-todo:")) {
    closeMenu();
    // 不用 split(":") 解析三段 key：导入数据的手改 id 可能含冒号会错位；
    // 按生成侧（buildTodoMoveOptions）全键匹配，天然免疫。
    if (!id) return;
    for (const target of props.moveTargets) {
      for (const list of target.lists) {
        if (key === `move-todo:${target.id}:${list.id}`) {
          emit("moveTodoToWorkspace", period, id, target.id, list.id);
          return;
        }
      }
    }
    return;
  }
  if (key === "color") return;
  const colorChoice = parseCardColorMenuKey(key);
  if (colorChoice !== undefined) {
    closeMenu();
    const list = getListById(period);
    if (list) emit("updateListTitle", list.id, list.title, colorChoice);
    return;
  }
  if (key === "edit-list") {
    closeMenu();
    const list = getListById(period);
    if (list) await listCreateDialogRef.value?.open(anchor, list);
    return;
  }
  if (key === "toggle-pip") {
    closeMenu();
    void togglePip(period);
    return;
  }
  if (key === "focus-list") {
    enterListFocus(period);
    return;
  }
  if (key === "exit-focus-list") {
    exitListFocus();
    return;
  }
  if (key === "create") {
    closeMenu();
    const list = getListById(period);
    if (list) handleHeadingAddClick(list);
    return;
  }
  if (key === "create-list") {
    closeMenu();
    await openCreateListDialog(anchor);
    return;
  }
  if (key === "delete-list") {
    closeMenu();
    emit("deleteList", period, anchor);
    return;
  }
  if (key === "toggle-completed") {
    closeMenu();
    emit("toggleCompletedVisibility", period, !isCompletedVisible(period));
    return;
  }
  if (key === "clear-completed") {
    closeMenu();
    emit("clearCompleted", period, getTodoSectionAnchor(period));
    return;
  }
  if (key === "paste" && !id) {
    await pasteTodosFromClipboard(period);
    closeMenu();
    return;
  }
  if (key === "smart-paste" && !id) {
    closeMenu();
    if (!props.polish) return;
    // 中途切换工作区（或列表数组被结构性替换）：丢弃迟到结果，避免写入其他空间的同名默认列表。
    // 捕获 props.todoLists（即 App 的 displayTodoLists）：todo 编辑只动 todos 子树，引用不变；
    // 切换空间/增删列表会换新数组。同空间并发 todo 追加是次序无关的，刻意不做文本基线校验。
    // 卸载守卫：清空数据 bump boardEpoch 整树 remount，旧实例 props 已冻结、引用比较不再变化，
    // 必须单独拦截（当前 Vue 对已卸载实例的 emit 也是 no-op，此处让组件不依赖该运行时内部行为）。
    const landingLists = props.todoLists;
    await runSmartPaste({
      kind: "todo",
      polish: props.polish,
      messages: smartPasteMessages(uiText.value, "todo"),
      anchor: getTodoSectionAnchor(period),
      insert: (items) => {
        if (isUnmounted || props.todoLists !== landingLists) return;
        emit("createFromText", period, items);
      },
      fallbackTexts: splitDroppedTodoText,
      notify: (phase, message, anchor) => emit("polishMessage", phase, message, anchor),
    });
    return;
  }
  if (key === "cut" && id && target && selection) {
    const landingLists = props.todoLists;
    const todo = getTodoById(period, id);
    closeMenu();
    if (!todo || todo.done || !selection.text) return;
    const stale = () => isUnmounted || props.todoLists !== landingLists || getTodoById(period, id) !== todo || todo.done || todo.text !== selection.baseline;
    if (!await copyTextToClipboard(selection.text, stale, anchor?.ownerDocument.defaultView ?? undefined) || stale()) return;
    const nextText = selection.baseline.slice(0, selection.start) + selection.baseline.slice(selection.end);
    lastTodoSelections.delete(todoKey(period, id));
    editingTodoKey.value = todoKey(period, id);
    emit("update", period, id, nextText);
    await nextTick();
    if (target.isConnected) {
      target.focus({ preventScroll: true });
      restoreTodoCaret(target, selection.start);
    }
    return;
  }
  if (key === "copy" && id) {
    if (target && canCopyTextSelection(period, id, target)) {
      await copyTextSelection(target);
    } else {
      await copyTodoText(period, id);
    }
    closeMenu();
    return;
  }
  if (key === "paste" && id) {
    if (pasteAtCaret && target && selection) {
      closeMenu();
      await pasteTodoAtCaret(period, id, target, selection);
      return;
    }
    await pasteTodosAfter(period, id);
    closeMenu();
    return;
  }
  if (key === "smart-paste" && id) {
    closeMenu();
    if (!props.polish) return;
    // 中途切换工作区（或列表数组被结构性替换）会换新数组：丢弃迟到结果，避免写入其他空间。
    const landingLists = props.todoLists;
    await runSmartPaste({
      kind: "todo",
      polish: props.polish,
      messages: smartPasteMessages(uiText.value, "todo"),
      anchor,
      insert: (items) => {
        if (isUnmounted || props.todoLists !== landingLists) return;
        emit("createFromText", period, items, id);
      },
      fallbackTexts: splitDroppedTodoText,
      notify: (phase, message, anchor) => emit("polishMessage", phase, message, anchor),
    });
    return;
  }
  if (key === "notify" && id && anchor) {
    closeMenu();
    openNotifyPicker(period, id, anchor);
    return;
  }
  closeMenu();
  if (key === "guide" && anchor) emit("guide", "todos", anchor, true);
  if (!id) return;
  if (key === "star") {
    const todo = getTodoById(period, id);
    emit("star", { period, id, starred: !todo?.starred, anchor });
  }
  const task = getTodoById(period, id);
  if (!task) return;
  if (key === "delete") removeTask(period, task, anchor ?? getTodoSectionAnchor(period));
  if (key === "current" && !task.parentId) {
    if (task.current) emit("current", period, undefined);
    else startTodo(period, task);
  }
  if (key === "lift") emit("nest", period, id);
  if (key === "add-child") {
    if (anchor?.closest(".current-task")) currentCard.value?.add();
    else emit("create", period, undefined, id);
  }
}


function isTodoEditable(period: TodoPeriod, todo: TodoItem): boolean {
  return editingTodoKey.value === todoKey(period, todo.id) || (!todo.done && todo.text.trim().length === 0);
}

function isMenuTodoEditable(): boolean {
  if (!menu.value) return false;
  const todo = getMenuTodo();
  return Boolean(todo && isTodoEditable(menu.value.period, todo));
}

function getMenuTodo(): TodoItem | undefined {
  if (!menu.value?.id) return undefined;
  return getTodoById(menu.value.period, menu.value.id);
}

function getTodoById(period: TodoPeriod, id: string): TodoItem | undefined {
  return getTodos(period).find((item) => item.id === id);
}

function getListById(listId: TodoListId): TodoListConfig | undefined {
  return effectiveTodoLists.value.find((list) => list.id === listId);
}

function getTodoSectionAnchor(period: TodoListId): HTMLElement | undefined {
  return todoSectionRefs.get(period);
}

function getFallbackListTitle(list: TodoListConfig): string {
  const legacyTitleId = LEGACY_TODO_TITLE_IDS[list.id];
  return legacyTitleId ? props.titles[legacyTitleId] ?? list.title : list.title;
}

function isTodoHighlighted(period: TodoPeriod, id: string): boolean {
  const key = todoKey(period, id);
  return (
    selectedMenuTodoKey.value === key ||
    (dragged.value?.period === period && dragged.value.id === id)
  );
}

function isTodoNotificationFlashing(period: TodoPeriod, id: string): boolean {
  if (!props.notificationFlashKeys.length) return false;
  if (props.notificationFlashKeys.includes(todoKey(period, id))) return true;
  const steps = children.value[period]?.get(id);
  return Boolean(steps && getTodoById(period, id)?.folded &&
    steps.some(step => props.notificationFlashKeys.includes(todoKey(period, step.id))));
}

function listHasNotificationFlash(listId: TodoListId): boolean {
  const prefix = `${listId}:`;
  return props.notificationFlashKeys.some((key) => key.startsWith(prefix));
}

function isListTitleNotificationFlashing(list: TodoListConfig): boolean {
  return list.collapsed && listHasNotificationFlash(list.id);
}

// Count of non-done, expired (overdue) reminders per list. Drives the corner
// notification badge on each group card so overdue items stay visible even when
// the list is collapsed. Depends on deadlineNow so it re-evaluates every minute.
const overdueCounts = computed<Record<TodoListId, number>>(() => {
  const now = deadlineNow.value;
  return Object.fromEntries(
    contentTodoLists.value.map(({ id }) => [id, countOverdueTodos(getTodos(id), now)]),
  ) as Record<TodoListId, number>;
});

function getListOverdueCount(listId: TodoListId): number {
  return overdueCounts.value[listId] ?? 0;
}

function getOverdueBadgeLabel(count: number): string {
  return uiText.value.todo.overdueCount.replace("{count}", String(count));
}

function isTodoEditing(period: TodoPeriod, id: string): boolean {
  return editingTodoKey.value === todoKey(period, id);
}

function getTodoNotify(todo: TodoItem): NotifyDisplay | null {
  return notifyDisplays.value.get(todo) ?? null;
}

function getTodoDeadlineClass(todo: TodoItem): string | null {
  if (todo.done) return null;
  const display = getTodoNotify(todo);
  return display ? `deadline-${display.urgency}` : null;
}

function getTodoCompactNotifyLabel(todo: TodoItem): string | null {
  return getTodoNotify(todo)?.compactLabel ?? null;
}

function compareTodayFocusEntries(left: TodayFocusEntry, right: TodayFocusEntry): number {
  const doneDiff = Number(left.todo.done && !left.deferredDone) - Number(right.todo.done && !right.deferredDone);
  if (doneDiff !== 0) return doneDiff;

  const leftDeadline = left.todo.notifyAt;
  const rightDeadline = right.todo.notifyAt;
  const leftHasDeadline = isValidNotifyAt(leftDeadline);
  const rightHasDeadline = isValidNotifyAt(rightDeadline);
  if (leftHasDeadline && rightHasDeadline) {
    const deadlineDiff = leftDeadline - rightDeadline;
    if (deadlineDiff !== 0) return deadlineDiff;
  }
  if (leftHasDeadline !== rightHasDeadline) return leftHasDeadline ? -1 : 1;
  return left.index - right.index;
}

/** Replace only the captured selection; discard results after edits, completion or workspace changes. */
async function polishTodoSelection(
  period: TodoPeriod,
  id: string,
  target: TodoEditor | undefined,
  selection: { start: number; end: number; text: string; baseline: string },
  style: PolishStyle,
): Promise<void> {
  if (!props.polish) return;
  const landingLists = props.todoLists;
  const todo = getTodoById(period, id);
  if (!todo) return;
  const baselineDone = todo.done;
  await runSelectionPolish({
    kind: "note",
    text: selection.text,
    style,
    polish: props.polish,
    messages: selectionPolishMessages(uiText.value),
    anchor: getTodoSectionAnchor(period),
    apply: (texts) => {
      const current = getTodoById(period, id);
      if (isUnmounted || props.todoLists !== landingLists || current !== todo || current.done !== baselineDone || current.text !== selection.baseline) return;
      const replacement = texts.join(" ").replace(/\s*\n\s*/g, " ");
      const nextText = selection.baseline.slice(0, selection.start) + replacement + selection.baseline.slice(selection.end);
      lastTodoSelections.delete(todoKey(period, id));
      if (!current.done) editingTodoKey.value = todoKey(period, id);
      emit("update", period, id, nextText);
      void nextTick(() => {
        if (!target?.isConnected) return;
        target.focus({ preventScroll: true });
        restoreTodoCaret(target, selection.start + replacement.length);
      });
    },
    notify: (phase, message, anchor) => emit("polishMessage", phase, message, anchor),
  });
}

function hasSelection(target: TodoEditor): boolean {
  return (target.selectionStart ?? 0) !== (target.selectionEnd ?? 0);
}

function rememberTodoSelection(period: TodoPeriod, id: string, target: TodoEditor): void {
  if (!hasSelection(target)) return;
  lastTodoSelections.set(todoKey(period, id), {
    start: target.selectionStart ?? 0,
    end: target.selectionEnd ?? 0,
  });
}

function getTodoSelectionRange(period: TodoPeriod, id: string, target: TodoEditor): { start: number; end: number } {
  return getSelectionRange(target, lastTodoSelections.get(todoKey(period, id)));
}

function canCopyTextSelection(period: TodoPeriod, id: string, target: TodoEditor): boolean {
  const range = getTodoSelectionRange(period, id, target);
  return range.start !== range.end;
}

function canPasteTodoText(period: TodoPeriod): boolean {
  const todo = menu.value?.id ? getTodoById(period, menu.value.id) : undefined;
  return todo?.done !== true && typeof navigator.clipboard?.readText === "function";
}

async function copyTextSelection(target: TodoEditor): Promise<void> {
  const current = menu.value;
  const range = current?.id
    ? getTodoSelectionRange(current.period, current.id, target)
    : { start: target.selectionStart ?? 0, end: target.selectionEnd ?? target.selectionStart ?? 0 };
  await copySelection(target, range);
}

function todoClipboardWindow(period: TodoPeriod): Window | undefined {
  return pipId.value === period ? pipTarget.value?.ownerDocument.defaultView ?? undefined : undefined;
}

async function copyTodoText(period: TodoPeriod, id: string): Promise<void> {
  const text = getTodoById(period, id)?.text ?? "";
  if (!text) return;
  await copyTextToClipboard(text, undefined, todoClipboardWindow(period));
}

async function pasteTodosFromClipboard(period: TodoPeriod): Promise<void> {
  const probe = await probeClipboardForTextPaste(todoClipboardWindow(period));
  if (probe.kind !== "text") {
    notifyClipboardPasteProbe(probe.kind, period);
    return;
  }
  const texts = splitDroppedTodoText(probe.text);
  if (texts.length === 0) return;
  if (getListById(period)?.collapsed) emit("toggleListCollapsed", period, false);
  emit("createFromText", period, texts);
}

async function pasteTodoAtCaret(
  period: TodoPeriod,
  id: string,
  target: TodoEditor,
  selection: { start: number; end: number; baseline: string },
): Promise<void> {
  const landingLists = props.todoLists;
  const probe = await probeClipboardForTextPaste(todoClipboardWindow(period));
  if (isUnmounted || props.todoLists !== landingLists) return;
  if (probe.kind !== "text") {
    notifyClipboardPasteProbe(probe.kind, period);
    return;
  }
  const todo = getTodoById(period, id);
  if (!todo || todo.done || todo.text !== selection.baseline) return;
  const replacement = probe.text.replace(/\r?\n/g, " ");
  const nextText = selection.baseline.slice(0, selection.start) + replacement + selection.baseline.slice(selection.end);
  lastTodoSelections.delete(todoKey(period, id));
  editingTodoKey.value = todoKey(period, id);
  emit("update", period, id, nextText);
  await nextTick();
  if (!target.isConnected) return;
  target.focus({ preventScroll: true });
  restoreTodoCaret(target, selection.start + replacement.length);
}

/** 右键某条提醒时的「粘贴」：把剪贴板全文拆成多条新提醒，插到该条（afterId）下方。 */
async function pasteTodosAfter(period: TodoPeriod, afterId: string): Promise<void> {
  const probe = await probeClipboardForTextPaste(todoClipboardWindow(period));
  if (probe.kind !== "text") {
    notifyClipboardPasteProbe(probe.kind, period);
    return;
  }
  const texts = splitDroppedTodoText(probe.text);
  if (texts.length === 0) return;
  emit("createFromText", period, texts, afterId);
}

/** 剪贴板没有文字（或是图片）时右键「粘贴」不再静默：出对应气泡，图片还给出去向
 * （Ctrl+V 会贴到贴图区）。 */
function notifyClipboardPasteProbe(kind: "image" | "empty", period: TodoPeriod): void {
  const message = kind === "image" ? uiText.value.app.pasteImageClipboard : uiText.value.app.pasteEmptyClipboard;
  emit("polishMessage", "fallback", message, getTodoSectionAnchor(period));
}

async function startTodoEdit(event: MouseEvent, period: TodoPeriod, id: string): Promise<void> {
  const input = event.currentTarget as TodoEditor;
  const key = todoKey(period, id);
  if (editingTodoKey.value === key) return;
  if (hasSelection(input)) {
    rememberTodoSelection(period, id, input);
    editingTodoKey.value = key;
    await nextTick();
    input.focus({ preventScroll: true });
    const selection = lastTodoSelections.get(key);
    if (selection) input.setSelectionRange(selection.start, selection.end);
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const caret = lastTodoCarets.get(key) ?? input.selectionStart ?? input.value.length;
  editingTodoKey.value = key;
  await nextTick();
  input.focus({ preventScroll: true });
  lastTodoSelections.delete(key);
  collapseSelection(input, caret);
}

function rememberTodoCaret(period: TodoPeriod, id: string, event: MouseEvent): void {
  const input = event.currentTarget as TodoEditor;
  if (hasSelection(input)) {
    rememberTodoSelection(period, id, input);
    return;
  }
  lastTodoCarets.set(todoKey(period, id), input.selectionStart ?? input.value.length);
}

function handleTodoSelection(period: TodoPeriod, id: string, event: Event): void {
  const input = event.currentTarget as TodoEditor;
  const key = todoKey(period, id);
  if (!hasSelection(input)) {
    lastTodoSelections.delete(key);
    return;
  }
  rememberTodoSelection(period, id, input);
  // 仅当输入框仍持焦点（用户正在拖选）才进入编辑态并重申焦点：浏览器在失焦后
  // 还会补发迟到的 select 事件（如点击图片打开预览之后），此时重夺焦点会让
  // 预览的空格/快捷键打在复活的选区上——选中文字被一个空格替换。
  if (editingTodoKey.value === key || input.ownerDocument.activeElement !== input) return;
  editingTodoKey.value = key;
  void nextTick(() => {
    input.focus({ preventScroll: true });
    const selection = lastTodoSelections.get(key);
    if (selection) input.setSelectionRange(selection.start, selection.end);
  });
}

function setTodoSectionRef(period: TodoListId, element: Element | null): void {
  if (element instanceof HTMLElement) {
    todoSectionRefs.set(period, element);
    return;
  }
  todoSectionRefs.delete(period);
}

function collapseSelection(input: TodoEditor, caret: number): void {
  const position = clampCaret(caret, input.value.length);
  input.setSelectionRange(position, position);
  window.setTimeout(() => {
    if (input.ownerDocument.activeElement === input) input.setSelectionRange(position, position);
  });
}

function isCompletedVisible(period: TodoListId): boolean {
  return props.showCompleted?.[period] ?? true;
}

function getListIdFromDragEvent(event: DragEvent): TodoListId | null {
  const el = (event.target as HTMLElement)?.closest<HTMLElement>("[data-list-id]");
  return (el?.dataset.listId as TodoListId) ?? null;
}

// The middle of a root row accepts children. Its edges still sort roots,
// and either half of an existing child sorts within that child's family.
function dropParent(period: string, row: HTMLElement | null, y: number): string | undefined {
  const source = dragged.value;
  const targetId = row?.dataset.todoId;
  if (!source || !row || !targetId || children.value[source.period]?.has(source.id)) return;
  const target = getTodoById(period, targetId);
  if (!target || (source.period === period && source.id === targetId)) return;
  const parentId = target.parentId;
  if (!parentId) {
    const { top, height } = row.getBoundingClientRect();
    if (!target.done && target.text.trim() && y > top + height / 4 && y < top + 3 * height / 4) return targetId;
    return;
  }
  if (source.period === period && getTodoById(period, source.id)?.parentId === parentId) return parentId;
  const parent = getTodoById(period, parentId);
  if (parent && !parent.done && parent.text.trim()) return parent.id;
}

let dropHint: HTMLElement | undefined;
function clearDropHint() {
  dropHint?.removeAttribute("data-drop-parent");
  dropHint = undefined;
}

function handleTodoDragOver(event: DragEvent): void {
  const types = Array.from(event.dataTransfer?.types ?? []);
  if ((types.includes("text/plain") || types.includes("application/x-quick-text")) && !types.includes("Files")) {
    dragHoverListId.value = getListIdFromDragEvent(event);
  }
  if (dragged.value) {
    clearDropHint();
    const period = getListIdFromDragEvent(event);
    if (period) {
      const target = (event.target as Element).closest<HTMLElement>(".todo-item");
      const parentId = dropParent(period, target, event.clientY);
      const source = dragged.value;
      if (parentId && target?.dataset.todoId === parentId) {
        dropHint = target;
      } else if (parentId && (source.period !== period || getTodoById(period, source.id)?.parentId !== parentId)) {
        dropHint = getVisibleTodoItemElements(period).find(el => el.dataset.todoId === parentId);
      }
      // Vue can refresh the row classes mid-drag when a notification expires.
      dropHint?.setAttribute("data-drop-parent", "");
    }
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    todoDragScroll.update(findDragScrollContainer(event.target, "todo-list-scrollbar"), event.clientY);
  }
}

function handleTodoDragLeave(): void {
  clearDropHint();
  dragHoverListId.value = null;
}

function handleTodoDragEnd(): void {
  dragged.value = null;
  handleTodoDragLeave();
  todoDragScroll.stop();
}

function getTodos(period: TodoListId): TodoItem[] {
  return props.todos[period] ?? [];
}

function getDeferredTodoIds(period: TodoListId): Set<string> {
  return new Set(
    pendingDoneReorderIds.value
      .filter((key) => key.startsWith(`${period}:`))
      .map((key) => key.slice(period.length + 1)),
  );
}

function getTodoDropTargetId(event: DragEvent, period: TodoPeriod): string | undefined {
  const y = event.clientY;
  const items = getVisibleTodoItemElements(period);
  return items.find((item) => {
    const rect = item.getBoundingClientRect();
    return y < rect.top + rect.height / 2;
  })?.dataset.todoId;
}

function emitTodoDropMove(draggedTodo: DraggedTodo, destinationPeriod: TodoPeriod, beforeId?: string): void {
  if (children.value[destinationPeriod]?.size || children.value[draggedTodo.period]?.size) {
    emit("treeDrop", draggedTodo, destinationPeriod, beforeId);
    return;
  }
  emitTodoMove(draggedTodo, destinationPeriod, getTodoDropMoveTarget(
    props.todos, draggedTodo.period, draggedTodo.id, destinationPeriod, beforeId,
  ));
}

function emitTodoMove(draggedTodo: DraggedTodo, destinationPeriod: TodoPeriod, targetId?: string): void {
  if (targetId) emit("move", draggedTodo, destinationPeriod, targetId);
  else emit("move", draggedTodo, destinationPeriod);
}

function getTodoItemDropTargetId(event: DragEvent, period: TodoPeriod, targetId: string): string | undefined {
  const target = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>(".todo-item[data-todo-id]");
  if (!target) return targetId;
  const rect = target.getBoundingClientRect();
  if (event.clientY <= rect.top + rect.height / 2) return targetId;
  return getNextVisibleTodoId(period, targetId);
}

function getNextVisibleTodoId(period: TodoPeriod, currentId: string): string | undefined {
  const ids = getVisibleTodoItemElements(period).map((item) => item.dataset.todoId).filter(Boolean) as string[];
  const index = ids.indexOf(currentId);
  return index >= 0 ? ids[index + 1] : undefined;
}

function getVisibleTodoItemElements(period: TodoPeriod): HTMLElement[] {
  return Array.from(todoSectionRefs.get(period)?.querySelectorAll<HTMLElement>(".todo-item[data-todo-id]") ?? []);
}

function buildTodoListEntries(period: TodoListId, todos: TodoItem[], deferredDoneIds: ReadonlySet<string>): TodoListEntry[] {
  const entries: TodoListEntry[] = [];
  let completedDividerAdded = false;
  todos.forEach((todo) => {
    if (!todo.parentId && todo.done && !deferredDoneIds.has(todo.id) && !completedDividerAdded) {
      entries.push({ type: "divider", id: `completed-${todo.id}`, period });
      completedDividerAdded = true;
    }
    entries.push({ type: "todo", todo });
  });
  return entries;
}
// Animate the region height so starred rows also move the lists below them.
const focusRegionRef = ref<HTMLElement | null>(null);
let focusRegionAnimation: Animation | undefined;
function positionLeavingFocusElement(element: Element): void {
  const row = element as HTMLElement;
  // Freeze the leaving element before removing its space from layout.
  row.style.top = `${row.offsetTop}px`;
  row.style.left = `${row.offsetLeft}px`;
  row.style.width = `${row.getBoundingClientRect().width}px`;
}

function clearLeavingFocusPosition(element: Element): void {
  const row = element as HTMLElement;
  row.style.removeProperty("top");
  row.style.removeProperty("left");
  row.style.removeProperty("width");
}

function animateFocusRegionHeight(fromHeight: number): void {
  const region = focusRegionRef.value;
  if (!region?.isConnected || !region.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const toHeight = region.getBoundingClientRect().height;
  if (Math.abs(fromHeight - toHeight) < 0.5) return;
  focusRegionAnimation?.cancel();
  focusRegionAnimation = region.animate(
    [{ height: `${fromHeight}px` }, { height: `${toHeight}px` }],
    { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE },
  );
}

watch(() => todayFocus.value.map(item => `${item.period}:${item.todo.id}`).join("|"), async () => {
  const region = focusRegionRef.value;
  if (!region) return;
  const fromHeight = region.getBoundingClientRect().height;
  focusRegionAnimation?.cancel();
  await nextTick();
  animateFocusRegionHeight(fromHeight);
});
onUnmounted(() => focusRegionAnimation?.cancel());

// Both views use the same row and handlers. Only insertion and drop targets
// depend on whether the row is shown in the focused card or the source list.
function addCurrentStep() {
  const current = currentTask.value;
  if (current && !current.parent) emit("create", current.period, undefined, current.task.id, "current");
}

function cardEnter(event: KeyboardEvent, period: string, todo: TodoItem) {
  if (!isTodoEditable(period, todo) || isImeComposing(event)) return;
  event.preventDefault();
  if (!todo.text.trim()) {
    (event.currentTarget as TodoEditor).blur();
    return;
  }
  currentCard.value?.add();
}

function cardDrop(event: DragEvent, target?: TodoItem) {
  const current = currentTask.value;
  const source = dragged.value;
  if (!current || !source || current.parent || (source.period === current.period && source.id === current.task.id)) return;
  event.preventDefault();
  event.stopPropagation();
  if (children.value[source.period]?.has(source.id)) return;
  // Dropping on the title means first, and the blank area below means last.
  // Both keep the task as parent, including native drops in the pop-out window.
  let beforeId: string | undefined;
  if (target === current.task || (event.target as Element).closest(".current-root, header, progress")) {
    beforeId = current.steps[0]?.id;
  } else if (target) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    const index = current.steps.findIndex(step => step.id === target.id);
    beforeId = current.steps[index < 0 ? 0 : index + Number(after)]?.id;
  }
  emit("treeDrop", source, current.period, beforeId, current.task.id);
}

const rowActions = {
  isTodoEditing, isTodoHighlighted, isTodoNotificationFlashing, getTodoCompactNotifyLabel,
  getTodoLink, getTodoDeadlineClass, openMenu, handleTodoHover,
  handleTodoDragStart, handleChecked, toggleSteps,
  isTodoEditable, handleInputComposition, handleTodoArrowKey, handleTodoHorizontalArrow,
  rememberTodoCaret, handleTodoSelection, openTodoTextMenu, startTodoEdit,
  handleInputFocus, handleInputBlur, startTodo, handleNotifyClick, handleStarClick,
  handleTodoItemDrop, handleEnter, handleTodoTab, cardEnter, cardDrop,
  endDrag(event: DragEvent) {
    // The main window's dragend listener does not see drags ending in PiP.
    if ((event.currentTarget as HTMLElement).ownerDocument !== document) cancelDragDelete();
    handleTodoDragEnd();
  },
  update(period: string, id: string, event: Event) {
    if (todoComposing.value) return;
    const input = event.target as TodoEditor;
    // The focused editor wraps visually, but reminders still store a single line.
    if (input.value.includes("\n")) {
      const caret = input.selectionStart;
      input.value = input.value.replace(/\n/g, " ");
      input.setSelectionRange(caret, caret);
    }
    emit("update", period, id, input.value);
  },
};
export type TodoRowActions = typeof rowActions;
</script>

<template>
  <section
    ref="panelRef"
    class="panel todo-panel"
    :class="{
      'is-group-fullscreen': Boolean(fullscreenListId),
      'is-focus-morphing': listFocusMorph.isMorphing.value,
    }"
    aria-labelledby="todo-title"
    @pointerdown.capture="handlePanelPointerDown"
    @contextmenu="openPanelMenu"
    @dragleave="handleTodoDragLeave"
    @drop="handleTodoDragLeave"
    @dragend="handleTodoDragEnd"
  >
    <div class="panel-header desk-zone-heading">
      <h2 id="todo-title"><NIcon :component="CheckboxOutline" /><span>{{ uiText.desk.reminders }}</span></h2>
      <div class="header-actions">
        <button type="button" class="icon-button" data-testid="todo-area-menu"
          aria-haspopup="menu" :aria-expanded="Boolean(menu && !menu.id && !menu.sectionActions)"
          :aria-label="uiText.todo.menu" :title="uiText.todo.menu"
          @click.stop="openPanelMenu($event, true)"><NIcon :component="Ellipsis" /></button>
      </div>
    </div>
    <TodoTaskDialog ref="taskDialog" :key="workspaceId" :language="language" />
    <CurrentTask v-if="currentTask" ref="currentCard" :task="currentTask.task" :parent="currentTask.parent"
      :steps="currentTask.steps" :workspace-id="workspaceId" :language="language"
      :focused="taskFocused" @focus="setTaskFocus" @stop="emit('current', currentTask.period)"
      :period="currentTask.period" :actions="rowActions"
      @parent="emit('current', currentTask.period, currentTask.parent?.id)"
      @add="addCurrentStep" />
    <div v-show="showLists" class="todo-content-scroll" :class="{ 'is-multi-column': columnCount > 1 }">
    <div ref="focusRegionRef" class="todo-focus-region">
      <Transition name="todo-focus-reveal" :duration="MOTION_DURATION_MEDIUM"
        @before-leave="positionLeavingFocusElement" @leave-cancelled="clearLeavingFocusPosition">
      <section v-if="todayFocus.length" class="today-focus-section" :aria-label="uiText.todo.todayFocus">
        <div class="today-focus-heading" @contextmenu.stop.prevent>
          <NIcon class="today-focus-title-icon" :component="AlertCircleOutline" />
          <span class="today-focus-title">{{ getIconHeadingText(titles[todayFocusTitleId], 'focus') }}</span>
        </div>
        <div class="today-focus-scrollbar">
        <TransitionGroup
          name="today-focus-move"
          tag="ul"
          class="today-focus-list"
          :class="{ 'today-focus-move': true }"
          @before-leave="positionLeavingFocusElement"
          @leave-cancelled="clearLeavingFocusPosition"
        >
          <li
            v-for="item in todayFocus"
            :key="`${item.period}-${item.todo.id}`"
            class="today-focus-item"
            :data-parent="item.todo.parentId ? getTodoById(item.period, item.todo.parentId)?.text : undefined"
            :class="[
              { 'has-subtasks': children[item.period].has(item.todo.id) },
              { 'is-done': item.todo.done, 'is-completing': pendingDoneReorderIds.includes(`${item.period}:${item.todo.id}`), 'is-editing': isTodoEditing(item.period, item.todo.id), 'is-menu-selected': isTodoHighlighted(item.period, item.todo.id), 'is-notify-flashing': isTodoNotificationFlashing(item.period, item.todo.id), 'has-notify': Boolean(getTodoCompactNotifyLabel(item.todo)), 'has-link': Boolean(getTodoLink(item.todo)) },
              getTodoDeadlineClass(item.todo),
            ]"
            @contextmenu.stop="openMenu($event, item.period, item.todo.id)"
            @mouseenter="handleTodoHover($event, true)"
            @mouseleave="handleTodoHover($event, false)"
          >
            <input
              type="checkbox"
              class="todo-checkbox"
              tabindex="-1"
              :checked="item.todo.done"
              :aria-label="uiText.todo.done"
              @change="handleChecked(item.period, item.todo.id, ($event.target as HTMLInputElement).checked, $event.currentTarget as HTMLElement)"
            />
            <small v-if="item.todo.parentId" class="step-parent">{{ getTodoById(item.period, item.todo.parentId)?.text }}</small>
            <input
              class="today-focus-input"
              tabindex="-1"
              :data-todo-id="item.todo.id"
              :data-period="item.period"
              :value="item.todo.text"
              :readonly="!isTodoEditable(item.period, item.todo)"
              draggable="false"
              @input="!todoComposing && emit('update', item.period, item.todo.id, ($event.target as HTMLInputElement).value)"
              @compositionstart="handleInputComposition"
              @compositionend="handleInputComposition"
              @keydown.enter="handleEnter($event, item.period, item.todo)"
              @keydown.up="handleTodoArrowKey($event, item.period, item.todo)"
              @keydown.down="handleTodoArrowKey($event, item.period, item.todo)"
              @keydown.left="handleTodoHorizontalArrow"
              @keydown.right="handleTodoHorizontalArrow"
              @keydown.tab="handleTodoTab($event, item.period, item.todo)"
              @mouseup="rememberTodoCaret(item.period, item.todo.id, $event)"
              @select="handleTodoSelection(item.period, item.todo.id, $event)"
              @contextmenu.stop="openTodoTextMenu($event, item.period, item.todo)"
              @click="startTodoEdit($event, item.period, item.todo.id)"
              @focus="handleInputFocus(item.period, item.todo, $event)"
              @blur="handleInputBlur(item.period, item.todo.id)"
            />
            <a
              v-if="getTodoLink(item.todo)"
              class="todo-link-button"
              :href="getTodoLink(item.todo)"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="uiText.todo.openLink"
              @click.stop
            >
              <NIcon :component="LinkOutline" />
            </a>
            <button v-if="canStartTodo(item.todo)" type="button" class="todo-start-button"
              :aria-label="uiText.todo.start" :title="uiText.todo.start"
              @click.stop="startTodo(item.period, item.todo)">
              <NIcon :component="Play" />
            </button>
            <button
              class="todo-notify-button"
              :class="{ 'todo-deadline-slot': Boolean(getTodoCompactNotifyLabel(item.todo)), 'has-time': Boolean(getTodoCompactNotifyLabel(item.todo)) }"
              type="button"
              :aria-label="getTodoCompactNotifyLabel(item.todo) ? uiText.todo.editNotify : uiText.todo.setNotify"
              :title="getTodoCompactNotifyLabel(item.todo) || undefined"
              @click="handleNotifyClick($event, item.period, item.todo)"
            >
              <span v-if="getTodoCompactNotifyLabel(item.todo)" class="todo-deadline-label">
                {{ getTodoCompactNotifyLabel(item.todo) }}
              </span>
              <NIcon v-else class="todo-notify-icon" :component="AlarmOutline" />
            </button>
            <button
              class="todo-star-button is-starred"
              type="button"
              :aria-label="uiText.todo.unpin"
              @click="handleStarClick($event, item.period, item.todo)"
            >
              <NIcon :component="Star" />
            </button>
          </li>
        </TransitionGroup>
        </div>
      </section>
      </Transition>
    </div>
    <div
      class="todo-sections"
      :class="{ 'is-multi-column': columnCount > 1 && !fullscreenListId }"
      :style="columnCount > 1 && !fullscreenListId ? { gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` } : undefined"
    >
      <div
        v-for="columnIndex in allocatedColumnCount"
        :key="columnIndex - 1"
        :ref="(element) => setColumnElement(columnIndex - 1, element as Element | null)"
        class="todo-column"
        @scroll.passive="updateColumnMask"
        @click.self="handleColumnBlankClick($event, columnIndex - 1)"
        v-show="fullscreenListId ? columnIndex - 1 === fullscreenColumnIndex : columnIndex <= columnCount"
        :class="{ 'is-inactive': fullscreenListId ? columnIndex - 1 !== fullscreenColumnIndex : columnIndex > columnCount }"
        @dragover.prevent
        @drop="handleColumnDrop($event, columnIndex - 1)"
      />
      <Teleport
        v-for="list in effectiveTodoLists"
        :key="list.id"
        :to="columnElements[clampColumn(list.column ?? 0)] ?? panelRef ?? 'body'"
        :disabled="!columnElements[clampColumn(list.column ?? 0)]"
      >
      <section
        :ref="(element) => setTodoSectionRef(list.id, element as Element | null)"
        class="todo-section"
        :class="{
          'is-initial-layout': initialLayoutPending,
          'is-focused': focusedListId === list.id,
          'is-collapsed': list.collapsed && !isListFullscreen(list.id),
          'is-compact': true,
          'is-list-dragging': draggedListId === list.id,
          'drag-hover': dragHoverListId === list.id,
          'is-group-focused': isListFullscreen(list.id),
          'is-pip-popped': pipId === list.id,
        }"
        :style="list.backgroundColor ? { '--todo-list-color': list.backgroundColor } : undefined"
        :data-list-id="list.id"
        :data-period="list.id"
        @click="handleSectionGuideClick"
        @contextmenu="openSectionMenu($event, list.id)"
        @dragover.prevent="handleTodoDragOver"
        @drop="handleListSectionDrop($event, list)"
      >
        <div class="todo-heading-sticky">
        <div
          class="todo-heading"
          :class="{ 'is-sort-drop-target': list.collapsed && !isListFullscreen(list.id) && dragHoverListId === list.id, 'is-notify-flashing': isListTitleNotificationFlashing(list) }"
          :draggable="effectiveTodoLists.length > 1 && !isListTitleEditing(list.id) && !isListFullscreen(list.id)"
          @contextmenu="openHeadingActions($event, list.id)"
          @dragstart="!isListFullscreen(list.id) && handleListDragStart($event, list.id)"
          @dragend="draggedListId = null"
          @dragover.prevent
          @drop="handleListSectionDrop($event, list)"
        >
          <span
            class="todo-list-drag-handle"
            :aria-label="uiText.todo.dragList"
          />
          <button
            v-if="!isListFullscreen(list.id)"
            type="button"
            class="todo-collapse-button icon-button"
            :class="{ 'is-collapsed': list.collapsed }"
            :aria-label="list.collapsed ? uiText.todo.expand : uiText.todo.collapse"
            :aria-expanded="!list.collapsed"
            @mousedown.prevent
            @click.stop="handleToggleListCollapsed(list)"
          >
            <NIcon :component="ChevronDownOutline" />
          </button>
          <span v-if="list.backgroundColor" class="group-color-dot todo-color-dot" aria-hidden="true" />
          <h3 :title="list.title">
            <EditableTitle
              :id="list.id"
              :max-length="TITLE_MAX_LENGTH"
              :value="list.title"
              :auto-edit="Boolean(props.todoLists && props.editListId === list.id)"
              :menu-enabled="false"
              :dblclick-edit="false"
              @update="(_id, value) => handleListTitleUpdate(list.id, value)"
              @edit-state="(_id, editing) => setListTitleEditing(list.id, editing)"
            />
            <Smartphone v-if="list.id === inboxTodoListId" class="inbox-target-icon" :aria-label="uiText.app.inboxPair" :title="uiText.app.inboxPair" data-testid="inbox-todo-indicator" />
          </h3>

          <div class="todo-heading-actions">
            <span class="todo-count">{{ periodStats[list.id] }}</span>
            <button type="button" class="icon-button todo-heading-add-button" :aria-label="uiText.desk.addReminder" :title="uiText.desk.addReminder"
              @mousedown.prevent
              @click.stop="handleHeadingAddClick(list)"><NIcon :component="AddOutline" /></button>
            <button type="button" class="icon-button desk-paste-button"
              :aria-label="uiText.common.paste" :title="uiText.common.paste"
              @mousedown.prevent
              @click.stop="openSectionActions($event, list.id); handleMenuSelect('paste')"><NIcon :component="ClipboardOutline" /></button>
            <GroupViewButtons
              kind="todo-list"
              :language="language"
              :focused="isListFullscreen(list.id)"
              :pip-supported="pipSupported"
              :popped-out="pipId === list.id"
              @pip="togglePip(list.id)"
              @focus="toggleListFocus(list.id)"
            />
            <button
              type="button"
              class="todo-section-menu-button icon-button"
              :aria-label="uiText.todo.menu"
              aria-haspopup="menu"
              :aria-expanded="openListMenuId === list.id"
              :title="uiText.todo.menu"
              @mousedown.prevent
              @click="openSectionActions($event, list.id)"
            >
              <NIcon :component="Ellipsis" />
            </button>
          </div>
        </div>
        <span
          v-if="getListOverdueCount(list.id) > 0"
          class="todo-overdue-badge"
          role="img"
          :aria-label="getOverdueBadgeLabel(getListOverdueCount(list.id))"
        ><span class="todo-overdue-badge-label">{{ formatOverdueBadgeCount(getListOverdueCount(list.id)) }}</span></span>
        </div>

        <button v-if="pipId === list.id" type="button" class="space-pip-placeholder" @click.stop="closePip">
          {{ uiText.space.floatingPlaceholder }}
        </button>
        <Teleport :disabled="pipId !== list.id" :to="pipId === list.id ? pipTarget : 'body'">
          <GroupPipHeader
            v-if="pipId === list.id"
            :title="list.title"
            :add-label="uiText.desk.addReminder"
            :paste-label="uiText.common.paste"
            :menu-label="uiText.todo.menu"
            @add="handleHeadingAddClick(list)"
            @paste="pasteTodosFromClipboard(list.id)"
            @menu="openSectionActions($event, list.id)"
            @contextmenu="openHeadingActions($event, list.id)"
          >
            <Smartphone v-if="list.id === inboxTodoListId" class="inbox-target-icon" :aria-label="uiText.app.inboxPair" />
          </GroupPipHeader>
        <div
          class="todo-list-shell"
          @contextmenu="pipId === list.id && openSectionMenu($event, list.id)"
          :class="{ 'is-hidden': list.collapsed && !isListFullscreen(list.id) && pipId !== list.id }"
          :aria-hidden="list.collapsed && !isListFullscreen(list.id) && pipId !== list.id"
          :inert="list.collapsed && !isListFullscreen(list.id) && pipId !== list.id"
          @click="handleListClick($event, list.id)"
        >
          <div class="todo-list-scrollbar">
          <TodoRowsTransition
            :folded-parents="foldedParents[list.id]"
            :memo="[listEntries[list.id], todoRenderSignatures[list.id], notifyDisplays, editingTodoKey, selectedMenuTodoKey, dragged?.period === list.id ? dragged.id : null, notificationFlashKeys.join('|'), uiText]"
            name="todo-move"
            tag="ul"
            class="todo-list"
            :class="{ 'todo-move': true, 'todo-empty-list': listEntries[list.id].length === 0 }"
            :data-testid="`todo-list-${list.id}`"
            @dragover.prevent
            @drop="handleTodoTextDrop($event, list.id)"
          >
            <li
              v-if="listEntries[list.id].length === 0"
              :key="`${list.id}-empty-hint`"
              class="todo-empty-hint"
              :aria-label="uiText.todo.tips"
            />
            <template
              v-for="entry in listEntries[list.id]"
              :key="entry.type === 'todo' ? entry.todo.id : entry.id"
            >
              <TodoRow v-if="entry.type === 'todo'" :period="list.id" :todo="entry.todo" :actions="rowActions"
                :steps="children[list.id].get(entry.todo.id)" :language="language" />
              <li
                v-else
                class="todo-completed-divider"
              >
                <span>{{ uiText.todo.completed }}</span>
                <button
                  class="todo-completed-clear"
                  type="button"
                  @click.stop="emit('clearCompleted', entry.period, getTodoSectionAnchor(entry.period))"
                >
                  {{ uiText.todo.clear }}
                </button>
              </li>
            </template>
          </TodoRowsTransition>
          <button
            type="button"
            class="todo-add-row"
            :aria-label="uiText.todo.addItem"
            :title="uiText.common.create"
            @click.stop="handleHeadingAddClick(list, $event.currentTarget as HTMLElement)"
          >
            <NIcon :component="AddOutline" />
            <span class="todo-add-row-label">{{ uiText.desk.addReminder }}</span>
          </button>
          </div>
        </div>
        </Teleport>
      </section>
      </Teleport>
    </div>

    </div>

    <Teleport :to="notifyPicker?.anchor.ownerDocument.body ?? 'body'">
      <Transition name="floating-pop" :duration="MOTION_DURATION_MEDIUM">
        <div
          v-if="notifyPicker"
          ref="notifyPickerRef"
          class="notify-floating-date-picker"
          :style="notifyPickerStyle"
          :aria-label="uiText.todo.setNotify"
        >
          <div class="notify-panel-presets">
            <div class="notify-panel-preset-group">
              <span class="notify-panel-preset-label">{{ uiText.todo.notifyPresets.relativeLabel }}</span>
              <button
                v-for="(preset, index) in relativeNotifyPresets"
                :key="preset.key"
                type="button"
                class="notify-panel-preset"
                :title="uiText.todo.notifyPresets.hint"
                @click="confirmNotifyPicker(preset.at)"
                @contextmenu.stop.prevent="editPreset('relative', index)"
              >
                {{ durationLabel(normalizeNotifyPresetMinutes(props.notifyPresetMinutes)[index]) }}
              </button>
            </div>
            <div class="notify-panel-preset-group">
              <span class="notify-panel-preset-label">{{ uiText.todo.notifyPresets.timeLabel }}</span>
              <button
                v-for="(preset, index) in timeNotifyPresets"
                :key="preset.key"
                type="button"
                class="notify-panel-preset"
                :title="uiText.todo.notifyPresets.hint"
                @click="applyNotifyTimePreset(index)"
                @contextmenu.stop.prevent="editPreset('time', index)"
              >
                {{ formatTimePresetLabel(index) }}
              </button>
            </div>
          </div>
          <NDatePicker
            class="notify-date-picker"
            type="date"
            panel
            :value="getNotifyPickerValue()"
            clearable
            format="yyyy-MM-dd"
            value-format="timestamp"
            :actions="[]"
            @update:value="updateNotifyPickerDate"
          />
          <div class="notify-time-panel" :aria-label="uiText.todo.setNotify">
            <div class="notify-time-preview">
              <span>{{ formatNotifyTimeUnit(getNotifyPickerHour()) }}</span>
              <span>:</span>
              <span>{{ formatNotifyTimeUnit(getNotifyPickerMinute()) }}</span>
            </div>
            <div class="notify-time-columns">
              <div class="notify-time-column is-hour" role="listbox" aria-label="小时" @scroll="handleNotifyTimeColumnScroll($event, NOTIFY_HOURS.length)">
                <div
                  v-for="hour in NOTIFY_LOOPED_HOURS"
                  :key="hour.key"
                  class="notify-time-option"
                  :class="{ 'is-active': getNotifyPickerHour() === hour.value, 'is-scroll-anchor': hour.isScrollAnchor && getNotifyPickerHour() === hour.value }"
                  role="option"
                  :aria-selected="getNotifyPickerHour() === hour.value"
                  @click="updateNotifyPickerTime('hour', hour.value)"
                >
                  {{ formatNotifyTimeUnit(hour.value) }}
                </div>
              </div>
              <div class="notify-time-column is-minute" role="listbox" aria-label="分钟" @scroll="handleNotifyTimeColumnScroll($event, NOTIFY_MINUTES.length)">
                <div
                  v-for="minute in NOTIFY_LOOPED_MINUTES"
                  :key="minute.key"
                  class="notify-time-option"
                  :class="{ 'is-active': getNotifyPickerMinute() === minute.value, 'is-scroll-anchor': minute.isScrollAnchor && getNotifyPickerMinute() === minute.value }"
                  role="option"
                  :aria-selected="getNotifyPickerMinute() === minute.value"
                  @click="updateNotifyPickerTime('minute', minute.value)"
                >
                  {{ formatNotifyTimeUnit(minute.value) }}
                </div>
              </div>
            </div>
          </div>
          <div class="notify-panel-actions">
            <button class="notify-panel-action is-danger" type="button" @click="clearNotifyPicker">{{ uiText.todo.clear }}</button>
            <button class="notify-panel-action" type="button" @click="applyNotifyPickerToday">{{ uiText.todo.today }}</button>
            <button v-if="pickerInPopOut" class="notify-panel-action" type="button" @click="closeNotifyPicker">{{ uiText.common.cancel }}</button>
            <button class="notify-panel-action is-save" type="button" @click="confirmNotifyPicker(getNotifyPickerValue())">{{ uiText.common.save }}</button>
          </div>
        </div>
      </Transition>
    </Teleport>

    <TodoListCreateDialog
      ref="listCreateDialogRef"
      :lists="effectiveTodoLists"
      :language="language"
      @confirm="(anchor, title, id, backgroundColor) => id ? handleListTitleUpdate(id, title, backgroundColor) : (backgroundColor ? emit('createList', anchor, title, backgroundColor) : emit('createList', anchor, title))"
    />

    <NModal :show="presetEditorOpen" preset="card" class="quick-dialog" :title="presetEditor?.group === 'time' ? uiText.todo.notifyPresets.editTime : uiText.todo.notifyPresets.editDuration" style="width: min(360px, calc(100vw - 32px))" @update:show="(show: boolean) => { if (!show) presetEditorOpen = false; }">
      <p>{{ uiText.todo.notifyPresets.hint }}</p>
      <div v-if="presetEditor?.group === 'time'" ref="presetTimeEditorRef" class="notify-preset-time-editor">
        <div class="notify-preset-day-field">
          <span>{{ uiText.todo.notifyPresets.day }}</span>
          <div class="notify-preset-day-options" role="group" :aria-label="uiText.todo.notifyPresets.day">
            <button
              type="button"
              class="notify-preset-day-option"
              :class="{ 'is-active': presetDay === 'today' }"
              :aria-pressed="presetDay === 'today'"
              @click="presetDay = 'today'"
            >{{ uiText.todo.notifyPresets.today }}</button>
            <button
              type="button"
              class="notify-preset-day-option"
              :class="{ 'is-active': presetDay === 'tomorrow' }"
              :aria-pressed="presetDay === 'tomorrow'"
              @click="presetDay = 'tomorrow'"
            >{{ uiText.todo.notifyPresets.tomorrow }}</button>
          </div>
        </div>
        <div class="notify-preset-time-field">
          <span>{{ uiText.todo.notifyPresets.hours }}</span>
          <div class="notify-time-column" role="listbox" tabindex="0" :aria-label="uiText.todo.notifyPresets.hours" @keydown="handlePresetTimeKeydown($event, 'hour')" @scroll="handleNotifyTimeColumnScroll($event, NOTIFY_HOURS.length)">
            <button v-for="hour in NOTIFY_LOOPED_HOURS" :key="hour.key" type="button" tabindex="-1" class="notify-time-option" :class="{ 'is-active': presetHour === formatNotifyTimeUnit(hour.value), 'is-scroll-anchor': hour.isScrollAnchor && presetHour === formatNotifyTimeUnit(hour.value) }" role="option" :aria-selected="presetHour === formatNotifyTimeUnit(hour.value)" @click="presetHour = formatNotifyTimeUnit(hour.value)">{{ formatNotifyTimeUnit(hour.value) }}</button>
          </div>
        </div>
        <span class="notify-preset-time-separator">:</span>
        <div class="notify-preset-time-field">
          <span>{{ uiText.todo.notifyPresets.minutes }}</span>
          <div class="notify-time-column" role="listbox" tabindex="0" :aria-label="uiText.todo.notifyPresets.minutes" @keydown="handlePresetTimeKeydown($event, 'minute')" @scroll="handleNotifyTimeColumnScroll($event, NOTIFY_MINUTES.length)">
            <button v-for="minute in NOTIFY_LOOPED_MINUTES" :key="minute.key" type="button" tabindex="-1" class="notify-time-option" :class="{ 'is-active': presetMinute === formatNotifyTimeUnit(minute.value), 'is-scroll-anchor': minute.isScrollAnchor && presetMinute === formatNotifyTimeUnit(minute.value) }" role="option" :aria-selected="presetMinute === formatNotifyTimeUnit(minute.value)" @click="presetMinute = formatNotifyTimeUnit(minute.value)">{{ formatNotifyTimeUnit(minute.value) }}</button>
          </div>
        </div>
      </div>
      <div v-else class="notify-preset-duration-editor">
        <div class="notify-preset-stepper">
          <button type="button" :aria-label="uiText.todo.notifyPresets.decrease" @click="stepDuration(-1)">−</button>
          <input v-model.number="presetDurationValue" type="number" min="0" :max="presetDurationUnit === 'hours' ? 168 : 10080" step="any" :aria-label="uiText.todo.notifyPresets.editDuration">
          <button type="button" :aria-label="uiText.todo.notifyPresets.increase" @click="stepDuration(1)">+</button>
        </div>
        <div class="notify-preset-units" role="group" :aria-label="uiText.todo.notifyPresets.unit">
          <button type="button" :class="{ 'is-active': presetDurationUnit === 'minutes' }" :aria-pressed="presetDurationUnit === 'minutes'" @click="setDurationUnit('minutes')">{{ uiText.todo.notifyPresets.minutes }}</button>
          <button type="button" :class="{ 'is-active': presetDurationUnit === 'hours' }" :aria-pressed="presetDurationUnit === 'hours'" @click="setDurationUnit('hours')">{{ uiText.todo.notifyPresets.hours }}</button>
        </div>
      </div>
      <div class="dialog-actions notify-preset-settings-actions">
        <NButton @click="presetEditorOpen = false">{{ uiText.common.cancel }}</NButton>
        <NButton type="primary" :disabled="presetEditor?.group === 'time' ? !presetTimeDraft : presetDurationMinutes === null" @click="savePreset">{{ uiText.common.save }}</NButton>
      </div>
    </NModal>
    <ContextMenu v-if="menu" :to="menuTarget" :x="menu.x" :y="menu.y" :options="menuOptions"
      :polish-labels="true"
      @select="handleMenuSelect" @clickoutside="exclusiveMenu.handleClickOutside" />
  </section>
</template>
