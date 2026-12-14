<script setup lang="ts">
import { useRemovalMotion } from "../composables/useRemovalMotion";
import { beginDragDelete } from "../utils/dragDelete";
import { NotesAreaIcon as DocumentTextOutline } from "../utils/areaIcons";
import SmartPasteIcon from "./SmartPasteIcon.vue";
import ContextMenu from "./ContextMenu.vue";
import SpaceRenameDialog from "./SpaceRenameDialog.vue";
import { installPointerSort } from "../utils/pointerSort";
import { isGroupDropBefore } from "../utils/groupDrop";
import { createStickyCollapseController, STICKY_COLLAPSE_CLEANUP_MS } from "../utils/stickyCollapse";
import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";
import { computed, nextTick, onMounted, onUnmounted, onUpdated, ref, watch } from "vue";
import { NIcon } from "naive-ui";
import { createDragAutoScroll } from "../utils/dragScroll";
import {
  Plus as AddOutline,
  Pencil as CreateOutline,
  ArrowLeftRight as SwapHorizontalOutline,
  Trash2 as TrashOutline,
  CircleHelp as HelpCircleOutline,
  Ellipsis,
  Smartphone,
  ChevronDown as ChevronDownOutline,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  LayoutGrid as GridOutline,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
} from "lucide-vue-next";
import type { DropdownOption } from "naive-ui";
import type { AppLanguage, GuideKey, LineItem, WorkspaceMoveTarget, WorkspaceSpace } from "../types";
import { getUiText } from "../state/i18n";
import { createExclusiveContextMenu, headingMenuPosition } from "../utils/contextMenu";
import { renderIcon, CopyActionIcon as CopyOutline, PasteActionIcon as ClipboardOutline } from "../utils/dropdownIcons";
import { buildCardColorMenuOption, parseCardColorMenuKey } from "../utils/cardColorMenu";
import { appendContinuingListFormat, editorStateFromLines } from "../utils/textEditor";
import { copyTextToClipboard } from "../utils/clipboard";
import { isDocumentPictureInPictureSupported, openDocumentPipWindow, type DocumentPipSession } from "../utils/documentPip";
import { isImeComposing } from "../utils/ime";
import { assignColumn, computePanelColumnCount, normalizeSpaceMaxColumns, resolveTodoColumns, SPACE_COLUMN_LIMIT_OPTIONS } from "../state/columns";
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
const COLLAPSE_ANIMATION_MS = STICKY_COLLAPSE_CLEANUP_MS;

const props = withDefaults(defineProps<{
  spaces: WorkspaceSpace[];
  inboxNoteTarget?: string;
  activeSpaceId: string;
  editSpaceId?: string | null;
  maxColumns?: number;
  columnLayouts?: Record<string, { id: string; column: number }[]>;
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
  create: [title?: string, backgroundColor?: string | null];
  rename: [id: string, title: string];
  editDone: [id: string];
  update: [id: string, lines: LineItem[]];
  delete: [id: string];
  reorder: [dragId: string, targetId: string, insertBefore?: boolean];
  updateColumnLayout: [count: number, layout: { id: string; column: number }[]];
  toggleCollapse: [id: string, collapsed: boolean];
  toggleAllCollapsed: [collapsed: boolean];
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
const renameDialogRef = ref<{
  openCreate: (defaultColor?: string | null) => Promise<void>;
  openRename: (id: string, currentTitle: string, currentColor?: string) => Promise<void>;
} | null>(null);
const renameDialogOpen = ref(false);
const draggedSpaceId = ref<string | null>(null);
const dragHoverCardId = ref<string | null>(null);
const focusedSpaceId = defineModel<string | null>("fullscreenId", { default: null });
const menu = ref<{ x: number; y: number; spaceId: string; anchor?: HTMLElement; cardMenu?: boolean } | null>(null);
const smartPastePending = ref(false);
const measuredColumnCount = ref(1);
const closingSpaceIds = ref<Set<string>>(new Set());
const stickyClosingOffsets = ref<Record<string, number>>({});
const closingTimers = new Map<string, number>();
const stickyCollapse = createStickyCollapseController();
const spaceDragScroll = createDragAutoScroll({ wheelPauseMs: 240 });
const columnElements = new Map<number, HTMLElement>();
let columnGutterObserver: ResizeObserver | undefined;
let measuredPanelWidth = 0;
let panelResizeObserver: ResizeObserver | undefined;
let disposePointerSort: (() => void) | undefined;
const isFocusMorphing = ref(false);
let focusMorphGeneration = 0;
const focusMorphOverlays = new Set<HTMLElement>();
const focusMorphAnimations = new Set<Animation>();
const focusMorphCleanups = new Set<() => void>();
const savedColumnScrollTops = new Map<number, number>();

const SPACE_HEADER_ACTION_SELECTORS = [
  '[data-testid="space-pip-button"]',
  '[data-testid="space-card-paste-button"]',
  '[data-testid="space-card-menu-button"]',
] as const;

interface HeaderMorphMetrics {
  headRect: DOMRect;
  titleOffsetX: number | null;
  dotOffsetX: number | null;
  actionsOffsetRight: number | null;
  actionOffsetsRight: Map<string, number>;
  chevron: HTMLElement | null;
  chevronRect: DOMRect | null;
}

function prefersReducedMotion(): boolean {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function cleanupFocusMorph(): void {
  focusMorphGeneration++;
  for (const animation of focusMorphAnimations) animation.cancel();
  focusMorphAnimations.clear();
  for (const overlay of focusMorphOverlays) overlay.remove();
  focusMorphOverlays.clear();
  for (const restore of focusMorphCleanups) restore();
  focusMorphCleanups.clear();
  isFocusMorphing.value = false;
}

function trackMorphAnimation(animation: Animation): Animation {
  focusMorphAnimations.add(animation);
  const remove = () => { focusMorphAnimations.delete(animation); };
  animation.addEventListener?.("finish", remove, { once: true });
  animation.addEventListener?.("cancel", remove, { once: true });
  return animation;
}

function syncClonedScrollPositions(source: HTMLElement, clone: HTMLElement): void {
  const scrollSelector = ".space-card-column, .text-mirror, .text-editor-textarea";
  const originals = source.querySelectorAll<HTMLElement>(scrollSelector);
  const copies = clone.querySelectorAll<HTMLElement>(scrollSelector);
  const count = Math.min(originals.length, copies.length);
  for (let i = 0; i < count; i++) {
    if (originals[i].scrollTop > 0) copies[i].scrollTop = originals[i].scrollTop;
  }
}

function createVisualOverlay(
  root: HTMLElement,
  source: HTMLElement,
  sourceRect: DOMRect,
  panelRect: DOMRect,
  zIndex: string,
): HTMLElement {
  const overlay = source.cloneNode(true) as HTMLElement;
  overlay.inert = true;
  overlay.setAttribute("aria-hidden", "true");
  overlay.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  Object.assign(overlay.style, {
    position: "absolute",
    left: `${sourceRect.left - panelRect.left}px`,
    top: `${sourceRect.top - panelRect.top}px`,
    width: `${sourceRect.width}px`,
    height: `${sourceRect.height}px`,
    margin: "0",
    pointerEvents: "none",
    zIndex,
  });
  root.appendChild(overlay);
  syncClonedScrollPositions(source, overlay);
  focusMorphOverlays.add(overlay);
  return overlay;
}

function captureHeaderMorphMetrics(container: HTMLElement, containerRect: DOMRect): HeaderMorphMetrics {
  const head = container.querySelector<HTMLElement>(".space-card-head, .space-focus-head");
  const measuredHeadRect = head?.getBoundingClientRect();
  const headRect = measuredHeadRect && measuredHeadRect.width > 0 ? measuredHeadRect : containerRect;
  const titleRect = container.querySelector<HTMLElement>(".space-card-title-group")?.getBoundingClientRect();
  const dotRect = container.querySelector<HTMLElement>(".space-card-dot")?.getBoundingClientRect();
  const actionsRect = container.querySelector<HTMLElement>(".space-card-actions")?.getBoundingClientRect();
  const actionOffsetsRight = new Map<string, number>();
  for (const selector of SPACE_HEADER_ACTION_SELECTORS) {
    const actionRect = head?.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
    if (actionRect && actionRect.width > 0) {
      actionOffsetsRight.set(selector, actionRect.right - headRect.left);
    }
  }
  const chevron = container.querySelector<HTMLElement>(".space-collapse-button");
  const chevronRect = chevron?.getBoundingClientRect() ?? null;
  return {
    headRect,
    titleOffsetX: titleRect && titleRect.width > 0 ? titleRect.left - headRect.left : null,
    dotOffsetX: dotRect && dotRect.width > 0 ? dotRect.left - headRect.left : null,
    actionsOffsetRight: actionsRect && actionsRect.width > 0 ? actionsRect.right - headRect.left : null,
    actionOffsetsRight,
    chevron,
    chevronRect: chevronRect && chevronRect.width > 0 ? chevronRect : null,
  };
}

function computeCardMorphGeometry(cardRect: DOMRect, focusRect: DOMRect) {
  const clampedW = Math.min(cardRect.width, focusRect.width);
  const clampedH = Math.min(cardRect.height, focusRect.height);
  const clampedLeft = Math.max(focusRect.left, Math.min(cardRect.left, focusRect.right - clampedW));
  const clampedTop = Math.max(focusRect.top, Math.min(cardRect.top, focusRect.bottom - clampedH));
  return {
    dx: clampedLeft - focusRect.left,
    dy: clampedTop - focusRect.top,
    rightInset: Math.max(0, focusRect.width - clampedW),
    bottomInset: Math.max(0, focusRect.height - clampedH),
  };
}

function animateHeaderMorph(
  head: HTMLElement | null,
  cardMetrics: HeaderMorphMetrics,
  focusMetrics: HeaderMorphMetrics,
  direction: "enter" | "exit",
  options: KeyframeAnimationOptions,
): void {
  if (!head) return;
  const animateShiftX = (selector: string, deltaX: number | null) => {
    if (deltaX === null || Math.abs(deltaX) <= 0.5) return;
    const el = head.querySelector<HTMLElement>(selector);
    if (!el || typeof el.animate !== "function") return;
    const frames = direction === "enter"
      ? [{ transform: `translateX(${deltaX}px)` }, { transform: "translateX(0px)" }]
      : [{ transform: "translateX(0px)" }, { transform: `translateX(${deltaX}px)` }];
    trackMorphAnimation(el.animate(frames, options));
  };

  animateShiftX(
    ".space-card-title-group",
    cardMetrics.titleOffsetX !== null && focusMetrics.titleOffsetX !== null
      ? cardMetrics.titleOffsetX - focusMetrics.titleOffsetX
      : null,
  );
  animateShiftX(
    ".space-card-dot",
    cardMetrics.dotOffsetX !== null && focusMetrics.dotOffsetX !== null
      ? cardMetrics.dotOffsetX - focusMetrics.dotOffsetX
      : null,
  );
  const actionsDeltaX = cardMetrics.actionsOffsetRight !== null && focusMetrics.actionsOffsetRight !== null
    ? cardMetrics.actionsOffsetRight - focusMetrics.actionsOffsetRight
    : 0;
  animateShiftX(
    ".space-card-actions",
    cardMetrics.actionsOffsetRight !== null && focusMetrics.actionsOffsetRight !== null
      ? actionsDeltaX
      : null,
  );

  for (const selector of SPACE_HEADER_ACTION_SELECTORS) {
    const cardRight = cardMetrics.actionOffsetsRight.get(selector);
    const focusRight = focusMetrics.actionOffsetsRight.get(selector);
    if (cardRight !== undefined && focusRight !== undefined) {
      const relDeltaX = (cardRight - focusRight) - actionsDeltaX;
      if (Math.abs(relDeltaX) > 0.5) {
        const el = head.querySelector<HTMLElement>(selector);
        if (el && typeof el.animate === "function") {
          const frames = direction === "enter"
            ? [{ transform: `translateX(${relDeltaX}px)` }, { transform: "translateX(0px)" }]
            : [{ transform: "translateX(0px)" }, { transform: `translateX(${relDeltaX}px)` }];
          trackMorphAnimation(el.animate(frames, { ...options, fill: "forwards" }));
        }
      }
    }
  }

  const exitFocusBtn = head.querySelector<HTMLElement>('[data-testid="space-exit-focus"]');
  if (exitFocusBtn && typeof exitFocusBtn.animate === "function") {
    const exitFrames = direction === "enter"
      ? [{ opacity: 0, transform: "scale(0.82)" }, { opacity: 1, transform: "scale(1)" }]
      : [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.82)" }];
    trackMorphAnimation(exitFocusBtn.animate(exitFrames, { ...options, fill: "both" }));
  }

  if (cardMetrics.chevron && cardMetrics.chevronRect) {
    const chevronClone = cardMetrics.chevron.cloneNode(true) as HTMLElement;
    chevronClone.inert = true;
    chevronClone.setAttribute("aria-hidden", "true");
    chevronClone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    Object.assign(chevronClone.style, {
      position: "absolute",
      left: `${cardMetrics.chevronRect.left - cardMetrics.headRect.left}px`,
      top: `${cardMetrics.chevronRect.top - cardMetrics.headRect.top}px`,
      width: `${cardMetrics.chevronRect.width}px`,
      height: `${cardMetrics.chevronRect.height}px`,
      margin: "0",
      pointerEvents: "none",
    });
    head.appendChild(chevronClone);
    focusMorphOverlays.add(chevronClone);
    if (typeof chevronClone.animate === "function") {
      const chevronFrames = direction === "enter"
        ? [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.85)" }]
        : [{ opacity: 0, transform: "scale(0.85)" }, { opacity: 1, transform: "scale(1)" }];
      trackMorphAnimation(chevronClone.animate(chevronFrames, options));
    }
  }
}

function findSpaceCardElement(spaceId: string): HTMLElement | undefined {
  const root = panelRef.value;
  if (!root) return undefined;
  return Array.from(root.querySelectorAll<HTMLElement>(".space-card[data-space-card-id]"))
    .find((el) => el.dataset.spaceCardId === spaceId && !el.closest('[aria-hidden="true"]'));
}

function syncColumnGutters(): void {
  for (const column of columnElements.values()) {
    const gutter = Math.max(0, column.offsetWidth - column.clientWidth);
    const value = `${gutter}px`;
    if (column.style.getPropertyValue("--space-scrollbar-width") !== value) {
      column.style.setProperty("--space-scrollbar-width", value);
    }
  }
}

function setColumnElement(index: number, element: Element | null): void {
  const previous = columnElements.get(index);
  if (previous === element) return;
  if (previous) columnGutterObserver?.unobserve(previous);
  if (element instanceof HTMLElement) {
    columnElements.set(index, element);
    columnGutterObserver?.observe(element);
    const gutter = Math.max(0, element.offsetWidth - element.clientWidth);
    element.style.setProperty("--space-scrollbar-width", `${gutter}px`);
  } else {
    columnElements.delete(index);
  }
}

const focusedTextPanelRef = ref<TextPanelExpose | null>(null);
const pipTextPanelRef = ref<TextPanelExpose | null>(null);
const textPanelRefs = new Map<string, TextPanelExpose>();
const pipSupported = isDocumentPictureInPictureSupported();
const pipSpaceId = ref<string | null>(null);
const pipMountTarget = ref<HTMLElement | null>(null);
let pipSession: DocumentPipSession | null = null;
let pipRequestSeq = 0;
let isComponentUnmounted = false;

function setTextPanelRef(id: string, instance: unknown): void {
  if (!id) return;
  if (instance && typeof instance === "object" && "focusEditor" in instance) {
    textPanelRefs.set(id, instance as TextPanelExpose);
  } else {
    textPanelRefs.delete(id);
  }
}

function getTextPanel(id: string): TextPanelExpose | undefined {
  if (pipSpaceId.value === id && pipTextPanelRef.value) {
    return pipTextPanelRef.value;
  }
  if (focusedSpaceId.value === id && focusedTextPanelRef.value) {
    return focusedTextPanelRef.value;
  }
  return textPanelRefs.get(id);
}

const uiText = computed(() => getUiText(props.language));
const exclusiveMenu = createExclusiveContextMenu(closeMenu, () => menu.value?.anchor);

const activeSpace = computed(() =>
  props.spaces.find((space) => space.id === (focusedSpaceId.value ?? props.activeSpaceId)) ?? props.spaces[0],
);

const focusedSpace = computed(() =>
  focusedSpaceId.value ? props.spaces.find((space) => space.id === focusedSpaceId.value) ?? null : null,
);

const pipSpace = computed(() =>
  pipSpaceId.value ? props.spaces.find((space) => space.id === pipSpaceId.value) ?? null : null,
);

function isSpacePoppedOut(id: string): boolean {
  return pipSpaceId.value === id && Boolean(pipMountTarget.value);
}

const menuInPip = computed(() => Boolean(pipMountTarget.value?.contains(menu.value?.anchor ?? null)));

function isCardMenuOpen(id: string, inPip = false): boolean {
  return Boolean(menu.value?.cardMenu && menu.value.spaceId === id && menuInPip.value === inPip);
}

useRemovalMotion(panelRef, () => props.spaces.length, ".space-card-column > .space-card", { animateInsertions: true });

const canDeleteSpaces = computed(() => props.spaces.length > 1);

const normalizedMaxColumns = computed(() => normalizeSpaceMaxColumns(props.maxColumns));

const effectiveColumnCount = computed(() =>
  Math.max(1, Math.min(normalizedMaxColumns.value, measuredColumnCount.value, Math.max(1, props.spaces.length))),
);

const columnGroups = computed<WorkspaceSpace[][]>(() => {
  const count = effectiveColumnCount.value;
  const distributed = resolveTodoColumns(props.spaces.map((space) => ({ ...space, column: 0 })), count, [], props.columnLayouts);
  const columns: WorkspaceSpace[][] = Array.from({ length: count }, () => []);
  for (const entry of distributed) {
    const colIndex = Math.max(0, Math.min(count - 1, entry.column ?? 0));
    columns[colIndex].push(entry);
  }
  return columns;
});

const allCollapsed = computed(() =>
  props.spaces.length > 0 && props.spaces.every((space) => isSpaceCollapsed(space)),
);

function isSpaceCollapsed(space: WorkspaceSpace): boolean {
  if (typeof space.collapsed === "boolean") return space.collapsed;
  if (props.spaces.every((item) => typeof item.collapsed !== "boolean")) {
    const fallbackId = props.spaces.some((item) => item.id === props.activeSpaceId)
      ? props.activeSpaceId
      : props.spaces[0]?.id;
    return space.id !== fallbackId;
  }
  return true;
}

function clearStickyClosingOffset(id: string): void {
  if (!(id in stickyClosingOffsets.value)) return;
  const next = { ...stickyClosingOffsets.value };
  delete next[id];
  stickyClosingOffsets.value = next;
}

function markCardClosing(id: string): void {
  const prev = closingTimers.get(id);
  if (prev !== undefined) window.clearTimeout(prev);
  closingSpaceIds.value = new Set([...closingSpaceIds.value, id]);
  const timer = window.setTimeout(() => {
    closingTimers.delete(id);
    const next = new Set(closingSpaceIds.value);
    next.delete(id);
    closingSpaceIds.value = next;
    clearStickyClosingOffset(id);
  }, COLLAPSE_ANIMATION_MS);
  closingTimers.set(id, timer);
}

function clearCardClosing(id: string): void {
  const prev = closingTimers.get(id);
  if (prev !== undefined) {
    window.clearTimeout(prev);
    closingTimers.delete(id);
  }
  if (closingSpaceIds.value.has(id)) {
    const next = new Set(closingSpaceIds.value);
    next.delete(id);
    closingSpaceIds.value = next;
  }
  stickyCollapse.clear(id);
  clearStickyClosingOffset(id);
}

function getSpace(id: string): WorkspaceSpace | undefined {
  return props.spaces.find((space) => space.id === id);
}

function getSpacePreview(space: WorkspaceSpace): string {
  const nonEmpty = space.lines
    .map((line) => line.text.trim())
    .filter(Boolean);
  if (nonEmpty.length === 0) return "";
  return nonEmpty.slice(0, 2).join(" · ");
}

function getCardBodyStyle(space: WorkspaceSpace): Record<string, string> | undefined {
  const offset = stickyClosingOffsets.value[space.id];
  return offset ? { marginTop: `-${offset}px` } : undefined;
}

function refreshColumnCount(): void {
  const count = computePanelColumnCount(
    measuredPanelWidth,
    props.spaces.length,
    SPACE_MULTI_COLUMN_THRESHOLD,
    SPACE_COLUMN_TARGET_WIDTH,
  );
  if (count !== measuredColumnCount.value) measuredColumnCount.value = count;
}

watch(() => props.spaces, (nextSpaces, prevSpaces) => {
  if (focusedSpaceId.value && !nextSpaces.some((space) => space.id === focusedSpaceId.value)) {
    focusedSpaceId.value = null;
  }
  if (pipSpaceId.value && !nextSpaces.some((space) => space.id === pipSpaceId.value)) {
    closeSpacePip();
  }
  if (prevSpaces) {
    const prevCollapsed = new Map(prevSpaces.map((space) => [space.id, isSpaceCollapsed(space)]));
    for (const space of nextSpaces) {
      const wasCollapsed = prevCollapsed.get(space.id);
      const nowCollapsed = isSpaceCollapsed(space);
      if (wasCollapsed === false && nowCollapsed) markCardClosing(space.id);
      else if (!nowCollapsed) clearCardClosing(space.id);
    }
  }
  refreshColumnCount();
}, { deep: false });

watch(() => pipSpace.value?.title, (title) => {
  if (title && pipSession) pipSession.setTitle(title);
});

function handleWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  if (!focusedSpaceId.value || renameDialogOpen.value || menu.value || isImeComposing(event)) return;
  event.preventDefault();
  exitFocus();
}

onMounted(() => {
  exclusiveMenu.mount();
  window.addEventListener("keydown", handleWindowKeydown);
  if (typeof ResizeObserver !== "undefined") {
    columnGutterObserver = new ResizeObserver(syncColumnGutters);
    for (const column of columnElements.values()) {
      columnGutterObserver.observe(column);
    }
  }
  syncColumnGutters();
  if (panelRef.value) {
    disposePointerSort = installPointerSort(panelRef.value, ".space-card-head", spaceDragScroll.pauseForWheel);
    if (typeof ResizeObserver !== "undefined") {
      measuredPanelWidth = panelRef.value.getBoundingClientRect().width;
      refreshColumnCount();
      panelResizeObserver = new ResizeObserver((entries) => {
        measuredPanelWidth = entries[0]?.contentRect.width ?? 0;
        refreshColumnCount();
      });
      panelResizeObserver.observe(panelRef.value);
    }
  }
});

onUpdated(() => {
  syncColumnGutters();
});

onUnmounted(() => {
  isComponentUnmounted = true;
  closeSpacePip();
  exclusiveMenu.unmount();
  window.removeEventListener("keydown", handleWindowKeydown);
  disposePointerSort?.();
  disposePointerSort = undefined;
  columnGutterObserver?.disconnect();
  columnGutterObserver = undefined;
  columnElements.clear();
  panelResizeObserver?.disconnect();
  panelResizeObserver = undefined;
  spaceDragScroll.reset();
  for (const timer of closingTimers.values()) window.clearTimeout(timer);
  closingTimers.clear();
  stickyCollapse.dispose();
  cleanupFocusMorph();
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
  const isPoppedTarget = Boolean(targetSpace && isSpacePoppedOut(targetSpace.id));
  return [
    { label: uiText.value.common.rename, key: "edit", icon: renderIcon(CreateOutline) },
    buildCardColorMenuOption(targetSpace?.backgroundColor, uiText.value),
    ...(pipSupported ? [{
      label: isPoppedTarget ? uiText.value.space.returnFromPopOut : uiText.value.space.popOut,
      key: "toggle-pip",
      icon: renderIcon(PictureInPicture2),
    }] : []),
    {
      label: isFocusedTarget ? uiText.value.common.exitFullscreen : uiText.value.common.fullscreen,
      key: isFocusedTarget ? "exit-focus" : "focus",
      icon: renderIcon(isFocusedTarget ? Minimize2 : Maximize2),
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
  if (!focusedSpaceId.value && !isSpacePoppedOut(spaceId) && isSpaceCollapsed(space)) {
    clearCardClosing(spaceId);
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

function closeSpacePip(options: { focusReturned?: boolean } = {}): void {
  const returnedId = pipSpaceId.value;
  pipRequestSeq++;
  pipSpaceId.value = null;
  pipMountTarget.value = null;
  const session = pipSession;
  pipSession = null;
  session?.close();
  if (options.focusReturned && returnedId) {
    const space = getSpace(returnedId);
    if (space && (focusedSpaceId.value === returnedId || !isSpaceCollapsed(space))) {
      void nextTick(() => {
        getTextPanel(returnedId)?.focusEditor();
      });
    }
  }
}

async function toggleSpacePip(spaceId: string): Promise<void> {
  if (!pipSupported) return;
  closeMenu();
  if (pipSpaceId.value === spaceId && pipSession && !pipSession.window.closed) {
    closeSpacePip({ focusReturned: true });
    return;
  }
  const space = getSpace(spaceId);
  if (!space) return;
  emit("activate", spaceId);

  if (pipSession && !pipSession.window.closed) {
    pipSpaceId.value = spaceId;
    pipSession.setTitle(space.title);
    pipSession.focus();
    void nextTick(() => {
      pipTextPanelRef.value?.focusEditor();
    });
    return;
  }

  const reqId = ++pipRequestSeq;
  const cardWidth = findSpaceCardElement(spaceId)?.getBoundingClientRect().width ?? 0;
  const width = cardWidth >= 340 && cardWidth <= 460 ? Math.round(cardWidth) : 380;

  let session: DocumentPipSession | null = null;
  try {
    session = await openDocumentPipWindow({
      width,
      height: 460,
      title: space.title,
      bodyClassName: "pip-body workbench-shell",
      mountClassName: "pip-space-root",
      onClose: () => {
        if (pipSession !== session) return;
        pipSession = null;
        pipSpaceId.value = null;
        pipMountTarget.value = null;
      },
    });
  } catch {
    return;
  }

  if (!session) return;
  if (isComponentUnmounted || reqId !== pipRequestSeq || !getSpace(spaceId)) {
    session.close();
    return;
  }

  pipSession = session;
  pipMountTarget.value = session.mountTarget;
  pipSpaceId.value = spaceId;
  void nextTick(() => {
    pipTextPanelRef.value?.focusEditor();
  });
}

function enterFocus(id: string): void {
  closeMenu();
  if (isSpacePoppedOut(id)) closeSpacePip();
  cleanupFocusMorph();
  const root = panelRef.value;
  const stage = root?.querySelector<HTMLElement>(".space-cards-stage");
  const sourceCard = findSpaceCardElement(id);
  const panelRect = root?.getBoundingClientRect();
  const stageRect = stage?.getBoundingClientRect();
  const sourceRect = sourceCard?.getBoundingClientRect();

  // Switching to a floating notebook while another is fullscreen must keep the original scroll positions.
  if (stage) {
    savedColumnScrollTops.clear();
    for (const [colIndex, colEl] of columnElements.entries()) {
      savedColumnScrollTops.set(colIndex, colEl.scrollTop);
    }
  }

  const canMorph = Boolean(
    root
    && sourceCard
    && panelRect
    && sourceRect
    && panelRect.width > 0
    && sourceRect.width > 0
    && sourceRect.height > 0
    && !prefersReducedMotion(),
  );
  const cardMetrics = canMorph && sourceCard && sourceRect
    ? captureHeaderMorphMetrics(sourceCard, sourceRect)
    : null;
  let backdropGhost: HTMLElement | null = null;
  if (canMorph && root && stage && stageRect && panelRect && stageRect.width > 0 && stageRect.height > 0) {
    backdropGhost = createVisualOverlay(root, stage, stageRect, panelRect, "6");
    const ghostCard = Array.from(backdropGhost.querySelectorAll<HTMLElement>(".space-card[data-space-card-id]"))
      .find((el) => el.dataset.spaceCardId === id);
    if (ghostCard) ghostCard.style.visibility = "hidden";
  }

  if (canMorph) isFocusMorphing.value = true;
  const gen = focusMorphGeneration;
  focusedSpaceId.value = id;
  emit("activate", id);
  void nextTick(() => {
    getTextPanel(id)?.focusEditor();
    if (!canMorph || gen !== focusMorphGeneration || !sourceRect || !cardMetrics) return;
    const focusShell = panelRef.value?.querySelector<HTMLElement>('.space-focus-shell:not([aria-hidden="true"])');
    const targetRect = focusShell?.getBoundingClientRect();
    if (!focusShell || !targetRect || targetRect.width <= 0 || targetRect.height <= 0 || typeof focusShell.animate !== "function") {
      cleanupFocusMorph();
      return;
    }

    const prevZIndex = focusShell.style.zIndex;
    focusShell.style.zIndex = "7";
    focusMorphCleanups.add(() => { focusShell.style.zIndex = prevZIndex; });

    const options: KeyframeAnimationOptions = { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE };
    const { dx, dy, rightInset, bottomInset } = computeCardMorphGeometry(sourceRect, targetRect);
    const focusMetrics = captureHeaderMorphMetrics(focusShell, targetRect);
    animateHeaderMorph(
      focusShell.querySelector<HTMLElement>(".space-focus-head"),
      cardMetrics,
      focusMetrics,
      "enter",
      options,
    );

    if (backdropGhost && typeof backdropGhost.animate === "function") {
      trackMorphAnimation(backdropGhost.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(0.985)" },
        ],
        options,
      ));
    }

    const primary = trackMorphAnimation(focusShell.animate(
      [
        {
          transform: `translate(${dx}px, ${dy}px)`,
          clipPath: `inset(0px ${rightInset}px ${bottomInset}px 0px round var(--desk-card-radius, 14px))`,
        },
        {
          transform: "translate(0px, 0px)",
          clipPath: "inset(0px 0px 0px 0px round var(--desk-card-radius, 14px))",
        },
      ],
      options,
    ));
    const finish = () => {
      if (gen === focusMorphGeneration) cleanupFocusMorph();
    };
    primary.onfinish = finish;
    primary.oncancel = finish;
  });
}

function handleFocusAfterEnter(): void {
  if (focusedSpaceId.value) {
    getTextPanel(focusedSpaceId.value)?.focusEditor();
  }
}

function exitFocus(): void {
  closeMenu();
  cleanupFocusMorph();
  const exitingId = focusedSpaceId.value;
  const root = panelRef.value;
  const focusShell = root?.querySelector<HTMLElement>('.space-focus-shell:not([aria-hidden="true"])');
  const panelRect = root?.getBoundingClientRect();
  const focusRect = focusShell?.getBoundingClientRect();
  const canMorph = Boolean(
    exitingId
    && root
    && focusShell
    && panelRect
    && focusRect
    && panelRect.width > 0
    && focusRect.width > 0
    && focusRect.height > 0
    && !prefersReducedMotion(),
  );
  const focusMetrics = canMorph && focusShell && focusRect
    ? captureHeaderMorphMetrics(focusShell, focusRect)
    : null;
  let focusGhost: HTMLElement | null = null;
  if (canMorph && root && focusShell && panelRect && focusRect) {
    focusGhost = createVisualOverlay(root, focusShell, focusRect, panelRect, "7");
  }

  if (canMorph) isFocusMorphing.value = true;
  const gen = focusMorphGeneration;
  focusedSpaceId.value = null;
  void nextTick(() => {
    // Restore saved column scroll positions before measuring the landing card.
    for (const [colIndex, scrollTop] of savedColumnScrollTops.entries()) {
      const colEl = columnElements.get(colIndex);
      if (colEl && colEl.scrollTop !== scrollTop) colEl.scrollTop = scrollTop;
    }
    savedColumnScrollTops.clear();

    if (!canMorph || gen !== focusMorphGeneration || !exitingId || !focusRect || !focusGhost || !focusMetrics) return;
    const stage = panelRef.value?.querySelector<HTMLElement>('.space-cards-stage:not([aria-hidden="true"])');
    const targetCard = findSpaceCardElement(exitingId);
    const cardRect = targetCard?.getBoundingClientRect();
    if (!targetCard || !cardRect || cardRect.width <= 0 || cardRect.height <= 0 || typeof focusGhost.animate !== "function") {
      cleanupFocusMorph();
      return;
    }

    const prevVisibility = targetCard.style.visibility;
    targetCard.style.visibility = "hidden";
    focusMorphCleanups.add(() => { targetCard.style.visibility = prevVisibility; });

    const options: KeyframeAnimationOptions = { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE };
    const { dx, dy, rightInset, bottomInset } = computeCardMorphGeometry(cardRect, focusRect);
    const cardMetrics = captureHeaderMorphMetrics(targetCard, cardRect);
    animateHeaderMorph(
      focusGhost.querySelector<HTMLElement>(".space-focus-head"),
      cardMetrics,
      focusMetrics,
      "exit",
      options,
    );

    if (stage && typeof stage.animate === "function") {
      trackMorphAnimation(stage.animate(
        [
          { opacity: 0, transform: "scale(0.985)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        options,
      ));
    }

    const primary = trackMorphAnimation(focusGhost.animate(
      [
        {
          transform: "translate(0px, 0px)",
          clipPath: "inset(0px 0px 0px 0px round var(--desk-card-radius, 14px))",
        },
        {
          transform: `translate(${dx}px, ${dy}px)`,
          clipPath: `inset(0px ${rightInset}px ${bottomInset}px 0px round var(--desk-card-radius, 14px))`,
        },
      ],
      options,
    ));
    const finish = () => {
      if (gen === focusMorphGeneration) cleanupFocusMorph();
    };
    primary.onfinish = finish;
    primary.oncancel = finish;
  });
}

function keepStickyCardAtTop(spaceId: string): void {
  const root = panelRef.value;
  if (!root) return;
  const card = Array.from(root.querySelectorAll<HTMLElement>("[data-space-card-id]"))
    .find((el) => el.dataset.spaceCardId === spaceId);
  const scrollContainer = card?.closest<HTMLElement>(".space-card-column");
  stickyCollapse.prepare(spaceId, {
    scrollContainer,
    card,
    body: card?.querySelector<HTMLElement>(".space-card-body"),
    onOffsetChange: (offset) => {
      if (offset === null) clearStickyClosingOffset(spaceId);
      else stickyClosingOffsets.value = { ...stickyClosingOffsets.value, [spaceId]: offset };
    },
  });
}

function toggleCardCollapse(space: WorkspaceSpace, focusAfterExpand = false): void {
  closeMenu();
  exclusiveMenu.notifyOpen();
  const nextCollapsed = !isSpaceCollapsed(space);
  if (nextCollapsed) {
    keepStickyCardAtTop(space.id);
    markCardClosing(space.id);
  } else {
    clearCardClosing(space.id);
  }
  emit("activate", space.id);
  emit("toggleCollapse", space.id, nextCollapsed);
  if (!nextCollapsed && focusAfterExpand) {
    void nextTick(() => {
      getTextPanel(space.id)?.focusEditor();
    });
  }
}

function expandAndFocusCard(space: WorkspaceSpace): void {
  closeMenu();
  clearCardClosing(space.id);
  emit("activate", space.id);
  if (isSpaceCollapsed(space)) {
    emit("toggleCollapse", space.id, false);
  }
  void nextTick(() => {
    getTextPanel(space.id)?.focusEditor();
  });
}

function openCreateDialog(): void {
  closeMenu();
  renameDialogOpen.value = true;
  void renameDialogRef.value?.openCreate(null);
}

function openRenameDialog(id: string): void {
  const space = getSpace(id);
  if (!space) return;
  closeMenu();
  renameDialogOpen.value = true;
  void renameDialogRef.value?.openRename(space.id, space.title, space.backgroundColor);
}

watch(
  () => props.editSpaceId,
  (id) => {
    if (!id) return;
    if (!props.spaces.some((space) => space.id === id)) return;
    void nextTick(() => openRenameDialog(id));
  },
  { immediate: true },
);

function handleDialogConfirm(payload: { id?: string; title: string; backgroundColor: string | null }): void {
  renameDialogOpen.value = false;
  if (!payload.id) {
    focusedSpaceId.value = null;
    emit("create", payload.title, payload.backgroundColor);
    return;
  }
  const shouldFocusEditor = props.editSpaceId === payload.id;
  emit("rename", payload.id, payload.title);
  emit("editDone", payload.id);
  if (shouldFocusEditor) {
    void nextTick(() => {
      getTextPanel(payload.id!)?.focusEditor();
    });
  }
}

function handleDialogCancel(id?: string): void {
  renameDialogOpen.value = false;
  if (id) emit("editDone", id);
}

function openCardMenu(event: MouseEvent, id: string): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.type === "click" && menu.value?.anchor === event.currentTarget) {
    closeMenu();
    return;
  }
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = { ...headingMenuPosition(event), spaceId: id, anchor: event.currentTarget as HTMLElement, cardMenu: true };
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
  menu.value = {
    ...headingMenuPosition(event),
    spaceId: (pipMountTarget.value?.contains(anchor) ? pipSpaceId.value : activeSpace.value?.id) ?? "",
    anchor,
    cardMenu: false,
  };
}

function openStageBlankMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest(".space-card, button, input, textarea")) return;
  openHeaderMenu(event);
}

watch(pipSpaceId, () => {
  if (menu.value?.anchor && menu.value.anchor.ownerDocument !== document) closeMenu();
});

function closeMenu(): void {
  menu.value = null;
}

function handleMenuSelect(key: string): void {
  const current = menu.value;
  if (!current) return;
  if (key === "color" || key === "max-columns" || key === "move-space") return;
  closeMenu();
  if (key === "create") {
    openCreateDialog();
    return;
  }
  if (key === "toggle-all-collapsed") {
    const nextCollapsed = !allCollapsed.value;
    if (nextCollapsed) {
      for (const space of props.spaces) {
        if (!isSpaceCollapsed(space)) markCardClosing(space.id);
      }
    } else {
      for (const space of props.spaces) clearCardClosing(space.id);
    }
    emit("toggleAllCollapsed", nextCollapsed);
    return;
  }
  if (key.startsWith("max-columns:")) {
    const count = Number(key.slice("max-columns:".length));
    if (Number.isInteger(count)) emit("updateMaxColumns", normalizeSpaceMaxColumns(count));
    return;
  }
  if (!current.cardMenu) {
    const targetId = current.spaceId;
    if (key === "paste" && targetId) void runPasteOnSpace(targetId, "paste");
    if (key === "smart-paste" && targetId) void runPasteOnSpace(targetId, "smart-paste");
    if (key === "guide" && current.anchor) emit("guide", "workspace", current.anchor, true);
    return;
  }
  if (key === "toggle-pip") {
    void toggleSpacePip(current.spaceId);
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
  if (key === "edit") {
    openRenameDialog(current.spaceId);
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
  const colorChoice = parseCardColorMenuKey(key);
  if (colorChoice !== undefined) {
    emit("updateColor", current.spaceId, colorChoice);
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
  if (props.spaces.length <= 1 || (event.target as HTMLElement | null)?.closest("input, textarea, button")) {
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
  dragHoverCardId.value = null;
  spaceDragScroll.reset();
}

function handleCardDragOver(event: DragEvent, id: string): void {
  if (draggedSpaceId.value) {
    if (draggedSpaceId.value === id) return;
    event.preventDefault();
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
}

function handleCardDrop(event: DragEvent, id: string): void {
  const dragId = draggedSpaceId.value;
  dragHoverCardId.value = null;
  spaceDragScroll.reset();
  if (dragId) {
    if (dragId === id) return;
    event.preventDefault();
    event.stopPropagation();
    const insertBefore = isGroupDropBefore(event, ".space-card", ".space-card-head");
    const column = columnGroups.value.findIndex((items) => items.some((space) => space.id === id));
    if (effectiveColumnCount.value === 1 && !props.columnLayouts?.["1"]) emit("reorder", dragId, id, insertBefore);
    else moveSpaceToColumn(dragId, column, id, insertBefore);
    return;
  }
  const todoPayload = event.dataTransfer?.getData("application/x-todo-id");
  if (todoPayload) {
    event.preventDefault();
    event.stopPropagation();
    clearCardClosing(id);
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
  clearCardClosing(id);
  emit("update", id, appendContinuingListFormat(space.lines, text));
  if (isSpaceCollapsed(space)) emit("toggleCollapse", id, false);
}

function handleColumnDragOver(event: DragEvent): void {
  const column = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!column) return;
  if (draggedSpaceId.value || dragHoverCardId.value) {
    spaceDragScroll.update(column, event.clientY);
  }
}

function moveSpaceToColumn(dragId: string, column: number, anchorId: string | null, insertBefore: boolean): void {
  const items = columnGroups.value.flatMap((spaces, index) => spaces.map((space) => ({ id: space.id, column: index })));
  const next = assignColumn(items, dragId, column, anchorId, insertBefore);
  emit("updateColumnLayout", effectiveColumnCount.value, next);
}

function handleColumnDrop(event: DragEvent, column: number): void {
  spaceDragScroll.reset();
  const dragId = draggedSpaceId.value;
  if (!dragId) return;
  event.preventDefault();
  event.stopPropagation();
  moveSpaceToColumn(dragId, column, null, false);
}

function handlePanelTodoDragLeave(event: DragEvent): void {
  const next = event.relatedTarget;
  const scope = event.currentTarget;
  if (next instanceof Node && scope instanceof Node && scope.contains(next)) return;
  spaceDragScroll.stop();
}
</script>

<template>
  <section
    ref="panelRef"
    class="panel space-panel"
    :class="{
      'is-focus-mode': Boolean(focusedSpace),
      'is-focus-morphing': isFocusMorphing,
    }"
    :aria-label="uiText.space.panel"
    @dragleave="handlePanelTodoDragLeave"
    @drop.capture="dragHoverCardId = null"
  >
    <div class="panel-header desk-zone-heading" @contextmenu.stop.prevent="openHeaderMenu($event)">
      <h2><NIcon :component="DocumentTextOutline" /><span>{{ uiText.desk.notes }}</span></h2>
      <div class="header-actions" @contextmenu.stop>
        <button
          class="icon-button"
          type="button"
          data-testid="notebook-menu"
          :aria-label="uiText.space.menu"
          aria-haspopup="menu"
          :aria-expanded="Boolean(menu && !menu.cardMenu && !menuInPip)"
          :title="uiText.space.menu"
          @click.stop="openHeaderMenu"
        >
          <NIcon :component="Ellipsis" />
        </button>
      </div>
    </div>

    <Transition name="space-focus-switch" @after-enter="handleFocusAfterEnter">
    <!-- Fullscreen Focus Mode -->
    <div
      v-if="focusedSpace"
      key="focus"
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
        <span v-if="focusedSpace.backgroundColor" class="space-card-dot" aria-hidden="true" />

        <span class="space-card-title-group">
          <span class="space-card-title" :title="focusedSpace.title">{{ focusedSpace.title }}</span>
          <Smartphone
            v-if="focusedSpace.id === inboxNoteTarget"
            class="inbox-target-icon"
            :aria-label="uiText.app.inboxPair"
            :title="uiText.app.inboxPair"
            data-testid="inbox-note-indicator"
          />
        </span>
        <div class="space-card-actions" @click.stop @contextmenu.stop>
          <button
            v-if="pipSupported"
            class="icon-button space-card-action-btn space-card-pip-button"
            :class="{ 'is-pip-active': isSpacePoppedOut(focusedSpace.id) }"
            type="button"
            data-testid="space-pip-button"
            :aria-label="isSpacePoppedOut(focusedSpace.id) ? uiText.space.returnFromPopOut : uiText.space.popOut"
            :title="isSpacePoppedOut(focusedSpace.id) ? uiText.space.returnFromPopOut : uiText.space.popOut"
            :aria-pressed="isSpacePoppedOut(focusedSpace.id)"
            @mousedown.prevent
            @click="toggleSpacePip(focusedSpace.id)"
          >
            <NIcon :component="PictureInPicture2" />
          </button>
          <button
            class="icon-button space-card-action-btn"
            type="button"
            data-testid="space-exit-focus"
            :aria-label="uiText.common.exitFullscreen"
            :title="uiText.common.exitFullscreen"
            @mousedown.prevent
            @click="exitFocus"
          >
            <NIcon :component="Minimize2" />
          </button>
          <button
            class="icon-button space-card-action-btn space-card-paste-button"
            type="button"
            data-testid="space-card-paste-button"
            :aria-label="uiText.common.paste"
            :title="uiText.space.appendPaste"
            @mousedown.prevent
            @click="runPasteOnSpace(focusedSpace.id, 'paste')"
          >
            <NIcon :component="ClipboardOutline" />
          </button>
          <button
            class="icon-button space-card-action-btn"
            type="button"
            data-testid="space-card-menu-button"
            :aria-label="uiText.space.menu"
            aria-haspopup="menu"
            :aria-expanded="isCardMenuOpen(focusedSpace.id)"
            :title="uiText.space.menu"
            @mousedown.prevent
            @click="openCardMenu($event, focusedSpace.id)"
          >
            <NIcon :component="Ellipsis" />
          </button>
        </div>
      </div>

      <div class="space-focus-body">
        <button
          v-if="isSpacePoppedOut(focusedSpace.id)"
          type="button"
          class="space-pip-placeholder space-pip-placeholder--focus"
          data-testid="space-pip-placeholder"
          @click="closeSpacePip({ focusReturned: true })"
        >
          <NIcon class="space-pip-placeholder-icon" :component="PictureInPicture2" />
          <span class="space-pip-placeholder-text">{{ uiText.space.floatingPlaceholder }}</span>
        </button>
        <TextPanel
          v-else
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
      key="cards"
      class="space-cards-stage"
      :class="{ 'is-multi-column': effectiveColumnCount > 1 }"
      role="list"
      :aria-label="uiText.space.list"
      @contextmenu="openStageBlankMenu"
    >
      <div
        class="space-card-columns"
        :class="{ 'is-multi-column': effectiveColumnCount > 1 }"
        :style="{ '--space-columns': effectiveColumnCount }"
      >
        <div
          v-for="(column, colIndex) in columnGroups"
          :key="colIndex"
          :ref="(el) => setColumnElement(colIndex, el as Element | null)"
          class="space-card-column"
          @dragover.prevent="handleColumnDragOver"
          @drop="handleColumnDrop($event, colIndex)"
        >
            <article
              v-for="space in column"
              :key="space.id"
              class="space-card"
              :class="{
                'is-collapsed': isSpaceCollapsed(space) && !isSpacePoppedOut(space.id),
                'is-pip-popped': isSpacePoppedOut(space.id),
                'is-active': space.id === activeSpaceId,
                'has-card-color': Boolean(space.backgroundColor),
                'is-menu-selected': isCardMenuOpen(space.id),
                'is-dragging': draggedSpaceId === space.id,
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
                :draggable="spaces.length > 1"
                @contextmenu.stop.prevent="openCardMenu($event, space.id)"
                @dragstart="handleCardDragStart($event, space.id)"
                @dragend="handleCardDragEnd"
              >
                <button
                  type="button"
                  class="space-collapse-button icon-button"
                  :class="{ 'is-collapsed': isSpaceCollapsed(space) && !isSpacePoppedOut(space.id) }"
                  :aria-label="isSpaceCollapsed(space) ? uiText.space.expandCard : uiText.space.collapseCard"
                  :aria-expanded="!isSpaceCollapsed(space) || isSpacePoppedOut(space.id)"
                  @mousedown.prevent
                  @click.stop="toggleCardCollapse(space)"
                >
                  <NIcon :component="ChevronDownOutline" />
                </button>

                <span v-if="space.backgroundColor" class="space-card-dot" aria-hidden="true" />

                <span class="space-card-title-group">
                  <span class="space-card-title" :title="space.title">{{ space.title }}</span>
                  <Smartphone
                    v-if="space.id === inboxNoteTarget"
                    class="inbox-target-icon"
                    :aria-label="uiText.app.inboxPair"
                    :title="uiText.app.inboxPair"
                    data-testid="inbox-note-indicator"
                  />
                </span>

                <div class="space-card-actions" @click.stop @contextmenu.stop>
                  <button
                    v-if="pipSupported"
                    class="icon-button space-card-action-btn space-card-pip-button"
                    :class="{ 'is-pip-active': isSpacePoppedOut(space.id) }"
                    type="button"
                    data-testid="space-pip-button"
                    :aria-label="isSpacePoppedOut(space.id) ? uiText.space.returnFromPopOut : uiText.space.popOut"
                    :title="isSpacePoppedOut(space.id) ? uiText.space.returnFromPopOut : uiText.space.popOut"
                    :aria-pressed="isSpacePoppedOut(space.id)"
                    @mousedown.prevent
                    @click="toggleSpacePip(space.id)"
                  >
                    <NIcon :component="PictureInPicture2" />
                  </button>
                  <button
                    v-if="!isSpacePoppedOut(space.id)"
                    class="icon-button space-card-action-btn space-focus-button"
                    type="button"
                    data-testid="space-focus-button"
                    :aria-label="uiText.common.fullscreen"
                    :title="uiText.common.fullscreen"
                    @mousedown.prevent
                    @click="enterFocus(space.id)"
                  >
                    <NIcon :component="Maximize2" />
                  </button>
                  <button
                    class="icon-button space-card-action-btn space-card-paste-button"
                    type="button"
                    data-testid="space-card-paste-button"
                    :aria-label="uiText.common.paste"
                    :title="uiText.space.appendPaste"
                    @mousedown.prevent
                    @click="runPasteOnSpace(space.id, 'paste')"
                  >
                    <NIcon :component="ClipboardOutline" />
                  </button>
                  <button
                    class="icon-button space-card-action-btn"
                    type="button"
                    data-testid="space-card-menu-button"
                    :aria-label="uiText.space.menu"
                    aria-haspopup="menu"
                    :aria-expanded="isCardMenuOpen(space.id)"
                    :title="uiText.space.menu"
                    @mousedown.prevent
                    @click="openCardMenu($event, space.id)"
                  >
                    <NIcon :component="Ellipsis" />
                  </button>
                </div>
              </div>

              <div class="space-card-preview-shell">
                <div class="space-card-preview-clip">
                  <div
                    class="space-card-preview"
                    :class="{ 'is-empty': !getSpacePreview(space) }"
                    @click="expandAndFocusCard(space)"
                  >
                    {{ getSpacePreview(space) || uiText.space.emptyPreview }}
                  </div>
                </div>
              </div>

              <div class="space-card-body-shell">
                <div class="space-card-body-clip">
                  <div
                    v-if="isSpacePoppedOut(space.id)"
                    class="space-card-body space-card-body--pip"
                    @pointerdown="space.id !== activeSpaceId && emit('activate', space.id)"
                  >
                    <button
                      type="button"
                      class="space-pip-placeholder"
                      data-testid="space-pip-placeholder"
                      @click="closeSpacePip({ focusReturned: true })"
                    >
                      <NIcon class="space-pip-placeholder-icon" :component="PictureInPicture2" />
                      <span class="space-pip-placeholder-text">{{ uiText.space.floatingPlaceholder }}</span>
                    </button>
                  </div>
                  <div
                    v-else-if="!isSpaceCollapsed(space) || closingSpaceIds.has(space.id)"
                    class="space-card-body"
                    :style="getCardBodyStyle(space)"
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
                      auto-grow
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
                </div>
              </div>
            </article>
        </div>
      </div>
    </div>
    </Transition>

    <SpaceRenameDialog
      ref="renameDialogRef"
      :language="props.language"
      :spaces="props.spaces"
      @confirm="handleDialogConfirm"
      @cancel="handleDialogCancel"
    />

    <ContextMenu
      v-if="menu"
      :to="menuInPip ? pipMountTarget?.ownerDocument.body : undefined"
      :x="menu.x"
      :y="menu.y"
      :options="menuOptions"
      :polish-labels="true"
      @select="handleMenuSelect"
      @clickoutside="exclusiveMenu.handleClickOutside"
    />

    <Teleport v-if="pipSpace && pipMountTarget" :to="pipMountTarget">
      <div
        class="space-pip-shell"
        :class="{ 'has-card-color': Boolean(pipSpace.backgroundColor) }"
        :style="pipSpace.backgroundColor ? { '--space-card-color': pipSpace.backgroundColor } : undefined"
        :data-space-pip-id="pipSpace.id"
      >
        <header class="space-pip-head" @contextmenu.stop.prevent="openCardMenu($event, pipSpace.id)">
          <span v-if="pipSpace.backgroundColor" class="space-card-dot" aria-hidden="true" />
          <span class="space-card-title-group">
            <span class="space-card-title" :title="pipSpace.title">{{ pipSpace.title }}</span>
            <Smartphone
              v-if="pipSpace.id === inboxNoteTarget"
              class="inbox-target-icon"
              :aria-label="uiText.app.inboxPair"
              :title="uiText.app.inboxPair"
              data-testid="inbox-note-indicator"
            />
          </span>
          <div class="space-card-actions" @click.stop @contextmenu.stop>
            <button
              class="icon-button space-card-action-btn space-card-pip-button is-pip-active"
              type="button"
              data-testid="space-pip-return-button"
              :aria-label="uiText.space.returnFromPopOut"
              :title="uiText.space.returnFromPopOut"
              @mousedown.prevent
              @click="closeSpacePip({ focusReturned: true })"
            >
              <NIcon :component="PictureInPicture2" />
            </button>
            <button
              class="icon-button space-card-action-btn"
              type="button"
              data-testid="space-pip-paste-button"
              :aria-label="uiText.common.paste"
              :title="uiText.space.appendPaste"
              @mousedown.prevent
              @click="runPasteOnSpace(pipSpace.id, 'paste')"
            >
              <NIcon :component="ClipboardOutline" />
            </button>
            <button
              class="icon-button space-card-action-btn"
              type="button"
              data-testid="space-pip-menu-button"
              :aria-label="uiText.space.menu"
              aria-haspopup="menu"
              :aria-expanded="isCardMenuOpen(pipSpace.id, true)"
              :title="uiText.space.menu"
              @mousedown.prevent
              @click="openCardMenu($event, pipSpace.id)"
            >
              <NIcon :component="Ellipsis" />
            </button>
          </div>
        </header>
        <div class="space-pip-body" @contextmenu="openHeaderMenu">
          <TextPanel
            ref="pipTextPanelRef"
            :key="`pip-${pipSpace.id}`"
            class="space-text-panel"
            :title-id="`space-pip-${pipSpace.id}-title`"
            :title="pipSpace.title"
            delegate-blank-context-menu
            @blank-context-menu="openHeaderMenu"
            :lines="pipSpace.lines"
            :placeholder="uiText.desk.notesEmpty"
            :language="props.language"
            hide-header
            @title-update="(_titleId, title) => pipSpace && handleRename(pipSpace.id, title)"
            @update="(lines) => pipSpace && handleUpdate(pipSpace.id, lines)"
            @focus="emit('activate', pipSpace.id)"
            :polish="props.polish"
            @polish-message="(phase, message) => emit('polishMessage', phase, message, pipSpace ? findSpaceCardElement(pipSpace.id) : undefined)"
            @blur="emit('blur')"
          />
        </div>
      </div>
    </Teleport>
  </section>
</template>
