<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  RefreshCw as SyncOutline,
  CircleHelp as HelpCircleOutline,
  Search as SearchOutline,
} from "lucide-vue-next";
import { NIcon } from "naive-ui";
import { ImagesAreaIcon, QuickAreaIcon, RemindersAreaIcon, NotesAreaIcon } from "../utils/areaIcons";
import ContextMenu from "./ContextMenu.vue";
import { createExclusiveContextMenu } from "../utils/contextMenu";
import { renderIcon } from "../utils/dropdownIcons";
import { installScrollActivity } from "../utils/scrollActivity";
import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";
import type { AppLanguage, ZoneVisibility } from "../types";
import {
  DEFAULT_LANGUAGE,
  WORKBENCH_COLLAPSED_FIXED_LABELS_BY_LANGUAGE,
  getDefaultTitles,
  getIconHeadingText,
  getUiText,
} from "../state/i18n";
import {
  LEGACY_WORKBENCH_WIDTH_STORAGE_KEY,
  WORKBENCH_WIDTH_STORAGE_KEY,
  workbenchWidthStorageKey,
} from "../state/layoutPrefs";

const props = withDefaults(defineProps<{
  title: string;
  saveStatusLabel: string;
  crowded?: boolean;
  language?: AppLanguage;
  assetsTitle?: string;
  notesTitle?: string;
  slogan?: string;
  imagePreviewOpen?: boolean;
  zoneVisibility?: ZoneVisibility;
  /** 区域尺寸按工作区独立存储；缺省回落到旧的共享键（兼容无工作区上下文的挂载）。 */
  workspaceId?: string;
  zoneWidthRatios?: number[];
  /** 手机速记手动同步：当前工作区已配对才渲染顶栏按钮；in-flight 时旋转禁用。 */
  inboxSyncEnabled?: boolean;
  inboxSyncing?: boolean;
}>(), {
  crowded: false,
  language: DEFAULT_LANGUAGE,
  assetsTitle: "",
  notesTitle: "",
  slogan: "",
  imagePreviewOpen: false,
  zoneVisibility: () => ({ assets: true, notes: true, tasks: true, workspace: true }),
  workspaceId: "",
  inboxSyncEnabled: false,
  inboxSyncing: false,
});

// Collapsed-rail labels per zone. Assets and notes follow their editable area
// titles; tasks and workspace use fixed labels (they hold multiple lists/spaces
// with no single heading).
const zoneLabels = computed<readonly string[]>(() => {
  const defaults = getDefaultTitles(props.language);
  const fixed = WORKBENCH_COLLAPSED_FIXED_LABELS_BY_LANGUAGE[props.language];
  return [
    getIconHeadingText(props.assetsTitle || defaults["image-title"], "image"),
    getIconHeadingText(props.notesTitle || defaults["quick-title"], "quick"),
    fixed.tasks,
    fixed.workspace,
  ];
});

const uiText = computed(() => getUiText(props.language));
const searchShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
const expandHint = computed(() => (props.language === "en" ? "Click to expand" : "点击展开"));

const emit = defineEmits<{
  syncInbox: [];
  randomTip: [anchor: HTMLElement];
  openCommandPalette: [];
}>();

defineSlots<{
  "workspace-trigger"?: () => unknown;
  status?: () => unknown;
  actions?: () => unknown;
  assets?: () => unknown;
  notes?: () => unknown;
  tasks?: () => unknown;
  workspace?: () => unknown;
}>();

const headerMenu = ref<{ x: number; y: number; anchor: HTMLElement } | null>(null);
const exclusiveHeaderMenu = createExclusiveContextMenu(() => { headerMenu.value = null; });
const headerMenuOptions = computed(() => [{ label: uiText.value.common.tips, key: "guide", icon: renderIcon(HelpCircleOutline) }]);
function openHeaderContextMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea, a, [role=button], [contenteditable]")) return;
  event.preventDefault();
  event.stopPropagation();
  exclusiveHeaderMenu.notifyOpen(event, { replacingExistingMenu: Boolean(headerMenu.value) });
  headerMenu.value = { x: event.clientX, y: event.clientY, anchor: event.currentTarget as HTMLElement };
}
function selectHeaderMenu(key: string): void {
  const anchor = headerMenu.value?.anchor;
  headerMenu.value = null;
  if (key === "guide" && anchor) emit("randomTip", anchor);
}

const DESKTOP_RESIZE_BREAKPOINT = 1180;
const WORKBENCH_HEADER_STORAGE_KEY = "mini-desk-workbench-header-hidden";
const LEGACY_WORKBENCH_HEADER_STORAGE_KEY = "todo-board-workbench-header-hidden";
// Default zone widths: images, quick actions, reminders, and notes.
const DEFAULT_COLUMN_WEIGHTS = [0.15, 0.26, 0.26, 0.33] as const;
const MIN_COLUMN_WIDTHS = [100, 100, 100, 100] as const;
// Canonical zone order matches DEFAULT_COLUMN_WEIGHTS / MIN_COLUMN_WIDTHS indices.
const ZONE_INDEX = { assets: 0, notes: 1, tasks: 2, workspace: 3 } as const;
const CANONICAL_ZONE_ORDER = [0, 1, 2, 3];
const DEFAULT_GRID_GAP = 14;
const DEFAULT_GRID_PADDING_X = 14;
const DEFAULT_GRID_PADDING_Y = 14;
// When only the image zone is visible, keep it narrow on the left and leave the
// rest of the board empty as a preview area instead of stretching it to 100%.
const SOLO_ASSETS_WIDTH_RATIO = 0.15;
const DEFAULT_IMAGE_PREVIEW_TOP = 52;
const RESIZE_STEP = 24;
// Floor a zone can be dragged down to once it passes its minimum width.
// Below it the zone collapses to a vertical title rail and content is hidden.
const COLLAPSED_COLUMN_WIDTH = 44;

const gridRef = ref<HTMLElement | null>(null);
let gridResizeObserver: ResizeObserver | undefined;
let gridResizeFrame: number | undefined;
let observedGridWidth = 0;
// 隐藏态必须在首帧渲染前就位：若先按 false 渲染、再在 onMounted 里隐藏，
// header 的 200ms 离场过渡会把导航栏画在屏幕上（刷新闪现）。
// readStoredHeaderHidden 是函数声明，提升后可在此直接调用。
const HEADER_PEEK_POPUP_SELECTOR = "[data-header-peek-popup], .header-peek-popup";
const headerRef = ref<HTMLElement | null>(null);
const headerHidden = ref(readStoredHeaderHidden());
const headerPeek = ref(false);
let headerPeekTimer: number | undefined;
let headerPeekClickCheckTimer: number | undefined;
let headerPopupHovered = false;
let peekListenersAttached = false;

function hasBlockingHeaderModal(): boolean {
  return Boolean(document.querySelector(".gif-theme-custom-modal"));
}

function isHeaderPeekTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (headerRef.value?.contains(target)) return true;
  if (target.closest(HEADER_PEEK_POPUP_SELECTOR)) return true;
  return false;
}

function clearHeaderPeekTimer(): void {
  window.clearTimeout(headerPeekTimer);
  headerPeekTimer = undefined;
}

function clearHeaderPeekClickCheck(): void {
  window.clearTimeout(headerPeekClickCheckTimer);
  headerPeekClickCheckTimer = undefined;
}

function startHeaderPeek(): void {
  clearHeaderPeekTimer();
  clearHeaderPeekClickCheck();
  if (!headerHidden.value || headerPeek.value) return;
  headerPeekTimer = window.setTimeout(() => {
    headerPeekTimer = undefined;
    headerPeek.value = true;
  }, 200);
}

function scheduleHideHeaderPeek(reset = true): void {
  if (!headerHidden.value) return;
  if (!headerPeek.value) {
    clearHeaderPeekTimer();
    return;
  }
  if (headerPopupHovered || hasBlockingHeaderModal()) {
    clearHeaderPeekTimer();
    return;
  }
  if (!reset && headerPeekTimer !== undefined) return;
  clearHeaderPeekTimer();
  headerPeekTimer = window.setTimeout(() => {
    headerPeekTimer = undefined;
    if (headerPopupHovered || hasBlockingHeaderModal()) return;
    headerPeek.value = false;
  }, 500);
}

function stopHeaderPeek(event?: MouseEvent): void {
  if (event && isHeaderPeekTarget(event.relatedTarget)) {
    clearHeaderPeekTimer();
    return;
  }
  scheduleHideHeaderPeek(true);
}

function handleHeaderPopupEnter(): void {
  headerPopupHovered = true;
  clearHeaderPeekTimer();
  clearHeaderPeekClickCheck();
}

function handleHeaderPopupLeave(event?: MouseEvent): void {
  headerPopupHovered = false;
  if (event && isHeaderPeekTarget(event.relatedTarget)) {
    clearHeaderPeekTimer();
    return;
  }
  scheduleHideHeaderPeek(true);
}

function handlePeekDocumentHover(event: Event): void {
  if (!headerHidden.value || !headerPeek.value) return;
  if (isHeaderPeekTarget(event.target)) {
    clearHeaderPeekTimer();
    clearHeaderPeekClickCheck();
    return;
  }
  scheduleHideHeaderPeek(false);
}

function handlePeekDocumentClick(event: MouseEvent): void {
  if (!headerHidden.value || !headerPeek.value || event.detail === 0) return;
  clearHeaderPeekClickCheck();
  const { clientX, clientY } = event;
  headerPeekClickCheckTimer = window.setTimeout(() => {
    headerPeekClickCheckTimer = undefined;
    if (!headerHidden.value || !headerPeek.value) return;
    if (typeof document.elementFromPoint !== "function") return;
    const underPointer = document.elementFromPoint(clientX, clientY);
    if (isHeaderPeekTarget(underPointer)) {
      clearHeaderPeekTimer();
    } else {
      scheduleHideHeaderPeek(false);
    }
  }, 50);
}

function handlePeekDocumentMouseLeave(): void {
  headerPopupHovered = false;
  scheduleHideHeaderPeek(true);
}

function setPeekListeners(active: boolean): void {
  if (active === peekListenersAttached) return;
  peekListenersAttached = active;
  if (active) {
    document.addEventListener("mouseover", handlePeekDocumentHover, true);
    document.addEventListener("pointermove", handlePeekDocumentHover, true);
    document.addEventListener("click", handlePeekDocumentClick, true);
    document.documentElement.addEventListener("mouseleave", handlePeekDocumentMouseLeave);
  } else {
    headerPopupHovered = false;
    clearHeaderPeekClickCheck();
    document.removeEventListener("mouseover", handlePeekDocumentHover, true);
    document.removeEventListener("pointermove", handlePeekDocumentHover, true);
    document.removeEventListener("click", handlePeekDocumentClick, true);
    document.documentElement.removeEventListener("mouseleave", handlePeekDocumentMouseLeave);
  }
}

watch(() => headerHidden.value && headerPeek.value, (active) => setPeekListeners(active));
const showEmptyWorkbench = computed(() => props.crowded && headerHidden.value && !Object.values(props.zoneVisibility).some(Boolean));
const columnWidths = ref<number[]>([]);
let usingDefaultWidths: boolean | undefined;
let visibilityAnimations: Animation[] = [];
let visibilityOverlays: HTMLElement[] = [];
let visibilityGeneration = 0;

function stopVisibilityAnimation(): void {
  visibilityGeneration++;
  visibilityAnimations.forEach((animation) => animation.cancel());
  visibilityAnimations = [];
  visibilityOverlays.forEach((overlay) => overlay.remove());
  visibilityOverlays = [];
}
const gridGap = ref(DEFAULT_GRID_GAP);
const gridPadding = ref({
  top: DEFAULT_GRID_PADDING_Y,
  right: DEFAULT_GRID_PADDING_X,
  bottom: DEFAULT_GRID_PADDING_Y,
  left: DEFAULT_GRID_PADDING_X,
});
const activeResize = ref<{ index: number; startX: number; startWidths: number[]; trailing?: boolean } | null>(null);
// True while the board is showing only the assets zone. Lets a solo layout keep
// a user-adjusted width across window resizes (instead of snapping back to the
// 10% default on every refresh); reset whenever we leave solo mode.
const soloAssetsEngaged = ref(false);

// Visible (active) zones drive the rendered grid. Hidden zones drop out of the
// grid entirely (no track, no resizer); the remaining zones re-fit the width.
const activeIndices = computed<number[]>(() => {
  const visibility = [
    props.zoneVisibility.assets,
    props.zoneVisibility.notes,
    props.zoneVisibility.tasks,
    props.zoneVisibility.workspace,
  ];
  return CANONICAL_ZONE_ORDER.filter((index) => visibility[index]);
});
const activeWeights = computed(() => activeIndices.value.map((index) => DEFAULT_COLUMN_WEIGHTS[index]));
const activeMins = computed(() => activeIndices.value.map((index) => MIN_COLUMN_WIDTHS[index]));

const gridTemplateColumns = computed(() =>
  columnWidths.value.length === activeMins.value.length && activeMins.value.length > 0
    ? columnWidths.value.map((width) => `${Math.round(width)}px`).join(" ")
    : undefined,
);

const gridStyle = computed(() => ({
  "--workbench-default-columns": DEFAULT_COLUMN_WEIGHTS.map((weight) => `minmax(100px, ${weight}fr)`).join(" "),
  ...(gridTemplateColumns.value ? { gridTemplateColumns: gridTemplateColumns.value } : {}),
}));

// A zone collapses to its vertical title rail once its width drops below the
// column minimum: content is hidden and only the title remains visible. Indexed
// by canonical zone (always length 4) so template sections can look up directly.
const zoneCollapsed = computed<boolean[]>(() => {
  const widths = columnWidths.value;
  const mins = activeMins.value;
  const indices = activeIndices.value;
  if (widths.length !== mins.length || widths.length !== indices.length) {
    return CANONICAL_ZONE_ORDER.map(() => false);
  }
  const collapsedByCanonical = new Map<number, boolean>();
  indices.forEach((canonicalIndex, pos) => {
    collapsedByCanonical.set(canonicalIndex, widths[pos] < mins[pos]);
  });
  return CANONICAL_ZONE_ORDER.map((canonicalIndex) => collapsedByCanonical.get(canonicalIndex) ?? false);
});


const resizeHandleStyles = computed(() => {
  if (columnWidths.value.length !== activeMins.value.length) return [];
  const widths = columnWidths.value;
  const handles: Array<{
    style: Record<string, string>;
    column: number;
    trailing: boolean;
    label: string;
  }> = [];
  let cumulativeWidth = 0;
  // Inter-column resizers: one per gap between adjacent visible columns.
  widths.slice(0, -1).forEach((width, index) => {
    cumulativeWidth += width;
    const left = gridPadding.value.left + cumulativeWidth + gridGap.value * index + gridGap.value / 2;
    handles.push({
      style: {
        left: `${Math.round(left)}px`,
        top: `${gridPadding.value.top}px`,
        bottom: `${gridPadding.value.bottom}px`,
      },
      column: index,
      trailing: false,
      label: `调整区域宽度 ${index + 1}`,
    });
  });
  // Trailing resizer on the right edge of a solo assets zone: there is no right
  // neighbor to absorb the space, so dragging it widens/narrows the column
  // against the empty area instead.
  if (activeIndices.value.length === 1 && activeIndices.value[0] === ZONE_INDEX.assets) {
    cumulativeWidth += widths[widths.length - 1];
    const gapFactor = widths.length - 1;
    const left = gridPadding.value.left + cumulativeWidth + gridGap.value * gapFactor + gridGap.value / 2;
    handles.push({
      style: {
        left: `${Math.round(left)}px`,
        top: `${gridPadding.value.top}px`,
        bottom: `${gridPadding.value.bottom}px`,
      },
      column: widths.length - 1,
      trailing: true,
      label: "调整图片区域宽度",
    });
  }
  return handles;
});

function readPixel(value: string, fallback: number): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** 区域尺寸的存储键按工作区隔离（见 state/layoutPrefs.ts）。 */
function widthStorageKey(): string {
  return workbenchWidthStorageKey(props.workspaceId);
}

function readStoredColumnWidths(expectedLength: number = MIN_COLUMN_WIDTHS.length): number[] | undefined {
  if (typeof localStorage === "undefined") return undefined;
  try {
    // Named workspaces read only their own preference. Shared legacy keys are
    // reserved for mounts without workspace context, never implicit defaults.
    const raw = props.workspaceId
      ? localStorage.getItem(widthStorageKey())
      : localStorage.getItem(WORKBENCH_WIDTH_STORAGE_KEY) ?? localStorage.getItem(LEGACY_WORKBENCH_WIDTH_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : props.zoneWidthRatios?.map((ratio) => ratio * 10000);
    if (!Array.isArray(parsed) || parsed.length !== expectedLength) return undefined;
    const widths = parsed.map((value) => Number(value));
    return widths.every((value) => Number.isFinite(value) && value > 0) ? widths : undefined;
  } catch {
    return undefined;
  }
}

function persistColumnWidths(widths: number[]): void {
  usingDefaultWidths = false;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(widthStorageKey(), JSON.stringify(widths.map((width) => Math.round(width))));
  } catch {
    // Layout persistence is optional; storage may be unavailable in restricted contexts.
  }
}

function readStoredHeaderHidden(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return (localStorage.getItem(WORKBENCH_HEADER_STORAGE_KEY) ?? localStorage.getItem(LEGACY_WORKBENCH_HEADER_STORAGE_KEY)) === "true";
  } catch {
    return false;
  }
}

function persistHeaderHidden(hidden: boolean): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(WORKBENCH_HEADER_STORAGE_KEY, hidden ? "true" : "false");
  } catch {
    // Header visibility persistence is optional when storage is unavailable.
  }
}

function readGridMetrics(): { rect: DOMRect; contentWidth: number } | undefined {
  const grid = gridRef.value;
  if (!grid) return undefined;
  const rect = grid.getBoundingClientRect();
  if (rect.width <= 0) return undefined;
  const style = getComputedStyle(grid);
  const gap = readPixel(style.columnGap || style.gap, DEFAULT_GRID_GAP);
  const padding = {
    top: readPixel(style.paddingTop, DEFAULT_GRID_PADDING_Y),
    right: readPixel(style.paddingRight, DEFAULT_GRID_PADDING_X),
    bottom: readPixel(style.paddingBottom, DEFAULT_GRID_PADDING_Y),
    left: readPixel(style.paddingLeft, DEFAULT_GRID_PADDING_X),
  };
  gridGap.value = gap;
  gridPadding.value = padding;
  // Gaps sit between adjacent visible columns only.
  const gapCount = Math.max(0, activeMins.value.length - 1);
  return {
    rect,
    contentWidth: Math.max(0, rect.width - padding.left - padding.right - gap * gapCount),
  };
}

// Splits `width` across columns in proportion to `weights`, flooring any column
// that would land below its minimum at that minimum and re-splitting the rest
// among the remaining columns (water-filling). The weights describe the FULL
// on-screen column width — divider line to divider line — so the default proportions and user-dragged ratios both hold at any window size. With the
// 1180px desktop breakpoint and the 100px minimums the floor never fires in
// practice; it only keeps the min-width contract intact for narrower mounts.
function splitWidthByWeights(
  width: number,
  weights: readonly number[],
  mins: readonly number[],
): number[] {
  const widths = weights.map(() => 0);
  let pending = weights.map((_, index) => index);
  let budget = width;
  while (pending.length > 0) {
    const weightSum = pending.reduce((sum, index) => sum + weights[index], 0);
    const shares = pending.map((index) => (budget * weights[index]) / weightSum);
    const floored = pending.findIndex((index, position) => shares[position] < mins[index]);
    if (floored < 0) {
      pending.forEach((index, position) => {
        widths[index] = shares[position];
      });
      break;
    }
    const pinned = pending[floored];
    widths[pinned] = mins[pinned];
    budget -= mins[pinned];
    pending = pending.filter((index) => index !== pinned);
  }
  return widths;
}

// Allocate from the outer grid edges and divider centers, then convert those
// visible spans back to CSS track widths by removing padding and half-gaps.
function defaultColumnWidths(totalWidth: number, mins: readonly number[], weights: readonly number[]): number[] {
  const last = mins.length - 1;
  const offsets = mins.map((_, index) =>
    (index === 0 ? gridPadding.value.left : gridGap.value / 2)
    + (index === last ? gridPadding.value.right : gridGap.value / 2),
  );
  const spans = splitWidthByWeights(totalWidth, weights, mins.map((min, index) => min + offsets[index]));
  return spans.map((span, index) => span - offsets[index]);
}

function fitColumnsToWidth(
  width: number,
  currentWidths?: readonly number[],
  mins: readonly number[] = MIN_COLUMN_WIDTHS,
  weights: readonly number[] = DEFAULT_COLUMN_WEIGHTS,
): number[] {
  if (width <= 0) return [];

  const hasCurrent = currentWidths?.length === mins.length;
  const collapsedFlags = mins.map((min, index) =>
    hasCurrent ? currentWidths![index] < min : false,
  );

  if (!collapsedFlags.some(Boolean)) {
    const minTotal = mins.reduce((sum, value) => sum + value, 0);
    if (width <= minTotal) {
      return [...mins];
    }
    // Existing widths act as the weights on a resize so the current on-screen
    // ratios survive; the defaults seed a fresh layout directly.
    return splitWidthByWeights(width, hasCurrent ? currentWidths! : weights, mins);
  }

  // Some zones are intentionally collapsed (below their minimum): pin them to the
  // rail width and split the freed space across the expanded zones by their widths.
  const collapsedCount = collapsedFlags.filter(Boolean).length;
  const collapsedTotal = COLLAPSED_COLUMN_WIDTH * collapsedCount;
  const visibleMinTotal = mins.reduce((sum, min, index) =>
    collapsedFlags[index] ? sum : sum + min, 0);
  if (width <= collapsedTotal + visibleMinTotal) {
    return mins.map((min, index) => (collapsedFlags[index] ? COLLAPSED_COLUMN_WIDTH : min));
  }
  const expandedIndices = mins.map((_, index) => index).filter((index) => !collapsedFlags[index]);
  const expandedWidths = splitWidthByWeights(
    width - collapsedTotal,
    expandedIndices.map((index) => currentWidths![index]),
    expandedIndices.map((index) => mins[index]),
  );
  return mins.map((min, index) =>
    collapsedFlags[index]
      ? COLLAPSED_COLUMN_WIDTH
      : expandedWidths[expandedIndices.indexOf(index)],
  );
}

function syncImagePreviewLeft(): void {
  const grid = gridRef.value;
  if (!grid) return;
  const metrics = readGridMetrics();
  const widths = columnWidths.value;
  const indices = activeIndices.value;
  if (metrics && widths.length === indices.length && widths.length > 0) {
    const contentLeft = metrics.rect.left + gridPadding.value.left;
    // Align the preview's left edge with the quick-actions (notes) zone's left
    // edge so the gap before it stays exposed as the drag strip. When notes is
    // hidden, fall back to the assets zone's right edge, else the grid's left.
    const notesPos = indices.indexOf(ZONE_INDEX.notes);
    if (notesPos >= 0) {
      const precedingWidth = widths.slice(0, notesPos).reduce((sum, value) => sum + value, 0);
      applyImagePreviewVars(contentLeft + precedingWidth + gridGap.value * notesPos);
      return;
    }
    const assetsPos = indices.indexOf(ZONE_INDEX.assets);
    if (assetsPos >= 0) {
      const upToAssets = widths.slice(0, assetsPos + 1).reduce((sum, value) => sum + value, 0);
      applyImagePreviewVars(contentLeft + upToAssets + gridGap.value * (assetsPos + 1));
      return;
    }
    applyImagePreviewVars(contentLeft);
    return;
  }
  const assets = grid.querySelector<HTMLElement>(".workbench-zone-assets");
  const fallbackRight = assets?.getBoundingClientRect().right;
  if (fallbackRight) applyImagePreviewVars(fallbackRight + gridGap.value);
}

function applyImagePreviewVars(notesLeft: number): void {
  document.documentElement.style.setProperty("--image-preview-left", `${Math.round(notesLeft)}px`);
}

function syncImagePreviewTop(): void {
  document.documentElement.style.setProperty("--image-preview-top", headerHidden.value ? "0px" : `${DEFAULT_IMAGE_PREVIEW_TOP}px`);
}

function refreshWorkbenchLayout(preserveVisibilityAnimation = false): void {
  if (!preserveVisibilityAnimation) stopVisibilityAnimation();
  syncImagePreviewTop();
  const metrics = readGridMetrics();
  if (!metrics) return;
  if (window.innerWidth <= DESKTOP_RESIZE_BREAKPOINT) {
    columnWidths.value = [];
    soloAssetsEngaged.value = false;
    void nextTick(syncImagePreviewLeft);
    return;
  }
  const mins = activeMins.value;
  const indices = activeIndices.value;
  // When only the image zone is visible, pin it to ~15% on the left and leave the
  // remaining width empty rather than letting the single column stretch full-width.
  if (indices.length === 1 && indices[0] === ZONE_INDEX.assets) {
    if (!soloAssetsEngaged.value) {
      // Just entered solo mode: reset to the default ratio.
      columnWidths.value = [Math.max(mins[0], Math.round(metrics.contentWidth * SOLO_ASSETS_WIDTH_RATIO))];
      soloAssetsEngaged.value = true;
    } else {
      // Already in solo mode (e.g. a window resize): keep the user-adjusted
      // width, only clamping it to the new content bounds.
      const current = columnWidths.value[0];
      const base = Number.isFinite(current) && current > 0
        ? current
        : Math.round(metrics.contentWidth * SOLO_ASSETS_WIDTH_RATIO);
      columnWidths.value = [Math.min(metrics.contentWidth, Math.max(COLLAPSED_COLUMN_WIDTH, base))];
    }
    void nextTick(syncImagePreviewLeft);
    return;
  }
  soloAssetsEngaged.value = false;
  const sourceWidths = columnWidths.value.length === mins.length ? columnWidths.value : readStoredColumnWidths(mins.length);
  if (usingDefaultWidths === undefined) usingDefaultWidths = !sourceWidths;
  columnWidths.value = sourceWidths && !usingDefaultWidths
    ? fitColumnsToWidth(metrics.contentWidth, sourceWidths, activeMins.value, activeWeights.value)
    : defaultColumnWidths(metrics.rect.width, activeMins.value, activeWeights.value);
  void nextTick(syncImagePreviewLeft);
}

function shrinkColumns(widths: number[], indices: number[], requestedShrink: number): { widths: number[]; actualShrink: number } {
  const nextWidths = [...widths];
  let remainingShrink = Math.max(0, requestedShrink);
  let actualShrink = 0;

  for (const index of indices) {
    if (remainingShrink <= 0) break;
    // Allow shrinking past the minimum all the way down to the collapsed rail
    // width so a zone can be dragged below its minimum and collapsed.
    const shrinkableWidth = Math.max(0, nextWidths[index] - COLLAPSED_COLUMN_WIDTH);
    const columnShrink = Math.min(shrinkableWidth, remainingShrink);
    nextWidths[index] -= columnShrink;
    remainingShrink -= columnShrink;
    actualShrink += columnShrink;
  }

  return { widths: nextWidths, actualShrink };
}

function applyResizeDelta(index: number, delta: number, startWidths: number[], trailing = false, persist = true): void {
  // Trailing edge (solo assets): no right neighbor absorbs the space, so the
  // column grows/shrinks directly against the empty area, clamped to
  // [collapsed rail, content width]. Width is session-only (solo resets to the
  // default ratio on reload), so it is not persisted.
  if (trailing) {
    const metrics = readGridMetrics();
    const maxWidth = metrics?.contentWidth ?? startWidths[index];
    const next = Math.min(maxWidth, Math.max(COLLAPSED_COLUMN_WIDTH, startWidths[index] + delta));
    if (columnWidths.value.length === 1 && columnWidths.value[0] === next) return;
    columnWidths.value = [next];
    syncImagePreviewLeft();
    return;
  }
  const nextWidths = [...startWidths];
  if (delta < 0) {
    const leftShrinkOrder = Array.from({ length: index + 1 }, (_, offset) => index - offset);
    const { widths, actualShrink } = shrinkColumns(startWidths, leftShrinkOrder, Math.abs(delta));
    Object.assign(nextWidths, widths);
    nextWidths[index + 1] = startWidths[index + 1] + actualShrink;
  } else {
    const rightShrinkOrder = Array.from({ length: startWidths.length - index - 1 }, (_, offset) => index + 1 + offset);
    const { widths, actualShrink } = shrinkColumns(startWidths, rightShrinkOrder, delta);
    Object.assign(nextWidths, widths);
    nextWidths[index] = startWidths[index] + actualShrink;
  }
  columnWidths.value = nextWidths;
  usingDefaultWidths = false;
  if (persist) persistColumnWidths(nextWidths);
  syncImagePreviewLeft();
}

let resizeFrame: number | undefined;
let pendingResizeX: number | undefined;

function flushResizeMove(): void {
  resizeFrame = undefined;
  const current = activeResize.value;
  const clientX = pendingResizeX;
  pendingResizeX = undefined;
  if (!current || clientX === undefined) return;
  applyResizeDelta(current.index, clientX - current.startX, current.startWidths, current.trailing, false);
}

function handleResizeMove(event: PointerEvent): void {
  if (!activeResize.value) return;
  pendingResizeX = event.clientX;
  if (resizeFrame === undefined) resizeFrame = window.requestAnimationFrame(flushResizeMove);
}

function finishResize(): void {
  if (resizeFrame !== undefined) window.cancelAnimationFrame(resizeFrame);
  resizeFrame = undefined;
  // Preserve the last pointer position even when release happens before the frame.
  flushResizeMove();
  if (activeResize.value && !activeResize.value.trailing) persistColumnWidths(columnWidths.value);
  activeResize.value = null;
  window.removeEventListener("pointermove", handleResizeMove);
  window.removeEventListener("pointerup", finishResize);
}

function startResize(event: PointerEvent, index: number, trailing = false): void {
  stopVisibilityAnimation();
  if (columnWidths.value.length !== activeMins.value.length) refreshWorkbenchLayout();
  if (columnWidths.value.length !== activeMins.value.length) return;
  event.preventDefault();
  activeResize.value = { index, startX: event.clientX, startWidths: [...columnWidths.value], trailing };
  window.addEventListener("pointermove", handleResizeMove);
  window.addEventListener("pointerup", finishResize);
}

function resizeWithKeyboard(event: KeyboardEvent, index: number, trailing = false): void {
  if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  stopVisibilityAnimation();
  if (columnWidths.value.length !== activeMins.value.length) return;
  event.preventDefault();
  applyResizeDelta(index, event.key === "ArrowRight" ? RESIZE_STEP : -RESIZE_STEP, columnWidths.value, trailing);
}

function expandZoneToDefault(canonicalIndex: number): void {
  const pos = activeIndices.value.indexOf(canonicalIndex);
  if (pos < 0) return;
  const widths = columnWidths.value;
  const mins = activeMins.value;
  if (widths.length !== mins.length) return;
  // Only collapsed zones (below their minimum) expand on click.
  if (widths[pos] >= mins[pos]) return;
  const metrics = readGridMetrics();
  if (!metrics) return;

  // Solo assets has no neighbors to fund an expansion; the empty area absorbs
  // it, so jump straight to the default ratio instead of the proportional fit
  // (which would otherwise fill the whole width for a single column).
  if (activeIndices.value.length === 1 && activeIndices.value[0] === ZONE_INDEX.assets) {
    const soloTarget = Math.max(mins[pos], Math.round(metrics.contentWidth * SOLO_ASSETS_WIDTH_RATIO));
    if (widths[pos] < soloTarget) {
      columnWidths.value = [soloTarget];
      syncImagePreviewLeft();
    }
    return;
  }

  // The zone returns to its default proportional width. Fund the growth from
  // expanded neighbors (proportional to their excess above the minimum); collapsed
  // neighbors stay collapsed and expanded neighbors never collapse as a side effect.
  const target = defaultColumnWidths(metrics.rect.width, mins, activeWeights.value)[pos];
  const grow = Math.max(0, target - widths[pos]);
  const fundable = mins.map((min, i) =>
    i === pos || widths[i] < min ? 0 : Math.max(0, widths[i] - min),
  );
  const fundableTotal = fundable.reduce((sum, value) => sum + value, 0);
  const actualGrow = Math.min(grow, fundableTotal);
  const nextWidths = [...widths];
  nextWidths[pos] = widths[pos] + actualGrow;
  if (fundableTotal > 0) {
    mins.forEach((min, i) => {
      if (i === pos || widths[i] < min) return;
      nextWidths[i] = widths[i] - (actualGrow * fundable[i]) / fundableTotal;
    });
  }
  columnWidths.value = nextWidths;
  persistColumnWidths(nextWidths);
  syncImagePreviewLeft();
}

defineExpose({
  revealZone(zone: keyof ZoneVisibility) {
    expandZoneToDefault(ZONE_INDEX[zone]);
  },
});

function resetColumnWidths(): void {
  stopVisibilityAnimation();
  const metrics = readGridMetrics();
  if (!metrics) return;
  if (activeIndices.value.length === 1 && activeIndices.value[0] === ZONE_INDEX.assets) {
    columnWidths.value = [Math.max(activeMins.value[0], Math.round(metrics.contentWidth * SOLO_ASSETS_WIDTH_RATIO))];
    syncImagePreviewLeft();
    return;
  }
  columnWidths.value = defaultColumnWidths(metrics.rect.width, activeMins.value, activeWeights.value);
  usingDefaultWidths = true;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(widthStorageKey());
    } catch {
      // ignore storage errors
    }
  }
  syncImagePreviewLeft();
}

function setHeaderHidden(hidden: boolean): void {
  clearHeaderPeekTimer();
  clearHeaderPeekClickCheck();
  headerPopupHovered = false;
  headerPeek.value = false;
  headerHidden.value = hidden;
  persistHeaderHidden(hidden);
  syncImagePreviewTop();
  void nextTick(refreshWorkbenchLayout);
}

// When the image preview opens, re-sync the preview's left edge to the current
// image-column width. Column widths only change through resize/expand/window
// resize (each of which already syncs), but a fresh sync on open guarantees the
// overlay starts exactly at the image list's right boundary even if the layout
// hasn't been touched since load.
watch(
  () => props.imagePreviewOpen,
  (open) => {
    if (open) void nextTick(syncImagePreviewLeft);
  },
);

// Capture the old layout before Vue removes a hidden zone. The departing
// zone remains as an inert visual copy while the real columns move into place.
watch(
  [activeIndices, () => props.workspaceId],
  ([indices, workspaceId], [previousIndices, previousWorkspaceId]) => {
    stopVisibilityAnimation();
    if (workspaceId !== previousWorkspaceId) return;
    const grid = gridRef.value;
    const animate = grid && window.innerWidth > DESKTOP_RESIZE_BREAKPOINT
      && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      && typeof Element.prototype.animate === "function";
    const names = ["assets", "notes", "tasks", "workspace"];
    const oldRects = new Map<number, DOMRect>();
    if (animate) {
      const gridRect = grid.getBoundingClientRect();
      previousIndices.forEach((index) => {
        const zone = grid.querySelector<HTMLElement>(`.workbench-zone-${names[index]}`);
        if (!zone) return;
        const rect = zone.getBoundingClientRect();
        oldRects.set(index, rect);
        if (!indices.includes(index) && rect.width > 0) {
          const computed = getComputedStyle(zone);
          const overlay = document.createElement("div");
          overlay.setAttribute("aria-hidden", "true");
          overlay.inert = true;
          Object.assign(overlay.style, {
            position: "absolute", left: `${rect.left - gridRect.left}px`,
            top: `${rect.top - gridRect.top}px`, width: `${rect.width}px`,
            height: `${rect.height}px`, margin: "0", pointerEvents: "none", zIndex: "4",
          });
          const copy = zone.cloneNode(true) as HTMLElement;
          Object.assign(copy.style, {
            width: "100%", height: "100%", margin: "0",
            paddingTop: computed.paddingTop,
            paddingRight: computed.paddingRight,
            paddingBottom: computed.paddingBottom,
            paddingLeft: computed.paddingLeft,
            borderInlineEnd: computed.borderInlineEnd,
          });
          overlay.appendChild(copy);
          grid.appendChild(overlay);
          visibilityOverlays.push(overlay);
        }
      });
    }
    const generation = visibilityGeneration;
    void nextTick(async () => {
      if (props.workspaceId !== workspaceId || generation !== visibilityGeneration) return;
      refreshWorkbenchLayout(true);
      await nextTick();
      if (!animate || generation !== visibilityGeneration) return;
      const options: KeyframeAnimationOptions = { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE };
      indices.forEach((index) => {
        const zone = grid.querySelector<HTMLElement>(`.workbench-zone-${names[index]}`);
        if (!zone) return;
        const rect = zone.getBoundingClientRect();
        const old = oldRects.get(index);
        if (rect.width <= 0) return;
        const frames = old
          ? [{ transformOrigin: "left center", transform: `translateX(${old.left - rect.left}px) scaleX(${old.width / rect.width})` }, { transformOrigin: "left center", transform: "translateX(0) scaleX(1)" }]
          : [{ opacity: 0, transformOrigin: "center", transform: "scaleX(0.08)" }, { opacity: 1, transformOrigin: "center", transform: "scaleX(1)" }];
        visibilityAnimations.push(zone.animate(frames, options));
      });
      visibilityOverlays.forEach((copy) => {
        const animation = copy.animate([
          { opacity: 1, transform: "scaleX(1)", transformOrigin: "center" },
          { opacity: 0, transform: "scaleX(0.08)", transformOrigin: "center" },
        ], options);
        visibilityAnimations.push(animation);
        animation.onfinish = () => { copy.remove(); visibilityOverlays = visibilityOverlays.filter((item) => item !== copy); };
      });
    });
  },
  { flush: "pre" },
);

// 切换工作区时区域尺寸跟着换：丢弃当前列宽，让布局按新工作区的存储宽度
// （或默认权重）重新拟合——每个空间的四区尺寸互不影响。
watch(
  () => [props.workspaceId, props.zoneWidthRatios],
  () => {
    stopVisibilityAnimation();
    columnWidths.value = [];
    usingDefaultWidths = undefined;
    soloAssetsEngaged.value = false;
    void nextTick(refreshWorkbenchLayout);
  },
);

function handleWindowResize(): void { refreshWorkbenchLayout(); }

let disposeScrollActivity: (() => void) | undefined;

onMounted(() => {
  exclusiveHeaderMenu.mount();
  if (gridRef.value) disposeScrollActivity = installScrollActivity(gridRef.value);
  if (gridRef.value && typeof ResizeObserver !== "undefined") {
    gridResizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width <= 0 || Math.abs(width - observedGridWidth) < 0.5) return;
      observedGridWidth = width;
      if (gridResizeFrame !== undefined) return;
      gridResizeFrame = window.requestAnimationFrame(() => {
        gridResizeFrame = undefined;
        refreshWorkbenchLayout();
      });
    });
    gridResizeObserver.observe(gridRef.value);
  }
  void nextTick(refreshWorkbenchLayout);
  window.addEventListener("resize", handleWindowResize);
});

onUnmounted(() => {
  setPeekListeners(false);
  clearHeaderPeekTimer();
  exclusiveHeaderMenu.unmount();
  stopVisibilityAnimation();
  disposeScrollActivity?.();
  gridResizeObserver?.disconnect();
  if (gridResizeFrame !== undefined) window.cancelAnimationFrame(gridResizeFrame);
  finishResize();
  window.removeEventListener("resize", handleWindowResize);
  document.documentElement.style.removeProperty("--image-preview-left");
  document.documentElement.style.removeProperty("--image-preview-top");
});
</script>

<template>
  <main class="workbench-shell">
    <ContextMenu v-if="headerMenu" :x="headerMenu.x" :y="headerMenu.y" :options="headerMenuOptions"
      @select="selectHeaderMenu" @clickoutside="exclusiveHeaderMenu.handleClickOutside"
      @mouseenter="handleHeaderPopupEnter" @mouseleave="handleHeaderPopupLeave" />
    <section class="workbench-main" :class="{ 'is-header-hidden': headerHidden }">
      <Transition name="workbench-header" :duration="MOTION_DURATION_MEDIUM">
        <header v-if="!headerHidden || headerPeek" ref="headerRef" class="workbench-command-bar" :class="{ 'is-peeking': headerHidden }" data-testid="workbench-command-bar" @mouseenter="startHeaderPeek" @mouseleave="stopHeaderPeek" @contextmenu="openHeaderContextMenu">
          <div class="workbench-title-group">
            <slot name="workspace-trigger">
              <span class="workbench-title-fallback">{{ title }}</span>
            </slot>
            <slot name="status">
              <span class="workbench-save-badge" data-testid="workbench-save-status">{{ saveStatusLabel }}</span>
            </slot>
            <p v-if="slogan" class="workbench-slogan">{{ slogan }}</p>
          </div>
          <div class="workbench-command-actions">
            <button
              type="button"
              class="workbench-search-trigger"
              data-testid="command-palette-trigger"
              :aria-label="uiText.desk.quickSearch"
              aria-haspopup="dialog"
              aria-keyshortcuts="Control+K Meta+K"
              :title="`${uiText.desk.quickSearch} (Ctrl/⌘ + K)`"
              @mousedown.prevent
              @click="emit('openCommandPalette')"
            >
              <NIcon :component="SearchOutline" :size="14" />
              <span class="workbench-search-placeholder">{{ uiText.desk.search }}</span>
              <kbd aria-hidden="true">{{ searchShortcut }}</kbd>
            </button>
            <button
              type="button"
              class="icon-button workbench-header-hide-button"
              data-testid="workbench-header-hide"
              :aria-label="headerHidden ? uiText.common.showHeader : uiText.common.hideHeader"
              :title="headerHidden ? uiText.common.showHeader : uiText.common.hideHeader"
              :aria-expanded="!headerHidden"
              @click="setHeaderHidden(!headerHidden)"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path :d="headerHidden ? 'M5 10 L10.6 13.25 Q12 14.15 13.4 13.25 L19 10' : 'M5 14 L10.6 10.75 Q12 9.85 13.4 10.75 L19 14'" stroke-width="1.4" vector-effect="non-scaling-stroke" />
              </svg>
            </button>
            <!-- 手机速记手动同步：配对才显示，样式与相邻顶栏 icon-button 一致。 -->
            <button
              v-if="props.inboxSyncEnabled"
              type="button"
              class="icon-button inbox-sync-button"
              :class="{ 'is-syncing': props.inboxSyncing }"
              :disabled="props.inboxSyncing"
              :aria-busy="props.inboxSyncing ? 'true' : undefined"
              :aria-label="uiText.app.syncInbox"
              :title="uiText.app.syncInbox"
              data-testid="inbox-sync"
              @click="emit('syncInbox')"
            >
              <NIcon :component="SyncOutline" :size="16" />
            </button>
            <slot name="actions" />
          </div>
        </header>
      </Transition>

      <button v-if="headerHidden && !headerPeek" type="button" class="workbench-header-peek-zone" data-testid="header-peek-zone" :aria-label="uiText.common.showHeader" :title="uiText.common.showHeader" aria-expanded="false" @mouseenter="startHeaderPeek" @mousemove="startHeaderPeek" @mouseleave="stopHeaderPeek" @click="setHeaderHidden(false)" />

      <Transition name="empty-workbench">
        <p v-if="showEmptyWorkbench" class="empty-workbench-message" data-testid="empty-workbench-message">{{ uiText.common.emptyWorkbench }}</p>
      </Transition>

      <div ref="gridRef" class="workbench-grid" :style="gridStyle">
        <section
          v-if="zoneVisibility.assets"
          class="workbench-zone workbench-zone-assets"
          :class="{ 'workbench-zone-collapsed': zoneCollapsed[0] }"
          :aria-label="zoneLabels[0]"
        >
          <div class="workbench-zone-rail" aria-hidden="true" :title="expandHint" @click="expandZoneToDefault(0)"><NIcon :component="ImagesAreaIcon" /><span>{{ zoneLabels[0] }}</span></div>
          <slot name="assets" />
        </section>
        <section
          v-if="zoneVisibility.notes"
          class="workbench-zone workbench-zone-notes"
          :class="{ 'workbench-zone-collapsed': zoneCollapsed[1] }"
          :aria-label="zoneLabels[1]"
        >
          <div class="workbench-zone-rail" aria-hidden="true" :title="expandHint" @click="expandZoneToDefault(1)"><NIcon :component="QuickAreaIcon" /><span>{{ zoneLabels[1] }}</span></div>
          <slot name="notes" />
        </section>
        <section
          v-if="zoneVisibility.tasks"
          class="workbench-zone workbench-zone-tasks"
          :class="{ 'workbench-zone-collapsed': zoneCollapsed[2] }"
          :aria-label="zoneLabels[2]"
        >
          <div class="workbench-zone-rail" aria-hidden="true" :title="expandHint" @click="expandZoneToDefault(2)"><NIcon :component="RemindersAreaIcon" /><span>{{ zoneLabels[2] }}</span></div>
          <slot name="tasks" />
        </section>
        <section
          v-if="zoneVisibility.workspace"
          class="workbench-zone workbench-zone-workspace"
          :class="{ 'workbench-zone-collapsed': zoneCollapsed[3] }"
          :aria-label="zoneLabels[3]"
        >
          <div class="workbench-zone-rail" aria-hidden="true" :title="expandHint" @click="expandZoneToDefault(3)"><NIcon :component="NotesAreaIcon" /><span>{{ zoneLabels[3] }}</span></div>
          <slot name="workspace" />
        </section>
        <button
          v-for="(handle, index) in resizeHandleStyles"
          :key="index"
          type="button"
          class="workbench-resizer"
          role="separator"
          aria-orientation="vertical"
          :aria-label="handle.label"
          :title="uiText.desk.resetLayoutHint"
          :style="handle.style"
          @pointerdown="startResize($event, handle.column, handle.trailing)"
          @dblclick.stop.prevent="resetColumnWidths"
          @keydown="resizeWithKeyboard($event, handle.column, handle.trailing)"
        />
      </div>
    </section>
  </main>
</template>
