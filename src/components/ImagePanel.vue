<script setup lang="ts">
import { useRemovalMotion } from "../composables/useRemovalMotion";
import { beginDragDelete, cancelDragDelete, finishDragDelete, updateDragDelete } from "../utils/dragDelete";
import { ImagesAreaIcon as ImageOutline } from "../utils/areaIcons";
import ContextMenu from "./ContextMenu.vue";
import ImageGroupDialog from "./ImageGroupDialog.vue";
import { suppressSortCommitMotion } from "../utils/sortCommit";
import { createSortGap } from "../utils/sortGap";
import { installPointerSort } from "../utils/pointerSort";
import { isGroupDropBefore } from "../utils/groupDrop";
import { createStickyCollapseController } from "../utils/stickyCollapse";
import { createGroupFocusMorph } from "../utils/groupFocusMorph";
import { isImeComposing } from "../utils/ime";
import { buildCardColorMenuOption, parseCardColorMenuKey } from "../utils/cardColorMenu";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import type { Component, ComponentPublicInstance } from "vue";
import { NIcon, NScrollbar } from "naive-ui";
import {
  Plus as AddOutline,
  ArrowRightLeft as MoveOutline,
  ArrowDown as ArrowDownOutline,
  ArrowUp as ArrowUpOutline,
  ChevronDown as ChevronDownOutline,
  ChevronsDownUp,
  ChevronsUpDown,
  X as CloseOutline,
  Pencil as CreateOutline,
  Ellipsis,
  Eye as EyeOutline,
  CircleHelp as HelpCircleOutline,
  ImagePlus,
  Maximize2,
  Minimize2,
  Trash2 as TrashOutline,
} from "lucide-vue-next";
import type { DropdownOption } from "naive-ui";
import type { AppLanguage, GuideKey, ImageGroup, ImagePasteFeedback, ImagePasteRequest, StoredImage, WorkspaceMoveTarget } from "../types";
import { GUIDE_MENU_OPTION } from "../state/defaults";
import { buildImageGroupSections, DEFAULT_IMAGE_GROUP_ID } from "../state/imageGroups";
import type { ImageGroupSection } from "../state/imageGroups";
import { getBlankImageContextMenuItems, getImageItemContextMenuItems } from "../state/imageContextMenu";
import type { ImageContextMenuKey } from "../state/imageContextMenu";
import { getIconHeadingText, getUiText } from "../state/i18n";
import { createExclusiveContextMenu, headingMenuPosition } from "../utils/contextMenu";
import { binaryStringToBytes } from "../utils/base64";
import { createDragAutoScroll } from "../utils/dragScroll";
import { renderIcon, CopyActionIcon as CopyOutline, PasteActionIcon as ClipboardOutline } from "../utils/dropdownIcons";

let sortGap: ReturnType<typeof createSortGap> | null = null;

const props = withDefaults(defineProps<{
  title: string;
  images: StoredImage[];
  groups?: ImageGroup[];
  activePreviewId?: string;
  moveTargets?: WorkspaceMoveTarget[];
  pasteFeedback?: ImagePasteFeedback;
  language?: AppLanguage;
  /** true = 紧凑形态：隐藏标题行（专注弹窗贴图条），对齐 TextPanel 的 hideHeader 先例。 */
  hideHeader?: boolean;
  headerId?: string;
  /** false = 抑制编辑入口（专注弹窗贴图条）：右键「编辑」项隐藏、卡片 Enter 重映射为预览，
   *  「Tips」引导项一并隐藏（无 guide 接线的宿主里是死路）。默认 true 保持既有形态。 */
  canEdit?: boolean;
}>(), {
  groups: () => [],
  language: "zh",
  headerId: "image-title",
  canEdit: true,
  moveTargets: () => [],
});

const emit = defineEmits<{
  titleUpdate: [id: string, value: string];
  preview: [id: string];
  closePreview: [];
  copy: [id: string];
  edit: [id: string];
  delete: [id: string, anchor?: HTMLElement];
  requestDelete: [id: string, anchor?: HTMLElement];
  reorder: [dragId: string, targetId: string];
  moveToBottom: [id: string];
  moveToWorkspace: [id: string, workspaceId: string, groupId?: string];
  moveGroupToWorkspace: [groupId: string, workspaceId: string];
  paste: [request: ImagePasteRequest];
  dropFiles: [files: File[], anchor?: HTMLElement, targetId?: string, groupId?: string];
  guide: [key: GuideKey, anchor: HTMLElement, immediate?: boolean];
  saveGroup: [payload: { id?: string; title: string; backgroundColor?: string | null }];
  toggleGroupCollapsed: [id: string];
  toggleAllGroupsCollapsed: [collapsed: boolean];
  deleteGroup: [id: string, anchor?: HTMLElement];
  reorderGroups: [dragId: string, targetId: string, insertBefore: boolean];
  moveToGroup: [imageId: string, groupId: string, targetId?: string, insertBefore?: boolean];
}>();

interface ImagePointerDrag {
  id: string;
  image: StoredImage;
  sourceGroupId: string;
  pointerId: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  started: boolean;
  scrollContainer: HTMLElement | null;
}

interface ImageDragPreview {
  id: string;
  src?: string;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const menu = ref<{ x: number; y: number; id?: string; groupId?: string; anchor?: HTMLElement } | null>(null);
const openGroupMenuId = computed(() => menu.value?.id ? undefined : menu.value?.groupId);
const draggingId = ref<string | null>(null);
const draggingGroupId = ref<string | null>(null);
const dragHoverGroupId = ref<string | null>(null);
const isDragHover = ref(false);
const panelRef = ref<HTMLElement | null>(null);
const focusButtonHoverSuppressedId = ref<string | null>(null);
const groupDialogRef = ref<InstanceType<typeof ImageGroupDialog> | null>(null);
const imageCardRefs = new Map<string, HTMLElement>();
const imageGroupRefs = new Map<string, HTMLElement>();
const imageDragPreview = ref<ImageDragPreview | null>(null);
const pasteHighlightedId = ref<string | null>(null);
const externalDropTargetId = ref<string | null>(null);
const menuButtonRef = ref<HTMLElement | null>(null);
const uiText = computed(() => getUiText(props.language));
const guideMenuOption = computed<DropdownOption>(() => ({ ...GUIDE_MENU_OPTION, label: uiText.value.common.tips }));
const exclusiveMenu = createExclusiveContextMenu(closeMenu, () => menu.value?.anchor);
const stickyCollapse = createStickyCollapseController();
const isPreviewCloseMenuItem = computed(() => Boolean(menu.value?.id && props.activePreviewId));

const groupedImages = computed<ImageGroupSection[]>(() =>
  buildImageGroupSections(props.images, props.groups, uiText.value.images.defaultGroup),
);

const removingRows = useRemovalMotion(panelRef, () => props.images.length + groupedImages.value.length, ".image-groups > .image-group, .image-list > .image-card");

const effectiveGroups = computed<ImageGroup[]>(() =>
  groupedImages.value.map((group) => ({
    id: group.id,
    title: group.title,
    collapsed: group.collapsed,
    ...(group.backgroundColor ? { backgroundColor: group.backgroundColor } : {}),
  })),
);

const allGroupsCollapsed = computed(() =>
  groupedImages.value.length > 0 && groupedImages.value.every((group) => group.collapsed),
);

const imageDragPreviewStyle = computed<Record<string, string>>(() => {
  const preview = imageDragPreview.value;
  if (!preview) return {} as Record<string, string>;
  return {
    width: `${preview.width}px`,
    height: `${preview.height}px`,
    transform: `translate3d(${preview.x}px, ${preview.y}px, 0)`,
  };
});

const DRAG_START_THRESHOLD = 5;
const DRAG_EDGE_SCROLL_THRESHOLD = 44;
const DRAG_EDGE_SCROLL_STEP = 8;
const DRAG_WHEEL_AUTO_SCROLL_PAUSE_MS = 150;
const IMAGE_CLICK_SUPPRESS_MS = 350;
const IMAGE_DRAG_SORT_MIME = "application/x-mini-desk-image";
const IMAGE_GROUP_DRAG_MIME = "application/x-mini-desk-image-group";
let imagePointerDrag: ImagePointerDrag | null = null;
let nativeImageDragId: string | null = null;
let nativeImageDragGroupId: string | null = null;
let thumbnailDragOrigin: { thumbnail: HTMLImageElement; clientX: number; clientY: number } | null = null;
let suppressImageClickUntil = 0;
let pasteHighlightTimer: number | undefined;
let disposePointerSort: (() => void) | undefined;

// 拖拽图片时靠近列表上下边缘自动滚动；滚轮事件会暂停一小段时间让手动滚动优先。
const dragAutoScroll = createDragAutoScroll({
  edgeThreshold: DRAG_EDGE_SCROLL_THRESHOLD,
  step: DRAG_EDGE_SCROLL_STEP,
  wheelPauseMs: DRAG_WHEEL_AUTO_SCROLL_PAUSE_MS,
  shouldContinue: () => Boolean(draggingId.value || draggingGroupId.value),
});
const PASTE_HIGHLIGHT_MS = 700;
const IMAGE_MISSING_TIMEOUT_MS = 5000;
const missingImageIds = ref(new Set<string>());
const missingImageTimers = new Map<string, number>();

watch(() => props.images.map((image) => ({ id: image.id, src: image.src, payloadId: image.payloadId })), (images) => {
  const loading = new Set(images.filter((image) => !image.src).map((image) => image.id));
  for (const [id, timer] of missingImageTimers) {
    if (!loading.has(id)) { window.clearTimeout(timer); missingImageTimers.delete(id); }
  }
  const validIds = new Set(images.map((image) => image.id));
  missingImageIds.value = new Set([...missingImageIds.value].filter((id) => validIds.has(id) && !images.find((image) => image.id === id)?.src));
  for (const id of loading) {
    if (missingImageIds.value.has(id) || missingImageTimers.has(id)) continue;
    missingImageTimers.set(id, window.setTimeout(() => {
      missingImageTimers.delete(id);
      missingImageIds.value = new Set([...missingImageIds.value, id]);
    }, IMAGE_MISSING_TIMEOUT_MS));
  }
}, { immediate: true });

function markImageFailed(id: string): void {
  missingImageIds.value = new Set([...missingImageIds.value, id]);
}

function getImageMenuIcon(key: ImageContextMenuKey): Component {
  if (key === "create-group") return AddOutline;
  if (key === "toggle-all-collapsed") return allGroupsCollapsed.value ? ChevronsUpDown : ChevronsDownUp;
  if (key === "preview") return EyeOutline;
  if (key === "close-preview") return CloseOutline;
  if (key === "copy") return CopyOutline;
  if (key === "edit") return CreateOutline;
  if (key === "delete") return TrashOutline;
  if (key === "pin-top") return ArrowUpOutline;
  if (key === "pin-bottom") return ArrowDownOutline;
  if (key === "paste") return ClipboardOutline;
  if (key === "upload") return ImagePlus;
  return HelpCircleOutline;
}

const focusedGroupId = defineModel<string | null>("fullscreenId", { default: null });
let releaseImageViewport: (() => void) | undefined;
// Keep the bottom edge of the visible area inside the list throughout patching.
// Restoring scrollTop after layout is too late for Vue's nested move measurements.
function holdImageViewport(scroller: HTMLElement, list: HTMLElement) {
  let floor = scroller.scrollTop + scroller.clientHeight;
  releaseImageViewport?.();
  const cleanup = () => {
    list.style.removeProperty("--image-scroll-floor");
    scroller.removeEventListener("scroll", release);
  };
  const release = () => {
    if (scroller.scrollTop <= 0) return cleanup();
    floor = Math.min(floor, scroller.scrollTop + scroller.clientHeight);
    list.style.setProperty("--image-scroll-floor", `${floor}px`);
  };
  list.style.setProperty("--image-scroll-floor", `${floor}px`);
  scroller.addEventListener("scroll", release, { passive: true });
  return cleanup;
}

watch([() => props.images.length, () => groupedImages.value.length, focusedGroupId], (
  [count, groups, focus], [previous, oldGroups, oldFocus],
) => {
  if (count >= previous || !count || groups !== oldGroups || focus !== oldFocus) {
    releaseImageViewport?.();
    releaseImageViewport = undefined;
    return;
  }
  const scroller = focus
    ? panelRef.value?.querySelector<HTMLElement>(".is-group-focused .image-group-clip")
    : getCurrentImageListScrollContainer();
  if (!scroller) return;
  // Stop an in-flight smooth scroll if the user deletes just after opening or paging.
  scroller.scrollTo?.({ top: scroller.scrollTop, behavior: "instant" });
  const list = scroller.querySelector<HTMLElement>(focus ? ".image-list" : ".image-groups");
  if (list && scroller.scrollTop > 0) {
    releaseImageViewport = holdImageViewport(scroller, list);
  }
});

const groupFocusMorph = createGroupFocusMorph({
  getPanel: () => panelRef.value,
  getStage: () => panelRef.value?.querySelector<HTMLElement>('.image-list-scrollbar:not([aria-hidden="true"])') ?? null,
  findCard: (id) => Array.from(panelRef.value?.querySelectorAll<HTMLElement>(".image-group[data-group-id]") ?? [])
    .find((el) => el.dataset.groupId === id && !el.closest('[aria-hidden="true"]')) ?? null,
  cardAttr: "data-group-id",
  getScrollContainers: () => {
    const container = panelRef.value?.querySelector<HTMLElement>('.image-list-scrollbar:not([aria-hidden="true"]) > .n-scrollbar-container');
    return container ? [container] : [];
  },
  headSelector: ".image-group-heading",
  titleSelector: ".image-group-title",
  dotSelector: ".image-group-color-dot",
  chevronSelector: ".image-group-collapse-button",
  exitFocusSelector: ".image-group-focus-button",
  actionsSelectors: [".image-group-count", ".image-group-add-button", ".image-group-paste-button", ".image-group-menu-button"],
});

function isGroupFocused(groupId: string): boolean {
  return focusedGroupId.value === groupId;
}

function enterGroupFocus(groupId: string): void {
  closeMenu();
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
  if (!focusedGroupId.value || props.activePreviewId || menu.value || isImeComposing(event)) return;
  event.preventDefault();
  exitGroupFocus();
}

onMounted(() => {
  exclusiveMenu.mount();
  window.addEventListener("wheel", handleImageDragWheel, { capture: true, passive: false });
  window.addEventListener("keydown", handleFocusEscape);
  if (panelRef.value) {
    disposePointerSort = installPointerSort(panelRef.value, ".image-group-heading", dragAutoScroll.pauseForWheel);
  }
});

onUnmounted(() => {
  releaseImageViewport?.();
  exclusiveMenu.unmount();
  window.removeEventListener("wheel", handleImageDragWheel, { capture: true });
  window.removeEventListener("keydown", handleFocusEscape);
  disposePointerSort?.();
  disposePointerSort = undefined;
  stickyCollapse.dispose();
  groupFocusMorph.cleanup();
  finishImageNativeDrag();
  cleanupImagePointerDrag();
  if (pasteHighlightTimer !== undefined) window.clearTimeout(pasteHighlightTimer);
  missingImageTimers.forEach((timer) => window.clearTimeout(timer));
  missingImageTimers.clear();
});

watch(groupedImages, (groups) => {
  if (focusedGroupId.value && !groups.some((group) => group.id === focusedGroupId.value)) {
    groupFocusMorph.cleanup();
    focusedGroupId.value = null;
  }
}, { immediate: true });

watch(
  () => props.activePreviewId,
  async (id, previousId) => {
    // Deletion advances the preview automatically. Only intentional navigation
    // should center a card, especially while the next card is sliding into place.
    if (!id || (previousId && !props.images.some(image => image.id === previousId))) return;
    await nextTick();
    if (props.activePreviewId !== id) return;
    imageCardRefs.get(id)?.scrollIntoView({ block: "center", behavior: "smooth", inline: "nearest" });
  },
  { flush: "post" },
);

watch(
  () => props.pasteFeedback?.token,
  async (token) => {
    const previousHighlightedId = pasteHighlightedId.value;
    if (pasteHighlightTimer !== undefined) window.clearTimeout(pasteHighlightTimer);
    pasteHighlightTimer = undefined;
    pasteHighlightedId.value = null;

    await nextTick();
    if (props.pasteFeedback?.token !== token) return;
    const id = props.pasteFeedback?.id;
    if (!id) return;
    const card = imageCardRefs.get(id);
    if (!card) return;

    if (previousHighlightedId === id) void card.offsetWidth;
    card.scrollIntoView({ block: "center", behavior: "smooth", inline: "nearest" });
    pasteHighlightedId.value = id;
    pasteHighlightTimer = window.setTimeout(() => {
      pasteHighlightedId.value = null;
      pasteHighlightTimer = undefined;
    }, PASTE_HIGHLIGHT_MS);
  },
  { flush: "post" },
);

function findImageGroupSection(imageId: string): ImageGroupSection | undefined {
  return groupedImages.value.find((group) => group.images.some((image) => image.id === imageId));
}

function getDefaultGroupId(): string {
  return groupedImages.value[0]?.id ?? DEFAULT_IMAGE_GROUP_ID;
}

const moveImageMenuChildren = computed<DropdownOption[]>(() =>
  props.moveTargets.map((target) =>
    target.imageGroups?.length
      ? {
          label: target.title,
          key: `move-img-ws:${target.id}`,
          children: target.imageGroups.map((group) => ({
            label: group.title,
            key: `move-img:${target.id}:${group.id}`,
          })),
        }
      : { label: target.title, key: `move-ws:${target.id}` },
  ),
);

const moveGroupMenuChildren = computed<DropdownOption[]>(() =>
  props.moveTargets.map((target) => ({ label: target.title, key: `move-group-ws:${target.id}` })),
);

const menuOptions = computed<DropdownOption[]>(() => {
  if (menu.value?.groupId && !menu.value.id) {
    const group = groupedImages.value.find((item) => item.id === menu.value?.groupId);
    const isFocusedTarget = Boolean(group && focusedGroupId.value === group.id);
    return [
      { label: uiText.value.common.rename, key: "rename-group", icon: renderIcon(CreateOutline) },
      buildCardColorMenuOption(group?.backgroundColor, uiText.value),
      {
        label: isFocusedTarget ? uiText.value.common.exitFullscreen : uiText.value.common.fullscreen,
        key: isFocusedTarget ? "exit-focus-group" : "focus-group",
        icon: renderIcon(isFocusedTarget ? Minimize2 : Maximize2),
      },
      { label: uiText.value.images.uploadImage, key: "upload", icon: renderIcon(ImagePlus) },
      { label: uiText.value.images.pasteImage, key: "paste", icon: renderIcon(ClipboardOutline) },
      ...(moveGroupMenuChildren.value.length > 0
        ? [{
            label: uiText.value.common.moveToWorkspace,
            key: "move-group",
            icon: renderIcon(MoveOutline),
            children: moveGroupMenuChildren.value,
          }]
        : []),
      {
        label: uiText.value.images.deleteGroup,
        key: "delete-group",
        disabled: groupedImages.value.length <= 1,
        icon: renderIcon(TrashOutline, true),
      },
    ];
  }

  return (menu.value?.id
    ? getImageItemContextMenuItems(uiText.value, isPreviewCloseMenuItem.value)
    : getBlankImageContextMenuItems(uiText.value, {
        showCollapseAll: groupedImages.value.length > 0,
        allCollapsed: allGroupsCollapsed.value,
      })
  )
    // canEdit=false：编辑入口与无 guide 接线的 Tips 引导项一并隐藏。
    .filter((option) => props.canEdit || (option.key !== "edit" && option.key !== "tips"))
    .flatMap((option): DropdownOption[] => [
      ...(option.key === "delete" && props.moveTargets.length > 0
        ? [{
            label: uiText.value.common.moveToWorkspace,
            key: "move-workspace",
            icon: renderIcon(MoveOutline),
            children: moveImageMenuChildren.value,
          }]
        : []),
      {
        ...option,
        ...(option.key === "tips" ? guideMenuOption.value : {}),
        icon: renderIcon(getImageMenuIcon(option.key), option.key === "delete"),
      },
    ]);
});

function openMenu(event: MouseEvent, id?: string): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.type === "click" && menu.value?.anchor === event.currentTarget) {
    closeMenu();
    return;
  }
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  const anchor = event.currentTarget as HTMLElement;
  const rect = anchor.getBoundingClientRect();
  const groupId = id ? findImageGroupSection(id)?.id : undefined;
  menu.value = {
    x: event.type === "click" ? rect.left : event.clientX,
    y: event.type === "click" ? rect.bottom : event.clientY,
    id,
    groupId,
    anchor,
  };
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

function openAreaMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest("button:not(.image-empty-hint), input, textarea, .image-card")) return;
  const groupEl = target.closest<HTMLElement>(".image-group[data-group-id]");
  const groupId = groupEl?.dataset.groupId;
  if (groupId) {
    openGroupMenu(event, groupId);
    return;
  }
  openMenu(event);
}

function openGroupMenu(event: MouseEvent, groupId: string, fromToolbar = false): void {
  const target = event.target as HTMLElement;
  if (!fromToolbar && target.closest("button:not(.image-empty-hint), input, textarea, .image-card")) return;
  if (fromToolbar && menu.value?.anchor === event.currentTarget) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = { ...headingMenuPosition(event), groupId, anchor: event.currentTarget as HTMLElement };
}

function closeMenu(): void {
  menu.value = null;
}

function pasteIntoGroup(groupId: string, anchor?: HTMLElement): void {
  emit("paste", { placement: "append", groupId, anchor });
}

function openLocalFilePicker(groupId?: string, anchor?: HTMLElement): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.multiple = true;
  input.addEventListener("change", () => {
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;
    const resolvedAnchor = anchor ?? menuButtonRef.value ?? panelRef.value ?? undefined;
    if (groupId) emit("dropFiles", files, resolvedAnchor, undefined, groupId);
    else emit("dropFiles", files, resolvedAnchor);
  }, { once: true });
  input.click();
}

function setImageCardRef(id: string, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLElement) {
    imageCardRefs.set(id, element);
    return;
  }
  imageCardRefs.delete(id);
}

function setImageGroupRef(id: string, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLElement) {
    imageGroupRefs.set(id, element);
    return;
  }
  imageGroupRefs.delete(id);
}

function handleToggleGroupCollapsed(group: ImageGroupSection): void {
  const nextCollapsed = !group.collapsed;
  if (nextCollapsed) {
    const scrollContainer = getCurrentImageListScrollContainer();
    const card = imageGroupRefs.get(group.id) ?? null;
    stickyCollapse.prepare(group.id, {
      scrollContainer,
      card,
      body: card?.querySelector<HTMLElement>(".image-list, .image-empty-hint") ?? null,
      contentBox: card?.querySelector<HTMLElement>(".image-group-clip") ?? null,
    });
  } else {
    stickyCollapse.clear(group.id);
  }
  emit("toggleGroupCollapsed", group.id);
}

function handleMenuSelect(key: string): void {
  const id = menu.value?.id;
  const groupId = menu.value?.groupId;
  const anchor = menu.value?.anchor;
  closeMenu();

  if (key === "color") return;
  const colorChoice = parseCardColorMenuKey(key);
  if (colorChoice !== undefined && groupId && !id) {
    const group = effectiveGroups.value.find((item) => item.id === groupId);
    if (group) emit("saveGroup", { id: group.id, title: group.title, backgroundColor: colorChoice });
    return;
  }

  if (key === "create-group") {
    void groupDialogRef.value?.open(anchor);
    return;
  }
  if (key === "rename-group" && groupId) {
    const group = effectiveGroups.value.find((item) => item.id === groupId);
    if (group) void groupDialogRef.value?.open(anchor, group);
    return;
  }
  if (key === "focus-group" && groupId) {
    enterGroupFocus(groupId);
    return;
  }
  if (key === "exit-focus-group") {
    exitGroupFocus();
    return;
  }
  if (key === "delete-group" && groupId) {
    if (groupedImages.value.length > 1) emit("deleteGroup", groupId, anchor);
    return;
  }
  if (key === "toggle-all-collapsed") {
    emit("toggleAllGroupsCollapsed", !allGroupsCollapsed.value);
    return;
  }
  if (key.startsWith("move-group-ws:") && groupId && !id) {
    const workspaceId = key.slice("move-group-ws:".length);
    if (props.moveTargets.some((target) => target.id === workspaceId)) emit("moveGroupToWorkspace", groupId, workspaceId);
    return;
  }
  if (key === "paste") {
    if (id && anchor) emit("paste", { placement: "after", targetId: id, ...(groupId ? { groupId } : {}), anchor });
    else if (groupId) emit("paste", { placement: "append", groupId, anchor });
    else emit("paste", { placement: "append", anchor });
    return;
  }
  if (key === "upload") {
    openLocalFilePicker(groupId, anchor);
    return;
  }
  if (key === "guide" && anchor) emit("guide", "images", anchor, true);
  if (!id) return;
  if (key.startsWith("move-img:")) {
    for (const target of props.moveTargets) {
      for (const targetGroup of target.imageGroups ?? []) {
        if (key === `move-img:${target.id}:${targetGroup.id}`) {
          emit("moveToWorkspace", id, target.id, targetGroup.id);
          return;
        }
      }
    }
    return;
  }
  if (key.startsWith("move-ws:")) {
    const workspaceId = key.slice("move-ws:".length);
    if (props.moveTargets.some((target) => target.id === workspaceId)) emit("moveToWorkspace", id, workspaceId);
    return;
  }
  if (key === "pin-top") {
    const section = findImageGroupSection(id);
    const firstImageId = section?.images[0]?.id ?? props.images[0]?.id;
    if (firstImageId && firstImageId !== id) emit("reorder", id, firstImageId);
  }
  if (key === "pin-bottom") {
    const section = findImageGroupSection(id);
    const lastImageId = section?.images.at(-1)?.id ?? props.images.at(-1)?.id;
    if (lastImageId && lastImageId !== id) emit("moveToBottom", id);
  }
  if (key === "preview") emit("preview", id);
  if (key === "close-preview") emit("closePreview");
  if (key === "copy") emit("copy", id);
  if (key === "edit") emit("edit", id);
  if (key === "delete") emit("delete", id, anchor);
}

function handleGuideClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea, .image-card, .image-group-heading")) return;
  emit("guide", "images", event.currentTarget as HTMLElement);
}

async function handleCardSortKey(event: KeyboardEvent, id: string): Promise<void> {
  if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
  if (!direction) return;
  event.preventDefault();
  event.stopPropagation();
  const list = findImageGroupSection(id)?.images ?? props.images;
  const index = list.findIndex((image) => image.id === id);
  const target = list[index + direction];
  if (index < 0 || !target) return;
  emit("reorder", id, target.id);
  await nextTick();
  const card = imageCardRefs.get(id);
  card?.focus({ preventScroll: true });
  card?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/** 卡片 Enter：默认打开编辑；canEdit=false 时重映射为预览，键盘用户仍有可用操作。 */
function handleCardEnter(id: string): void {
  if (missingImageIds.value.has(id)) { emit("delete", id, imageCardRefs.get(id)); return; }
  if (props.canEdit) {
    emit("edit", id);
    return;
  }
  emit("preview", id);
}

function handleExternalDrop(event: DragEvent, groupId?: string): void {
  isDragHover.value = false;
  dragHoverGroupId.value = null;
  externalDropTargetId.value = null;
  dragAutoScroll.reset();
  if (hasImageSortDrag(event) || hasImageGroupDrag(event)) {
    finishImageNativeDrag();
    draggingGroupId.value = null;
    return;
  }
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  if (groupId) emit("dropFiles", files, event.currentTarget as HTMLElement, undefined, groupId);
  else emit("dropFiles", files, event.currentTarget as HTMLElement);
}

function getImageDragMimeType(src?: string): string {
  const match = src?.match(/^data:([^;,]+)/);
  return match?.[1] || "image/png";
}

function getImageDragExtension(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/gif") return "gif";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

function getImageDragFileName(image: StoredImage, index: number): string {
  const mimeType = getImageDragMimeType(image.src);
  return `mini-desk-image-${index + 1}.${getImageDragExtension(mimeType)}`;
}

function dataUrlToFile(dataUrl: string, fileName: string): File | null {
  const match = dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/);
  if (!match) return null;

  const mimeType = match[1] || "application/octet-stream";
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || "";
  const binary = isBase64 ? atob(payload) : decodeURIComponent(payload);
  return new File([binaryStringToBytes(binary)], fileName, { type: mimeType });
}

function handleImageNativeDragStart(event: DragEvent, image: StoredImage, index: number, groupId: string): void {
  const transfer = event.dataTransfer;
  if (!transfer || !image.src) return;

  cleanupImagePointerDrag();
  const anchor = event.currentTarget as HTMLElement;
  beginDragDelete(() => emit("delete", image.id, anchor));
  const mimeType = getImageDragMimeType(image.src);
  const fileName = getImageDragFileName(image, index);
  // "copyMove" allows both the in-panel move sort (drop on a card) and the
  // browser-external copy/drag-out (DownloadURL to the desktop).
  transfer.effectAllowed = "copyMove";
  transfer.setData("DownloadURL", `${mimeType}:${fileName}:${image.src}`);
  transfer.setData("text/uri-list", image.src);
  transfer.setData("text/plain", image.src);
  transfer.setData(IMAGE_DRAG_SORT_MIME, image.id);

  const file = dataUrlToFile(image.src, fileName);
  if (file) transfer.items?.add(file);
  const thumbnail = event.currentTarget as HTMLImageElement;
  const origin = thumbnailDragOrigin?.thumbnail === thumbnail ? thumbnailDragOrigin : event;
  const bounds = thumbnail.getBoundingClientRect();
  transfer.setDragImage?.(thumbnail, origin.clientX - bounds.left, origin.clientY - bounds.top);
  thumbnailDragOrigin = null;
  nativeImageDragId = image.id;
  nativeImageDragGroupId = groupId;
}

function handleGroupDragStart(event: DragEvent, groupId: string): void {
  if (groupedImages.value.length <= 1) return;
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea")) {
    event.preventDefault();
    return;
  }
  draggingGroupId.value = groupId;
  const anchor = event.currentTarget as HTMLElement;
  beginDragDelete(() => emit("deleteGroup", groupId, anchor));
  event.dataTransfer?.setData(IMAGE_GROUP_DRAG_MIME, groupId);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
}

function handleGroupDragOver(event: DragEvent, groupId: string): void {
  if (draggingGroupId.value) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    return;
  }
  if (nativeImageDragId && hasImageSortDrag(event)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const card = imageCardRefs.get(nativeImageDragId);
    if (!sortGap && card) sortGap = createSortGap(card, ".image-card");
    if (panelRef.value) sortGap?.update(panelRef.value, event.clientX, event.clientY);
    const hasGapSlot = Boolean(sortGap?.collapsedTarget || (sortGap?.visible && (sortGap?.anchor || sortGap?.container)));
    dragHoverGroupId.value = !hasGapSlot && nativeImageDragGroupId !== groupId ? groupId : null;
    return;
  }
  if (isExternalFileDrag(event)) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    dragHoverGroupId.value = groupId;
  }
}

function handleGroupDragLeave(event: DragEvent, groupId: string): void {
  const next = event.relatedTarget;
  const scope = event.currentTarget;
  if (next instanceof Node && scope instanceof Node && scope.contains(next)) return;
  if (dragHoverGroupId.value === groupId) dragHoverGroupId.value = null;
}

function captureSortGapOutcome() {
  if (!sortGap) return null;
  return {
    visible: sortGap.visible,
    anchor: sortGap.anchor,
    before: sortGap.before,
    container: sortGap.container,
    collapsedTarget: sortGap.collapsedTarget,
    indexTargetId: getSortGapTargetId(),
  };
}

function commitImageGapDrop(
  sourceId: string,
  sourceGroupId: string | null,
  gapState: ReturnType<typeof captureSortGapOutcome>,
  fallback?: { groupId?: string | null; cardId?: string },
): void {
  if (gapState?.collapsedTarget) {
    const targetGroupId = gapState.collapsedTarget.closest<HTMLElement>(".image-group")?.dataset.groupId;
    if (targetGroupId && targetGroupId !== sourceGroupId) emit("moveToGroup", sourceId, targetGroupId);
    return;
  }
  if (gapState?.visible && gapState.container) {
    const targetGroupId = gapState.container.closest<HTMLElement>(".image-group")?.dataset.groupId;
    if (targetGroupId && targetGroupId !== sourceGroupId) emit("moveToGroup", sourceId, targetGroupId);
    return;
  }
  if (gapState?.visible && gapState.anchor) {
    const targetCardId = gapState.anchor.dataset.imageId;
    const targetGroupId = gapState.anchor.closest<HTMLElement>(".image-group")?.dataset.groupId;
    if (targetGroupId && sourceGroupId && targetGroupId !== sourceGroupId) {
      emit("moveToGroup", sourceId, targetGroupId, targetCardId !== sourceId ? targetCardId : undefined, gapState.before);
      return;
    }
    const targetId = gapState.indexTargetId ?? targetCardId;
    if (targetId && targetId !== sourceId) emit("reorder", sourceId, targetId);
    return;
  }
  if (fallback?.groupId && sourceGroupId && fallback.groupId !== sourceGroupId) {
    emit("moveToGroup", sourceId, fallback.groupId, fallback.cardId !== sourceId ? fallback.cardId : undefined);
    return;
  }
  if (fallback?.cardId && fallback.cardId !== sourceId) {
    emit("reorder", sourceId, fallback.cardId);
  }
}

function handleGroupDrop(event: DragEvent, groupId: string): void {
  dragHoverGroupId.value = null;
  if (draggingGroupId.value) {
    const sourceGroupId = draggingGroupId.value;
    draggingGroupId.value = null;
    if (sourceGroupId !== groupId) {
      const insertBefore = isGroupDropBefore(event, ".image-group", ".image-group-heading");
      emit("reorderGroups", sourceGroupId, groupId, insertBefore);
    }
    return;
  }
  if (hasImageSortDrag(event)) {
    const sourceId = event.dataTransfer?.getData(IMAGE_DRAG_SORT_MIME);
    if (!sourceId || sourceId !== nativeImageDragId) {
      finishImageNativeDrag();
      return;
    }
    const sourceGroupId = nativeImageDragGroupId;
    const droppedCardId = (event.target as HTMLElement).closest<HTMLElement>(".image-card")?.dataset.imageId;
    const gapState = captureSortGapOutcome();
    const hasGapCommit = Boolean(gapState && (gapState.collapsedTarget || (gapState.visible && (gapState.anchor || gapState.container))));
    if (hasGapCommit && panelRef.value) suppressSortCommitMotion(panelRef.value);
    finishImageNativeDrag();
    commitImageGapDrop(sourceId, sourceGroupId, gapState, { groupId, cardId: droppedCardId });
    return;
  }
  handleExternalDrop(event, groupId);
}

function handleGroupsContainerDrop(event: DragEvent): void {
  if (!draggingGroupId.value) return;
  const sourceGroupId = draggingGroupId.value;
  draggingGroupId.value = null;
  dragHoverGroupId.value = null;
  const last = groupedImages.value.filter((group) => group.id !== sourceGroupId).at(-1);
  if (last) {
    event.preventDefault();
    event.stopPropagation();
    emit("reorderGroups", sourceGroupId, last.id, false);
  }
}

function handleGroupDragEnd(): void {
  draggingGroupId.value = null;
  dragHoverGroupId.value = null;
}

function handleImageDragEnter(event: DragEvent): void {
  const types = Array.from(event.dataTransfer?.types ?? []);
  if (types.includes(IMAGE_DRAG_SORT_MIME) || types.includes(IMAGE_GROUP_DRAG_MIME)) return;
  if (types.includes("text/plain") && !types.includes("Files")) {
    isDragHover.value = true;
  }
}

function handleImageDragLeave(): void {
  isDragHover.value = false;
  dragHoverGroupId.value = null;
  externalDropTargetId.value = null;
  dragAutoScroll.reset();
}

function getImageListScrollContainer(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null;
  const scrollbar = target.classList.contains("image-list-scrollbar") ? target : target.closest<HTMLElement>(".image-list-scrollbar");
  return scrollbar?.querySelector<HTMLElement>(".n-scrollbar-container") ?? null;
}

function getCurrentImageListScrollContainer(): HTMLElement | null {
  return panelRef.value?.querySelector<HTMLElement>(".image-list-scrollbar .n-scrollbar-container") ?? null;
}

function getPointerId(event: PointerEvent): number {
  return typeof event.pointerId === "number" ? event.pointerId : 1;
}

function updateImageDragPreview(state: ImagePointerDrag, event: PointerEvent): void {
  state.currentX = event.clientX;
  state.currentY = event.clientY;
  const section = findImageGroupSection(state.id);
  const list = section?.images ?? props.images;
  const imageIndex = list.findIndex((image) => image.id === state.id);
  imageDragPreview.value = {
    id: state.id,
    src: state.image.src,
    index: imageIndex >= 0 ? imageIndex + 1 : 0,
    x: event.clientX - state.offsetX,
    y: event.clientY - state.offsetY,
    width: Math.max(1, state.width),
    height: Math.max(1, state.height),
  };
}

function getHoveredGroupId(clientX: number, clientY: number): string | null {
  for (const [groupId, element] of imageGroupRefs) {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
      return groupId;
    }
  }
  return null;
}

function startImagePointerDrag(state: ImagePointerDrag, event: PointerEvent): void {
  state.started = true;
  const card = imageCardRefs.get(state.id);
  if (card) sortGap = createSortGap(card, ".image-card");
  draggingId.value = state.id;
  const anchor = imageCardRefs.get(state.id);
  beginDragDelete(() => emit("delete", state.id, anchor));
  closeMenu();
  updateImageDragPreview(state, event);
  if (panelRef.value) sortGap?.update(panelRef.value, event.clientX, event.clientY);
  dragAutoScroll.update(state.scrollContainer ?? getCurrentImageListScrollContainer(), event.clientY);
}

function getImageDropTargetId(clientY: number, groupId?: string): string | null {
  let closest: { id: string; distance: number } | null = null;
  const list = groupId
    ? groupedImages.value.find((group) => group.id === groupId)?.images ?? props.images
    : props.images;

  for (const image of list) {
    const element = imageCardRefs.get(image.id);
    if (!element) continue;

    const rect = element.getBoundingClientRect();
    if (clientY >= rect.top && clientY <= rect.bottom) return image.id;

    const centerY = rect.top + rect.height / 2;
    const distance = Math.abs(clientY - centerY);
    if (!closest || distance < closest.distance) closest = { id: image.id, distance };
  }

  return closest?.id ?? null;
}

function hasImageSortDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(IMAGE_DRAG_SORT_MIME);
}

function hasImageGroupDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(IMAGE_GROUP_DRAG_MIME);
}

function isExternalFileDrag(event: DragEvent): boolean {
  const types = Array.from(event.dataTransfer?.types ?? []);
  if (types.includes(IMAGE_DRAG_SORT_MIME) || types.includes(IMAGE_GROUP_DRAG_MIME)) return false;
  return types.includes("Files");
}

function handleImageCardDragOver(event: DragEvent, targetId: string): void {
  if (!isExternalFileDrag(event)) return;
  // External file drags only fire `drop` on the card when dragover allows it.
  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  dragHoverGroupId.value = null;
  externalDropTargetId.value = targetId;
}

function handleImageCardDragLeave(targetId: string): void {
  if (externalDropTargetId.value === targetId) externalDropTargetId.value = null;
}

function handleImageCardDrop(event: DragEvent, targetId: string): void {
  if (!isExternalFileDrag(event)) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  event.preventDefault();
  event.stopPropagation();
  dragHoverGroupId.value = null;
  externalDropTargetId.value = null;
  emit("dropFiles", files, event.currentTarget as HTMLElement, targetId);
}

function handleImageListDragOver(event: DragEvent): void {
  if (draggingGroupId.value) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    return;
  }
  if (!nativeImageDragId || !event.dataTransfer || !hasImageSortDrag(event)) return;
  event.dataTransfer.dropEffect = "move";
  const card = imageCardRefs.get(nativeImageDragId);
  if (!sortGap && card) sortGap = createSortGap(card, ".image-card");
  if (panelRef.value) sortGap?.update(panelRef.value, event.clientX, event.clientY);
}

function handleImageListDragLeave(event: DragEvent): void {
  if (!nativeImageDragId || !sortGap) return;
  const list = event.currentTarget as HTMLElement;
  const next = event.relatedTarget ?? document.elementFromPoint?.(event.clientX, event.clientY);
  if (next instanceof Node && list.contains(next)) return;
  sortGap.restore();
  sortGap = null;
}

function finishImageNativeDrag(): void {
  if (!nativeImageDragId) return;
  nativeImageDragId = null;
  nativeImageDragGroupId = null;
  dragHoverGroupId.value = null;
  sortGap?.restore();
  sortGap = null;
}

function handleImageListDrop(event: DragEvent): void {
  if (draggingGroupId.value) {
    handleGroupsContainerDrop(event);
    return;
  }
  if (!hasImageSortDrag(event)) {
    handleExternalDrop(event);
    return;
  }
  const sourceId = event.dataTransfer?.getData(IMAGE_DRAG_SORT_MIME);
  if (!sourceId || sourceId !== nativeImageDragId) return;

  const sourceGroupId = nativeImageDragGroupId;
  const droppedCardId = (event.target as HTMLElement).closest<HTMLElement>(".image-card")?.dataset.imageId;
  const gapState = captureSortGapOutcome();
  const hasGapCommit = Boolean(gapState && (gapState.collapsedTarget || (gapState.visible && (gapState.anchor || gapState.container))));
  if (hasGapCommit && panelRef.value) suppressSortCommitMotion(panelRef.value);
  finishImageNativeDrag();
  commitImageGapDrop(sourceId, sourceGroupId, gapState, { cardId: droppedCardId });
}

function getSortGapTargetId(): string | undefined {
  return sortGap?.indexTarget()?.dataset.imageId;
}

function removeImagePointerListeners(): void {
  window.removeEventListener("pointermove", handleImagePointerMove);
  window.removeEventListener("pointerup", handleImagePointerUp);
  window.removeEventListener("pointercancel", handleImagePointerCancel);
}

function cleanupImagePointerDrag(): void {
  if (imagePointerDrag?.started) cancelDragDelete();
  removeImagePointerListeners();
  sortGap?.restore(); sortGap = null;
  imagePointerDrag = null;
  imageDragPreview.value = null;
  draggingId.value = null;
  dragHoverGroupId.value = null;
  dragAutoScroll.reset();
}

function finishImagePointerDrag(event?: PointerEvent, canceled = false): void {
  const state = imagePointerDrag;
  if (!state) return;

  removeImagePointerListeners();
  if (event && !canceled && panelRef.value) {
    sortGap?.update(panelRef.value, event.clientX, event.clientY);
  }
  const gapState = captureSortGapOutcome();
  const hasGapCommit = Boolean(gapState && (gapState.collapsedTarget || (gapState.visible && (gapState.anchor || gapState.container))));
  if (hasGapCommit && event && !canceled && panelRef.value) suppressSortCommitMotion(panelRef.value);
  sortGap?.restore(); sortGap = null;
  const deleted = state.started && event && !canceled ? finishDragDelete(event.clientX, event.clientY) : false;
  if (!deleted) cancelDragDelete();
  if (state.started && event && !canceled && !deleted) {
    event.preventDefault();
    suppressImageClickUntil = performance.now() + IMAGE_CLICK_SUPPRESS_MS;
    if (hasGapCommit) {
      commitImageGapDrop(state.id, state.sourceGroupId, gapState);
    } else if (!gapState) {
      const hoveredGroupId = getHoveredGroupId(event.clientX, event.clientY);
      if (hoveredGroupId && hoveredGroupId !== state.sourceGroupId) {
        const targetGroup = groupedImages.value.find((group) => group.id === hoveredGroupId);
        const targetCardId = targetGroup && !targetGroup.collapsed && targetGroup.images.length > 0
          ? getImageDropTargetId(event.clientY, hoveredGroupId) ?? undefined
          : undefined;
        emit("moveToGroup", state.id, hoveredGroupId, targetCardId);
      } else {
        const targetId = getImageDropTargetId(event.clientY, state.sourceGroupId);
        if (targetId && targetId !== state.id) emit("reorder", state.id, targetId);
      }
    }
  }

  imagePointerDrag = null;
  imageDragPreview.value = null;
  draggingId.value = null;
  dragHoverGroupId.value = null;
  dragAutoScroll.reset();
}

function handleImagePointerDown(event: PointerEvent, image: StoredImage, groupId: string): void {
  thumbnailDragOrigin = null;
  if (event.button !== 0) return;
  // The thumbnail must keep the browser's native drag gesture so it can
  // leave the window as an image. Card padding still starts pointer sorting.
  if (event.target instanceof HTMLImageElement) {
    thumbnailDragOrigin = {
      thumbnail: event.target,
      clientX: event.clientX,
      clientY: event.clientY,
    };
    return;
  }
  if (event.altKey) return;
  event.preventDefault();
  const element = event.currentTarget as HTMLElement;
  const rect = element.getBoundingClientRect();
  cleanupImagePointerDrag();
  imagePointerDrag = {
    id: image.id,
    image,
    sourceGroupId: groupId,
    pointerId: getPointerId(event),
    startX: event.clientX,
    startY: event.clientY,
    currentX: event.clientX,
    currentY: event.clientY,
    offsetX: event.clientX - rect.left,
    offsetY: event.clientY - rect.top,
    width: rect.width,
    height: rect.height,
    started: false,
    scrollContainer: getCurrentImageListScrollContainer(),
  };
  window.addEventListener("pointermove", handleImagePointerMove, { passive: false });
  window.addEventListener("pointerup", handleImagePointerUp);
  window.addEventListener("pointercancel", handleImagePointerCancel);
}

function handleImagePointerMove(event: PointerEvent): void {
  const state = imagePointerDrag;
  if (!state || getPointerId(event) !== state.pointerId) return;

  const moveDistance = Math.hypot(event.clientX - state.startX, event.clientY - state.startY);
  if (!state.started) {
    if (moveDistance < DRAG_START_THRESHOLD) return;
    startImagePointerDrag(state, event);
  }

  event.preventDefault();
  updateImageDragPreview(state, event);
  updateDragDelete(event.clientX, event.clientY);
  if (panelRef.value) sortGap?.update(panelRef.value, event.clientX, event.clientY);
  dragAutoScroll.update(state.scrollContainer ?? getCurrentImageListScrollContainer(), event.clientY);
}

function handleImagePointerUp(event: PointerEvent): void {
  if (!imagePointerDrag || getPointerId(event) !== imagePointerDrag.pointerId) return;
  finishImagePointerDrag(event);
}

function handleImagePointerCancel(event: PointerEvent): void {
  if (!imagePointerDrag || getPointerId(event) !== imagePointerDrag.pointerId) return;
  finishImagePointerDrag(event, true);
}

function positionLeavingImage(element: Element): void {
  if (!(element instanceof HTMLElement)) return;
  const { offsetTop, offsetLeft, offsetWidth } = element;
  Object.assign(element.style, {
    position: "absolute", top: `${offsetTop}px`, left: `${offsetLeft}px`, width: `${offsetWidth}px`,
  });
}

function handleImageCardClick(event: MouseEvent, id: string): void {
  if (performance.now() < suppressImageClickUntil) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  if (missingImageIds.value.has(id)) { emit("delete", id, event.currentTarget as HTMLElement); return; }
  emit("preview", id);
}

function scrollImageListByWheel(container: HTMLElement, event: WheelEvent): void {
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  const delta =
    event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? event.deltaY * 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? event.deltaY * container.clientHeight
        : event.deltaY;
  container.scrollTop = Math.min(maxScrollTop, Math.max(0, container.scrollTop + delta));
}

function handleImageDragWheel(event: WheelEvent): void {
  if (!draggingId.value) return;
  const container = getImageListScrollContainer(event.target) ?? getCurrentImageListScrollContainer();
  if (!container) return;

  event.preventDefault();
  event.stopPropagation();
  dragAutoScroll.pauseForWheel();
  scrollImageListByWheel(container, event);
  if (imagePointerDrag && panelRef.value) {
    sortGap?.update(panelRef.value, imagePointerDrag.currentX, imagePointerDrag.currentY);
  }
}
</script>

<template>
  <section
    ref="panelRef"
    class="panel image-panel"
    :class="{
      'drag-hover': isDragHover,
      'is-previewing': Boolean(activePreviewId),
      'is-group-fullscreen': Boolean(focusedGroupId),
      'is-focus-morphing': groupFocusMorph.isMorphing.value,
    }"
    :aria-labelledby="hideHeader ? undefined : headerId"
    tabindex="-1"
    @click="handleGuideClick"
    @dragover.prevent
    @drop.prevent.stop="handleExternalDrop($event)"
    @dragenter="handleImageDragEnter"
    @dragleave="handleImageDragLeave"
    @dragend="finishImageNativeDrag(); handleGroupDragEnd(); handleImageDragLeave()"
    @contextmenu="openAreaMenu($event)"
  >
    <div v-if="!hideHeader" class="panel-header desk-zone-heading">
      <h1 :id="headerId">
        <NIcon :component="ImageOutline" />
        <span>{{ getIconHeadingText(title, 'image') }}</span>
      </h1>
      <div class="header-actions">
        <button
          ref="menuButtonRef"
          class="image-menu-button icon-button"
          type="button"
          aria-haspopup="menu"
          :aria-expanded="Boolean(menu && !menu.id && !menu.groupId)"
          :aria-label="uiText.images.menu"
          :title="uiText.images.menu"
          @click="openHeaderMenu"
        >
          <NIcon :component="Ellipsis" />
        </button>
      </div>
    </div>

    <NScrollbar
      class="image-list-scrollbar"
      trigger="none"
      :aria-label="uiText.images.list"
      @click="closeMenu"
      @dragover.prevent="handleImageListDragOver"
      @dragleave="handleImageListDragLeave"
      @drop.prevent.stop="handleImageListDrop"
      @contextmenu.prevent.stop="openAreaMenu($event)"
    >
      <TransitionGroup :name="groupFocusMorph.isMorphing.value ? undefined : 'image-group'" tag="div" class="image-groups" :move-class="removingRows() ? 'removal-move' : undefined" @dragover.prevent @drop.stop.prevent="handleGroupsContainerDrop">
        <section
          v-for="group in groupedImages"
          :key="group.id"
          :ref="(element) => setImageGroupRef(group.id, element)"
          class="image-group"
          :class="{
            'is-collapsed': group.collapsed && !isGroupFocused(group.id),
            'is-empty': group.images.length === 0,
            'drag-hover': dragHoverGroupId === group.id,
            'is-menu-selected': openGroupMenuId === group.id,
            'is-group-focused': isGroupFocused(group.id),
          }"
          :style="group.backgroundColor ? { '--image-group-color': group.backgroundColor } : undefined"
          :data-group-id="group.id"
          @dragover="handleGroupDragOver($event, group.id)"
          @dragleave="handleGroupDragLeave($event, group.id)"
          @drop.stop.prevent="handleGroupDrop($event, group.id)"
        >
          <div
            class="image-group-heading"
            :class="{
              'is-dragging': draggingGroupId === group.id,
              'is-static': groupedImages.length <= 1 || isGroupFocused(group.id),
              'is-sort-drop-target': group.collapsed && !isGroupFocused(group.id) && dragHoverGroupId === group.id,
            }"
            :draggable="groupedImages.length > 1 && !isGroupFocused(group.id)"
            @contextmenu.stop="openGroupMenu($event, group.id)"
            @dragstart="handleGroupDragStart($event, group.id)"
            @dragover="handleGroupDragOver($event, group.id)"
            @drop.stop.prevent="handleGroupDrop($event, group.id)"
            @dragend="handleGroupDragEnd"
          >
            <button
              v-if="!isGroupFocused(group.id)"
              type="button"
              class="image-group-collapse-button"
              :class="{ 'is-collapsed': group.collapsed }"
              :aria-label="group.collapsed ? uiText.images.expandGroup : uiText.images.collapseGroup"
              :aria-expanded="!group.collapsed"
              @mousedown.prevent
              @click.stop="handleToggleGroupCollapsed(group)"
              @dblclick.stop
            >
              <NIcon :component="ChevronDownOutline" />
            </button>
            <span v-if="group.backgroundColor" class="group-color-dot image-group-color-dot" aria-hidden="true" />
            <span class="image-group-title" :title="group.title">{{ group.title }}</span>
            <span class="image-group-count">{{ group.images.length }}</span>
            <button
              v-if="isGroupFocused(group.id)"
              type="button"
              class="image-group-focus-button icon-button"
              :class="{ 'is-hover-suppressed': focusButtonHoverSuppressedId === group.id }"
              data-testid="image-group-exit-focus"
              :aria-label="uiText.common.exitFullscreen"
              :title="uiText.common.exitFullscreen"
              @mousedown.prevent
              @click.stop="focusButtonHoverSuppressedId = group.id; exitGroupFocus()"
              @pointermove="($event.movementX || $event.movementY) && (focusButtonHoverSuppressedId = null)"
              @dblclick.stop
            >
              <NIcon :component="Minimize2" />
            </button>
            <button
              type="button"
              class="image-group-add-button icon-button"
              :aria-label="uiText.images.uploadImage"
              :title="uiText.images.uploadImage"
              @mousedown.prevent
              @click.stop="openLocalFilePicker(group.id, $event.currentTarget as HTMLElement)"
              @dblclick.stop
            >
              <NIcon :component="AddOutline" />
            </button>
            <button
              type="button"
              class="image-group-paste-button icon-button desk-paste-button"
              :aria-label="uiText.images.pasteImage"
              :title="uiText.images.pasteImage"
              @mousedown.prevent
              @click.stop="pasteIntoGroup(group.id, $event.currentTarget as HTMLElement)"
              @dblclick.stop
            >
              <NIcon :component="ClipboardOutline" />
            </button>
            <button
              type="button"
              class="image-group-menu-button icon-button"
              aria-haspopup="menu"
              :aria-expanded="openGroupMenuId === group.id"
              :aria-label="uiText.images.menu"
              :title="uiText.images.menu"
              @mousedown.prevent
              @click.stop="openGroupMenu($event, group.id, true)"
              @dblclick.stop
            >
              <NIcon :component="Ellipsis" />
            </button>
          </div>
          <div
            class="image-group-content"
            :class="{ 'is-collapsed': group.collapsed && !isGroupFocused(group.id) }"
            :aria-hidden="group.collapsed && !isGroupFocused(group.id)"
            :inert="group.collapsed && !isGroupFocused(group.id)"
          >
            <div class="image-group-clip">
              <button
                v-if="group.images.length === 0"
                type="button"
                class="workbench-empty-hint image-empty-hint"
                :aria-label="uiText.images.emptyAction"
                :title="uiText.images.emptyHint.replace(/\n/g, ' ')"
                @click.stop="openLocalFilePicker(group.id, $event.currentTarget as HTMLElement)"
              >
                <NIcon :component="ImagePlus" />
                <span class="image-empty-hint-label">{{ uiText.images.emptyAction }}</span>
              </button>
              <TransitionGroup :name="groupFocusMorph.isMorphing.value ? undefined : 'image-reorder'" tag="div" class="image-list" :move-class="removingRows() ? 'removal-move' : undefined" @before-leave="positionLeavingImage">
                <div
                  v-for="(image, index) in group.images"
                  :key="image.id"
                  :ref="(element) => setImageCardRef(image.id, element)"
                  class="image-card"
                  :data-image-id="image.id"
                  :class="{
                    'is-dragging': draggingId === image.id,
                    'is-active': image.id === activePreviewId,
                    'is-menu-selected': menu?.id === image.id,
                    'is-paste-highlighted': image.id === pasteHighlightedId,
                    'is-drop-target': image.id === externalDropTargetId,
                    'is-missing': missingImageIds.has(image.id),
                  }"
                  role="button"
                  tabindex="0"
                  @click="handleImageCardClick($event, image.id)"
                  @keydown="handleCardSortKey($event, image.id)"
                  @keydown.enter.stop.prevent="handleCardEnter(image.id)"
                  @keydown.space.stop.prevent="handleImageCardClick($event as unknown as MouseEvent, image.id)"
                  @dblclick.stop.prevent="!missingImageIds.has(image.id) && emit('copy', image.id)"
                  @contextmenu.stop="openMenu($event, image.id)"
                  @dragover="handleImageCardDragOver($event, image.id)"
                  @dragleave="handleImageCardDragLeave(image.id)"
                  @drop="handleImageCardDrop($event, image.id)"
                  @pointerdown="handleImagePointerDown($event, image, group.id)"
                >
                  <span class="image-index">{{ index + 1 }}</span>
                  <img
                    v-if="image.src && !missingImageIds.has(image.id)"
                    :src="image.src"
                    :alt="uiText.images.thumbnailAlt"
                    loading="lazy"
                    decoding="async"
                    draggable="true"
                    @error="markImageFailed(image.id)"
                    @dragstart.stop="handleImageNativeDragStart($event, image, index, group.id)"
                  />
                  <span v-else class="image-missing">{{ missingImageIds.has(image.id) ? uiText.images.missingDelete : uiText.images.loading }}</span>
                </div>
              </TransitionGroup>
            </div>
          </div>
        </section>
      </TransitionGroup>
    </NScrollbar>

    <div
      v-if="imageDragPreview"
      class="image-drag-preview"
      :style="imageDragPreviewStyle"
      aria-hidden="true"
    >
      <span class="image-index">{{ imageDragPreview.index }}</span>
      <img v-if="imageDragPreview.src" :src="imageDragPreview.src" :alt="uiText.images.thumbnailAlt" draggable="false" />
      <span v-else class="image-missing">{{ uiText.images.loading }}</span>
    </div>

    <ContextMenu
      v-if="menu"
      :x="menu.x"
      :y="menu.y"
      :options="menuOptions"
      @select="handleMenuSelect"
      @clickoutside="exclusiveMenu.handleClickOutside"
    />

    <ImageGroupDialog
      ref="groupDialogRef"
      :language="language"
      :groups="effectiveGroups"
      @confirm="emit('saveGroup', $event)"
    />
  </section>
</template>
