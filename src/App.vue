<script setup lang="ts">
const offlineBuild = import.meta.env.VITE_MINI_DESK_OFFLINE === "1";
import { TITLE_MAX_LENGTH, limitTitle } from "./state/titleLimits";
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { darkTheme, dateEnUS, dateZhCN, enUS, NAlert, NButton, NCheckbox, NConfigProvider, NGlobalStyle, NInput, NModal, zhCN } from "naive-ui";
import CompanionBubble from "./components/CompanionBubble.vue";
import CommandPalette from "./components/CommandPalette.vue";
import { Trash2 } from "lucide-vue-next";
import { dragDelete, updateDragDelete, finishDragDelete, cancelDragDelete } from "./utils/dragDelete";
import { LogoGithub } from "@vicons/ionicons5";
import DialogInputContextMenu from "./components/DialogInputContextMenu.vue";
import ImagePanel from "./components/ImagePanel.vue";
import ImagePreview from "./components/ImagePreview.vue";
import MobileHome from "./components/MobileHome.vue";
import MobileInboxCapture from "./components/MobileInboxCapture.vue";
import QuickButtons from "./components/QuickButtons.vue";
import SettingsMenu from "./components/SettingsMenu.vue";
import SpacePanel from "./components/SpacePanel.vue";
import TodoPanel from "./components/TodoPanel.vue";
import { normalizeSpaceMaxColumns, normalizeTodoMaxColumns, resolveTodoColumns } from "./state/columns";
import { normalizeQuickColor } from "./state/quickColors";
import WelcomeChoices from "./components/WelcomeChoices.vue";
import WorkbenchShell from "./components/WorkbenchShell.vue";
import WorkspaceSwitcher from "./components/WorkspaceSwitcher.vue";
import { getCompanionGifSrc, getCompanionNotificationIconSrc } from "./state/companionGifThemes";
import { nextManualTheme, resolveTheme, type ResolvedTheme } from "./state/theme";
import {
  DEFAULT_IMAGE_GROUP_ID,
  insertImageIntoGroupList,
  moveImageToGroupBottom,
  moveImageToGroupList,
  orderImagesByGroups,
  resolveImageGroupId,
} from "./state/imageGroups";
import {
  deleteStoredImage,
  getImagePayloadId,
  hydrateCustomCompanionGif,
  hydrateStoredImages,
  persistCustomCompanionGifPayloads,
  persistImagePayloads,
  pruneStoredImagePayloads,
  orphanedImagePayloads,
  storeImagePayload,
} from "./state/images";
import { getMessage, withKaomoji, withoutKaomoji, type MessageKey } from "./state/messages";
import {
  getDefaultTitles,
  getDisplaySpaceTitle,
  getDisplayTodoListTitle,
  getGuideMessages,
  getStoredSpaceTitle,
  getStoredTodoListTitle,
  getUiText,
  normalizeLanguage,
} from "./state/i18n";
import { findTodoListByTitle } from "./state/todoListNames";
import {
  TODO_DENSITY_THRESHOLD,
  addTodo as addTodoToMap,
  assignTodoListColumn,
  clearCompleted,
  completeTodo,
  dropTodo,
  editTodoDetails,
  nestTodo,
  setCurrentTodo,
  moveTodo as moveTodoInMap,
  removeEmptyTodo,
  removeTodo as removeTodoFromMap,
  removeTodoListData,
  setTodoNotifyAt,
  splitTodo as splitTodoInMap,
  starTodo,
  todoKey,
  updateTodoText,
} from "./state/todos";
import { DEFAULT_BOARD_TITLE, defaultWorkspace, STORAGE_KEY, LEGACY_STORAGE_KEY } from "./state/defaults";
import { applyThemeColor } from "./state/theme-color";
import { readWorkbenchWidthRatios, restoreWorkbenchWidthRatios, removeWorkspaceLayoutPrefs } from "./state/layoutPrefs";
import { EXAMPLE_DESKTOP_TEXT, hasExampleWorkspace } from "./state/exampleDesktopText";
import { createWorkspaceData, ensureUniqueWorkspaceTitle, getWorkspaceBoardTitle, projectLegacySpaceLines, removeWorkspace, reorderWorkspaces } from "./state/workspaces";
import * as workspaceMover from "./state/workspaceMoves";
import { mergeImportedWorkspace } from "./state/workspaceImport";
import { QUICK_BUTTON_OTHER_GROUP_ID, QUICK_DENSITY_THRESHOLD, assignQuickTagColumn, distributeQuickTagColumns, formatQuickCopiedPreview, reorderQuickButton, toggleQuickHiddenVisibility } from "./state/quickButtons";
import { isQuickAppScheme } from "./state/quickApps";
import { pickRandomTip, pickWorkbenchTipArea, resolveTipGuideKey, type TipPickState } from "./state/guideTips";
import { isValidNotifyAt } from "./state/deadlines";
import { INBOX_FOCUS_THROTTLE_MS, INBOX_PULL_INTERVAL_MS } from "./sync/config";
import {
  clearRememberedInboxCode,
  formatInboxCode,
  generateInboxCode,
  importedPayloadHasInbox,
  isValidInboxCode,
  loadRememberedInboxCode,
  normalizeInboxCode,
  parseInboxFragment,
  saveRememberedInboxCode,
} from "./sync/pairing";
import { applyInboxItems, pullAllInboxes } from "./sync/pull";
import { inboxKeyHash } from "./sync/crypto";
import { checkInboxKeyStatus, registerInboxKey, revokeInboxKey } from "./sync/inboxClient";
import StyledConfirm from "./components/StyledConfirm.vue";
import { useStyledConfirm } from "./sync/useStyledConfirm";
import { loadAiEnabled, loadAiPrivacyConsent, saveAiEnabled, saveAiPrivacyConsent } from "./sync/aiPreferences";
import { polishClipboardText } from "./sync/polishClient";
import type { PolishKind, PolishResult, PolishStyle, PolishTodoItem } from "./sync/polishClient";
import type { SmartPastePhase } from "./utils/smartPaste";
import { getDocumentPictureInPictureApi } from "./utils/documentPip";
import { copyTextToClipboard } from "./utils/clipboard";
import { binaryStringToBytes } from "./utils/base64";
import { observeMediaQuery } from "./utils/mediaQuery";
import { collapseTextEntrySelection, isTextEntryTarget } from "./utils/dom";
import { extractRetainedImageIds, useUndoHistory } from "./composables/useUndoHistory";
import { useTodoNotifications } from "./composables/useTodoNotifications";
import { useCompanionBubble } from "./composables/useCompanionBubble";
import { useBoardPersistence } from "./composables/useBoardPersistence";
import { useAppVersionCheck } from "./composables/useAppVersionCheck";
import type { NotifiableTodo } from "./composables/useTodoNotifications";
import {
  createId,
  exportUndoSnapshotState,
  getSerializableWorkspace,
  getSerializableState,
  loadState,
  normalizeImportedState,
  normalizeWorkspaceData,
  saveStateWithConflictCheck,
} from "./state/storage";
import type { ImagePlacementHint, ImageReplacementHint, SaveScope } from "./state/storage";
import { appendContinuingListFormat } from "./utils/textEditor";
import { setStickySelection } from "./utils/caret";
import { MOTION_DURATION_MEDIUM } from "./state/motion";
import type { AppLanguage, BoardState, CompanionGifTheme, DraggedTodo, GuideKey, ImagePasteFeedback, ImagePasteRequest, LineItem, QuickApiBodyType, QuickApiHeader, QuickApiMethod, QuickButton, QuickButtonType, StoredImage, TodoItem, TodoListConfig, TodoListId, TodoPeriod, TodoStarChange, WorkspaceData, WorkspaceInbox, WorkspaceMoveTarget, WorkspaceSpace, ZoneKey } from "./types";

const ShortcutHelp = defineAsyncComponent(() => import("./components/ShortcutHelp.vue"));
// 配对弹窗含 qrcode 依赖，异步加载避免二维码库进主包；v-if + :key 用法与同步组件一致。
const WorkspaceInboxDialog = defineAsyncComponent(() => import("./components/WorkspaceInboxDialog.vue"));

// 940 而非 900：viewport-fit=cover（index.html）下 iPhone Pro Max 横屏布局宽度为完整 932pt
// （cover 前是去刘海的 ~814pt），不抬高断点会让横屏从速记壳翻成桌面看板。
const MOBILE_BREAKPOINT_QUERY = "(max-width: 940px)";
const IMAGE_DELETE_GRACE_MS = 5000;
const IMAGE_PREVIEW_CLOSE_MS = MOTION_DURATION_MEDIUM;
const IMAGE_DENSITY_THRESHOLD = 10;
const WORKSPACE_DENSITY_GROUP_TIP_CHANCE = 0.5;
const STATE_SYNC_CHANNEL = "mini-desk-state-sync";

function getInitialMobileBlocked(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(MOBILE_BREAKPOINT_QUERY).matches;
}

const firstLaunch = !localStorage.getItem(STORAGE_KEY) && !localStorage.getItem(LEGACY_STORAGE_KEY);
const exampleDialogVisible = ref(firstLaunch);
const exampleLoading = ref(false);
const exampleRepeatConfirm = ref(false);
const state = reactive<BoardState>(loadState());
const activeWorkspace = computed<WorkspaceData>(
  () => state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId) ?? state.workspaces[0],
);
/** 右键「移动到空间」子菜单的目标（已排除当前空间；标题与切换器一致）。 */
const workspaceMoveTargets = computed<WorkspaceMoveTarget[]>(() =>
  state.workspaces
    .filter((workspace) => workspace.id !== state.activeWorkspaceId)
    .map((workspace) => ({
      id: workspace.id,
      title: getWorkspaceBoardTitle(workspace),
      lists: workspace.todoLists.map((list) => ({ id: list.id, title: getDisplayTodoListTitle(list, state.language) })),
      quickGroups: workspace.quickTags.map((tag) => ({ id: tag.id, title: tag.title })),
      imageGroups: workspace.imageGroups.map((group) => ({ id: group.id, title: group.title })),
    })),
);
const orderedWorkspaceImages = computed<StoredImage[]>(() =>
  orderImagesByGroups(activeWorkspace.value.images, activeWorkspace.value.imageGroups),
);
const syncClientId = createId();
const {
  undoSnapshots,
  lastUndoSnapshot,
  recordTextEdit,
  finishTextEdit,
  recordUndoCheckpoint,
  createUndoSnapshot,
  undoLastBoardChange,
  resetHistory: resetUndoHistory,
  isRestoring: isUndoRestoring,
} = useUndoHistory(state, {
  isMounted: () => appMounted,
  cancelPendingEdits: () => {
    resetTextGenerationBaseline();
    emptyTodoRemovalTimers.forEach((timer) => window.clearTimeout(timer));
    emptyTodoRemovalTimers.clear();
  },
  clearTransientUi: (nextState) => {
    const restoredWorkspace = nextState.workspaces.find((workspace) => workspace.id === nextState.activeWorkspaceId);
    if (nextState.activeWorkspaceId !== state.activeWorkspaceId || !activePreviewId.value || !restoredWorkspace?.images.some((image) => image.id === activePreviewId.value)) {
      clearImagePreview();
    } else {
      activeEditorId.value = undefined;
    }
    pendingEditSpaceId.value = null;
    pendingEditTodoListId.value = null;
  },
  persistAfterRestore: () => {
    persistNow();
  },
});

const {
  saveStatus,
  checkImageReferences,
  textSaveTimer,
  todoSaveTimer,
  scheduleTextSave,
  scheduleTodoSave,
  flushTodoSave,
  flushTextSave,
  resetTextGenerationBaseline,
  bumpTextGeneration,
  persistPendingText,
  persistNow,
  markDirty,
  markSaving,
  markSavedNow,
  markSavedSoon,
  hasUnsavedLocalChanges,
  hasPendingEdits,
  clearTimers: clearPersistenceTimers,
} = useBoardPersistence({
  state,
  clientId: syncClientId,
  onBeforeSave: recordUndoCheckpoint,
  onConflict: () => showToast("stateConflict"),
  onSaveError: () => showBubbleText(uiText.value.app.storageSaveFailed, undefined, { force: true, hideCompanionAfter: true }, 8000),
  onMerged: (savedImages) => {
    activeWorkspace.value.images = mergeVisibleImages(savedImages as StoredImage[], activeWorkspace.value.images);
  },
  onSaved: () => {
    broadcastStateSaved();
  },
  scheduleImagePayloadPrune,
  showSaveBubble,
});

const {
  appVersion,
  availableAppVersion,
  versionPromptVisible,
  checkAppVersion,
  checkLatestAppVersion,
  updateStaticVersion,
  startPolling: startVersionPolling,
  clearTimers: clearVersionTimers,
} = useAppVersionCheck(() => appMounted);

const {
  notificationFlashKeys,
  notificationTitleFlashing,
  prepareTodoNotifications,
  refreshTodoNotifications,
  scheduleNextTodoNotification,
  fireNativeTodoNotification,
  startNotificationTitleFlash,
  queueTodoNotificationFlash,
  handleNotificationReturn,
  handleNotificationVisibilityChange,
  startFallbackInterval: startNotificationFallbackInterval,
  clearTimers: clearNotificationTimers,
} = useTodoNotifications(state, {
  isMounted: () => appMounted,
  boardTitle: () => boardTitle.value,
  isBoardBlocked: shouldBlockBoardEffects,
  hasPendingConfirm: () => Boolean(pendingConfirm.value),
  showCrossWorkspacePrompt: showCrossWorkspaceReminderPrompt,
  showNotificationIssue: (issue) => showBubbleText(
    issue === "permission" ? uiText.value.app.notifyPermissionRequired : uiText.value.app.notifyUnsupported,
    undefined, { force: true, hideCompanionAfter: true }, 6000,
  ),
});

const {
  defaultMessages,
  dismissDefaultMessage,
  pauseDefaultMessage,
  resumeDefaultMessage,
  bubbleMessage,
  bubbleSequence,
  bubbleLink,
  bubbleSignature,
  bubbleVisible,
  companionDismissing,
  bubbleActionText,
  runBubbleAction,
  companionFocused,
  companionPosition,
  bubbleAnchor,
  pendingConfirm,
  bubbleClearSignal,
  showBubble,
  showBubbleText,
  hideBubbleMessage,
  pauseBubbleTimer,
  resumeBubbleTimer,
  requestConfirmation,
  confirmCompanionAction,
  secondaryCompanionAction,
  cancelCompanionAction,
  clearPendingConfirm,
  getToastPosition,
  setBubbleExpiredHandler,
  setHostHideCompanion,
  clearTimers: clearBubbleTimers,
} = useCompanionBubble({
  state,
  setActiveGuideKey: (key) => { activeGuideKey.value = key; },
  confirmLabels: () => ({ yes: uiText.value.common.yes, no: uiText.value.common.no }),
  isBoardBlocked: shouldBlockBoardEffects,
  isMobileLayout,
});
setBubbleExpiredHandler((options) => {
  if (options.guideKey) activeGuideKey.value = null;
});
setHostHideCompanion(() => {
  hideBubbleMessage({ fadeCompanion: true });
  activeGuideKey.value = null;
});
// Bumped after "clear data" so the whole workbench shell remounts and its
// entrance choreography (command bar settles, zones rise left→right) replays —
// the same animation as a fresh page load.
const boardEpoch = ref(0);
const activePreviewId = ref<string | undefined>();
const pasteFeedback = ref<ImagePasteFeedback | undefined>();
const closingPreviewId = ref<string | undefined>();
const previewCloseTimer = ref<number | undefined>();
const activeEditorId = ref<string | undefined>();
const importInput = ref<HTMLInputElement | null>(null);
const importFeedbackAnchor = ref<HTMLElement | undefined>();
const pendingEditSpaceId = ref<string | null>(null);
const pendingEditTodoListId = ref<string | null>(null);
const workspaceDialogVisible = ref(false);
const storageUsageVisible = ref(false);
const storageUsageLoading = ref(false);
const storageUsageError = ref(false);
const orphanScanError = ref(false);
const orphanUsage = ref({ count: 0, bytes: 0 });
let orphanScanSequence = 0;
async function refreshOrphanUsage(): Promise<void> {
  const sequence = ++orphanScanSequence;
  try {
    const usage = await orphanedImagePayloads(collectSafeRetainedIds());
    if (appMounted && sequence === orphanScanSequence) orphanUsage.value = usage;
  } catch {
    if (sequence === orphanScanSequence) orphanUsage.value = { count: 0, bytes: 0 };
  }
}
function refreshOrphanUsageForMenu(): void {
  orphanUsage.value = { count: 0, bytes: 0 };
  void refreshOrphanUsage();
}
const orphanConfirm = ref(false);
const fullImport = ref<BoardState | null>(null);
const storageUsageRows = ref<Array<{ id: string; title: string; count: number; bytes: number; imageBytes: number }>>([]);
async function showStorageUsage(): Promise<void> {
  const sequence = ++orphanScanSequence;
  storageUsageVisible.value = true;
  storageUsageLoading.value = true;
  storageUsageError.value = false;
  orphanScanError.value = false;
  storageUsageRows.value = [];
  // Start the orphan scan independently of workspace image hydration.
  const orphanScan = Promise.resolve().then(() => orphanedImagePayloads(collectSafeRetainedIds()))
    .then(usage => ({ usage, error: false as const }), () => ({ error: true as const }));
  try {
    const rows = [];
    for (const workspace of state.workspaces) {
      const hydrated = await hydrateStoredImages(workspace.images);
      if (hydrated.some((image) => !image.src)) storageUsageError.value = true;
      const metadata = JSON.stringify(getSerializableWorkspace(workspace));
      const imageBytes = hydrated.reduce((sum, image) => sum + (image.src ? new Blob([image.src]).size : 0), 0);
      const bytes = new Blob([metadata]).size + imageBytes;
      rows.push({ id: workspace.id, title: getWorkspaceBoardTitle(workspace), count: workspace.images.length, bytes, imageBytes });
    }
    storageUsageRows.value = rows;
  } catch {
    storageUsageError.value = true;
  } finally {
    const result = await orphanScan;
    if (sequence === orphanScanSequence) {
      if (result.error) { orphanScanError.value = true; storageUsageError.value = true; }
      else orphanUsage.value = result.usage;
    }
    storageUsageLoading.value = false;
  }
}
function collectSafeRetainedIds(): Set<string> {
  const retained = collectRetainedImagePayloadIds();
  for (const workspace of state.workspaces) {
    for (const image of workspace.images) {
      retained.add(image.id);
    }
  }
  // A malformed persisted state cannot safely establish which payloads are unused.
  for (const key of [STORAGE_KEY, LEGACY_STORAGE_KEY]) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    const stored: unknown = JSON.parse(raw);
    extractRetainedImageIds(stored).forEach((id) => retained.add(id));
    // Also preserve legacy image IDs when the live payload uses a newer key.
    const visit = (value: unknown): void => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value)) { value.forEach(visit); return; }
      const record = value as Record<string, unknown>;
      if (typeof record.id === "string") retained.add(record.id);
      Object.values(record).forEach(visit);
    };
    visit(stored);
  }
  return retained;
}
async function cleanOrphans(): Promise<void> {
  orphanConfirm.value = false;
  storageUsageLoading.value = true;
  try {
    await orphanedImagePayloads(collectSafeRetainedIds(), true);
    await showStorageUsage();
  } catch { storageUsageError.value = true; storageUsageLoading.value = false; }
}
function formatStorageBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
}
const clearWorkspaceId = ref<string | null>(null);
const clearWorkspaceAnchor = ref<HTMLElement>();
const clearWorkspace = computed(() => state.workspaces.find((workspace) => workspace.id === clearWorkspaceId.value));
const importConflict = ref<{ source: WorkspaceData; targetId: string; zones: ZoneKey[]; legacy: boolean; add: () => Promise<void>; replace: () => Promise<void>; finish: (workspace: WorkspaceData, includeInboxNotice?: boolean) => Promise<void>; cancel: () => void } | null>(null);
const importCopyConflicts = ref(false);
const importReplaceConfirm = ref(false);
const importPreview = computed(() => {
  const pending = importConflict.value;
  const target = pending && state.workspaces.find((item) => item.id === pending.targetId);
  return pending && target ? mergeImportedWorkspace(target, pending.source, pending.zones, state.language, importCopyConflicts.value) : null;
});
async function confirmImportMerge(): Promise<void> {
  if (shouldBlockBoardEffects()) return;
  const pending = importConflict.value;
  const target = pending && state.workspaces.find((item) => item.id === pending.targetId);
  if (!pending || !target) return;
  const result = mergeImportedWorkspace(target, pending.source, pending.zones, state.language, importCopyConflicts.value);
  try {
    await persistImagePayloads(result.imagesToPersist.filter((image) => Boolean(image.src)));
  } catch (error) {
    showPayloadSaveError(error);
    return;
  }
  state.workspaces = state.workspaces.map((item) => item.id === target.id ? result.workspace : item);
  state.activeWorkspaceId = target.id;
  boardEpoch.value++;
  importConflict.value = null;
  await pending.finish(result.workspace, false);
}
const exportWorkspaceId = ref<string | null>(null);
const workspaceExporting = ref(false);
const exportAnchor = ref<HTMLElement>();
const exportZones = ref<ZoneKey[]>(["assets", "notes", "tasks", "workspace"]);
const exportZoneKeys: ZoneKey[] = ["assets", "notes", "tasks", "workspace"];
const workspaceDialogMode = ref<"create" | "rename">("create");
const workspaceDialogId = ref<string | null>(null);
const workspaceDraftTitle = ref("");
const workspaceDraftSlogan = ref("");
const inboxPairingWorkspaceId = ref<string | null>(null);
const inboxPairTarget = computed(() => state.workspaces.find((workspace) => workspace.id === inboxPairingWorkspaceId.value) ?? null);
const imagePayloadPruneTimer = ref<number | undefined>();
const emptyTodoRemovalTimers = new Map<string, number>();
const pendingImagePayloadDeletions = new Map<string, number>();
const pendingClearPayloadIds = new Set<string>();
const shortcutHelpVisible = ref(false);
const commandPaletteVisible = ref(false);
const workbenchRef = ref<InstanceType<typeof WorkbenchShell> | null>(null);

const flashTimers = new WeakMap<HTMLElement, number>();
function flashTarget(target: HTMLElement, attribute = "data-palette-target", duration = 900): void {
  window.clearTimeout(flashTimers.get(target));
  target.setAttribute(attribute, "");
  flashTimers.set(target, window.setTimeout(() => target.removeAttribute(attribute), duration));
}

function revealPaletteTarget(target: HTMLElement): void {
  flashTarget(target);
  target.scrollIntoView?.({ block: "center", inline: "nearest" });
}

// Searching another group while fullscreen switches only the targeted area.
function followFullscreenResult(panel: "quick" | "todos" | "spaces", id: string | undefined): boolean {
  const groups = activeWorkspace.value.fullscreenGroups;
  if (!groups?.[panel] || groups[panel] === id) return false;
  if (id) groups[panel] = id;
  else delete groups[panel];
  return true;
}

function runQuickButtonFromPalette(id: string): void {
  const workspace = activeWorkspace.value;
  const button = workspace.quickButtons.find(item => item.id === id);
  if (!button || pendingApiIds.value.has(id)) return;
  const tag = workspace.quickTags.find(item => item.id === button.tagId);
  const switched = followFullscreenResult("quick", tag?.id);
  if (switched || !workspace.zoneVisibility.notes || (tag ? tag.collapsed : workspace.quickOtherCollapsed)) {
    workspace.zoneVisibility.notes = true;
    if (tag) tag.collapsed = false;
    else workspace.quickOtherCollapsed = false;
    persistNow();
  }
  const selector = `.quick-button[data-id="${cssAttrValue(id)}"]`;
  const findButton = () => document.querySelector<HTMLElement>(selector)
    ?? getDocumentPictureInPictureApi()?.window?.document.querySelector<HTMLElement>(selector);
  // Keep clipboard and window.open inside the user gesture.
  void handleQuickButton(id, findButton() ?? undefined);
  void nextTick(async () => {
    workbenchRef.value?.revealZone("notes");
    await nextTick();
    const target = findButton();
    if (target) revealPaletteTarget(target);
  });
}

const todoPanel = ref<InstanceType<typeof TodoPanel> | null>(null);

async function selectTodoFromPalette(period: string, id: string): Promise<void> {
  const workspace = activeWorkspace.value;
  const list = workspace.todoLists.find(item => item.id === period);
  const todo = workspace.todos[period]?.find(item => item.id === id);
  if (!list || !todo) return;
  todoPanel.value?.leaveTaskFocus();
  const folded = todo.parentId && workspace.todos[period].some(item => item.id === todo.parentId && item.folded);
  if (folded && todo.parentId) workspace.todos = editTodoDetails(workspace.todos, period, todo.parentId, { folded: false });
  const switched = followFullscreenResult("todos", period);
  if (folded || switched || !workspace.zoneVisibility.tasks || list.collapsed || (todo.done && !workspace.showCompletedTodos[period])) {
    workspace.zoneVisibility.tasks = true;
    list.collapsed = false;
    if (todo.done) workspace.showCompletedTodos[period] = true;
    persistNow();
  }
  await nextTick();
  workbenchRef.value?.revealZone("tasks");
  await nextTick();
  const input = getTodoInput(period, id);
  if (!input) return;
  input.click();
  input.focus({ preventScroll: true });
  revealPaletteTarget(input.closest<HTMLElement>(".todo-item") ?? input);
}

async function selectSpaceFromPalette(id: string, query: string): Promise<void> {
  const workspace = activeWorkspace.value;
  const space = workspace.spaces.find(item => item.id === id);
  if (!space) return;
  followFullscreenResult("spaces", id);
  workspace.zoneVisibility.workspace = true;
  space.collapsed = false;
  activateSpace(id);
  await nextTick();
  workbenchRef.value?.revealZone("workspace");
  await nextTick();
  const textarea = document.querySelector<HTMLTextAreaElement>(
    `.workspace-panel [data-space-card-id="${cssAttrValue(id)}"] .text-editor-textarea`,
  ) ?? getDocumentPictureInPictureApi()?.window?.document.querySelector<HTMLTextAreaElement>(
    `[data-space-pip-id="${cssAttrValue(id)}"] .text-editor-textarea`,
  );
  if (!textarea) return;
  textarea.click();
  await nextTick();
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  if (!textarea.isConnected || textarea.ownerDocument.activeElement !== textarea) return;
  revealPaletteTarget(textarea.closest<HTMLElement>(".space-card") ?? textarea);
  const offset = query ? textarea.value.toLowerCase().indexOf(query) : -1;
  if (offset >= 0) {
    setStickySelection(textarea, offset, offset + query.length);
    textarea.dispatchEvent(new Event("palette-reveal"));
  }
}
const aboutVisible = ref(false);
const updateCheckVisible = ref(false);
const updateChecking = ref(false);
const isMobileBlocked = ref(getInitialMobileBlocked());
// URL 带 #inbox=<12位码> 时优先；否则回退手机壳本地记忆（主屏图标/微信入口丢 fragment 的场景）。
const mobileInboxCode = ref<string | null>(offlineBuild ? null : (parseInboxFragment(window.location.hash) ?? loadRememberedInboxCode()));
const mobileInboxCodeError = ref<string | null>(null);
const mobileInboxCodeChecking = ref(false);
// 手机速记草稿上提：换码卸载重挂（甚至跨会话内的多次换码）内容不丢。
const mobileInboxDraftText = ref("");
// 手机壳内任何来源（初始 URL 解析/hashchange/手动输码）的有效码都顺手记住，裸访问下次自动配对；
// 桌面端不写（不产生手机记忆副作用）。immediate 覆盖初始 fragment 场景，重复写入幂等。
watch(
  [mobileInboxCode, isMobileBlocked],
  ([code, blocked]) => {
    if (blocked && code) saveRememberedInboxCode(code);
  },
  { immediate: true },
);
watch(isMobileBlocked, (blocked) => {
  if (blocked && importConflict.value) {
    importConflict.value.cancel();
    importConflict.value = null;
  }
});
let appMounted = false;
let pendingBrowserImagePasteRequest: { request: ImagePasteRequest; token: number } | undefined;
let browserImagePasteRequestToken = 0;
let pasteFeedbackToken = 0;
let stateSyncChannel: BroadcastChannel | null = null;

type BubbleOptions = {
  hideCompanionAfter?: boolean;
  guideKey?: GuideKey;
  linkText?: string;
  linkHref?: string;
  signatureText?: string;
};

type PersistOptions = {
  force?: boolean;
  imagePlacement?: ImagePlacementHint;
  imageReplacement?: ImageReplacementHint;
};

type WorkspaceDensityState = "saved" | "saving" | "dirty";
type DensityAreaType = "todos" | "quickButtons" | "images";

type DensityArea = {
  type: DensityAreaType;
  label: string;
  count: number;
};

const GUIDE_MESSAGE_DURATION_MS = 5000;
const GITHUB_REPO_URL = "https://github.com/xiangjianan/mini-desk";
const GITHUB_REPO_LABEL = "xiangjianan / mini-desk";
const activeGuideKey = ref<GuideKey | null>(null);
/** GIF 点击 Tips 的轮换状态：换指南区域从头开始，同区域逐条前进。 */
const companionTipPick = ref<TipPickState | null>(null);

/** 系统明暗偏好：默认 false（浅色），监听 prefers-color-scheme 变化。 */
const systemDark = ref(false);
/** 解析后的实际渲染主题：auto 时跟随 systemDark。 */
const effectiveTheme = computed<ResolvedTheme>(() => resolveTheme(state.theme, systemDark.value));
const naiveTheme = computed(() => (effectiveTheme.value === "dark" ? darkTheme : null));
const naiveThemeOverrides = computed(() => {
  const dark = effectiveTheme.value === "dark";
  return {
    Button: dark ? {
      textColorPrimary: "#131314",
      textColorHoverPrimary: "#131314",
      textColorPressedPrimary: "#131314",
      textColorFocusPrimary: "#131314",
    } : {},
    common: {
      primaryColor: dark ? "#8ab4f8" : "#4285f4",
      primaryColorHover: dark ? "#a8c7fa" : "#3367d6",
      primaryColorPressed: dark ? "#669df6" : "#2a56c6",
      primaryColorSuppl: dark ? "#8ab4f8" : "#4285f4",
      infoColor: dark ? "#8ab4f8" : "#4285f4",
      errorColor: dark ? "#f28b82" : "#d93025",
      errorColorHover: dark ? "#f6aea9" : "#c5221f",
      errorColorPressed: dark ? "#ee675c" : "#a50e0e",
      borderRadius: "10px",
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif',
    },
  };
});
const naiveLocale = computed(() => (state.language === "en" ? enUS : zhCN));
const naiveDateLocale = computed(() => (state.language === "en" ? dateEnUS : dateZhCN));
const uiText = computed(() => getUiText(state.language));
const companionVisible = computed(() => companionFocused.value || bubbleVisible.value);
const displayedPreviewId = computed(() => activePreviewId.value ?? closingPreviewId.value);
const imagePreviewClosing = computed(() => Boolean(closingPreviewId.value) && !activePreviewId.value);
// 菜单版本号始终显示正在运行的本地版本：云上有新版只点亮红点，
// 点击更新并重载进新版后数字才会变（availableAppVersion 仅供更新横幅）。

const densityGroupingTipKeys: Partial<Record<DensityAreaType, MessageKey>> = {
  todos: "workspaceDensityTodoGroup",
  quickButtons: "workspaceDensityQuickGroup",
};
const densityAreas = computed(() => getDensityAreas());
const overLimitDensityAreas = computed(() => densityAreas.value.filter((area) => area.count > getDensityThreshold(area.type)));
const workspaceDensityStatus = computed<WorkspaceDensityState>(() => {
  const overTypes = new Set(overLimitDensityAreas.value.map((area) => area.type));
  if (overTypes.size >= 3) return "dirty";
  if (overTypes.size > 0) return "saving";
  return "saved";
});
const workspaceDensityLabel = computed(() => {
  if (workspaceDensityStatus.value === "dirty") return uiText.value.app.densityCrowded;
  if (workspaceDensityStatus.value === "saving") return uiText.value.app.densityWarning;
  return uiText.value.app.densityGood;
});

const boardTitle = computed(() => getWorkspaceBoardTitle(activeWorkspace.value));
const boardSlogan = computed(() => activeWorkspace.value.customTitles["board-slogan"]?.trim() ?? "");
const titles = computed(() =>
  Object.fromEntries(
    Object.entries(getDefaultTitles(state.language)).map(([id, title]) => [id, activeWorkspace.value.customTitles[id] || title]),
  ) as Record<string, string>,
);
const displayTodoLists = computed<TodoListConfig[]>(() =>
  activeWorkspace.value.todoLists.map((list) => ({
    ...list,
    title: getDisplayTodoListTitle(list, state.language),
  })),
);
const displaySpaces = computed<WorkspaceSpace[]>(() =>
  activeWorkspace.value.spaces.map((space) => ({
    ...space,
    title: getDisplaySpaceTitle(space, state.language),
  })),
);

function updateMobileBlocked(matches: boolean): void {
  const wasMobileBlocked = isMobileBlocked.value;
  if (matches && !wasMobileBlocked) {
    clearImagePreview();
    if (textSaveTimer.value !== undefined || todoSaveTimer.value !== undefined) {
      flushTodoSave();
      flushTextSave();
    }
    clearPendingConfirm(true);
    hideBubbleMessage({ clearRetainedContent: true });
    companionFocused.value = false;
    activeGuideKey.value = null;
  }
  isMobileBlocked.value = matches;
  applyThemeColor(effectiveTheme.value);
}

function shouldBlockBoardEffects(): boolean {
  return isMobileBlocked.value;
}

function handleHashChange(): void {
  if (offlineBuild) return;
  // 仅在有合法码时跟进：清掉 fragment 不退出速记页，避免误触返回键丢失入口。
  const code = parseInboxFragment(window.location.hash);
  if (code) mobileInboxCode.value = code;
}

/** 输码配对（码由 MobileHome 分组输码拼出后回抛）：格式校验 → 联网验证注册状态（unknown/revoked 拒绝；网络失败 fail-open 放行，发送时兜底）。 */
async function confirmMobileInboxCode(code: string): Promise<void> {
  if (offlineBuild) return;
  if (mobileInboxCodeChecking.value) return;
  const normalized = normalizeInboxCode(code);
  if (!isValidInboxCode(normalized)) {
    // 移动壳上 showBubbleText 被 shouldBlockBoardEffects 拦截，提示就近显示在输码区。
    mobileInboxCodeError.value = uiText.value.app.mobileInboxCodeInvalid;
    return;
  }
  mobileInboxCodeChecking.value = true;
  let status: Awaited<ReturnType<typeof checkInboxKeyStatus>> = null;
  try {
    status = await checkInboxKeyStatus(await inboxKeyHash(normalized));
  } catch {
    status = null;
  }
  // 卸载后不再写输码态与 URL（同 revokeInbox/registerInbox 守卫惯例）。
  if (!appMounted) return;
  mobileInboxCodeChecking.value = false;
  if (status === "unknown") {
    mobileInboxCodeError.value = uiText.value.app.mobileInboxCodeUnknown;
    return;
  }
  if (status === "revoked") {
    mobileInboxCodeError.value = uiText.value.app.mobileInboxCodeRevoked;
    return;
  }
  // active 或 null（网络失败 fail-open）：照常配对。
  mobileInboxCodeError.value = null;
  mobileInboxCode.value = normalized;
  // 写回 fragment：刷新/再次打开仍停留在速记页。
  window.location.hash = `#inbox=${normalized}`;
}

/** 清码回到输码表单：清本地记忆与 URL 残留 fragment（replaceState 不触发 hashchange，也不留历史记录）并重置错误态。
 *  页脚入口的二次确认已移入 MobileHome 的底部 sheet（confirm 后才回抛 change-code）；失效提示的 change-code 事件直接调用（报错后的主动动作）。 */
function forgetMobileInboxCode(): void {
  clearRememberedInboxCode();
  mobileInboxCode.value = null;
  mobileInboxCodeError.value = null;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

/** 手机速记发送成功：复用伴宠气泡（GIF + 消息）在屏幕右下角弹出「已发送 N 条」。
 *  force 绕过移动端板效屏蔽；落点改为安全区感知的右下角（速记页无桌面编辑器可锚定）。 */
const mobileCaptureRef = ref<{ getEditorElement: () => HTMLTextAreaElement | null } | null>(null);

function positionMobileSuccessBubble(): void {
  if (!isMobileBlocked.value || !companionVisible.value) return;
  const editor = mobileCaptureRef.value?.getEditorElement();
  if (!editor) return;
  const rect = editor.getBoundingClientRect();
  companionPosition.value = {
    right: `${Math.max(12, window.innerWidth - rect.right + 12)}px`,
    bottom: `${Math.max(12, window.innerHeight - rect.bottom + 12)}px`,
  };
}

function handleMobileInboxSent(count: number): void {
  showBubbleText(uiText.value.app.mobileInboxSent.replace("{count}", () => String(count)), undefined, { force: true });
  void nextTick(positionMobileSuccessBubble);
}

/** 速记页复制反馈：点击配对码 → 复制分组码文本 → 短暂弹「复制成功/失败」提示。 */
const mobileCopyToast = ref("");
let mobileCopyToastTimer: number | undefined;

function clearMobileCopyToast(): void {
  if (mobileCopyToastTimer !== undefined) {
    window.clearTimeout(mobileCopyToastTimer);
    mobileCopyToastTimer = undefined;
  }
}

async function copyMobileInboxCode(): Promise<void> {
  const code = mobileInboxCode.value;
  if (!code) return;
  const copied = await copyTextToClipboard(formatInboxCode(code));
  clearMobileCopyToast();
  mobileCopyToast.value = copied ? uiText.value.app.mobileInboxCodeCopied : uiText.value.app.mobileInboxCodeCopyFailed;
  mobileCopyToastTimer = window.setTimeout(() => {
    mobileCopyToast.value = "";
    mobileCopyToastTimer = undefined;
  }, 1800);
}

let stopMobileBreakpoint: (() => void) | undefined;
let stopSystemThemeListener: (() => void) | undefined;

function trackDeleteDrag(event: DragEvent): void {
  updateDragDelete(event.clientX, event.clientY);
}
function cancelDeleteOnEscape(event: KeyboardEvent): void {
  if (event.key === "Escape") cancelDragDelete();
}
function dropOnDeleteZone(event: DragEvent): void {
  event.preventDefault();
  event.stopPropagation();
  finishDragDelete(event.clientX, event.clientY, true);
}

onMounted(async () => {
  window.addEventListener("dragover", trackDeleteDrag, true);
  window.addEventListener("keydown", cancelDeleteOnEscape, true);
  window.addEventListener("dragend", cancelDragDelete, true);
  appMounted = true;
  document.title = boardTitle.value;
  stopMobileBreakpoint = observeMediaQuery(MOBILE_BREAKPOINT_QUERY, updateMobileBlocked);
  // 先同步一次系统明暗偏好，再 applyTheme：auto 模式下首帧即为正确的明/暗，避免先浅后深。
  stopSystemThemeListener = observeMediaQuery("(prefers-color-scheme: dark)", (matches) => {
    systemDark.value = matches;
  });
  applyTheme();
  try {
    state.customCompanionGif = await hydrateCustomCompanionGif(state.customCompanionGif, state.customCompanionGifStored);
    state.customCompanionGifStored = {
      ...(state.customCompanionGif.light ? { light: true } : {}),
      ...(state.customCompanionGif.dark ? { dark: true } : {}),
    };
    if (state.customCompanionGif.light || state.customCompanionGif.dark) {
      await persistCustomCompanionGifPayloads(state.customCompanionGif);
      persistNow();
      lastUndoSnapshot.value = createUndoSnapshot();
    }
  } catch (error) {
    showPayloadSaveError(error);
  }
  const inlineImagePayloads = collectInlineImagePayloads(state.workspaces);
  // One-time legacy migration still walks every workspace (inline payloads must
  // reach IndexedDB before any src is dropped), but runtime hydration below only
  // needs the active workspace — inactive ones hydrate lazily on switch.
  try {
    await persistImagePayloads(inlineImagePayloads);
  } catch (error) {
    showPayloadSaveError(error);
    return;
  }
  const startupWorkspace = state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId) ?? state.workspaces[0];
  if (startupWorkspace) {
    startupWorkspace.images = await hydrateStoredImages(startupWorkspace.images, { persistLegacyPayloads: true });
  }
  releaseInactiveWorkspaceImages(state.activeWorkspaceId);
  if (!appMounted) return;
  void refreshOrphanUsage();
  checkAppVersion();
  void checkLatestAppVersion();
  window.addEventListener("keydown", handleGlobalKeydown);
  window.addEventListener("resize", positionMobileSuccessBubble);
  document.addEventListener("scroll", positionMobileSuccessBubble, true);
  window.addEventListener("focus", handleNotificationReturn);
  window.addEventListener("storage", handleStorageEvent);
  window.addEventListener("beforeunload", handleBeforeUnload);
  document.addEventListener("paste", handlePaste);
  window.addEventListener("blur", clearDeferredImagePaste);
  document.addEventListener("visibilitychange", handleDocumentVisibilityChange);
  setupStateSyncChannel();
  window.addEventListener("focus", handleWindowFocusInbox);
  window.addEventListener("hashchange", handleHashChange);
  // 启动拉取非阻塞（不 await）：首屏渲染不等收件箱网络往返。
  if (hasInboxConfigured.value) {
    void pullInboxes();
    startInboxPolling();
  }
  // 注册制迁移与自愈：启动即幂等注册所有已配对码，失败静默等下次启动。
  for (const workspace of state.workspaces) {
    if (!offlineBuild && workspace.inbox) registerInbox(workspace.inbox.code);
  }
  // 智能粘贴配对码同样启动自愈注册（INSERT IGNORE 幂等；首次使用时仍会串行复核）。
  if (!offlineBuild && state.polishCode && isValidInboxCode(state.polishCode)) registerInbox(state.polishCode);
  startVersionPolling();
  startNotificationFallbackInterval();
  refreshTodoNotifications();
});

onUnmounted(() => {
  window.removeEventListener("dragover", trackDeleteDrag, true);
  window.removeEventListener("keydown", cancelDeleteOnEscape, true);
  window.removeEventListener("dragend", cancelDragDelete, true);
  cancelDragDelete();
  appMounted = false;
  window.removeEventListener("keydown", handleGlobalKeydown);
  window.removeEventListener("resize", positionMobileSuccessBubble);
  document.removeEventListener("scroll", positionMobileSuccessBubble, true);
  window.removeEventListener("focus", handleNotificationReturn);
  window.removeEventListener("storage", handleStorageEvent);
  window.removeEventListener("beforeunload", handleBeforeUnload);
  document.removeEventListener("paste", handlePaste);
  window.removeEventListener("blur", clearDeferredImagePaste);
  document.removeEventListener("visibilitychange", handleDocumentVisibilityChange);
  teardownStateSyncChannel();
  window.removeEventListener("focus", handleWindowFocusInbox);
  window.removeEventListener("hashchange", handleHashChange);
  stopInboxPolling();
  stopMobileBreakpoint?.();
  stopSystemThemeListener?.();
  clearTimers();
  clearMobileCopyToast();
});

// Closing the tab mid-debounce would drop the last second of todo/line edits;
// flush synchronously before the page goes away.
function handleBeforeUnload(): void {
  if (!hasPendingEdits()) return;
  flushTodoSave();
  flushTextSave();
}

watch(
  () => state.theme,
  () => {
    applyTheme();
    persistNow();
  },
);

// auto 模式下系统明暗变化即时生效（仅重着色，不改持久化偏好）。
watch(systemDark, () => {
  if (state.theme === "auto") applyTheme();
});

watch(boardTitle, (value) => {
  if (!notificationTitleFlashing()) document.title = value;
});

const todoColumnCount = ref(1);
// Each column count restores its own manual layout, or balances the base order.
watch(
  [
    () => state.activeWorkspaceId,
    () => todoColumnCount.value,
    () => activeWorkspace.value.todoLists.map((list) => list.id).sort().join("\0"),
  ],
  () => {
    const workspace = activeWorkspace.value;
    const next = resolveTodoColumns(workspace.todoLists, todoColumnCount.value, workspace.todoListOrder, workspace.todoColumnLayouts);
    if (next.every((list, index) => list === workspace.todoLists[index])) return;
    workspace.todoLists = next;
    persistNow();
  },
  { immediate: true },
);

// 快捷标签列布局与提醒列表同一套规则：未手动拖过时按列数自动分配，
// 一旦手动拖拽（assignQuickTagSections）即冻结，之后只跟随显式操作。
const quickTagColumnCount = ref(1);
const quickDistributionKey = ref("");

watch(
  () => [state.activeWorkspaceId, quickTagColumnCount.value, activeWorkspace.value.quickTags.length],
  () => {
    if (activeWorkspace.value.quickLayoutManual) return;
    if (quickTagColumnCount.value <= 1) return;
    const key = `${state.activeWorkspaceId}:${quickTagColumnCount.value}:${activeWorkspace.value.quickTags.length}`;
    if (key === quickDistributionKey.value) return;
    quickDistributionKey.value = key;
    activeWorkspace.value.quickTags = distributeQuickTagColumns(
      activeWorkspace.value.quickTags,
      quickTagColumnCount.value,
    );
    persistNow();
  },
);

function updateFullscreenGroup(panel: keyof NonNullable<WorkspaceData["fullscreenGroups"]>, id: string | null): void {
  finishTextEdit();
  const workspace = activeWorkspace.value;
  const groups = { ...workspace.fullscreenGroups };
  if (id) groups[panel] = id;
  else delete groups[panel];
  if (Object.keys(groups).length) workspace.fullscreenGroups = groups;
  else delete workspace.fullscreenGroups;
  persistNow("all", { recordCheckpoint: false });
}

function updateTitle(id: string, value: string): void {
  const title = value.trim();
  if (title) activeWorkspace.value.customTitles[id] = title;
  else delete activeWorkspace.value.customTitles[id];
  persistNow();
}

function updateLanguage(language: AppLanguage): void {
  const next = normalizeLanguage(language);
  if (state.language === next) return;
  state.language = next;
  persistNow();
}

function toggleWorkspaceZone(workspaceId: string, zone: ZoneKey): void {
  const workspace = state.workspaces.find((entry) => entry.id === workspaceId);
  if (!workspace) return;
  // Visibility does not change reminder data; keep workspace-derived props stable.
  workspace.zoneVisibility = { ...workspace.zoneVisibility, [zone]: !workspace.zoneVisibility[zone] };
  persistNow();
}

// 设置中的「显示区域」只作用于当前激活的工作空间。
function toggleActiveWorkspaceZone(zone: ZoneKey): void {
  toggleWorkspaceZone(state.activeWorkspaceId, zone);
}

function updateLines(key: "noteLines" | "workspaceLines" | "storageLines", lines: LineItem[]): void {
  activeWorkspace.value[key] = lines;
  bumpTextGeneration();
  markDirty();
  scheduleTextSave();
}

function updateSpaceLines(id: string, lines: LineItem[]): void {
  const space = activeWorkspace.value.spaces.find((item) => item.id === id);
  if (!space) return;
  space.lines = lines;
  bumpTextGeneration();
  syncLegacySpaceLines();
  recordTextEdit({ kind: "space", id, lines });
  markDirty({ recordCheckpoint: false });
  scheduleTextSave();
}

/**
 * 提醒事项拖到笔记本区域：把待办文本追加为目标便签（或当前便签）的最后一行
 * （SpacePanel 的 drop 上抛 `${listId}:${todoId}` 与可选目标便签 id）。
 * 最后一行是编号/短横线列表时延续该格式；粘贴语义 —— 原待办保留不动。
 */
function appendDroppedTodoToNote(payload: string, targetSpaceId?: string): void {
  const separatorIndex = payload.indexOf(":");
  if (separatorIndex <= 0) return;
  const listId = payload.slice(0, separatorIndex) as TodoListId;
  const todoId = payload.slice(separatorIndex + 1);
  const todo = activeWorkspace.value.todos[listId]?.find((item) => item.id === todoId);
  const text = todo?.text.trim();
  if (!text) return;
  const space = (targetSpaceId ? activeWorkspace.value.spaces.find((item) => item.id === targetSpaceId) : undefined)
    ?? activeWorkspace.value.spaces.find((item) => item.id === activeWorkspace.value.activeSpaceId)
    ?? activeWorkspace.value.spaces[0];
  if (!space) return;
  if (space.collapsed !== false) space.collapsed = false;
  activeWorkspace.value.activeSpaceId = space.id;
  updateSpaceLines(space.id, appendContinuingListFormat(space.lines, text));
  showBubbleText(uiText.value.app.todoPastedToSpace);
}

function materializeLegacySpaceCollapse(): void {
  const spaces = activeWorkspace.value.spaces;
  if (spaces.length === 0 || !spaces.every((item) => typeof item.collapsed !== "boolean")) return;
  const expandedId = spaces.some((item) => item.id === activeWorkspace.value.activeSpaceId)
    ? activeWorkspace.value.activeSpaceId
    : spaces[0]?.id;
  for (const item of spaces) {
    item.collapsed = item.id !== expandedId;
  }
}

function activateSpace(id: string): void {
  if (!activeWorkspace.value.spaces.some((space) => space.id === id)) return;
  materializeLegacySpaceCollapse();
  activeWorkspace.value.activeSpaceId = id;
  persistNow();
}

function createSpace(title?: string, backgroundColor?: string | null): void {
  materializeLegacySpaceCollapse();
  const id = createId();
  const resolvedTitle = title ? limitTitle(title) : nextSpaceTitle();
  if (activeWorkspace.value.spaces.some((space) => getDisplaySpaceTitle(space, state.language) === resolvedTitle)) return;
  const resolvedColor = backgroundColor ? normalizeQuickColor(backgroundColor) : undefined;
  activeWorkspace.value.spaces.push({
    id,
    title: resolvedTitle || nextSpaceTitle(),
    lines: [],
    ...(resolvedColor ? { backgroundColor: resolvedColor } : {}),
    collapsed: false,
  });
  activeWorkspace.value.activeSpaceId = id;
  if (!title) pendingEditSpaceId.value = id;
  syncLegacySpaceLines();
  persistNow();
}

function toggleSpaceCollapsed(id: string, collapsed: boolean): void {
  const space = activeWorkspace.value.spaces.find((item) => item.id === id);
  if (!space) return;
  materializeLegacySpaceCollapse();
  space.collapsed = collapsed;
  persistNow();
}

function toggleAllSpacesCollapsed(collapsed: boolean): void {
  for (const space of activeWorkspace.value.spaces) {
    space.collapsed = collapsed;
  }
  persistNow();
}

function updateSpaceColor(id: string, color: string | null): void {
  const space = activeWorkspace.value.spaces.find((item) => item.id === id);
  if (!space) return;
  const normalized = color ? normalizeQuickColor(color) : undefined;
  if (normalized) space.backgroundColor = normalized;
  else delete space.backgroundColor;
  persistNow();
}

function updateSpaceMaxColumns(count: number): void {
  activeWorkspace.value.spaceMaxColumns = normalizeSpaceMaxColumns(count);
  persistNow();
}

function renameSpace(id: string, title: string): void {
  const space = activeWorkspace.value.spaces.find((item) => item.id === id);
  if (!space) return;
  if (activeWorkspace.value.spaces.some((item) => item.id !== id && getDisplaySpaceTitle(item, state.language) === limitTitle(title))) return;
  space.title = getStoredSpaceTitle(id, limitTitle(title)) || space.title;
  if (pendingEditSpaceId.value === id) pendingEditSpaceId.value = null;
  persistNow();
}

function finishSpaceEdit(id: string): void {
  if (pendingEditSpaceId.value === id) pendingEditSpaceId.value = null;
}

function showDeleteUndo(message: string, anchor: HTMLElement | undefined, restore: () => void, cleanup?: () => void, nearPointer = false): void {
  let restored = false;
  showBubbleText(message, anchor, {
    keepPosition: true, position: nearPointer ? "pointer" : undefined, force: true, hideCompanionAfter: true,
    actionText: uiText.value.imageEditor.undo,
    onAction: () => { restore(); restored = true; },
    onDismiss: () => { if (!restored) cleanup?.(); },
  });
}

function deleteSpace(id: string): void {
  if (activeWorkspace.value.spaces.length <= 1) {
    showBubbleText(uiText.value.app.keepOneSpace, undefined, { explicit: true });
    return;
  }
  const anchor = getSpacePanelAnchor();
  requestConfirmation("confirmDeleteSpace", anchor, () => {
    const index = activeWorkspace.value.spaces.findIndex((space) => space.id === id);
    if (index < 0 || activeWorkspace.value.spaces.length <= 1) return;
    const workspaceId = activeWorkspace.value.id;
    const removedSpace = JSON.parse(JSON.stringify(activeWorkspace.value.spaces[index]));
    const wasActive = activeWorkspace.value.activeSpaceId === id;
    activeWorkspace.value.spaces.splice(index, 1);
    if (activeWorkspace.value.activeSpaceId === id) {
      activeWorkspace.value.activeSpaceId = activeWorkspace.value.spaces[Math.max(0, index - 1)]?.id ?? activeWorkspace.value.spaces[0].id;
    }
    const inbox = activeWorkspace.value.inbox;
    const fallback = activeWorkspace.value.spaces[0];
    const movedInboxTarget = inbox?.noteTarget === id && fallback;
    if (movedInboxTarget && inbox) inbox.noteTarget = fallback.id;
    syncLegacySpaceLines();
    persistNow();
    const deleteMessage = movedInboxTarget
      ? uiText.value.app.inboxNoteTargetMoved.replace("{name}", getDisplaySpaceTitle(fallback, state.language))
      : getMessage("deleteSpace", Math.random, state.language);
    showDeleteUndo(deleteMessage, anchor, () => {
      const workspace = state.workspaces.find((item) => item.id === workspaceId);
      if (!workspace || workspace.spaces.some((item) => item.id === id)) return;
      workspace.spaces.splice(Math.min(index, workspace.spaces.length), 0, removedSpace);
      if (wasActive && state.activeWorkspaceId === workspaceId) workspace.activeSpaceId = id;
      if (movedInboxTarget && workspace.inbox?.code === inbox?.code && workspace.inbox.noteTarget === fallback.id) workspace.inbox.noteTarget = id;
      if (state.activeWorkspaceId === workspaceId) syncLegacySpaceLines();
      persistNow();
    });
  }, undefined, { confirmText: uiText.value.app.deleteSpace, cancelText: uiText.value.common.cancel, highlightTarget: getSpaceGroupTargets(id) });
}

function updateSpaceColumnLayout(count: number, layout: { id: string; column: number }[]): void {
  activeWorkspace.value.spaceColumnLayouts ??= {};
  activeWorkspace.value.spaceColumnLayouts[String(count)] = layout;
  persistNow();
}

function reorderSpaces(dragId: string, targetId: string, insertBefore?: boolean): void {
  if (insertBefore === undefined) {
    moveItem(activeWorkspace.value.spaces, dragId, targetId);
  } else {
    const list = activeWorkspace.value.spaces;
    const from = list.findIndex((item) => item.id === dragId);
    if (from < 0 || dragId === targetId) return;
    const [moved] = list.splice(from, 1);
    const to = list.findIndex((item) => item.id === targetId);
    if (to < 0) {
      list.splice(from, 0, moved);
      return;
    }
    list.splice(insertBefore ? to : to + 1, 0, moved);
  }
  syncLegacySpaceLines();
  persistNow();
}

function applyWorkspaceMove(next: WorkspaceData[]): void {
  if (next === state.workspaces) return;
  state.workspaces = next;
  persistNow();
}

function moveImageAcrossWorkspaces(imageId: string, workspaceId: string, groupId?: string): void {
  const next = workspaceMover.moveImageToWorkspace(state.workspaces, state.activeWorkspaceId, imageId, workspaceId, groupId);
  if (next === state.workspaces) return;
  if (activePreviewId.value === imageId || closingPreviewId.value === imageId) clearImagePreview();
  applyWorkspaceMove(next);
}

function moveImageGroupAcrossWorkspaces(groupId: string, workspaceId: string): void {
  const movingPreview = Boolean(
    activePreviewId.value
    && activeWorkspace.value.images.some((image) =>
      image.id === activePreviewId.value && resolveImageGroupId(image, activeWorkspace.value.imageGroups) === groupId,
    ),
  );
  const next = workspaceMover.moveImageGroupToWorkspace(state.workspaces, state.activeWorkspaceId, groupId, workspaceId, state.language);
  if (next === state.workspaces) return;
  if (movingPreview) clearImagePreview();
  applyWorkspaceMove(next);
}

function moveQuickButtonAcrossWorkspaces(buttonId: string, workspaceId: string, tagId: string): void {
  applyWorkspaceMove(workspaceMover.moveQuickButtonToWorkspace(state.workspaces, state.activeWorkspaceId, buttonId, workspaceId, tagId));
}

function moveQuickTagAcrossWorkspaces(tagId: string, workspaceId: string): void {
  applyWorkspaceMove(workspaceMover.moveQuickTagToWorkspace(state.workspaces, state.activeWorkspaceId, tagId, workspaceId, state.language));
}

function moveTodoListAcrossWorkspaces(listId: TodoListId, workspaceId: string): void {
  if (displayTodoLists.value.length <= 1) {
    showBubbleText(uiText.value.app.keepOneTodoList, undefined, { explicit: true });
    return;
  }
  applyWorkspaceMove(workspaceMover.moveTodoListToWorkspace(state.workspaces, state.activeWorkspaceId, listId, workspaceId, state.language));
}

// TodoPeriod ≡ TodoListId：period 即该提醒所属源列表的键，位置上直接转发。
function moveTodoAcrossWorkspaces(period: TodoPeriod, todoId: string, workspaceId: string, listId: TodoListId): void {
  applyWorkspaceMove(workspaceMover.moveTodoToWorkspace(state.workspaces, state.activeWorkspaceId, period, todoId, workspaceId, listId));
}

function moveSpaceAcrossWorkspaces(spaceId: string, workspaceId: string): void {
  if (activeWorkspace.value.spaces.length <= 1) {
    showBubbleText(uiText.value.app.keepOneSpace, undefined, { explicit: true });
    return;
  }
  const next = workspaceMover.moveSpaceToWorkspace(state.workspaces, state.activeWorkspaceId, spaceId, workspaceId);
  if (next === state.workspaces) return;
  if (pendingEditSpaceId.value === spaceId) pendingEditSpaceId.value = null;
  state.workspaces = next;
  syncLegacySpaceLines();
  persistNow();
}

function requestExampleDesktop(): void {
  if (hasExampleWorkspace(state.workspaces)) {
    exampleRepeatConfirm.value = true;
  } else {
    void loadExampleDesktop();
  }
}

async function loadExampleDesktop(): Promise<void> {
  if (exampleLoading.value) return;
  exampleLoading.value = true;
  try {
    const { createExampleWorkspace } = await import("./state/exampleWorkspace");
    const workspace = ensureUniqueWorkspaceTitle(createExampleWorkspace(state.language), state.workspaces, DEFAULT_BOARD_TITLE);
    await persistImagePayloads(workspace.images);
    state.workspaces = [...state.workspaces, workspace];
    state.activeWorkspaceId = workspace.id;
    exampleDialogVisible.value = false;
    exampleRepeatConfirm.value = false;
    persistNow();
  } catch (error) {
    showPayloadSaveError(error);
  } finally {
    exampleLoading.value = false;
  }
}

function skipExampleDesktop(): void {
  exampleDialogVisible.value = false;
  persistNow();
}

function workspaceCreatedMessage(): string {
  return state.language === "en" ? "Workspace created (｡•̀ᴗ-)✧" : "已新建空间 (｡•̀ᴗ-)✧";
}

function createWorkspace(title: string, slogan: string): void {
  const workspace = ensureUniqueWorkspaceTitle(createWorkspaceData(title, slogan, Date.now(), undefined, state.language), state.workspaces, DEFAULT_BOARD_TITLE);
  state.workspaces = [...state.workspaces, workspace];
  state.activeWorkspaceId = workspace.id;
  pendingEditSpaceId.value = null;
  pendingEditTodoListId.value = null;
  clearImagePreview();
  persistNow();
  showBubbleText(workspaceCreatedMessage());
}

async function switchWorkspace(id: string): Promise<void> {
  if (!state.workspaces.some((workspace) => workspace.id === id) || state.activeWorkspaceId === id) return;
  if (hasPendingEdits()) {
    flushTodoSave();
    flushTextSave();
  }
  const target = state.workspaces.find((workspace) => workspace.id === id);
  if (target) {
    // Hydrate the target workspace's image payloads before it becomes visible.
    // Cross-tab sync / undo / conflict resolution only hydrate the active workspace,
    // so an inactive workspace may carry src-less metadata until switched to.
    target.images = await hydrateStoredImages(target.images);
  }
  state.activeWorkspaceId = id;
  // Free the previous workspace's hydrated payload strings; its metadata stays
  // and rehydrates on next switch. Keeps memory at O(active) instead of O(all).
  releaseInactiveWorkspaceImages(id);
  pendingEditSpaceId.value = null;
  pendingEditTodoListId.value = null;
  clearImagePreview();
  persistNow();
}

/** Drop in-memory data URLs of every workspace except `keepActiveId`. */
function releaseInactiveWorkspaceImages(keepActiveId: string): void {
  for (const workspace of state.workspaces) {
    if (workspace.id === keepActiveId) continue;
    if (!workspace.images.some((image) => image.src)) continue;
    workspace.images = workspace.images.map((image) => ({ ...image, src: undefined }));
  }
}

function openCreateWorkspace(): void {
  workspaceDialogMode.value = "create";
  workspaceDialogId.value = null;
  workspaceDraftTitle.value = "";
  workspaceDraftSlogan.value = "";
  workspaceDialogVisible.value = true;
}

function renameWorkspace(id: string, title: string, slogan: string): void {
  workspaceDialogMode.value = "rename";
  workspaceDialogId.value = id;
  // The title is always displayed (falling back to the brand default), so the
  // dialog mirrors that. The slogan, though, is optional: leave it blank when
  // unset instead of surfacing the default tagline as if the user typed it.
  workspaceDraftTitle.value = title.trim() || DEFAULT_BOARD_TITLE;
  workspaceDraftSlogan.value = slogan.trim();
  workspaceDialogVisible.value = true;
}

function confirmWorkspaceDialog(): void {
  const title = limitTitle(workspaceDraftTitle.value);
  if (!title) return;
  if (workspaceDialogMode.value === "create") {
    createWorkspace(title, workspaceDraftSlogan.value);
  } else {
    const workspace = state.workspaces.find((item) => item.id === workspaceDialogId.value);
    if (workspace) {
      const trimmedSlogan = workspaceDraftSlogan.value.trim();
      const nextTitles: Record<string, string> = { ...workspace.customTitles, "board-title": title };
      if (trimmedSlogan) nextTitles["board-slogan"] = trimmedSlogan;
      else delete nextTitles["board-slogan"];
      workspace.customTitles = nextTitles;
      persistNow();
    }
  }
  workspaceDialogVisible.value = false;
  workspaceDialogId.value = null;
}

function slugifyTitle(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return "workspace";
  return trimmed.replace(/[\\/:*?"<>|]/g, "").slice(0, 24).trim() || "workspace";
}

function exportTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function exportWorkspaceById(id: string, anchor?: HTMLElement): void {
  if (!state.workspaces.some((item) => item.id === id)) return;
  exportWorkspaceId.value = id;
  exportAnchor.value = anchor;
  exportZones.value = [...exportZoneKeys];
}

async function confirmWorkspaceExport(): Promise<void> {
  const workspace = state.workspaces.find((item) => item.id === exportWorkspaceId.value);
  if (!workspace || exportZones.value.length === 0 || workspaceExporting.value) return;
  const workspaceId = workspace.id;
  const zones = [...exportZones.value];
  const serialized = getSerializableWorkspace(workspace, { includeImageData: true, omitInbox: true });
  const empty = defaultWorkspace(workspace.id, state.language);
  if (!zones.includes("assets")) {
    Object.assign(serialized, { imageGroups: empty.imageGroups, images: [] });
  }
  if (!zones.includes("notes")) {
    Object.assign(serialized, { quickTags: empty.quickTags, quickButtons: [], quickOtherCollapsed: false, showHiddenQuickButtons: false, quickCompact: false, quickLayoutManual: false });
  }
  if (!zones.includes("tasks")) {
    Object.assign(serialized, { todoLists: empty.todoLists, todos: empty.todos, showCompletedTodos: empty.showCompletedTodos, todoLayoutManual: false, todoMaxColumns: empty.todoMaxColumns, todoListOrder: undefined, todoColumnLayouts: undefined });
  }
  if (!zones.includes("workspace")) {
    Object.assign(serialized, { noteLines: [], workspaceLines: [], storageLines: [], spaces: empty.spaces, activeSpaceId: empty.activeSpaceId, spaceMaxColumns: empty.spaceMaxColumns });
  }
  const excludedTitles: Record<ZoneKey, string[]> = { assets: ["image-title"], notes: ["quick-title"], tasks: ["todo-morning-title", "todo-noon-title", "todo-evening-title"], workspace: ["workspace-title", "storage-title", "note-title"] };
  for (const zone of exportZoneKeys) if (!zones.includes(zone)) {
    for (const key of excludedTitles[zone]) delete serialized.customTitles[key];
  }
  // Inactive workspace images may only exist in IndexedDB.
  // Embed every selected payload before generating a portable backup.
  if (serialized.images.some((image) => !image.src)) {
    workspaceExporting.value = true;
    try {
      const hydrated = await hydrateStoredImages(serialized.images);
      if (exportWorkspaceId.value !== workspaceId) return;
      if (hydrated.some((image) => !image.src)) throw new Error("Image payload missing");
      serialized.images = hydrated;
    } catch {
      showBubble("imageReadFailed", exportAnchor.value, { explicit: true, hideCompanionAfter: true });
      return;
    } finally {
      workspaceExporting.value = false;
    }
  }
  const ratios = readWorkbenchWidthRatios(workspace.id);
  if (ratios) serialized.zoneWidthRatios = ratios;
  const content = JSON.stringify({ miniDeskWorkspaceExport: true, version: 1, zones, workspace: serialized }, null, 2);
  const title = getWorkspaceBoardTitle(workspace);
  downloadExportFile(content, `mini-desk-${slugifyTitle(title)}-${exportTimestamp(new Date())}.json`);
  exportWorkspaceId.value = null;
  showBubble("dataExported", exportAnchor.value, { hideCompanionAfter: true });
}

function exportCurrentWorkspace(anchor?: HTMLElement): void {
  exportWorkspaceById(state.activeWorkspaceId, anchor);
}

async function exportAllData(anchor?: HTMLElement): Promise<void> {
  if (workspaceExporting.value) return;
  workspaceExporting.value = true;
  try {
    const backup = getSerializableState(state, { includeImageData: true, includeCustomGifData: true, omitInbox: true });
    const lists = backup.workspaces.map((workspace) => workspace.images);
    const images = lists.flat();
    const hydrated = await hydrateStoredImages(images);
    if (hydrated.some((image) => !image.src)) throw new Error("Image payload missing");
    let index = 0;
    for (const list of lists) for (let i = 0; i < list.length; i++) list[i] = hydrated[index++];
    backup.customCompanionGif = await hydrateCustomCompanionGif(backup.customCompanionGif, backup.customCompanionGifStored);
    if ((backup.customCompanionGifStored.light && !backup.customCompanionGif.light) || (backup.customCompanionGifStored.dark && !backup.customCompanionGif.dark)) throw new Error("GIF payload missing");
    for (const workspace of backup.workspaces) {
      const ratios = readWorkbenchWidthRatios(workspace.id);
      if (ratios) workspace.zoneWidthRatios = ratios;
    }
    downloadExportFile(JSON.stringify(backup, null, 2), `mini-desk-backup-${exportTimestamp(new Date())}.json`);
    showBubble("dataExported", anchor, { hideCompanionAfter: true });
  } catch { showBubble("imageReadFailed", anchor, { explicit: true, hideCompanionAfter: true }); }
  finally { workspaceExporting.value = false; }
}

/** 配对弹窗更新/清除：按 id 不可变替换目标空间并立即落盘。弹窗开合由弹窗自身的 close 事件驱动（轮换仅更新、不关闭）。生成/重置码由弹窗内前置注册成功后才 emit，此处无需再注册。 */
function handleInboxUpdate(inbox: WorkspaceInbox | null): void {
  const id = inboxPairingWorkspaceId.value;
  if (!id) return;
  const workspace = state.workspaces.find((item) => item.id === id);
  if (!workspace) return;
  const oldCode = workspace.inbox?.code;
  let next: WorkspaceData;
  if (inbox) {
    next = { ...workspace, inbox };
  } else {
    next = { ...workspace };
    delete next.inbox;
  }
  state.workspaces = state.workspaces.map((item) => (item.id === id ? next : item));
  persistNow();
  showBubbleText(inbox ? uiText.value.app.inboxSaved : uiText.value.app.inboxCleared, undefined, { hideCompanionAfter: true });
  // 清除或轮换（新码≠旧码）：旧码云端队列一并注销；失败不阻塞本地变更，仅气泡警告。
  if (oldCode !== undefined && (inbox === null || inbox.code !== oldCode)) {
    void revokeInbox(oldCode);
  }
}

/** 注销旧配对码：任何失败（网络/服务端/哈希异常）只提示，不抛出；卸载后不再弹气泡。 */
async function revokeInbox(oldCode: string): Promise<void> {
  if (offlineBuild) return;
  try {
    const ok = await revokeInboxKey(await inboxKeyHash(oldCode));
    if (!ok && appMounted) showBubbleText(uiText.value.app.inboxRevokeFailed, undefined, { explicit: true, hideCompanionAfter: true });
  } catch {
    if (appMounted) showBubbleText(uiText.value.app.inboxRevokeFailed, undefined, { explicit: true, hideCompanionAfter: true });
  }
}

/** 注册配对码（启动路径幂等补注册，存量码自愈）：失败静默等下次启动；生成/重置路径已在弹窗内前置注册。 */
function registerInbox(code: string): void {
  if (offlineBuild) return;
  inboxKeyHash(code)
    .then((hash) => registerInboxKey(hash))
    .catch(() => undefined);
}

/** 智能粘贴气泡时长：整理中长驻（服务端 LLM 硬超时 30s + 余量，结果到达即替换），结果常规停留。 */
const POLISH_WORKING_BUBBLE_MS = 60_000;
const POLISH_RESULT_BUBBLE_MS = 4000;

// 智能粘贴配对码：全局唯一（鉴权只要求「已注册」）。会话内注册成功一次即缓存；
// 清空数据后 state.polishCode 消失，下次使用生成新码并重新注册。
let polishRegisteredCode: string | null = null;
const { confirmVisible: aiConfirmVisible, requestConfirm: requestAiConfirm, resolveConfirm: resolveAiConfirm } = useStyledConfirm();
const aiConsentChecked = ref(false);
const aiConsentPointerFocus = ref(false);
const aiPrivacyAccepted = ref(loadAiPrivacyConsent());
const aiEnabled = ref(!offlineBuild && loadAiEnabled());
async function toggleAiEnabled(anchor?: HTMLElement): Promise<void> {
  if (offlineBuild) return;
  if (!aiEnabled.value && !aiPrivacyAccepted.value) {
    if (aiConfirmVisible.value) return;
    aiConsentChecked.value = false;
    aiConsentPointerFocus.value = false;
    if (!await requestAiConfirm()) return;
    aiPrivacyAccepted.value = true;
    saveAiPrivacyConsent();
  }
  aiEnabled.value = !aiEnabled.value;
  saveAiEnabled(aiEnabled.value);
  showBubbleText(withKaomoji(aiEnabled.value ? uiText.value.settings.aiEnabled : uiText.value.settings.aiDisabled, "calm"), anchor, { explicit: true, hideCompanionAfter: true });
}

/** 面板注入的智能粘贴/AI 润色调用：确保配对码存在且已注册后请求服务端润色（style 为可选风格）；注册失败按网络失败（null）降级。 */
async function polishClipboard(kind: PolishKind, text: string, style?: PolishStyle): Promise<PolishResult> {
  if (!aiEnabled.value) return { cancelled: true };
  let code = state.polishCode;
  if (!code || !isValidInboxCode(code)) {
    code = generateInboxCode();
    state.polishCode = code;
    persistNow();
  }
  if (polishRegisteredCode !== code) {
    // 注册与润色串行：未注册码的 /polish 会 404，首次使用必须先等注册完成。
    const registered = await registerInboxKey(await inboxKeyHash(code));
    if (!registered) return null;
    polishRegisteredCode = code;
  }
  return polishClipboardText(kind, text, code, style);
}

/** 面板上浮的智能粘贴气泡：working 长驻等结果替换，done/fallback 常规停留。 */
function handlePolishStatus(phase: SmartPastePhase, message: string, anchor?: HTMLElement): void {
  const clearWorkingDefault = (): void => {
    for (const item of defaultMessages.value.filter((item) => item.text === uiText.value.app.polishWorking)) dismissDefaultMessage(item.id);
  };
  if (phase === "cancelled") {
    clearWorkingDefault();
    if (bubbleMessage.value === uiText.value.app.polishWorking) hideBubbleMessage({ fadeCompanion: true });
    return;
  }
  if (phase === "working") {
    showBubbleText(message, anchor, { explicit: true }, POLISH_WORKING_BUBBLE_MS);
    return;
  }
  clearWorkingDefault();
  showBubbleText(message, anchor, { explicit: true, hideCompanionAfter: true }, POLISH_RESULT_BUBBLE_MS);
}

// 手机速记拉取（单向收件箱）：各自动触发点（启动/聚焦/定时/切空间/Ctrl+S）与两面板手动同步按钮
// 共用 pullInboxes；in-flight 守卫串行化并发快照（否则并发合并会以新 ID 重复导入）。
let inboxPullTimer: number | undefined;
let inboxLastPullAt = 0;
// 在途守卫（手动按钮的忙碌态也读它）：串行化并发快照，防止并发批次以新 ID 重复导入。
const inboxPullInFlight = ref(false);
// 轮询跟随当前活动空间：只有停在配置过配对码的空间才拉取；
// 切到未配对空间时定时/聚焦/启动/Ctrl+S 全部静默，不发任何请求。
const hasInboxConfigured = computed(() => !offlineBuild && activeWorkspace.value.inbox !== undefined);

type InboxSyncOutcome = "applied" | "uptodate" | "failed" | "skipped";

async function pullInboxes(): Promise<InboxSyncOutcome> {
  if (!appMounted || inboxPullInFlight.value || !hasInboxConfigured.value) return "skipped";
  inboxPullInFlight.value = true;
  inboxLastPullAt = Date.now();
  try {
    const { patches, reports, changed, networkFailed } = await pullAllInboxes(state.workspaces);
    if (!appMounted) return "skipped";
    if (networkFailed) return "failed";
    // 水位线单调门控：拉取在途期间，跨标签页广播采纳（applyExternalStoredState 整体覆盖）
    // 或同名导入覆盖都可能已把同批条目合入并推进水位线。补丁水位线未严格领先即说明本批
    // 已被应用过，重放会以新 ID 重复导入同文本——先按当前活对象过滤，只保留仍严格领先的补丁。
    const applicable = patches.filter((patch) => {
      const workspace = state.workspaces.find((item) => item.id === patch.workspaceId);
      return workspace?.inbox !== undefined && patch.lastSeenAt > workspace.inbox.lastSeenAt;
    });
    // 补丁全部失配（空间已删/配对已清/水位线已被采纳或导入推进）：无落点或本批已应用过，
    // 直接返回，跳过空转的整组替换与持久化，也不弹「收到 N 条」。
    if (!changed || applicable.length === 0) return "uptodate";
    // 补丁重放：在 await 之后的同一同步块内对当前活对象合并，读-合-写之间零宏任务间隙，
    // 用户在途编辑（同对象字段替换，不换数组身份）无法插入，也就不会被旧快照覆盖。
    // 结构性变更天然安全：空间已删则按 id 查无目标自然跳过；配对已清除则不在 applicable 中。
    state.workspaces = state.workspaces.map((workspace) => {
      const patch = applicable.find((candidate) => candidate.workspaceId === workspace.id);
      return patch ? applyInboxItems(workspace, patch.plains, patch.lastSeenAt) : workspace;
    });
    persistNow();
    for (const report of reports) {
      // 被门控跳过的补丁不提示：跨标签页场景条目实际由另一标签页应用，两边各弹一次会误导。
      if (!applicable.some((patch) => patch.workspaceId === report.workspaceId)) continue;
      const workspace = state.workspaces.find((item) => item.id === report.workspaceId);
      if (!workspace) continue;
      showBubbleText(
        uiText.value.app.inboxReceived.replace("{count}", () => String(report.imported)).replace("{title}", () => getWorkspaceBoardTitle(workspace)),
        undefined,
        { hideCompanionAfter: true },
      );
    }
    return "applied";
  } finally {
    inboxPullInFlight.value = false;
  }
}

/** 手动同步入口（两面板标题栏按钮）：自动路径忽略返回值，仅手动路径按结果补气泡。 */
async function requestManualInboxSync(): Promise<void> {
  const outcome = await pullInboxes();
  if (!appMounted) return;
  if (outcome === "uptodate") showBubbleText(uiText.value.app.inboxUpToDate, undefined, { explicit: true, hideCompanionAfter: true });
  else if (outcome === "failed") showBubbleText(uiText.value.app.inboxSyncFailed, undefined, { explicit: true, hideCompanionAfter: true });
}

function startInboxPolling(): void {
  if (inboxPullTimer !== undefined) return;
  inboxPullTimer = window.setInterval(() => {
    void pullInboxes();
  }, INBOX_PULL_INTERVAL_MS);
}

function stopInboxPolling(): void {
  if (inboxPullTimer === undefined) return;
  window.clearInterval(inboxPullTimer);
  inboxPullTimer = undefined;
}

function handleWindowFocusInbox(): void {
  if (Date.now() - inboxLastPullAt < INBOX_FOCUS_THROTTLE_MS) return;
  void pullInboxes();
}

// 轮询跟随当前活动空间：停未配对空间全静默；切到/配对成功已配对空间时除定时轮询外立即拉取一次
// （启动拉取仍由 onMounted 负责，此 watch 非 immediate，不产生重复）。
watch([() => state.activeWorkspaceId, hasInboxConfigured], ([, configured]) => {
  if (configured) {
    startInboxPolling();
    void pullInboxes();
  } else {
    stopInboxPolling();
  }
});

function deleteWorkspace(id: string, anchor?: HTMLElement): void {
  if (state.workspaces.length <= 1) {
    showBubbleText(uiText.value.app.keepOneWorkspace, anchor, { explicit: true });
    return;
  }
  requestConfirmation(
    "confirmDeleteWorkspace",
    anchor,
    async () => {
      // 整区删除连坐配对：被删空间的配对码随区消失，云端队列同步注销（失败仅气泡警告）。
      const doomedWorkspace = state.workspaces.find((workspace) => workspace.id === id);
      if (!doomedWorkspace) return;
      const workspaceIndex = state.workspaces.findIndex((workspace) => workspace.id === id);
      const removedWorkspace = JSON.parse(JSON.stringify(doomedWorkspace));
      const doomedInboxCode = doomedWorkspace.inbox?.code;
      const doomedPayloadIds = new Set(
        (doomedWorkspace?.images ?? []).map((image) => getImagePayloadId(image)),
      );
      const result = removeWorkspace(state.workspaces, state.activeWorkspaceId, id);
      if (result.workspaces === state.workspaces) return;
      if (result.activeWorkspaceId !== state.activeWorkspaceId) {
        const nextWorkspace = result.workspaces.find((workspace) => workspace.id === result.activeWorkspaceId);
        if (nextWorkspace) nextWorkspace.images = await hydrateStoredImages(nextWorkspace.images);
      }
      state.workspaces = result.workspaces;
      state.activeWorkspaceId = result.activeWorkspaceId;
      releaseInactiveWorkspaceImages(result.activeWorkspaceId);
      pendingEditSpaceId.value = null;
      pendingEditTodoListId.value = null;
      clearImagePreview();
      persistNow();
      // 整区删除连坐本地存储：撤销期结束后清理该空间的布局偏好；图片负载
      // 沿用单图删除的 5 秒宽限（期间可被撤销/重导入保住），到期未被任何
      // 空间引用即从 IndexedDB 清除，不占配额。
      showDeleteUndo(getMessage("deleteWorkspace", Math.random, state.language), anchor, () => {
        if (state.workspaces.some((workspace) => workspace.id === id)) return;
        state.workspaces.splice(Math.min(workspaceIndex, state.workspaces.length), 0, removedWorkspace);
        persistNow();
      }, () => {
        if (doomedInboxCode !== undefined) void revokeInbox(doomedInboxCode);
        removeWorkspaceLayoutPrefs(id);
        doomedPayloadIds.forEach((payloadId) => scheduleImagePayloadDeletion(payloadId));
      });
    },
    undefined,
    { confirmText: uiText.value.common.delete, cancelText: uiText.value.common.cancel, danger: true },
  );
}

function reorderWorkspaceSections(dragId: string, targetId: string): void {
  state.workspaces = reorderWorkspaces(state.workspaces, dragId, targetId);
  persistNow();
}

function nextSpaceTitle(): string {
  const base = uiText.value.app.newSpace;
  const titles = new Set(activeWorkspace.value.spaces.map((space) => space.title));
  if (!titles.has(base)) return base;
  let index = 2;
  while (titles.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

function syncLegacySpaceLines(): void {
  const projected = projectLegacySpaceLines(activeWorkspace.value.spaces);
  activeWorkspace.value.workspaceLines = projected.workspaceLines;
  activeWorkspace.value.storageLines = projected.storageLines;
}

// Todo input saves share the text pipeline's generation baseline so a debounced
// todo edit and a debounced line edit can never overwrite each other, while the
// separate timer keeps "stop typing in todos" from delaying a pending line save
// (and vice versa).


function showCompanion(guideKey?: GuideKey): void {
  if (bubbleVisible.value && bubbleMessage.value) return;
  hideBubbleMessage({ clearRetainedContent: true });
  companionPosition.value = getToastPosition();
  activeGuideKey.value = guideKey ?? null;
}

function handleGuideFocus(key: GuideKey, anchor?: HTMLElement): void {
  showAreaGuide(key, anchor);
}

function handleHeaderRandomTip(anchor: HTMLElement): void {
  const area = pickWorkbenchTipArea(getGuideMessages(state.language));
  if (area) handleGuideClick(area, anchor, true);
}

function handleGuideClick(key: GuideKey, anchor?: HTMLElement, immediate = false): void {
  invalidateGuideCompanion(key);
  if (immediate) {
    // 右键菜单「Tips」是用户显式请求：explicit 穿透「不显示」安静模式照常弹出。
    void showGuideBubble(key, anchor, true, activeGuideKey.value === key || bubbleVisible.value, true);
    return;
  }
  showAreaGuide(key, anchor);
}

function showAreaGuide(key: GuideKey, anchor?: HTMLElement): void {
  if (bubbleVisible.value && bubbleMessage.value) return;
  if (isGuideAreaEmpty(key, anchor)) {
    const workspace = activeWorkspace.value;
    const emptyBoard = workspace.images.length === 0 && workspace.quickButtons.length === 0
      && Object.values(workspace.todos).every((todos) => todos.every((todo) => !todo.text.trim()))
      && workspace.spaces.every((space) => !hasLineContent(space.lines));
    if (!emptyBoard) showGuideBubble(key, anchor, false);
    return;
  }
  showCompanion(key);
}

function handleEditorBlur(): void {
  if (pendingConfirm.value) return;
  companionFocused.value = false;
  activeGuideKey.value = null;
  flushTodoSave();
  flushTextSave();
}

function handleCompanionBlur(): void {
  if (pendingConfirm.value) return;
  companionFocused.value = false;
  activeGuideKey.value = null;
  flushTodoSave();
}


function mergeVisibleImages(savedImages: StoredImage[], visibleImages: StoredImage[]): StoredImage[] {
  const visibleById = new Map(visibleImages.map((image) => [image.id, image]));
  return savedImages.map((image) => {
    const visible = visibleById.get(image.id);
    return {
      ...image,
      src: image.src ?? (visible && getImagePayloadId(visible) === getImagePayloadId(image) ? visible.src : undefined),
    };
  });
}

async function persistImageReplacement(
  replacement: StoredImage,
  expectedPayloadId: string,
): Promise<boolean> {
  finishTextEdit();
  const previousSnapshot = createUndoSnapshot();
  const nextImages = activeWorkspace.value.images.map((image) => (image.id === replacement.id ? replacement : image));
  markSaving();
  const stateWithReplacement: BoardState = {
    ...state,
    workspaces: state.workspaces.map((workspace) =>
      workspace.id === state.activeWorkspaceId ? { ...workspace, images: nextImages } : workspace,
    ),
  };
  let result: ReturnType<typeof saveStateWithConflictCheck>;
  try {
    result = saveStateWithConflictCheck(stateWithReplacement, {
      clientId: syncClientId,
      scope: "images",
      imageReplacement: {
        imageId: replacement.id,
        expectedPayloadId,
        newPayloadId: getImagePayloadId(replacement),
      },
    });
  } catch {
    markDirty();
    showBubbleText(uiText.value.app.storageSaveFailed, undefined, { force: true, hideCompanionAfter: true }, 8000);
    return false;
  }
  if (result.status === "conflict") {
    await applyImageReplacementConflict(result.state);
    return false;
  }
  state.sync = result.state.sync;
  const savedActive = result.state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? result.state.workspaces[0];
  activeWorkspace.value.images = result.status === "merged"
    ? mergeVisibleImages(savedActive?.images ?? [], nextImages)
    : nextImages;
  if (!isUndoRestoring()) {
    undoSnapshots.value = [
      ...undoSnapshots.value,
      previousSnapshot,
    ];
    lastUndoSnapshot.value = createUndoSnapshot();
  }
  broadcastStateSaved();
  markSavedSoon();
  checkImageReferences(result.state);
  return true;
}

async function applyImageReplacementConflict(
  latest = loadState(),
): Promise<void> {
  markDirty();
  showToast("stateConflict");
  while (true) {
    const activeLatest = latest.workspaces.find((w) => w.id === latest.activeWorkspaceId) ?? latest.workspaces[0];
    if (activeLatest) {
      activeLatest.images = await hydrateStoredImages(activeLatest.images);
    }
    const newest = loadState();
    if (newest.sync.revision <= latest.sync.revision) break;
    latest = newest;
  }
  if (!appMounted || latest.sync.revision < state.sync.revision) return;
  if (hasPendingEdits()) {
    const active = activeWorkspace.value;
    const localTextWorkspace: WorkspaceData = {
      ...active,
      noteLines: active.noteLines.map((line) => ({ ...line })),
      spaces: active.spaces.map((space) => ({ ...space, lines: space.lines.map((line) => ({ ...line })) })),
      workspaceLines: active.workspaceLines.map((line) => ({ ...line })),
      storageLines: active.storageLines.map((line) => ({ ...line })),
    };
    Object.assign(state, latest, {
      workspaces: latest.workspaces.map((workspace) => (workspace.id === active.id ? localTextWorkspace : workspace)),
    });
    applyTheme();
    markDirty();
    void persistPendingText({ retryOnce: true });
    return;
  }
  Object.assign(state, latest);
  resetTextGenerationBaseline();
  applyTheme();
  lastUndoSnapshot.value = createUndoSnapshot();
  markSavedNow();
}

function scheduleImagePayloadPrune(): void {
  orphanScanSequence++;
  orphanUsage.value = { count: 0, bytes: 0 };
  window.clearTimeout(imagePayloadPruneTimer.value);
  imagePayloadPruneTimer.value = window.setTimeout(() => {
    imagePayloadPruneTimer.value = undefined;
    void pruneStoredImagePayloads(collectRetainedImagePayloadIds()).then(() => refreshOrphanUsage()).catch(() => {
      // Payload pruning is best-effort and must not interrupt board persistence.
    });
  }, 500);
}

function isImagePayloadRetained(payloadId: string): boolean {
  return pendingClearPayloadIds.has(payloadId) || state.workspaces.some((workspace) =>
    workspace.images.some((image) => getImagePayloadId(image) === payloadId),
  );
}

// A deleted image's IndexedDB payload is kept for a short grace window so the user
// can undo the deletion. If the image has not come back by the time the window
// expires, the payload is reclaimed.
function scheduleImagePayloadDeletion(payloadId: string): void {
  const existing = pendingImagePayloadDeletions.get(payloadId);
  if (existing !== undefined) window.clearTimeout(existing);
  const timer = window.setTimeout(() => {
    pendingImagePayloadDeletions.delete(payloadId);
    if (isImagePayloadRetained(payloadId)) return;
    void deleteStoredImage(payloadId).catch(() => {
      // Best-effort IndexedDB cleanup; the board state already dropped the image.
    });
  }, IMAGE_DELETE_GRACE_MS);
  pendingImagePayloadDeletions.set(payloadId, timer);
}

function clearPendingImagePayloadDeletions(): void {
  pendingImagePayloadDeletions.forEach((timer) => window.clearTimeout(timer));
  pendingImagePayloadDeletions.clear();
}

function collectRetainedImagePayloadIds(): Set<string> {
  const retained = new Set<string>();
  for (const workspace of state.workspaces) {
    for (const image of workspace.images) retained.add(getImagePayloadId(image));
  }
  pendingClearPayloadIds.forEach((id) => retained.add(id));
  // Snapshots carry pre-extracted payload-id sets, so retention checks no longer
  // re-parse every historical snapshot string on each save.
  for (const snapshot of undoSnapshots.value) {
    snapshot.retainedImageIds.forEach((id) => retained.add(id));
  }
  lastUndoSnapshot.value.retainedImageIds.forEach((id) => retained.add(id));
  try {
    const authoritative = localStorage.getItem(STORAGE_KEY);
    if (authoritative) {
      extractRetainedImageIds(JSON.parse(authoritative)).forEach((id) => retained.add(id));
    }
  } catch {
    // Ignore malformed stored state without normalizing it into generated IDs.
  }
  return retained;
}

function setupStateSyncChannel(): void {
  if (!("BroadcastChannel" in window)) return;
  stateSyncChannel = new BroadcastChannel(STATE_SYNC_CHANNEL);
  stateSyncChannel.addEventListener("message", handleStateSyncMessage);
}

function teardownStateSyncChannel(): void {
  stateSyncChannel?.removeEventListener("message", handleStateSyncMessage);
  stateSyncChannel?.close();
  stateSyncChannel = null;
}

function broadcastStateSaved(): void {
  stateSyncChannel?.postMessage({
    type: "saved",
    revision: state.sync.revision,
    clientId: syncClientId,
  });
}

function handleStateSyncMessage(event: MessageEvent): void {
  const payload = event.data as { type?: string; revision?: number; clientId?: string };
  if (payload.type !== "saved" || payload.clientId === syncClientId) return;
  if (typeof payload.revision === "number" && payload.revision <= state.sync.revision) return;
  void applyExternalStoredState();
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY || !event.newValue) return;
  void applyExternalStoredState(event.newValue);
}

async function applyExternalStoredState(raw?: string): Promise<void> {
  if (hasUnsavedLocalChanges()) {
    showToast("stateConflict");
    return;
  }
  try {
    const source = raw ?? localStorage.getItem(STORAGE_KEY);
    if (!source) return;
    const nextState = normalizeImportedState(JSON.parse(source));
    if (nextState.sync.revision <= state.sync.revision) return;
    const activeExternal = nextState.workspaces.find((w) => w.id === nextState.activeWorkspaceId) ?? nextState.workspaces[0];
    if (activeExternal) {
      activeExternal.images = await hydrateStoredImages(activeExternal.images);
    }
    // 异步读取图片期间可能已收到更新版本或产生本地输入。
    if (!appMounted || nextState.sync.revision <= state.sync.revision || hasUnsavedLocalChanges()) return;
    // 同步笔记时保留未变化的提醒列表，避免无关状态替换触发布局动画。
    for (const incoming of nextState.workspaces) {
      const current = state.workspaces.find((workspace) => workspace.id === incoming.id);
      if (!current) continue;
      if (JSON.stringify(incoming.todoLists) === JSON.stringify(current.todoLists)) {
        incoming.todoLists = current.todoLists;
      }
      for (const listId of Object.keys(incoming.todos)) {
        const nextTodos = incoming.todos[listId];
        const currentTodos = current.todos[listId];
        if (!currentTodos || nextTodos.length !== currentTodos.length) continue;
        if (!nextTodos.every((todo, index) => JSON.stringify(todo) === JSON.stringify(currentTodos[index]))) continue;
        incoming.todos[listId] = currentTodos;
      }
    }
    Object.assign(state, nextState);
    checkImageReferences(nextState, false);
    resetTextGenerationBaseline();
    applyTheme();
    lastUndoSnapshot.value = createUndoSnapshot();
  } catch {
    // External storage may be mid-write or unavailable; keep this tab's current state.
  }
}

async function handlePaste(event: ClipboardEvent): Promise<void> {
  const request = pendingBrowserImagePasteRequest?.request ?? { placement: "append" as const };
  pendingBrowserImagePasteRequest = undefined;
  if (shouldBlockBoardEffects()) return;
  const items = Array.from(event.clipboardData?.items ?? []);
  const imageItems = items.filter((item) => item.type.startsWith("image/"));
  if (!imageItems.length) return;
  event.preventDefault();
  // Clipboard data may no longer be readable after the first asynchronous save.
  const files = imageItems.map((item) => item.getAsFile()).filter((file): file is File => file !== null);
  let nextRequest: ImagePasteRequest = request;
  for (const file of files) {
    const added = await addPastedImageFile(file, nextRequest);
    if (added) nextRequest = { placement: "after", targetId: added.id, anchor: request.anchor ?? document.body };
  }
}

async function pasteImageFromClipboard(request: ImagePasteRequest): Promise<void> {
  if (shouldBlockBoardEffects()) return;
  const clipboard = navigator.clipboard as Clipboard & {
    read?: () => Promise<ClipboardItem[]>;
  };
  if (!clipboard?.read) {
    if (pasteImageWithBrowserCommand(request)) return;
    deferImagePasteToKeyboard(request);
    showBubble("clipboardPasteUnsupported", undefined, { explicit: true, hideCompanionAfter: true });
    return;
  }
  let items: ClipboardItem[];
  try {
    items = await clipboard.read();
  } catch {
    if (shouldBlockBoardEffects()) return;
    if (pasteImageWithBrowserCommand(request)) return;
    deferImagePasteToKeyboard(request);
    showBubble("clipboardPermissionDenied", undefined, { explicit: true, hideCompanionAfter: true });
    return;
  }
  if (shouldBlockBoardEffects()) return;
  let nextRequest = request;
  let foundImage = false;
  for (const item of items) {
    const type = item.types.find((candidate) => candidate.startsWith("image/"));
    if (!type) continue;
    foundImage = true;
    let blob: Blob;
    try {
      blob = await item.getType(type);
    } catch {
      if (shouldBlockBoardEffects()) return;
      deferImagePasteToKeyboard(request);
      showBubble("imageReadFailed", undefined, { explicit: true, hideCompanionAfter: true });
      return;
    }
    if (shouldBlockBoardEffects()) return;
    const added = await addPastedImageFile(new File([blob], "clipboard-image", { type }), nextRequest);
    if (added) nextRequest = { placement: "after", targetId: added.id, anchor: request.anchor ?? document.body };
  }
  if (foundImage) return;
  if (shouldBlockBoardEffects()) return;
  // Windows 外部复制的图片常以 DIB/文件引用落在剪贴板：paste 事件面拿得到
  // 图片项，而 clipboard.read() 只暴露其支持的少量 Web 格式、可能一项图片
  // 类型都看不到（Chromium 平台限制，网页无法绕过）。把菜单意图挂到下一
  // 次真实 Ctrl+V 并用专用文案说清「按一下即贴入」，而非报错措辞。
  deferImagePasteToKeyboard(request);
  showBubble("clipboardImageUseKeyboard", undefined, { explicit: true, hideCompanionAfter: true });
}

/** clipboard.read() 读不到图片（DIB/文件格式只在 paste 事件面上可见）或
    被浏览器拒绝时，把粘贴意图挂到 pending：用户紧接着按 Ctrl+V，document
    级 paste 监听会沿用本次菜单的落位插入。窗口失焦即弃置（clearDeferred-
    ImagePaste），避免陈旧意图劫持之后无关粘贴的落位。 */
function deferImagePasteToKeyboard(request: ImagePasteRequest): void {
  pendingBrowserImagePasteRequest = { request, token: ++browserImagePasteRequestToken };
}

function clearDeferredImagePaste(): void {
  pendingBrowserImagePasteRequest = undefined;
}

function pasteImageWithBrowserCommand(request: ImagePasteRequest): boolean {
  request.anchor?.focus({ preventScroll: true });
  const token = ++browserImagePasteRequestToken;
  pendingBrowserImagePasteRequest = { request, token };
  const pasted = Boolean(document.execCommand?.("paste"));
  if (!pasted) {
    if (pendingBrowserImagePasteRequest?.token === token) pendingBrowserImagePasteRequest = undefined;
    return false;
  }
  window.setTimeout(() => {
    if (pendingBrowserImagePasteRequest?.token === token) pendingBrowserImagePasteRequest = undefined;
  }, 0);
  return pasted;
}

function showPayloadSaveError(error: unknown, anchor?: HTMLElement): void {
  if (error && typeof error === "object" && "name" in error && error.name === "QuotaExceededError") {
    showBubbleText(uiText.value.app.imageQuotaFailed, anchor, { force: true, hideCompanionAfter: true }, 8000);
  } else {
    showBubble("imageStoreFailed", anchor, { explicit: true, hideCompanionAfter: true });
  }
}

function resolveTargetImageGroupId(groupId = activeWorkspace.value.fullscreenGroups?.images): string {
  const groups = activeWorkspace.value.imageGroups;
  if (groupId && groups.some((group) => group.id === groupId)) return groupId;
  return groups[0]?.id ?? DEFAULT_IMAGE_GROUP_ID;
}

function expandImageGroupIfCollapsed(groupId: string): void {
  const group = activeWorkspace.value.imageGroups.find((item) => item.id === groupId);
  if (group?.collapsed) group.collapsed = false;
}

async function addPastedImageFile(file: File, request: ImagePasteRequest): Promise<StoredImage | undefined> {
  if (request.placement === "append") {
    return addImageFile(file, {
      showMessage: true,
      matchDisplaySizeToDevicePixelRatio: true,
      groupId: request.groupId,
      onPersisted: (image) => publishPasteFeedback(image.id),
    });
  }
  if (shouldBlockBoardEffects()) return undefined;
  let src: string;
  try {
    src = await fileToDataUrl(file);
  } catch {
    if (shouldBlockBoardEffects()) return undefined;
    showBubble("imageReadFailed", undefined, { explicit: true, hideCompanionAfter: true });
    return undefined;
  }
  if (shouldBlockBoardEffects()) return undefined;

  const target = activeWorkspace.value.images.find((image) => image.id === request.targetId);
  if (!target) return undefined;
  if (request.placement === "replace") {
    const expectedPayloadId = getImagePayloadId(target);
    const replacement = { ...target, payloadId: createId(), src };
    try {
      await storeImagePayload(replacement);
    } catch (error) {
      if (shouldBlockBoardEffects()) return undefined;
      showPayloadSaveError(error);
      return undefined;
    }
    const currentTarget = activeWorkspace.value.images.find((image) => image.id === request.targetId);
    if (shouldBlockBoardEffects() || !currentTarget || getImagePayloadId(currentTarget) !== expectedPayloadId) {
      try {
        await deleteStoredImage(replacement);
      } catch {
        // Best-effort cleanup for an uncommitted replacement payload.
      }
      if (!shouldBlockBoardEffects()) await applyImageReplacementConflict();
      return undefined;
    }
    if (!(await persistImageReplacement(replacement, expectedPayloadId))) {
      try {
        await deleteStoredImage(replacement);
      } catch {
        // Best-effort cleanup for a replacement that lost a storage conflict.
      }
      return undefined;
    }
    publishPasteFeedback(replacement.id);
    showBubble("imageAdded", undefined, { hideCompanionAfter: true });
    return replacement;
  }

  const displaySize = await getDevicePixelRatioDisplaySize(src);
  if (shouldBlockBoardEffects()) return undefined;
  if (!activeWorkspace.value.images.some((image) => image.id === request.targetId)) return undefined;
  const targetGroupId = resolveImageGroupId(target, activeWorkspace.value.imageGroups);
  const image: StoredImage = {
    id: createId(),
    src,
    groupId: targetGroupId,
    createdAt: Date.now(),
    ...(displaySize ?? {}),
  };
  try {
    await storeImagePayload(image);
  } catch (error) {
    if (shouldBlockBoardEffects()) return undefined;
    showPayloadSaveError(error);
    return undefined;
  }
  const targetIndex = activeWorkspace.value.images.findIndex((item) => item.id === request.targetId);
  if (shouldBlockBoardEffects() || targetIndex < 0) {
    try {
      await deleteStoredImage(image);
    } catch {
      // Best-effort cleanup when the target disappears after payload storage.
    }
    return undefined;
  }
  expandImageGroupIfCollapsed(targetGroupId);
  activeWorkspace.value.images.splice(targetIndex + (request.placement === "after" ? 1 : 0), 0, image);
  const persisted = persistNow("images", {
    imagePlacement: {
      imageId: image.id,
      targetId: request.targetId,
      placement: request.placement,
    },
  });
  if (!persisted) return image;
  publishPasteFeedback(image.id);
  showBubble("imageAdded", undefined, { hideCompanionAfter: true });
  return image;
}

function publishPasteFeedback(id: string): void {
  pasteFeedback.value = { id, token: ++pasteFeedbackToken };
}

function insertStoredImage(image: StoredImage, afterId?: string): void {
  insertImageIntoGroupList(activeWorkspace.value.images, image, activeWorkspace.value.imageGroups, afterId);
}

async function addImageFile(
  file: File,
  options: {
    showMessage?: boolean;
    matchDisplaySizeToDevicePixelRatio?: boolean;
    insertAfterId?: string;
    groupId?: string;
    onPersisted?: (image: StoredImage) => void;
  } = {},
): Promise<StoredImage | undefined> {
  if (shouldBlockBoardEffects()) return undefined;
  let src: string;
  try {
    src = await fileToDataUrl(file);
  } catch {
    if (shouldBlockBoardEffects()) return undefined;
    showBubble("imageReadFailed", undefined, { explicit: true, hideCompanionAfter: true });
    return undefined;
  }
  if (shouldBlockBoardEffects()) return undefined;
  const displaySize = options.matchDisplaySizeToDevicePixelRatio
    ? await getDevicePixelRatioDisplaySize(src)
    : undefined;
  if (shouldBlockBoardEffects()) return undefined;
  const afterTarget = options.insertAfterId
    ? activeWorkspace.value.images.find((item) => item.id === options.insertAfterId)
    : undefined;
  const groupId = afterTarget
    ? resolveImageGroupId(afterTarget, activeWorkspace.value.imageGroups)
    : resolveTargetImageGroupId(options.groupId);
  const image: StoredImage = {
    id: createId(),
    src,
    groupId,
    createdAt: Date.now(),
    ...(displaySize ?? {}),
  };
  try {
    await storeImagePayload(image);
  } catch (error) {
    if (shouldBlockBoardEffects()) return undefined;
    showPayloadSaveError(error);
    return undefined;
  }
  if (shouldBlockBoardEffects()) {
    try {
      await deleteStoredImage(image);
    } catch {
      // Best-effort cleanup for payloads that were stored just before mobile handoff.
    }
    return undefined;
  }
  expandImageGroupIfCollapsed(groupId);
  insertStoredImage(image, options.insertAfterId);
  if (!persistNow("images")) return image;
  options.onPersisted?.(image);
  if (options.showMessage ?? true) showBubble("imageAdded", undefined, { hideCompanionAfter: true });
  return image;
}

async function addImageFiles(
  files: File[],
  anchor?: HTMLElement,
  targetId?: string,
  groupId?: string,
): Promise<void> {
  if (shouldBlockBoardEffects()) return;
  const imageFiles = files.filter((file) => file.type.startsWith("image/"));
  const ignoredCount = files.length - imageFiles.length;
  if (imageFiles.length === 0) {
    showBubble("imageDropEmpty", anchor, { explicit: true, hideCompanionAfter: true });
    return;
  }

  const added: StoredImage[] = [];
  // When a target is supplied, chain each file after the previous insert so a
  // multi-file drop keeps its file order immediately after the target image.
  let insertAfterId = targetId;
  for (const file of imageFiles) {
    const image = await addImageFile(file, { showMessage: false, insertAfterId, groupId });
    if (shouldBlockBoardEffects()) return;
    if (image) {
      added.push(image);
      insertAfterId = image.id;
    }
  }
  if (added.length === 0) return;
  if (shouldBlockBoardEffects()) return;
  if (targetId) {
    publishPasteFeedback(added.at(-1)!.id);
  } else {
    await copyImage(added.at(-1)!.id, anchor, false);
  }
  if (shouldBlockBoardEffects()) return;
  if (ignoredCount > 0) showBubble("imageDropIgnored", anchor, { explicit: true, hideCompanionAfter: true });
}

function handleBoardDrop(event: DragEvent): void {
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  const anchor = document.querySelector<HTMLElement>(".image-panel") ?? (event.currentTarget as HTMLElement);
  void addImageFiles(files, anchor);
}

function reorderImages(dragId: string, targetId: string): void {
  const dragged = activeWorkspace.value.images.find((image) => image.id === dragId);
  const target = activeWorkspace.value.images.find((image) => image.id === targetId);
  if (dragged && target) {
    dragged.groupId = resolveImageGroupId(target, activeWorkspace.value.imageGroups);
  }
  moveItem(activeWorkspace.value.images, dragId, targetId);
  persistNow();
}

function moveImageToBottom(id: string): void {
  if (!moveImageToGroupBottom(activeWorkspace.value.images, id, activeWorkspace.value.imageGroups)) return;
  persistNow();
}

function moveImageToGroup(imageId: string, targetGroupId: string, targetId?: string, insertBefore = true): void {
  if (!moveImageToGroupList(activeWorkspace.value.images, imageId, targetGroupId, activeWorkspace.value.imageGroups, targetId, insertBefore)) return;
  persistNow();
}

function saveImageGroup(payload: { id?: string; title: string; backgroundColor?: string | null }): void {
  const title = limitTitle(payload.title);
  if (!title) return;
  if (!payload.id) {
    if (activeWorkspace.value.imageGroups.some((group) => group.title === title)) return;
    activeWorkspace.value.imageGroups.push({
      id: createId(),
      title,
      ...(payload.backgroundColor ? { backgroundColor: payload.backgroundColor } : {}),
    });
    persistNow();
    return;
  }

  const current = activeWorkspace.value.imageGroups.find((group) => group.id === payload.id);
  if (!current) return;
  const duplicate = activeWorkspace.value.imageGroups.find((group) => group.id !== payload.id && group.title === title);
  if (duplicate) {
    for (const image of activeWorkspace.value.images) {
      if (resolveImageGroupId(image, activeWorkspace.value.imageGroups) === payload.id) {
        image.groupId = duplicate.id;
      }
    }
    activeWorkspace.value.imageGroups = activeWorkspace.value.imageGroups.filter((group) => group.id !== payload.id);
  } else {
    current.title = title;
    if (payload.backgroundColor !== undefined) {
      if (payload.backgroundColor) current.backgroundColor = payload.backgroundColor;
      else delete current.backgroundColor;
    }
  }
  persistNow();
}

function toggleImageGroupCollapsed(id: string): void {
  const group = activeWorkspace.value.imageGroups.find((item) => item.id === id);
  if (!group) return;
  group.collapsed = !group.collapsed;
  persistNow();
}

function toggleAllImageGroupsCollapsed(collapsed: boolean): void {
  for (const group of activeWorkspace.value.imageGroups) {
    group.collapsed = collapsed;
  }
  persistNow();
}

function reorderImageGroups(dragId: string, targetId: string, insertBefore: boolean): void {
  const list = activeWorkspace.value.imageGroups;
  const from = list.findIndex((item) => item.id === dragId);
  if (from < 0 || dragId === targetId) return;
  const [moved] = list.splice(from, 1);
  const to = list.findIndex((item) => item.id === targetId);
  if (to < 0) {
    list.splice(from, 0, moved);
    return;
  }
  list.splice(insertBefore ? to : to + 1, 0, moved);
  persistNow();
}

function deleteImageGroup(id: string, anchor?: HTMLElement): void {
  if (activeWorkspace.value.imageGroups.length <= 1) {
    showBubbleText(uiText.value.images.keepOneGroup, anchor, { explicit: true });
    return;
  }
  const group = activeWorkspace.value.imageGroups.find((item) => item.id === id);
  if (!group) return;
  requestConfirmation("confirmDeleteImageGroup", anchor, () => {
    if (activeWorkspace.value.imageGroups.length <= 1) return;
    const workspaceId = activeWorkspace.value.id;
    const groupIndex = activeWorkspace.value.imageGroups.findIndex((item) => item.id === id);
    if (groupIndex < 0) return;
    const removedGroup = JSON.parse(JSON.stringify(activeWorkspace.value.imageGroups[groupIndex]));
    const removedImages = activeWorkspace.value.images
      .map((item, index) => ({ item: JSON.parse(JSON.stringify(item)) as StoredImage, index }))
      .filter(({ item }) => resolveImageGroupId(item, activeWorkspace.value.imageGroups) === id);
    const removedImageIds = new Set(removedImages.map(({ item }) => item.id));
    activeWorkspace.value.imageGroups = activeWorkspace.value.imageGroups.filter((item) => item.id !== id);
    activeWorkspace.value.images = activeWorkspace.value.images.filter((image) => !removedImageIds.has(image.id));
    if (activePreviewId.value && removedImageIds.has(activePreviewId.value)) {
      const nextPreview = orderedWorkspaceImages.value[0];
      if (nextPreview) {
        activePreviewId.value = nextPreview.id;
        activeEditorId.value = undefined;
      } else {
        clearImagePreview();
      }
    } else if (closingPreviewId.value && removedImageIds.has(closingPreviewId.value)) {
      clearImagePreview();
    }
    persistNow();
    showDeleteUndo(getMessage("deleteImageGroup", Math.random, state.language), anchor, () => {
      const workspace = state.workspaces.find((item) => item.id === workspaceId);
      if (!workspace || workspace.imageGroups.some((item) => item.id === id)) return;
      workspace.imageGroups.splice(Math.min(groupIndex, workspace.imageGroups.length), 0, removedGroup);
      for (const { item, index } of removedImages) {
        if (!workspace.images.some((image) => image.id === item.id)) {
          workspace.images.splice(Math.min(index, workspace.images.length), 0, item);
        }
      }
      persistNow();
    }, () => {
      for (const { item } of removedImages) {
        scheduleImagePayloadDeletion(getImagePayloadId(item));
      }
    }, true);
  }, undefined, { confirmText: uiText.value.common.delete, cancelText: uiText.value.common.cancel, highlightTarget: null });
}

function requestImageCardDeletion(id: string, anchor?: HTMLElement): void {
  const workspaceId = activeWorkspace.value.id;
  requestConfirmation("confirmDeleteImage", anchor, () => {
    if (activeWorkspace.value.id !== workspaceId) return;
    deleteImage(id, anchor);
  }, undefined, { confirmText: uiText.value.common.delete, cancelText: uiText.value.common.cancel, highlightTarget: null });
}

function deleteImage(id: string, anchor?: HTMLElement): void {
  const feedbackAnchor = getImageUndoAnchor(anchor);
  const index = activeWorkspace.value.images.findIndex((image) => image.id === id);
  if (index < 0) return;
  const workspaceId = activeWorkspace.value.id;
  const deletedImage = JSON.parse(JSON.stringify(activeWorkspace.value.images[index]));
  const nextPreviewImage = activeWorkspace.value.images[index + 1] ?? activeWorkspace.value.images[index - 1];
  activeWorkspace.value.images = activeWorkspace.value.images.filter((image) => image.id !== id);
  if (activePreviewId.value === id) {
    if (nextPreviewImage) {
      activePreviewId.value = nextPreviewImage.id;
      activeEditorId.value = undefined;
      closingPreviewId.value = undefined;
      window.clearTimeout(previewCloseTimer.value);
      previewCloseTimer.value = undefined;
    } else {
      clearImagePreview();
    }
  } else if (closingPreviewId.value === id) {
    clearImagePreview();
  }
  persistNow();
  showDeleteUndo(getMessage("deleteImage", Math.random, state.language), feedbackAnchor, () => {
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace || workspace.images.some((item) => item.id === id)) return;
    workspace.images.splice(Math.min(index, workspace.images.length), 0, deletedImage);
    persistNow();
  }, () => scheduleImagePayloadDeletion(getImagePayloadId(deletedImage)), true);
}

function openImagePreview(id: string): void {
  window.clearTimeout(previewCloseTimer.value);
  previewCloseTimer.value = undefined;
  closingPreviewId.value = undefined;
  hideCompanion();
  activeEditorId.value = undefined;
  activePreviewId.value = id;
  // Windows/Linux Chromium 点击按钮会转移焦点：预览打开期间焦点仍挂在左列
  // 的图片卡片按钮上，空格关闭的 keydown 会把它翻成 :focus-visible，预览
  // 消失后露出蓝色焦点环（macOS 点击不聚焦按钮，无此问题）。预览是模态
  // 浮层，打开时把焦点还给 <body>；预览快捷键走 window 级监听与预览组件
  // 自身，不依赖被 blur 的背景元素。
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) {
    // 先取消文本选区再失焦：只 blur 的话记事本/提醒的 selectionStart/End
    // 仍在（高亮隐去），迟到的 select 事件或记忆选区会复活它，下一次打字
    // 就打在看不见的选区上（空格把选中文字替换成一个空格）。
    collapseTextEntrySelection(active);
    active.blur();
  }
  if (activeWorkspace.value.images.length > IMAGE_DENSITY_THRESHOLD) {
    showBubble("imageOverload", document.querySelector<HTMLElement>(".image-panel") ?? undefined, { hideCompanionAfter: true });
  }
}

function openImageEditor(id: string): void {
  window.clearTimeout(previewCloseTimer.value);
  previewCloseTimer.value = undefined;
  closingPreviewId.value = undefined;
  hideCompanion();
  activePreviewId.value = id;
  activeEditorId.value = id;
  // 与 openImagePreview 同口径：编辑浮层接管键盘前同样取消背景文本选区并失焦。
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) {
    collapseTextEntrySelection(active);
    active.blur();
  }
}

function closeImagePreview(): void {
  const previewId = activePreviewId.value;
  if (!previewId) return;
  window.clearTimeout(previewCloseTimer.value);
  closingPreviewId.value = previewId;
  activePreviewId.value = undefined;
  activeEditorId.value = undefined;
  previewCloseTimer.value = window.setTimeout(() => {
    closingPreviewId.value = undefined;
    previewCloseTimer.value = undefined;
  }, IMAGE_PREVIEW_CLOSE_MS);
}

function clearImagePreview(): void {
  window.clearTimeout(previewCloseTimer.value);
  previewCloseTimer.value = undefined;
  activePreviewId.value = undefined;
  activeEditorId.value = undefined;
  closingPreviewId.value = undefined;
}

async function saveEditedImage(payload: { id: string; src: string; displayWidth: number; displayHeight: number }): Promise<void> {
  if (shouldBlockBoardEffects()) return;
  const image = activeWorkspace.value.images.find((item) => item.id === payload.id);
  if (!image) return;
  const expectedPayloadId = getImagePayloadId(image);
  const nextImage: StoredImage = {
    ...image,
    payloadId: createId(),
    src: payload.src,
    displayWidth: payload.displayWidth,
    displayHeight: payload.displayHeight,
  };
  try {
    await storeImagePayload(nextImage);
  } catch (error) {
    if (shouldBlockBoardEffects()) return;
    showPayloadSaveError(error, document.querySelector<HTMLElement>(".image-preview") ?? undefined);
    return;
  }
  const currentImage = activeWorkspace.value.images.find((item) => item.id === payload.id);
  if (shouldBlockBoardEffects() || !currentImage || getImagePayloadId(currentImage) !== expectedPayloadId) {
    try {
      await deleteStoredImage(nextImage);
    } catch {
      // Best-effort cleanup for an uncommitted edited payload.
    }
    if (!shouldBlockBoardEffects()) await applyImageReplacementConflict();
    return;
  }
  if (!(await persistImageReplacement(nextImage, expectedPayloadId))) {
    try {
      await deleteStoredImage(nextImage);
    } catch {
      // Best-effort cleanup for an edit that lost a storage conflict.
    }
    return;
  }
  activeEditorId.value = undefined;
  showBubble("imageEdited", document.querySelector<HTMLElement>(".image-preview") ?? undefined, { hideCompanionAfter: true });
}

function showPreviewTips(anchor?: HTMLElement): void {
  showBubbleText(uiText.value.preview.help, anchor ?? document.querySelector<HTMLElement>(".image-preview") ?? undefined, { explicit: true, hideCompanionAfter: true }, 5200);
}

async function copyImage(id: string, anchor?: HTMLElement, explicit = true): Promise<void> {
  if (shouldBlockBoardEffects()) return;
  const image = activeWorkspace.value.images.find((item) => item.id === id);
  if (!image?.src) return;
  await writeImageToClipboard(image.src, anchor, explicit);
}

/** 剪贴板写入体（PNG 化 + data-url 直转 / fetch 降级）。 */
async function writeImageToClipboard(src: string, anchor?: HTMLElement, explicit = true): Promise<void> {
  const clipboard = navigator.clipboard as Clipboard & {
    write?: (items: ClipboardItem[]) => Promise<void>;
  };
  if (!clipboard?.write || !("ClipboardItem" in window)) {
    showBubble("imageCopyFailed", anchor, { explicit: true, hideCompanionAfter: true });
    return;
  }
  try {
    const dataUrlBlob = getImageDataUrlBlob(src);
    if (dataUrlBlob) {
      const payload = dataUrlBlob.type === "image/png" ? dataUrlBlob : imageSourceToPngBlob(src);
      await clipboard.write([new window.ClipboardItem({ "image/png": payload })]);
      if (shouldBlockBoardEffects()) return;
      showBubble("imageCopied", anchor, { explicit, hideCompanionAfter: true });
      return;
    }
    const response = await fetch(src);
    if (shouldBlockBoardEffects()) return;
    const blob = await response.blob();
    if (shouldBlockBoardEffects()) return;
    const type = blob.type || getImageSourceType(src);
    const typedBlob = type && !blob.type ? blob.slice(0, blob.size, type) : blob;
    const payload = type === "image/png" ? typedBlob : imageSourceToPngBlob(src);
    await clipboard.write([new window.ClipboardItem({ "image/png": payload })]);
    if (shouldBlockBoardEffects()) return;
    showBubble("imageCopied", anchor, { explicit, hideCompanionAfter: true });
  } catch {
    if (shouldBlockBoardEffects()) return;
    showBubble("imageCopyFailed", anchor, { explicit: true, hideCompanionAfter: true });
  }
}

function getImageSourceType(src: string): string | undefined {
  return src.match(/^data:(image\/[^;,]+)/)?.[1];
}

function getImageDataUrlBlob(src: string): Blob | undefined {
  const match = src.match(/^data:(image\/[^;,]+)(;base64)?,(.*)$/);
  if (!match) return undefined;
  const [, type, base64Flag, payload] = match;
  const binary = base64Flag ? atob(payload) : decodeURIComponent(payload);
  return new Blob([binaryStringToBytes(binary)], { type });
}

function imageSourceToPngBlob(src: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("Canvas is unavailable"));
        return;
      }
      context.drawImage(image, 0, 0, width, height);
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        reject(new Error("PNG conversion failed"));
      }, "image/png");
    };
    image.onerror = () => reject(new Error("Image decoding failed"));
    image.src = src;
  });
}

function saveQuick(payload: { tagId?: string; id?: string; title: string; value: string; type: QuickButtonType; tagTitle?: string; apiMethod?: QuickApiMethod; apiHeaders?: QuickApiHeader[]; apiBodyType?: QuickApiBodyType; apiBody?: string }, revealAfterPaste = false): void {
  if (!payload.title && !payload.value) return;
  const tagId = payload.tagId && activeWorkspace.value.quickTags.some(tag => tag.id === payload.tagId)
    ? payload.tagId
    : resolveQuickTagId(payload.tagTitle);
  if (payload.id) {
    const button = activeWorkspace.value.quickButtons.find((item) => item.id === payload.id);
    if (button) {
      button.title = payload.title || button.title;
      button.value = payload.value;
      button.type = payload.type;
      applyQuickTag(button, tagId);
      applyQuickApiConfig(button, payload);
    }
  } else {
    const button: QuickButton = {
      id: createId(),
      title: payload.title || getUntitledQuickTitle(payload.type),
      value: payload.value,
      type: payload.type,
      hidden: false,
    };
    applyQuickTag(button, tagId);
    applyQuickApiConfig(button, payload);
    activeWorkspace.value.quickButtons.push(button);
    if (revealAfterPaste) {
      const workspace = activeWorkspace.value;
      const tag = workspace.quickTags.find((item) => item.id === tagId);
      if (tag) tag.collapsed = false;
      else workspace.quickOtherCollapsed = false;
      nextTick(() => {
        if (activeWorkspace.value !== workspace) return;
        const element = Array.from(document.querySelectorAll<HTMLElement>(".quick-button[data-id]"))
          .find((item) => item.dataset.id === button.id);
        revealPastedItem(element);
      });
    }
  }
  persistNow();
}

function revealPastedItem(element?: HTMLElement): void {
  if (!element) return;
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  element.classList.add("is-paste-highlighted");
  element.addEventListener("animationend", () => element.classList.remove("is-paste-highlighted"), { once: true });
}

function resolveQuickTagId(tagTitle?: string): string | undefined {
  const title = limitTitle(tagTitle ?? "");
  if (!title) return activeWorkspace.value.quickTags[0]?.id;
  const existing = activeWorkspace.value.quickTags.find((tag) => tag.title === title);
  if (existing) return existing.id;
  const tag = { id: createId(), title };
  activeWorkspace.value.quickTags.push(tag);
  return tag.id;
}

function saveQuickTag(payload: { id?: string; title: string; backgroundColor?: string | null }): void {
  const title = limitTitle(payload.title);
  if (!title) return;
  if (!payload.id) {
    if (activeWorkspace.value.quickTags.some((tag) => tag.title === title)) return;
    activeWorkspace.value.quickTags.push({ id: createId(), title, ...(payload.backgroundColor ? { backgroundColor: payload.backgroundColor } : {}) });
    persistNow();
    return;
  }

  const current = activeWorkspace.value.quickTags.find((tag) => tag.id === payload.id);
  if (!current) return;
  const duplicate = activeWorkspace.value.quickTags.find((tag) => tag.id !== payload.id && tag.title === title);
  if (duplicate) {
    moveQuickButtonsToTag(payload.id, duplicate.id);
    activeWorkspace.value.quickTags = activeWorkspace.value.quickTags.filter((tag) => tag.id !== payload.id);
  } else {
    current.title = title;
    if (payload.backgroundColor !== undefined) {
      if (payload.backgroundColor) current.backgroundColor = payload.backgroundColor;
      else delete current.backgroundColor;
    }
  }
  persistNow();
}

function toggleQuickTagCollapsed(id: string): void {
  if (id === QUICK_BUTTON_OTHER_GROUP_ID) {
    activeWorkspace.value.quickOtherCollapsed = !activeWorkspace.value.quickOtherCollapsed;
    persistNow();
    return;
  }
  const tag = activeWorkspace.value.quickTags.find((item) => item.id === id);
  if (!tag) return;
  tag.collapsed = !tag.collapsed;
  persistNow();
}

function toggleAllQuickTagsCollapsed(collapsed: boolean): void {
  for (const tag of activeWorkspace.value.quickTags) {
    tag.collapsed = collapsed;
  }
  activeWorkspace.value.quickOtherCollapsed = collapsed;
  persistNow();
}

function deleteQuickTag(id: string, anchor?: HTMLElement): void {
  deleteQuickTagWithButtons(id, anchor);
}

function deleteQuickTagWithButtons(id: string, anchor?: HTMLElement): void {
  if (activeWorkspace.value.quickTags.length <= 1) {
    showBubbleText(uiText.value.quick.keepOneList, anchor, { explicit: true });
    return;
  }
  const tag = activeWorkspace.value.quickTags.find((item) => item.id === id);
  if (!tag) return;
  requestConfirmation("confirmDeleteQuickTagWithButtons", anchor, () => {
    if (activeWorkspace.value.quickTags.length <= 1) return;
    const workspaceId = activeWorkspace.value.id;
    const tagIndex = activeWorkspace.value.quickTags.findIndex((item) => item.id === id);
    if (tagIndex < 0) return;
    const removedTag = JSON.parse(JSON.stringify(activeWorkspace.value.quickTags[tagIndex]));
    const removedButtons = activeWorkspace.value.quickButtons.map((item, index) => ({ item: JSON.parse(JSON.stringify(item)), index })).filter(({ item }) => item.tagId === id);
    activeWorkspace.value.quickTags = activeWorkspace.value.quickTags.filter((item) => item.id !== id);
    activeWorkspace.value.quickButtons = activeWorkspace.value.quickButtons.filter((button) => button.tagId !== id);
    persistNow();
    showDeleteUndo(getMessage("deleteQuickTagWithButtons", Math.random, state.language), anchor, () => {
      const workspace = state.workspaces.find((item) => item.id === workspaceId);
      if (!workspace || workspace.quickTags.some((item) => item.id === id)) return;
      workspace.quickTags.splice(Math.min(tagIndex, workspace.quickTags.length), 0, removedTag);
      for (const { item, index } of removedButtons) if (!workspace.quickButtons.some((button) => button.id === item.id)) workspace.quickButtons.splice(Math.min(index, workspace.quickButtons.length), 0, item);
      persistNow();
    });
  }, undefined, { confirmText: uiText.value.common.delete, cancelText: uiText.value.common.cancel, highlightTarget: null });
}

function moveQuickButtonsToTag(fromTagId: string, toTagId: string | undefined): void {
  activeWorkspace.value.quickButtons.forEach((button) => {
    if (button.tagId !== fromTagId) return;
    applyQuickTag(button, toTagId);
  });
}

function applyQuickTag(button: QuickButton, tagId: string | undefined): void {
  if (tagId) {
    button.tagId = tagId;
    return;
  }
  delete button.tagId;
}

function getUntitledQuickTitle(type: QuickButtonType): string {
  if (type === "link") return uiText.value.quick.untitledLink;
  if (type === "api") return uiText.value.quick.untitledApi;
  if (type === "app") return uiText.value.quick.untitledApp;
  return uiText.value.quick.untitledText;
}

function applyQuickApiConfig(
  button: QuickButton,
  payload: { type: QuickButtonType; apiMethod?: QuickApiMethod; apiHeaders?: QuickApiHeader[]; apiBodyType?: QuickApiBodyType; apiBody?: string },
): void {
  if (payload.type !== "api") {
    delete button.apiMethod;
    delete button.apiHeaders;
    delete button.apiBodyType;
    delete button.apiBody;
    return;
  }
  button.apiMethod = payload.apiMethod ?? "GET";
  button.apiHeaders = payload.apiHeaders ?? [];
  button.apiBodyType = payload.apiBodyType ?? "none";
  button.apiBody = payload.apiBody ?? "";
}

function deleteQuick(id: string, anchor?: HTMLElement): void {
  const index = activeWorkspace.value.quickButtons.findIndex((button) => button.id === id);
  if (index < 0) return;
  const workspaceId = activeWorkspace.value.id;
  const removed = JSON.parse(JSON.stringify(activeWorkspace.value.quickButtons[index]));
  activeWorkspace.value.quickButtons = activeWorkspace.value.quickButtons.filter((button) => button.id !== id);
  persistNow();
  showDeleteUndo(getMessage("deleteQuick", Math.random, state.language), anchor, () => {
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace || workspace.quickButtons.some((button) => button.id === id)) return;
    workspace.quickButtons.splice(Math.min(index, workspace.quickButtons.length), 0, removed);
    persistNow();
  }, undefined, true);
}

function toggleQuickHidden(id: string): void {
  const button = activeWorkspace.value.quickButtons.find((item) => item.id === id);
  if (!button) return;
  button.hidden = !button.hidden;
  persistNow();
}

function reorderQuickButtons(dragId: string, targetId: string, insertBefore: boolean): void {
  reorderQuickButton(activeWorkspace.value.quickButtons, dragId, targetId, insertBefore);
  persistNow();
}

function toggleShowHiddenQuick(tagId?: string): void {
  toggleQuickHiddenVisibility(activeWorkspace.value, tagId);
  persistNow();
}

function toggleQuickCompact(): void {
  activeWorkspace.value.quickCompact = !activeWorkspace.value.quickCompact;
  persistNow();
}

function moveQuickButtonToTag(buttonId: string, tagId?: string, targetId?: string, insertBefore?: boolean): void {
  const button = activeWorkspace.value.quickButtons.find((item) => item.id === buttonId);
  if (!button) return;
  if (tagId && !activeWorkspace.value.quickTags.some((tag) => tag.id === tagId)) return;
  applyQuickTag(button, tagId ?? activeWorkspace.value.quickTags[0]?.id);
  if (targetId) {
    if (insertBefore === undefined) moveItem(activeWorkspace.value.quickButtons, buttonId, targetId);
    else reorderQuickButton(activeWorkspace.value.quickButtons, buttonId, targetId, insertBefore);
  }
  persistNow();
}

function getQuickTextCopiedMessage(value: string): string {
  const preview = formatQuickCopiedPreview(value);
  return state.language === "en" ? `📋 Copied: ${preview}` : `📋 已复制：${preview}`;
}

function getQuickAppOpeningMessage(title: string): string {
  return state.language === "en" ? `🚀 Opening ${title}…` : `🚀 正在打开 ${title}…`;
}

function getQuickAppInvalidSchemeMessage(): string {
  return state.language === "en" ? "⚠️ Invalid app scheme" : "⚠️ 应用协议格式不正确";
}

/**
 * Launch a native app via its registered URL scheme (e.g. `wechat://`). Browsers
 * cannot reliably report whether the app actually opened, so we only signal that
 * the launch was requested. A hidden anchor click is the most reliable trigger:
 * it isn't blocked by popup blockers and doesn't navigate the page away.
 */
function openQuickApp(button: QuickButton, anchor?: HTMLElement): void {
  const scheme = button.value.trim();
  if (!isQuickAppScheme(scheme)) {
    showBubbleText(getQuickAppInvalidSchemeMessage(), anchor, { explicit: true, hideCompanionAfter: true }, 3000);
    return;
  }
  const trigger = document.createElement("a");
  trigger.href = scheme;
  trigger.style.display = "none";
  document.body.appendChild(trigger);
  trigger.click();
  trigger.remove();
  showBubbleText(getQuickAppOpeningMessage(button.title || scheme), anchor, { hideCompanionAfter: true }, 2200);
}

async function handleQuickButton(id: string, anchor?: HTMLElement): Promise<void> {
  const button = activeWorkspace.value.quickButtons.find((item) => item.id === id);
  if (!button) return;
  if (button.type === "link") {
    // noopener 下 window.open 成功也返回 null（规范行为），返回值判不出弹窗拦截；
    // 与 openQuickApp 同一处理：用户手势触发的打开默认成功，只提示已发起。
    window.open(normalizeLink(button.value), "_blank", "noopener,noreferrer");
    showBubble("linkOpened", anchor, { hideCompanionAfter: true });
    return;
  }
  if (button.type === "app") {
    openQuickApp(button, anchor);
    return;
  }
  if (button.type === "api") {
    await callQuickApi(button, anchor);
    return;
  }
  await copyQuickValue(button.value, anchor);
}

async function copyQuickValue(value: string, anchor?: HTMLElement): Promise<void> {
  const copied = await copyTextToClipboard(value, shouldBlockBoardEffects, anchor?.ownerDocument.defaultView ?? undefined);
  if (shouldBlockBoardEffects()) return;
  // Keep the icon's timer independent of the palette highlight on the button.
  const icon = anchor?.querySelector<HTMLElement>(".quick-button-icon");
  if (copied) {
    if (icon) {
      if (icon.hasAttribute("data-quick-copied") && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        icon.animate?.([{ opacity: 0.45, transform: "scale(.85)" }, { opacity: 1, transform: "scale(1)" }], { duration: MOTION_DURATION_MEDIUM, easing: "ease-out" });
      }
      flashTarget(icon, "data-quick-copied", 1000);
    }
    showBubbleText(getQuickTextCopiedMessage(value), anchor, { explicit: true, hideCompanionAfter: true }, 4000);
  } else {
    icon?.removeAttribute("data-quick-copied");
    showBubble("quickTextCopyFailed", anchor, { explicit: true, hideCompanionAfter: true });
  }
}

async function copyQuickLink(id: string, anchor?: HTMLElement): Promise<void> {
  const button = activeWorkspace.value.quickButtons.find((item) => item.id === id);
  if (!button) return;
  await copyQuickValue(button.value, anchor);
}

async function copyQuickText(id: string, anchor?: HTMLElement): Promise<void> {
  const button = activeWorkspace.value.quickButtons.find((item) => item.id === id);
  if (!button) return;
  await copyQuickValue(button.title, anchor);
}

const pendingApiIds = ref(new Set<string>());
async function callQuickApi(button: QuickButton, anchor?: HTMLElement): Promise<void> {
  if (pendingApiIds.value.has(button.id)) return;
  pendingApiIds.value = new Set(pendingApiIds.value).add(button.id);
  try {
    await requestQuickApi(button, anchor);
  } finally {
    const remaining = new Set(pendingApiIds.value);
    remaining.delete(button.id);
    pendingApiIds.value = remaining;
  }
}

async function requestQuickApi(button: QuickButton, anchor?: HTMLElement): Promise<void> {
  showBubbleText(getQuickApiInvokedMessage(button.title), anchor, { explicit: true, hideCompanionAfter: true }, 2200);
  try {
    const response = await fetch(normalizeLink(button.value), buildQuickApiRequest(button));
    if (shouldBlockBoardEffects()) return;
    const responseBody = await readQuickApiResponseBody(response);
    if (shouldBlockBoardEffects()) return;
    showBubbleText(getQuickApiStatusMessage(response.status, responseBody), anchor, { explicit: true, hideCompanionAfter: true }, 5200);
  } catch {
    if (shouldBlockBoardEffects()) return;
    showBubbleText(state.language === "en" ? "❌ API request failed. Check the URL, CORS, or network (；′⌒`)" : "❌ 接口调用失败，检查 URL、跨域或网络吧 (；′⌒`)", anchor, { explicit: true, hideCompanionAfter: true }, 4200);
  }
}

function buildQuickApiRequest(button: QuickButton): RequestInit {
  const method = button.apiMethod ?? "GET";
  const bodyType = button.apiBodyType ?? "none";
  const headers = new Headers();
  applyQuickApiHeaders(headers, button.apiHeaders ?? []);
  const init: RequestInit = { method, headers };
  if (["GET", "HEAD"].includes(method) || bodyType === "none") return init;
  if (bodyType === "json") {
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    init.body = button.apiBody ?? "";
  } else if (bodyType === "form") {
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8");
    init.body = button.apiBody ?? "";
  } else {
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain;charset=UTF-8");
    init.body = button.apiBody ?? "";
  }
  return init;
}

function applyQuickApiHeaders(headers: Headers, apiHeaders: QuickApiHeader[]): void {
  apiHeaders.forEach((header) => {
    const name = header.key.trim();
    if (!name) return;
    headers.set(name, header.value.trim());
  });
}

function getQuickApiInvokedMessage(title: string): string {
  return state.language === "en"
    ? `🚀 API "${title}" has been called (｡•̀ᴗ-)✧`
    : `🚀 接口「${title}」已发起调用 (｡•̀ᴗ-)✧`;
}

async function readQuickApiResponseBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    const normalized = text.trim();
    return normalized || (state.language === "en" ? "(empty)" : "空");
  } catch {
    return state.language === "en" ? "Unable to read response body" : "无法读取响应体";
  }
}

function getQuickApiStatusMessage(status: number, responseBody?: string): string {
  const bodyLine = responseBody === undefined
    ? ""
    : `\n${state.language === "en" ? "Response body" : "响应体"}：${formatQuickCopiedPreview(responseBody, 100)}`;
  if (status >= 200 && status < 300) {
    return state.language === "en"
      ? `✅ ${status} Success, the API responded normally (＾▽＾)${bodyLine}`
      : `✅ ${status} 调用成功，接口正常响应啦 (＾▽＾)${bodyLine}`;
  }
  if (status >= 300 && status < 400) {
    return state.language === "en"
      ? `↪️ ${status} Redirect response received (・_・ヾ${bodyLine}`
      : `↪️ ${status} 收到重定向响应，可能需要检查跳转地址 (・_・ヾ${bodyLine}`;
  }
  if (status >= 400 && status < 500) {
    return state.language === "en"
      ? `⚠️ ${status} Client-side request issue, check parameters or permission (；′⌒\`)${bodyLine}`
      : `⚠️ ${status} 请求侧可能有问题，检查参数或权限吧 (；′⌒\`)${bodyLine}`;
  }
  if (status >= 500) {
    return state.language === "en"
      ? `💥 ${status} Server-side error, the API is unhappy Σ(っ °Д °;)っ${bodyLine}`
      : `💥 ${status} 服务端异常，接口有点不开心 Σ(っ °Д °;)っ${bodyLine}`;
  }
  return state.language === "en"
    ? `ℹ️ ${status} Response received, status is uncommon (・∀・)${bodyLine}`
    : `ℹ️ ${status} 已收到响应，这个状态码比较少见 (・∀・)${bodyLine}`;
}

function createTodoList(anchor?: HTMLElement, title?: string, backgroundColor?: string | null): void {
  const trimmedTitle = limitTitle(title ?? "");
  if (!trimmedTitle) return;
  if (findTodoListByTitle(activeWorkspace.value.todoLists, trimmedTitle, state.language)) {
    showBubbleText(uiText.value.todo.duplicateList, anchor, { explicit: true });
    return;
  }
  const id = createId();
  activeWorkspace.value.todoLists.push({
    id,
    title: trimmedTitle,
    collapsed: false,
    compact: false,
    column: 0,
    ...(backgroundColor ? { backgroundColor } : {}),
  });
  activeWorkspace.value.todos[id] = [];
  activeWorkspace.value.showCompletedTodos[id] = false;
  pendingEditTodoListId.value = null;
  persistNow();
  showBubbleText(uiText.value.app.todoListAdded, anchor);
}

function updateTodoListTitle(listId: TodoListId, title: string, backgroundColor?: string | null): void {
  const list = activeWorkspace.value.todoLists.find((item) => item.id === listId);
  if (!list) return;
  const nextTitle = getStoredTodoListTitle(listId, limitTitle(title)) || uiText.value.app.unnamedList;
  if (findTodoListByTitle(activeWorkspace.value.todoLists, getDisplayTodoListTitle({ ...list, title: nextTitle }, state.language), state.language, listId)) {
    showBubbleText(uiText.value.todo.duplicateList, undefined, { explicit: true });
    return;
  }
  list.title = nextTitle;
  if (backgroundColor !== undefined) {
    if (backgroundColor) list.backgroundColor = backgroundColor;
    else delete list.backgroundColor;
  }
  if (pendingEditTodoListId.value === listId) pendingEditTodoListId.value = null;
  persistNow();
}

function toggleTodoListCollapsed(listId: TodoListId, collapsed: boolean): void {
  const list = activeWorkspace.value.todoLists.find((item) => item.id === listId);
  if (!list) return;
  list.collapsed = collapsed;
  persistNow();
}

function toggleAllTodoListsCollapsed(collapsed: boolean): void {
  for (const list of activeWorkspace.value.todoLists) {
    list.collapsed = collapsed;
  }
  persistNow();
}

function toggleTodoListCompact(listId: TodoListId, compact: boolean): void {
  const list = activeWorkspace.value.todoLists.find((item) => item.id === listId);
  if (!list) return;
  list.compact = compact;
  persistNow();
}

function deleteTodoList(listId: TodoListId, anchor?: HTMLElement): void {
  if (activeWorkspace.value.todoLists.length <= 1) {
    showBubbleText(uiText.value.app.keepOneTodoList, anchor, { explicit: true });
    return;
  }
  const list = activeWorkspace.value.todoLists.find((item) => item.id === listId);
  if (!list) return;
  const remove = () => removeTodoList(listId, anchor);
  requestConfirmation(
    "confirmDeleteTodoList",
    anchor,
    remove,
    undefined,
    { confirmText: uiText.value.todo.deleteList, cancelText: uiText.value.common.cancel, danger: true, highlightTarget: null },
  );
}

function removeTodoList(listId: TodoListId, anchor?: HTMLElement): void {
  const index = activeWorkspace.value.todoLists.findIndex((list) => list.id === listId);
  if (index < 0 || activeWorkspace.value.todoLists.length <= 1) return;
  const workspaceId = activeWorkspace.value.id;
  const removedList = JSON.parse(JSON.stringify(activeWorkspace.value.todoLists[index]));
  const removedTodos = JSON.parse(JSON.stringify(getTodos(listId)));
  const completedVisible = activeWorkspace.value.showCompletedTodos[listId];
  activeWorkspace.value.todoLists.splice(index, 1);
  const inbox = activeWorkspace.value.inbox;
  const fallbackList = activeWorkspace.value.todoLists[0];
  const movedInboxTarget = inbox?.todoListId === listId;
  if (movedInboxTarget && inbox) inbox.todoListId = fallbackList.id;
  const next = removeTodoListData(activeWorkspace.value.todos, activeWorkspace.value.showCompletedTodos, listId);
  activeWorkspace.value.todos = next.todos;
  activeWorkspace.value.showCompletedTodos = next.showCompletedTodos;
  clearEmptyTodoRemovalTimersForList(listId);
  if (pendingEditTodoListId.value === listId) pendingEditTodoListId.value = null;
  persistNow();
  const deleteMessage = movedInboxTarget
    ? uiText.value.app.inboxTodoTargetMoved.replace("{name}", getDisplayTodoListTitle(fallbackList, state.language))
    : uiText.value.app.todoListDeleted;
  showDeleteUndo(deleteMessage, anchor, () => {
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace || workspace.todoLists.some((item) => item.id === listId)) return;
    workspace.todoLists.splice(Math.min(index, workspace.todoLists.length), 0, removedList);
    if (Object.values(workspace.todos).some(list => list.some(item => item.current))) {
      for (const item of removedTodos) delete item.current;
    }
    workspace.todos[listId] = removedTodos;
    if (movedInboxTarget && workspace.inbox?.code === inbox?.code && workspace.inbox.todoListId === fallbackList.id) workspace.inbox.todoListId = listId;
    if (completedVisible !== undefined) workspace.showCompletedTodos[listId] = completedVisible;
    persistNow();
    scheduleNextTodoNotification();
  });
}

function updateTodoMaxColumns(count: number): void {
  activeWorkspace.value.todoMaxColumns = normalizeTodoMaxColumns(count);
  persistNow();
}

function onTodoColumnCountChange(count: number): void {
  todoColumnCount.value = count;
}

function onQuickColumnCountChange(count: number): void {
  quickTagColumnCount.value = count;
}

function assignQuickTagSections(
  draggedId: string,
  targetColumn: number,
  anchorId: string | null,
  insertBefore: boolean,
): void {
  // Any manual drag freezes auto-distribution permanently for this workspace.
  activeWorkspace.value.quickLayoutManual = true;
  activeWorkspace.value.quickTags = assignQuickTagColumn(
    activeWorkspace.value.quickTags,
    draggedId,
    targetColumn,
    anchorId,
    insertBefore,
  );
  persistNow();
}

function assignTodoListSections(
  draggedId: TodoListId,
  targetColumn: number,
  anchorId: TodoListId | null,
  insertBefore: boolean,
): void {
  activeWorkspace.value.todoListOrder ??= activeWorkspace.value.todoLists.map((list) => list.id);
  activeWorkspace.value.todoLayoutManual = true;
  activeWorkspace.value.todoLists = assignTodoListColumn(
    activeWorkspace.value.todoLists,
    draggedId,
    targetColumn,
    anchorId,
    insertBefore,
  );
  activeWorkspace.value.todoColumnLayouts ??= {};
  activeWorkspace.value.todoColumnLayouts[String(todoColumnCount.value)] = activeWorkspace.value.todoLists.map((list) => ({ id: list.id, column: list.column ?? 0 }));
  persistNow();
}

function changeTodoDetails(period: TodoPeriod, id: string, changes: Pick<TodoItem, "folded">): void {
  activeWorkspace.value.todos = editTodoDetails(activeWorkspace.value.todos, period, id, changes);
  persistNow();
}

function changeCurrentTodo(period: TodoPeriod, id?: string): void {
  activeWorkspace.value.todos = setCurrentTodo(activeWorkspace.value.todos, period, id);
  persistNow();
}

function changeTodoParent(period: TodoPeriod, id: string, parentId?: string): void {
  const next = nestTodo(activeWorkspace.value.todos, period, id, parentId);
  if (next === activeWorkspace.value.todos) return;
  activeWorkspace.value.todos = next;
  persistNow();
}

function handleTreeDrop(source: DraggedTodo, period: TodoPeriod, beforeId?: string, parentId?: string): void {
  const next = dropTodo(activeWorkspace.value.todos, source, period, beforeId, parentId);
  if (next === activeWorkspace.value.todos) return;
  activeWorkspace.value.todos = next;
  persistNow();
  scheduleNextTodoNotification();
}

function createTodo(period: TodoPeriod, afterId?: string, parentId?: string, source?: "current"): void {
  if (!isConfiguredTodoListId(period)) return;
  const parent = parentId ? getTodos(period).find(todo => todo.id === parentId) : undefined;
  if (parentId && (!parent || parent.parentId || parent.done)) return;
  if (parentId && source !== "current") {
    const list = activeWorkspace.value.todoLists.find(item => item.id === period);
    if (list) list.collapsed = false;
  }
  if (!afterId && !parentId) {
    const blankTodo = findOpenBlankTodo();
    if (blankTodo) {
      cancelEmptyTodoRemoval(blankTodo.period, blankTodo.id);
      if (blankTodo.period === period) {
        const input = getTodoInput(blankTodo.period, blankTodo.id);
        input?.blur();
        activeWorkspace.value.todos = removeEmptyTodo(activeWorkspace.value.todos, blankTodo.period, blankTodo.id);
        persistNow();
        return;
      }
      activeWorkspace.value.todos = removeEmptyTodo(activeWorkspace.value.todos, blankTodo.period, blankTodo.id);
    }
  }
  const id = createId();
  activeWorkspace.value.todos = addTodoToMap(
    activeWorkspace.value.todos,
    period,
    {
      id,
      text: "",
      done: false,
      ...(parentId ? { parentId } : {}),
    },
    afterId,
  );
  if (source === "current" && parent?.folded) {
    activeWorkspace.value.todos = editTodoDetails(activeWorkspace.value.todos, period, parent.id, { folded: true });
  }
  persistNow();
  if (source !== "current") nextTick(() => focusTodoInput(period, id));
}

/** 批量创建待办的统一入口：items 为纯文本拆分（粘贴/拖放）或结构化条目（智能粘贴，可带 notifyAt）。
 *  时间落地前用与闹钟选择器同口径的 isValidNotifyAt 复检；落地后重排下一提醒，含时间时对齐
 *  updateTodoNotify 的行为同步请求通知权限。 */
function createTodosFromText(period: TodoPeriod, items: string[] | PolishTodoItem[], afterId?: string): void {
  if (!isConfiguredTodoListId(period)) return;
  if (items.length === 0) return;
  const workspace = activeWorkspace.value;
  const list = workspace.todoLists.find((item) => item.id === period);
  if (list) list.collapsed = false;
  let firstCreatedId: string | undefined;
  let insertAfter: string | undefined = afterId;
  let anyNotify = false;
  items.forEach((item) => {
    const draft = typeof item === "string" ? { text: item } : item;
    const notifyAt = isValidNotifyAt(draft.notifyAt) ? draft.notifyAt : undefined;
    const id = createId();
    firstCreatedId ??= id;
    activeWorkspace.value.todos = addTodoToMap(
      activeWorkspace.value.todos,
      period,
      {
        id,
        text: draft.text,
        done: false,
        ...(notifyAt !== undefined ? { notifyAt } : {}),
      },
      insertAfter,
    );
    anyNotify = anyNotify || notifyAt !== undefined;
    insertAfter = id;
  });
  persistNow();
  scheduleNextTodoNotification();
  if (anyNotify) void prepareTodoNotifications();
  nextTick(() => {
    if (activeWorkspace.value !== workspace || !firstCreatedId) return;
    revealPastedItem(getTodoInput(period, firstCreatedId)?.closest<HTMLElement>(".todo-item") ?? undefined);
  });
}

function findOpenBlankTodo(): { period: TodoPeriod; id: string } | undefined {
  for (const period of getTodoListIds()) {
    const items = getTodos(period);
    const blankTodo = items.find(todo => !todo.done && !todo.goal && !todo.text.trim() && !items.some(child => child.parentId === todo.id));
    if (blankTodo) return { period, id: blankTodo.id };
  }
  return undefined;
}

function focusTodoInput(period: TodoPeriod, id: string): void {
  const input = getTodoInput(period, id) ?? getTodoInputs(period).at(-1);
  if (!input) return;
  const caret = input.value.length;
  input.focus({ preventScroll: true });
  input.setSelectionRange(caret, caret);
  // preventScroll 挡掉了浏览器聚焦时的默认滚动，这里手动补上：新增的空提醒
  // 落在列表底部（尤其收起列表经标题加号展开后），不滚过去焦点就在视口外。
  // nearest 仅在不可见时滚动；即时滚动（默认 auto）避免与展开的 max-height
  // 过渡互相追赶，浏览器在容器增高时钳制 scrollTop 会把底部锚在原处。
  input.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function getTodoInputs(period: TodoPeriod): HTMLInputElement[] {
  const pipDocument = getDocumentPictureInPictureApi()?.window?.document;
  const documents = pipDocument ? [document, pipDocument] : [document];
  return documents.flatMap(doc => Array.from(doc.querySelectorAll<HTMLInputElement>(".todo-input")))
    .filter((item) => item.dataset.testid === `todo-input-${period}`);
}

function getTodoInput(period: TodoPeriod, id: string): HTMLInputElement | undefined {
  return getTodoInputs(period).find((item) => item.dataset.todoId === id);
}

function updateTodo(period: TodoPeriod, id: string, text: string): void {
  if (!isConfiguredTodoListId(period)) return;
  cancelEmptyTodoRemoval(period, id);
  const next = updateTodoText(activeWorkspace.value.todos, period, id, text);
  if (next === activeWorkspace.value.todos) return;
  activeWorkspace.value.todos = next;
  bumpTextGeneration();
  recordTextEdit({ kind: "todo", period, id, text });
  markDirty({ recordCheckpoint: false });
  scheduleTodoSave();
}

function splitTodo(period: TodoPeriod, id: string, before: string, after: string): void {
  if (!isConfiguredTodoListId(period)) return;
  cancelEmptyTodoRemoval(period, id);
  const nextId = createId();
  activeWorkspace.value.todos = splitTodoInMap(
    activeWorkspace.value.todos,
    period,
    id,
    {
      id: nextId,
      text: after,
      done: false,
    },
    before,
  );
  persistNow();
  nextTick(() => focusTodoInput(period, nextId));
}

function complete(period: TodoPeriod, id: string, done: boolean, anchor?: HTMLElement): void {
  if (!isConfiguredTodoListId(period)) return;
  activeWorkspace.value.todos = completeTodo(activeWorkspace.value.todos, period, id, done);
  persistNow();
  scheduleNextTodoNotification();
  if (done) showBubble("todoCompleted", anchor);
}

function toggleTodoStar(change: TodoStarChange): void {
  const { period, id, starred } = change;
  if (!isConfiguredTodoListId(period)) return;
  const todo = getTodos(period).find((item) => item.id === id);
  if (!todo) return;
  if (!starred && !todo.starred) return;
  activeWorkspace.value.todos = starTodo(activeWorkspace.value.todos, period, id, starred);
  persistNow();
}

function updateTodoNotify(period: TodoPeriod, id: string, notifyAt: number | undefined, anchor?: HTMLElement): void {
  if (!isConfiguredTodoListId(period)) return;
  activeWorkspace.value.todos = setTodoNotifyAt(activeWorkspace.value.todos, period, id, notifyAt);
  persistNow();
  scheduleNextTodoNotification();
  if (notifyAt === undefined) showBubbleText(uiText.value.app.notifyCleared, anchor);
  else void prepareTodoNotifications();
}

function deleteTodoNow(period: TodoPeriod, id: string, anchor?: HTMLElement): boolean {
  if (!isConfiguredTodoListId(period)) return false;
  const index = getTodos(period).findIndex((todo) => todo.id === id);
  if (index < 0) return false;
  const workspaceId = activeWorkspace.value.id;
  const deleted = getTodos(period).filter(todo => todo.id === id || todo.parentId === id).map(todo => ({ ...todo }));
  activeWorkspace.value.todos = removeTodoFromMap(activeWorkspace.value.todos, period, id);
  persistNow();
  scheduleNextTodoNotification();
  showBubble("deleteTodo", anchor, {
    hideCompanionAfter: true,
    position: "pointer",
    force: true,
    actionText: uiText.value.imageEditor.undo,
    onAction: () => {
      const workspace = state.workspaces.find((item) => item.id === workspaceId);
      if (!workspace || !workspace.todoLists.some((list) => list.id === period)) return;
      const todos = workspace.todos[period] ?? [];
      if (todos.some((todo) => todo.id === id)) return;
      if (Object.values(workspace.todos).some(list => list.some(item => item.current))) {
        for (const item of deleted) delete item.current;
      }
      if (deleted[0].parentId && !todos.some(item => item.id === deleted[0].parentId)) delete deleted[0].parentId;
      todos.splice(Math.min(index, todos.length), 0, ...deleted);
      workspace.todos[period] = todos;
      persistNow();
      scheduleNextTodoNotification();
    },
  });
  return true;
}

function removeTodo(period: TodoPeriod, id: string, anchor?: HTMLElement): void {
  deleteTodoNow(period, id, anchor);
}

function clearDone(period?: TodoPeriod, anchor?: HTMLElement): void {
  const listIds = period === undefined
    ? activeWorkspace.value.todoLists.map((list) => list.id)
    : [period].filter(isConfiguredTodoListId);
  if (!listIds.some((listId) => getTodos(listId).some((todo) => todo.done))) {
    showBubble("noCompletedTodos", anchor, { explicit: true });
    return;
  }
  requestConfirmation(
    "confirmClearCompleted",
    anchor,
    () => {
      const currentListIds = listIds.filter(isConfiguredTodoListId);
      const workspaceId = activeWorkspace.value.id;
      const removed = currentListIds.map((listId) => ({
        listId,
        items: getTodos(listId).flatMap((todo, index) => todo.done
          ? [{ index, todo: JSON.parse(JSON.stringify(todo)) as TodoItem }]
          : []),
      }));
      for (const listId of currentListIds) {
        activeWorkspace.value.todos = clearCompleted(activeWorkspace.value.todos, listId);
      }
      persistNow();
      showDeleteUndo(getMessage("clearCompleted", Math.random, state.language), anchor, () => {
        const workspace = state.workspaces.find((item) => item.id === workspaceId);
        if (!workspace) return;
        for (const { listId, items } of removed) {
          if (!workspace.todoLists.some((list) => list.id === listId)) continue;
          const todos = workspace.todos[listId] ?? [];
          for (const { index, todo } of items) {
            if (!todos.some((existing) => existing.id === todo.id)) todos.splice(Math.min(index, todos.length), 0, todo);
          }
          workspace.todos[listId] = todos;
        }
        persistNow();
        scheduleNextTodoNotification();
      });
    },
    undefined,
    {
      confirmText: uiText.value.todo.clearCompletedConfirm,
      cancelText: uiText.value.common.cancel,
      highlightTarget: listIds.flatMap(getCompletedTodoTargets),
    },
  );
}

function toggleCompletedVisibility(period: TodoPeriod, showCompleted: boolean): void {
  if (!isConfiguredTodoListId(period)) return;
  activeWorkspace.value.showCompletedTodos[period] = showCompleted;
  persistNow();
}

function blurEmptyTodo(period: TodoPeriod, id: string): void {
  if (!isConfiguredTodoListId(period)) return;
  cancelEmptyTodoRemoval(period, id);
  const todo = getTodos(period).find((item) => item.id === id);
  if (!todo || todo.text.trim()) return;
  const key = todoKey(period, id);
  emptyTodoRemovalTimers.set(
    key,
    window.setTimeout(() => {
      if (!isConfiguredTodoListId(period)) {
        emptyTodoRemovalTimers.delete(key);
        return;
      }
      activeWorkspace.value.todos = removeEmptyTodo(activeWorkspace.value.todos, period, id);
      emptyTodoRemovalTimers.delete(key);
      persistNow();
    }, 260),
  );
}

function moveTodo(dragged: DraggedTodo, destinationPeriod: TodoPeriod, targetId?: string): void {
  if (!isConfiguredTodoListId(dragged.period) || !isConfiguredTodoListId(destinationPeriod)) return;
  activeWorkspace.value.todos = moveTodoInMap(activeWorkspace.value.todos, dragged.period, dragged.id, destinationPeriod, targetId);
  persistNow();
}

function handleThemeClick(): void {
  // 切到当前实际主题的反色并固化；一经手动选择即脱离跟随系统。
  state.theme = nextManualTheme(state.theme, systemDark.value);
  hideCompanion();
}

function updateCompanionGifTheme(theme: CompanionGifTheme, anchor?: HTMLElement): void {
  state.companionGifTheme = theme;
  persistNow();
  // 切到「不显示」即安静模式：当场清掉在屏气泡（含 GIF），确认类提示本身也被静音门拦下。
  if (theme === "none") {
    hideCompanion();
    return;
  }
  showBubble("gifThemeChanged", anchor);
}

async function updateCustomCompanionGif(files: { light?: File; dark?: File }, anchor?: HTMLElement): Promise<void> {
  const light = await readGifFile(files.light);
  const dark = await readGifFile(files.dark);
  if (!light && !dark) {
    showBubbleText(uiText.value.app.chooseGif, anchor, { explicit: true });
    return;
  }
  const nextCustomGif = {
    ...(state.customCompanionGif.light ? { light: state.customCompanionGif.light } : {}),
    ...(state.customCompanionGif.dark ? { dark: state.customCompanionGif.dark } : {}),
    ...(light ? { light } : {}),
    ...(dark ? { dark } : {}),
  };
  try {
    await persistCustomCompanionGifPayloads(nextCustomGif);
  } catch (error) {
    showPayloadSaveError(error, anchor);
    return;
  }
  state.customCompanionGif = {
    ...nextCustomGif,
  };
  state.customCompanionGifStored = {
    ...(nextCustomGif.light ? { light: true } : {}),
    ...(nextCustomGif.dark ? { dark: true } : {}),
  };
  state.companionGifTheme = "custom";
  if (persistNow()) showBubble("gifThemeChanged", anchor);
}

// 主题切换过渡窗口时长，与 styles.css 里 .theme-switching 的 motion-medium 对齐。
const THEME_SWITCH_TRANSITION_MS = MOTION_DURATION_MEDIUM;
let themeSwitchTransitionTimer: number | undefined;

function applyTheme(): void {
  const root = document.documentElement;
  const next = effectiveTheme.value;
  const previous = root.dataset.theme;
  // 仅在明暗实际翻转时开启全页颜色过渡窗口（首帧挂主题不触发）；必须在
  // 改 data-theme 之前挂类，新颜色计算时过渡规则才已生效（见 styles.css
  // html.theme-switching）。auto 模式跟随系统切换走同一路径。
  if (previous && previous !== next) {
    root.classList.add("theme-switching");
    window.clearTimeout(themeSwitchTransitionTimer);
    themeSwitchTransitionTimer = window.setTimeout(() => {
      themeSwitchTransitionTimer = undefined;
      root.classList.remove("theme-switching");
    }, THEME_SWITCH_TRANSITION_MS);
  }
  // auto 模式由 effectiveTheme 解析系统偏好后落到 data-theme 与标题栏色。
  root.dataset.theme = next;
  // 状态栏随主题与移动端/桌面画布取色。
  applyThemeColor(next);
}

function clearData(anchor?: HTMLElement): void {
  clearWorkspaceId.value = activeWorkspace.value.id;
  clearWorkspaceAnchor.value = anchor;
}

function confirmClearData(): void {
  const workspaceId = clearWorkspaceId.value;
  const anchor = clearWorkspaceAnchor.value;
  clearWorkspaceId.value = null;
  if (!workspaceId) return;
      const index = state.workspaces.findIndex((workspace) => workspace.id === workspaceId);
      if (index < 0) return;
      const workspace = state.workspaces[index];
      const payloadIds = new Set(
        workspace.images.map((image) => getImagePayloadId(image)),
      );
      const inboxCode = workspace.inbox?.code;
      const savedWorkspace = JSON.parse(JSON.stringify(workspace)) as WorkspaceData;
      const savedWidths = readWorkbenchWidthRatios(workspaceId);
      payloadIds.forEach((id) => pendingClearPayloadIds.add(id));
      window.clearTimeout(textSaveTimer.value);
      textSaveTimer.value = undefined;
      emptyTodoRemovalTimers.forEach((timer) => window.clearTimeout(timer));
      emptyTodoRemovalTimers.clear();
      clearImagePreview();
      pendingEditSpaceId.value = null;
      pendingEditTodoListId.value = null;
      resetUndoHistory();
      const titles = Object.fromEntries(Object.entries(workspace.customTitles).filter(([key]) => key === "board-title" || key === "board-slogan"));
      state.workspaces.splice(index, 1, { ...defaultWorkspace(workspaceId, state.language), createdAt: workspace.createdAt, customTitles: titles, ...(workspace.isExample ? { isExample: true as const } : {}) });
      removeWorkspaceLayoutPrefs(workspaceId);
      resetTextGenerationBaseline();
      persistNow();
      refreshTodoNotifications();
      lastUndoSnapshot.value = createUndoSnapshot();
      const clearedState = JSON.stringify(state.workspaces[index]);
      boardEpoch.value += 1;
      const cleanup = () => {
        payloadIds.forEach((id) => { pendingClearPayloadIds.delete(id); scheduleImagePayloadDeletion(id); });
        if (inboxCode && !state.workspaces.some((item) => item.inbox?.code === inboxCode)) void revokeInbox(inboxCode);
      };
      showDeleteUndo(uiText.value.settings.clearDataDone, anchor, () => {
        const currentIndex = state.workspaces.findIndex((item) => item.id === workspaceId);
        if (currentIndex < 0 || JSON.stringify(state.workspaces[currentIndex]) !== clearedState) {
          cleanup();
          showBubbleText(uiText.value.settings.clearUndoUnavailable, anchor, { explicit: true, hideCompanionAfter: true });
          return;
        }
        payloadIds.forEach((id) => pendingClearPayloadIds.delete(id));
        state.workspaces.splice(currentIndex, 1, savedWorkspace);
        if (savedWidths) restoreWorkbenchWidthRatios(workspaceId, savedWidths);
        resetTextGenerationBaseline();
        persistNow();
        refreshTodoNotifications();
        boardEpoch.value += 1;
      }, cleanup);
}

function downloadExportFile(content: string, filename: string): void {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function requestImport(anchor?: HTMLElement): void {
  importFeedbackAnchor.value = anchor;
  if (importInput.value) {
    importInput.value.value = "";
  }
  importInput.value?.click();
}

/** 收集空间里仍带内联载荷的贴图：导入与启动的一次性迁移都要先把 src 写进 IndexedDB——
 *  否则下次序列化剥掉 src 后只剩无法水合、且会被静默删除的幽灵元数据。 */
function collectInlineImagePayloads(workspaces: WorkspaceData[]): (StoredImage & { src: string })[] {
  const inline: (StoredImage & { src: string })[] = [];
  for (const workspace of workspaces) {
    for (const image of workspace.images) {
      if (image.src) inline.push(image as StoredImage & { src: string });
    }
  }
  return inline;
}

async function persistWorkspaceImages(workspaces: WorkspaceData[]): Promise<void> {
  const inline = collectInlineImagePayloads(workspaces);
  if (inline.length > 0) await persistImagePayloads(inline);
}

async function importData(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const text = await file.text();
  if (shouldBlockBoardEffects()) {
    importFeedbackAnchor.value = undefined;
    input.value = "";
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    showBubble("importJsonInvalid", importFeedbackAnchor.value, { explicit: true, hideCompanionAfter: true });
    importFeedbackAnchor.value = undefined;
    input.value = "";
    return;
  }
  if (!isImportPayload(parsed)) {
    showBubble("importDataInvalid", importFeedbackAnchor.value, { explicit: true, hideCompanionAfter: true });
    importFeedbackAnchor.value = undefined;
    input.value = "";
    return;
  }
  // 配对码即手机录入通道的密钥：导出文件携带 inbox 意味着「分享文件 = 分享通道」，
  // 导入成功后提示来自他人的文件应重置配对码。
  const importedHasInbox = importedPayloadHasInbox(parsed);

  if (isSingleWorkspaceExport(parsed as Record<string, unknown>)) {
    let importedWorkspace: WorkspaceData;
    try {
      const raw = (parsed as { workspace?: unknown }).workspace;
      importedWorkspace = normalizeWorkspaceData(raw, state.language);
    } catch {
      showBubble("importDataInvalid", importFeedbackAnchor.value, { explicit: true, hideCompanionAfter: true });
      importFeedbackAnchor.value = undefined;
      input.value = "";
      return;
    }
    const finishImport = async (workspace: WorkspaceData, includeInboxNotice = true): Promise<void> => {
      if (!persistNow("all", { force: true })) return;
      refreshTodoNotifications();
      showBubble("dataImported", importFeedbackAnchor.value, { hideCompanionAfter: true });
      if (importedHasInbox && includeInboxNotice) {
        showBubbleText(uiText.value.app.inboxImportNotice, importFeedbackAnchor.value, { explicit: true, hideCompanionAfter: true }, 5000);
      }
      importFeedbackAnchor.value = undefined;
      input.value = "";
    };
    const cancelImport = (): void => {
      importFeedbackAnchor.value = undefined;
      input.value = "";
    };
    // Add as a new workspace; a colliding title is auto-suffixed with a number so
    // duplicate names are never created.
    const freshImportedWorkspace = (): WorkspaceData => {
      const copy = JSON.parse(JSON.stringify(importedWorkspace)) as WorkspaceData;
      for (const image of collectInlineImagePayloads([copy])) image.payloadId = createId();
      return copy;
    };
    const addAsNewWorkspace = async (): Promise<void> => {
      if (shouldBlockBoardEffects()) return;
      const workspace = ensureUniqueWorkspaceTitle(
        { ...freshImportedWorkspace(), id: createId(), createdAt: Date.now() },
        state.workspaces,
        DEFAULT_BOARD_TITLE,
      );
      try { await persistWorkspaceImages([workspace]); } catch (error) { showPayloadSaveError(error, importFeedbackAnchor.value); return; }
      restoreWorkbenchWidthRatios(workspace.id, workspace.zoneWidthRatios);
      state.workspaces = [...state.workspaces, workspace];
      state.activeWorkspaceId = workspace.id;
      boardEpoch.value += 1;
      await finishImport(workspace);
    };
    // Overwrite the existing same-name workspace in place (keep its id/createdAt,
    // take content from the import); falls back to add-new if the target vanished.
    const overwriteConflictWorkspace = async (targetId: string): Promise<void> => {
      const target = state.workspaces.find((item) => item.id === targetId);
      if (!target) {
        await addAsNewWorkspace();
        return;
      }
      if (shouldBlockBoardEffects()) return;
      const replacement: WorkspaceData = { ...freshImportedWorkspace(), id: target.id, createdAt: target.createdAt };
      try { await persistWorkspaceImages([replacement]); } catch (error) { showPayloadSaveError(error, importFeedbackAnchor.value); return; }
      // Overwriting retires the old inbox just like deleting its workspace.
      // A re-import retaining the same code still owns that channel.
      const oldInboxCode = target.inbox?.code;
      if (oldInboxCode !== undefined && oldInboxCode !== replacement.inbox?.code) {
        void revokeInbox(oldInboxCode);
      }
      restoreWorkbenchWidthRatios(replacement.id, replacement.zoneWidthRatios);
      state.workspaces = state.workspaces.map((item) => (item.id === target.id ? replacement : item));
      state.activeWorkspaceId = target.id;
      boardEpoch.value += 1;
      await finishImport(replacement);
    };

    // Resolve titles with the "MiniDesk" fallback so default-named (unnamed)
    // workspaces are treated as their displayed title, not as empty/non-matching.
    const resolveTitle = (workspace: WorkspaceData): string => getWorkspaceBoardTitle(workspace);
    const importedTitle = resolveTitle(importedWorkspace);
    const conflictTarget = state.workspaces.find((item) => resolveTitle(item) === importedTitle);

    if (conflictTarget) {
      const rawZones = (parsed as { zones?: unknown }).zones;
      const validZones = Array.isArray(rawZones) && rawZones.length > 0 && rawZones.every((zone) => exportZoneKeys.includes(zone));
      importCopyConflicts.value = false;
      importReplaceConfirm.value = false;
      importConflict.value = { source: importedWorkspace, targetId: conflictTarget.id, zones: validZones ? [...new Set(rawZones as ZoneKey[])] : [...exportZoneKeys], legacy: !validZones, add: addAsNewWorkspace, replace: () => overwriteConflictWorkspace(conflictTarget.id), finish: finishImport, cancel: cancelImport };
      return;
    }
    await addAsNewWorkspace();
    return;
  }

  if (Array.isArray((parsed as Record<string, unknown>).workspaces) && (parsed as { workspaces: unknown[] }).workspaces.length > 0) {
    try { fullImport.value = normalizeImportedState(parsed); }
    catch { showBubble("importDataInvalid", importFeedbackAnchor.value, { explicit: true, hideCompanionAfter: true }); }
    input.value = "";
    return;
  }

  showBubble("importSingleWorkspaceOnly", importFeedbackAnchor.value, { explicit: true, hideCompanionAfter: true });
  importFeedbackAnchor.value = undefined;
  input.value = "";
}

async function restoreFullImport(): Promise<void> {
  const backup = fullImport.value;
  fullImport.value = null;
  if (!backup || shouldBlockBoardEffects()) return;
  try {
    const images = backup.workspaces.flatMap((workspace) => workspace.images);
    if (images.some((image) => !image.src) || (backup.customCompanionGifStored.light && !backup.customCompanionGif.light) || (backup.customCompanionGifStored.dark && !backup.customCompanionGif.dark)) throw new Error("Backup payload missing");
    for (const image of images) image.payloadId = createId();
    await persistWorkspaceImages(backup.workspaces);
    await persistCustomCompanionGifPayloads(backup.customCompanionGif);
    backup.sync = { ...state.sync };
    Object.assign(state, backup);
    for (const workspace of state.workspaces) restoreWorkbenchWidthRatios(workspace.id, workspace.zoneWidthRatios);
    resetUndoHistory();
    lastUndoSnapshot.value = createUndoSnapshot();
    resetTextGenerationBaseline();
    boardEpoch.value++;
    applyTheme();
    if (persistNow("all", { force: true })) void refreshOrphanUsage();
    refreshTodoNotifications();
    showBubble("dataImported", importFeedbackAnchor.value, { hideCompanionAfter: true });
  } catch { showBubble("imageReadFailed", importFeedbackAnchor.value, { explicit: true, hideCompanionAfter: true }); }
  importFeedbackAnchor.value = undefined;
}

function about(anchor?: HTMLElement): void {
  if (state.companionGifTheme === "none") {
    hideCompanion();
    aboutVisible.value = true;
    return;
  }
  showBubbleText(
    [`${uiText.value.app.aboutTitle} ${uiText.value.app.aboutSignature}`, uiText.value.app.aboutDescription].join("\n"),
    anchor,
    { hideCompanionAfter: true, explicit: true, linkText: GITHUB_REPO_LABEL, linkHref: GITHUB_REPO_URL },
    10000,
  );
}

function suggestIssue(): void {
  const params = new URLSearchParams({
    title: uiText.value.app.suggestIssueTitle,
    body: uiText.value.app.suggestIssueBody,
  });
  window.open(`${GITHUB_REPO_URL}/issues/new?${params}`, "_blank", "noopener,noreferrer");
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  if (isMobileBlocked.value) return;
  if (event.defaultPrevented) return;
  if (exampleDialogVisible.value && (event.ctrlKey || event.metaKey) && ["k", "/"].includes(event.key.toLowerCase())) {
    event.preventDefault();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
    event.preventDefault();
    commandPaletteVisible.value = !commandPaletteVisible.value;
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === "/") {
    event.preventDefault();
    shortcutHelpVisible.value = !shortcutHelpVisible.value;
    return;
  }
  if (commandPaletteVisible.value) return;
  const previewId = activePreviewId.value;
  // 预览快捷键只在被预览图片仍真实在场时接管：撤销/竞态等可能让图片离开
  // 列表而 activePreviewId 残留（浮层因查不到图而不可见），此时继续武装
  // 快捷键会让不可见的预览劫持全页按键。
  if (previewId && activeWorkspace.value.images.some((image) => image.id === previewId)) {
    // 焦点在文本录入元素（记事本/提醒/标题等任意编辑器）里时放行：打字、
    // 退格、复制选中文字都必须保持原生行为，与 shouldSkipGlobalUndo 的
    // 豁免口径一致。
    if (isTextEntryTarget(event.target)) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
      && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const images = orderedWorkspaceImages.value;
      const index = images.findIndex((image) => image.id === previewId);
      const target = images[index + (event.key === "ArrowUp" ? -1 : 1)];
      if (target) reorderImages(previewId, target.id);
      return;
    }
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "c") {
      event.preventDefault();
      void copyImage(previewId, document.querySelector<HTMLElement>(".image-preview") ?? undefined);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "v") {
      event.preventDefault();
      const anchor = document.querySelector<HTMLElement>(".preview-stage img")
        ?? document.querySelector<HTMLElement>(".image-preview")
        ?? document.body;
      void pasteImageFromClipboard({ placement: "after", targetId: previewId, anchor });
      return;
    }
    if (event.key === "Escape" || event.key === " ") {
      event.preventDefault();
      closeImagePreview();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      openImageEditor(previewId);
      return;
    }
    if (event.key === "5") {
      event.preventDefault();
      void copyImage(previewId, document.querySelector<HTMLElement>(".image-preview") ?? undefined);
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteImage(previewId, document.querySelector<HTMLElement>(".image-preview") ?? undefined);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      navigatePreview(-1);
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      navigatePreview(1);
      return;
    }
    if (key === "w" || key === "a") {
      event.preventDefault();
      navigatePreview(-1);
      return;
    }
    if (key === "s" || key === "d") {
      event.preventDefault();
      navigatePreview(1);
      return;
    }
  }
  if (isUndoShortcut(event) && !shouldSkipGlobalUndo(event.target)) {
    event.preventDefault();
    void undoLastBoardChange();
    return;
  }
  if (event.key === "Escape") {
    const hadCompanion = companionVisible.value;
    if (hadCompanion) hideCompanion();
    const didBlur = blurActiveBoardElement();
    if (hadCompanion || didBlur) event.preventDefault();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    flushTodoSave();
    flushTextSave();
    showSaveBubble();
    void pullInboxes();
  }
}

function isUndoShortcut(event: KeyboardEvent): boolean {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z";
}

function shouldSkipGlobalUndo(target: EventTarget | null): boolean {
  if (document.querySelector(".image-editor")) return true;
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest(".image-editor")) return true;
  if (target.closest(".title-edit-input, .space-tab-edit-input, .space-rename-input, .todo-list-create-input, .gif-theme-custom-dialog")) return true;
  if (target instanceof HTMLTextAreaElement && target.closest(".text-panel")) return true;
  return false;
}

function blurActiveBoardElement(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return false;
  if (!active.closest(".workbench-shell")) return false;
  active.blur();
  return true;
}

function navigatePreview(direction: number): void {
  const images = orderedWorkspaceImages.value;
  const index = images.findIndex((image) => image.id === activePreviewId.value);
  if (index < 0) return;
  const next = images[index + direction];
  if (next) {
    activePreviewId.value = next.id;
    activeEditorId.value = undefined;
  }
}

function showSaveBubble(): void {
  showBubble("save");
}

// The Ctrl+S bubble animation is a spectacle; firing it on every debounced
// todo auto-save would be noise, so auto-saves only nudge the save status.
function showSaveBubbleSoon(): void {
  // no-op placeholder kept separate from showSaveBubble so explicit saves can
  // keep the celebration while automatic ones stay quiet.
}

function showSaveStatusTip(anchor?: HTMLElement): void {
  if (workspaceDensityStatus.value === "saved") {
    showBubble("workspaceDensityGood", anchor, { explicit: true });
    return;
  }
  if (workspaceDensityStatus.value === "dirty") {
    const summary = overLimitDensityAreas.value
      .map((area) => `${area.label} ${area.count}`)
      .join("、");
    showBubbleText(
      formatDensitySummaryMessage(getMessage("workspaceDensityAllOver", Math.random, state.language), summary),
      anchor,
      { explicit: true },
    );
    return;
  }
  const area = randomDensityArea(overLimitDensityAreas.value);
  if (!area) {
    showBubble("workspaceDensityGood", anchor, { explicit: true });
    return;
  }
  const groupingTipKey = densityGroupingTipKeys[area.type];
  if (groupingTipKey && Math.random() < WORKSPACE_DENSITY_GROUP_TIP_CHANCE) {
    showBubbleText(getMessage(groupingTipKey, Math.random, state.language), anchor, { explicit: true });
    return;
  }
  showBubbleText(
    formatDensityMessage(getMessage("workspaceDensityAreaOver", Math.random, state.language), area),
    anchor,
    { explicit: true },
  );
}

function getDensityAreas(): DensityArea[] {
  return [
    {
      type: "todos",
      label: getDensityAreaLabel("todos"),
      count: getLargestTodoListCount(),
    },
    {
      type: "quickButtons",
      label: getDensityAreaLabel("quickButtons"),
      count: getLargestQuickCategoryCount(),
    },
    {
      type: "images",
      label: getDensityAreaLabel("images"),
      count: activeWorkspace.value.images.length,
    },
  ];
}

function getDensityThreshold(type: DensityAreaType): number {
  if (type === "todos") return TODO_DENSITY_THRESHOLD;
  if (type === "quickButtons") return QUICK_DENSITY_THRESHOLD;
  return IMAGE_DENSITY_THRESHOLD;
}

function getDensityAreaLabel(type: DensityAreaType): string {
  if (state.language === "en") {
    if (type === "todos") return "Reminders";
    if (type === "quickButtons") return "Quick buttons";
    return "Images";
  }
  if (type === "todos") return "提醒事项";
  if (type === "quickButtons") return "快捷按钮";
  return "贴图";
}

function getLargestTodoListCount(): number {
  let max = 0;
  for (const list of activeWorkspace.value.todoLists) {
    let activeCount = 0;
    for (const todo of activeWorkspace.value.todos[list.id] ?? []) {
      if (!todo.done) activeCount += 1;
    }
    if (activeCount > max) max = activeCount;
  }
  return max;
}

function getLargestQuickCategoryCount(): number {
  const counts = new Map<string, number>();
  let max = 0;
  for (const button of activeWorkspace.value.quickButtons) {
    if (button.hidden) continue;
    const tagId = button.tagId ?? "__untagged";
    const count = (counts.get(tagId) ?? 0) + 1;
    counts.set(tagId, count);
    if (count > max) max = count;
  }
  return max;
}

function randomDensityArea(areas: DensityArea[]): DensityArea | undefined {
  if (areas.length === 0) return undefined;
  return areas[Math.floor(Math.random() * areas.length)];
}

function formatDensityMessage(message: string, area: DensityArea): string {
  return message
    .replaceAll("{area}", area.label)
    .replaceAll("{count}", String(area.count));
}

function formatDensitySummaryMessage(message: string, summary: string): string {
  return message.replaceAll("{summary}", summary);
}

function showToolBubble(message: string, anchor?: HTMLElement): void {
  showBubbleText(message, anchor, { hideCompanionAfter: true }, 3000);
}

function showDeclutterBubble(anchor?: HTMLElement): void {
  showBubble("declutter", anchor, { guideKey: "todos" });
}

function showQuickDeclutterBubble(anchor?: HTMLElement): void {
  showBubble("quickDeclutter", anchor, { guideKey: "quickButtons" });
}

function dismissToolBubble(): void {
  hideBubbleMessage({ clearRetainedContent: true });
  companionFocused.value = false;
  activeGuideKey.value = null;
}

function hideCompanion(): void {
  hideBubbleMessage();
  companionFocused.value = false;
  activeGuideKey.value = null;
}

/** GIF 点击弹出该区域的 Tips：与右键「Tips」同池，按区域随机抽取（不与上一条相同）；二次确认框保持原流程不响应。 */
function handleCompanionGifClick(): void {
  if (pendingConfirm.value || shouldBlockBoardEffects()) return;
  // 锚点必须原样透传回去：showBubbleText 收到 undefined 会把 bubbleAnchor 清空，
  // 没有 guideKey 的普通提示气泡（如快捷复制）第二次点击就解析不出区域了。
  const anchor = bubbleAnchor.value ?? undefined;
  // 文案池与右键菜单「Tips」（showGuideBubble）完全同源：GUIDE_MESSAGES + encouraging 颜文字 + 同一时长。
  const guideKey = resolveTipGuideKey({ guideKey: activeGuideKey.value, anchor: anchor ?? null });
  const tips = getGuideMessages(state.language)[guideKey];
  if (tips.length === 0) return;
  companionTipPick.value = pickRandomTip(companionTipPick.value, guideKey, tips.length);
  // 透传解析出的 guideKey 与锚点，Tips 冒泡不清指南区域/锚点，后续点击继续按该区域随机。
  // GIF 点击与右键菜单同语义 = 显式请求，explicit 穿透「不显示」安静模式。
  showBubbleText(withKaomoji(tips[companionTipPick.value.index], "encouraging"), anchor, { guideKey, explicit: true }, GUIDE_MESSAGE_DURATION_MS);
}

function showToast(messageKey: MessageKey): void {
  showBubble(messageKey, undefined, { explicit: true, hideCompanionAfter: true });
}

function isImportPayload(payload: unknown): payload is Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const keys = new Set(Object.keys(payload as Record<string, unknown>));
  if (keys.has("miniDeskWorkspaceExport")) return true;
  if (keys.has("workspaces")) return true;
  return [
    "theme",
    "companionGifTheme",
    "customCompanionGif",
    "customTitles",
    "noteLines",
    "workspaceLines",
    "storageLines",
    "spaces",
    "activeSpaceId",
    "imageGroups",
    "images",
    "quickTags",
    "quickButtons",
    "quickOtherCollapsed",
    "showHiddenQuickButtons",
    "todoLists",
    "showCompletedTodos",
    "todos",
    "note",
    "workspace",
    "storage",
  ].some((key) => keys.has(key));
}

function isSingleWorkspaceExport(payload: Record<string, unknown>): boolean {
  return payload.miniDeskWorkspaceExport === true;
}

function clearTimers(): void {
  clearPersistenceTimers();
  clearBubbleTimers();
  window.clearTimeout(themeSwitchTransitionTimer);
  themeSwitchTransitionTimer = undefined;
  document.documentElement.classList.remove("theme-switching");
  window.clearTimeout(imagePayloadPruneTimer.value);
  clearVersionTimers();
  window.clearTimeout(previewCloseTimer.value);
  previewCloseTimer.value = undefined;
  imagePayloadPruneTimer.value = undefined;
  clearNotificationTimers();
  document.title = boardTitle.value;
  emptyTodoRemovalTimers.forEach((timer) => window.clearTimeout(timer));
  emptyTodoRemovalTimers.clear();
  clearPendingImagePayloadDeletions();
}

/** Shows the "another workspace has a reminder — switch?" companion bubble. */
function handleDocumentVisibilityChange(): void {
  handleNotificationVisibilityChange();
}

function showCrossWorkspaceReminderPrompt(item: NotifiableTodo): void {
  const workspaceTitle = getWorkspaceBoardTitle(item.workspace);
  const prompt = uiText.value.app.crossWorkspaceReminder
    .replace("{workspace}", workspaceTitle)
    .replace("{text}", item.todo.text.trim());
  hideBubbleMessage();
  bubbleMessage.value = prompt;
  pendingConfirm.value = {
    onConfirm: () => void switchToWorkspaceWithReminder(item),
    onCancel: undefined,
    confirmText: uiText.value.common.yes,
    cancelText: uiText.value.common.no,
    danger: false,
  };
  activeGuideKey.value = null;
  bubbleVisible.value = true;
  companionFocused.value = true;
  companionPosition.value = undefined;
}

/** "Yes" handler for the cross-workspace prompt: switch and surface the
 *  reminder in context. The todo is already marked sent, so we fire it directly
 *  rather than relying on the next scan. */
async function switchToWorkspaceWithReminder(item: NotifiableTodo): Promise<void> {
  if (item.workspaceId !== state.activeWorkspaceId) {
    await switchWorkspace(item.workspaceId);
  }
  fireNativeTodoNotification(item);
  startNotificationTitleFlash();
  queueTodoNotificationFlash(item.period, item.todo.id);
}

function cancelEmptyTodoRemoval(period: TodoPeriod, id: string): void {
  const key = todoKey(period, id);
  const timer = emptyTodoRemovalTimers.get(key);
  if (!timer) return;
  window.clearTimeout(timer);
  emptyTodoRemovalTimers.delete(key);
}

function clearEmptyTodoRemovalTimersForList(listId: TodoListId): void {
  for (const [key, timer] of emptyTodoRemovalTimers) {
    if (!key.startsWith(`${listId}:`)) continue;
    window.clearTimeout(timer);
    emptyTodoRemovalTimers.delete(key);
  }
}

async function showGuideBubble(key: GuideKey, anchor?: HTMLElement, hideCompanionAfter = true, force = false, explicit = false): Promise<void> {
  if (pendingConfirm.value) return;
  if (!force && isRepeatLockedGuide(key)) {
    companionPosition.value = getToastPosition();
    return;
  }
  if (force) {
    hideBubbleMessage({ clearRetainedContent: true });
    await nextTick();
  }
  showBubbleText(
    withKaomoji(randomGuideMessage(key), "encouraging"),
    anchor,
    { hideCompanionAfter, guideKey: key, explicit },
    GUIDE_MESSAGE_DURATION_MS,
  );
}

function isRepeatLockedGuide(key: GuideKey): boolean {
  return ["images", "quickButtons", "todos"].includes(key) && activeGuideKey.value === key && bubbleVisible.value && Boolean(bubbleMessage.value);
}

function isGuideAreaEmpty(key: GuideKey, anchor?: HTMLElement): boolean {
  if (key === "images") return activeWorkspace.value.images.length === 0;
  if (key === "note") return !hasLineContent(activeWorkspace.value.noteLines);
  if (key === "quickButtons") {
    return !activeWorkspace.value.quickButtons.some((button) => !button.hidden ||
      (activeWorkspace.value.quickTags.find(tag => tag.id === button.tagId)?.showHidden ?? activeWorkspace.value.showHiddenQuickButtons));
  }
  if (key === "workspace") {
    const active = activeWorkspace.value.spaces.find((space) => space.id === activeWorkspace.value.activeSpaceId) ?? activeWorkspace.value.spaces[0];
    return !active || !hasLineContent(active.lines);
  }
  if (key === "storage") return !hasLineContent(activeWorkspace.value.storageLines);
  if (key === "todos") {
    const period = getTodoPeriodFromAnchor(anchor);
    if (!period) return getTodoListIds().every((item) => isTodoPeriodEmpty(item));
    return isTodoPeriodEmpty(period);
  }
  return false;
}

function hasLineContent(lines: LineItem[]): boolean {
  return lines.some((line) => line.text.trim().length > 0);
}

function isTodoPeriodEmpty(period: TodoPeriod): boolean {
  for (const todo of getTodos(period)) {
    if (!activeWorkspace.value.showCompletedTodos[period] && todo.done) continue;
    if (todo.text.trim().length > 0) return false;
  }
  return true;
}

function getTodos(period: TodoPeriod): TodoItem[] {
  return activeWorkspace.value.todos[period] ?? [];
}

function isConfiguredTodoListId(listId: TodoListId): listId is TodoListId {
  return activeWorkspace.value.todoLists.some((list) => list.id === listId);
}

function getTodoPeriodFromAnchor(anchor?: HTMLElement): TodoPeriod | undefined {
  const section = anchor?.closest(".todo-section[data-period]") as HTMLElement | null | undefined;
  const period = section?.dataset.period;
  return isTodoPeriod(period) ? period : undefined;
}

function isTodoPeriod(value: unknown): value is TodoPeriod {
  return typeof value === "string" && isConfiguredTodoListId(value);
}

function getTodoListIds(): TodoListId[] {
  return activeWorkspace.value.todoLists.map((list) => list.id);
}

function randomGuideMessage(key: GuideKey): string {
  const messages = getGuideMessages(state.language)[key];
  return messages[Math.floor(Math.random() * messages.length)];
}

function invalidateGuideCompanion(nextKey: GuideKey): void {
  if (bubbleVisible.value || !activeGuideKey.value || activeGuideKey.value === nextKey || pendingConfirm.value) return;
  hideCompanion();
}

async function manualCheckUpdate(): Promise<void> {
  if (updateChecking.value) return;
  updateChecking.value = true;
  const checkingMessage = uiText.value.updateCheck.checking;
  showBubbleText(checkingMessage, undefined, { explicit: true, hideCompanionAfter: true });
  const startedAt = Date.now();
  const latest = await checkLatestAppVersion();
  const remaining = Math.max(0, 800 - (Date.now() - startedAt));
  window.setTimeout(() => { updateChecking.value = false; }, remaining);
  if (!appMounted) return;
  if (versionPromptVisible.value) {
    if (bubbleMessage.value === checkingMessage) hideBubbleMessage();
    updateCheckVisible.value = true;
  } else {
    showBubbleText(latest ? uiText.value.updateCheck.current[Math.floor(Math.random() * uiText.value.updateCheck.current.length)] : uiText.value.updateCheck.failed, undefined, { explicit: true, hideCompanionAfter: true });
  }
}

function getImageUndoAnchor(anchor?: HTMLElement): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(".image-panel") ?? anchor;
}

/** 属性选择器取值转义：兼容可能包含引号或反斜杠的 ID。 */
function cssAttrValue(value: string): string {
  return value.replace(/["\\]/g, "\\$&");
}

/** 清理已完成：只标记正在展示的已完成行，不标记标题或恢复隐藏事项。 */
function getCompletedTodoTargets(listId: TodoListId): HTMLElement[] {
  if (activeWorkspace.value.showCompletedTodos[listId] === false) return [];
  const section = document.querySelector<HTMLElement>(`.todo-section:not(.is-collapsed)[data-list-id="${cssAttrValue(listId)}"]`);
  return Array.from(section?.querySelectorAll<HTMLElement>(".todo-item.is-done") ?? []);
}

/** 删除记事本时只标记标签，不影响正在阅读的正文。 */
function getSpaceGroupTargets(spaceId: string): HTMLElement[] | undefined {
  const tab = document.querySelector<HTMLElement>(`[data-space-tab-id="${cssAttrValue(spaceId)}"]`);
  return tab ? [tab] : undefined;
}

function getSpacePanelAnchor(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(".space-panel") ?? undefined;
}

function isMobileLayout(): boolean {
  return window.matchMedia?.(MOBILE_BREAKPOINT_QUERY).matches ?? window.innerWidth <= 940;
}

function normalizeLink(value: string): string {
  const trimmed = value.trim();
  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function getDevicePixelRatioDisplaySize(src: string): Promise<Pick<StoredImage, "displayWidth" | "displayHeight"> | undefined> {
  const pixelRatio = window.devicePixelRatio;
  if (!Number.isFinite(pixelRatio) || pixelRatio <= 1) return undefined;
  const naturalSize = await readImageNaturalSize(src);
  if (!naturalSize) return undefined;
  return {
    displayWidth: Math.max(1, Math.round(naturalSize.width / pixelRatio)),
    displayHeight: Math.max(1, Math.round(naturalSize.height / pixelRatio)),
  };
}

function readImageNaturalSize(src: string): Promise<{ width: number; height: number } | undefined> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      resolve(width > 0 && height > 0 ? { width, height } : undefined);
    };
    image.onerror = () => resolve(undefined);
    image.src = src;
  });
}

async function readGifFile(file?: File): Promise<string | undefined> {
  if (!file) return undefined;
  const isGif = file.type === "image/gif" || file.name.toLowerCase().endsWith(".gif");
  if (!isGif) return undefined;
  return fileToDataUrl(file);
}

function moveItem<T extends { id: string }>(items: T[], dragId: string, targetId: string): void {
  const sourceIndex = items.findIndex((item) => item.id === dragId);
  const targetIndex = items.findIndex((item) => item.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0) return;
  const [item] = items.splice(sourceIndex, 1);
  items.splice(targetIndex, 0, item);
}

</script>

<template>
  <NConfigProvider :theme="naiveTheme" :theme-overrides="naiveThemeOverrides" :locale="naiveLocale" :date-locale="naiveDateLocale">
    <DialogInputContextMenu :copy-label="uiText.common.copy" :paste-label="uiText.common.paste" />
    <NGlobalStyle />
    <WorkbenchShell
      v-if="!isMobileBlocked"
      ref="workbenchRef"
      :key="boardEpoch"
      :title="boardTitle"
      :slogan="boardSlogan"
      :save-status-label="workspaceDensityLabel"
      :crowded="workspaceDensityStatus === 'dirty'"
      :language="state.language"
      :assets-title="titles['image-title']"
      :notes-title="titles['quick-title']"
      :image-preview-open="Boolean(displayedPreviewId)"
      :zone-visibility="activeWorkspace.zoneVisibility"
      :workspace-id="state.activeWorkspaceId"
      :zone-width-ratios="activeWorkspace.zoneWidthRatios"
      :inbox-sync-enabled="hasInboxConfigured"
      :inbox-syncing="inboxPullInFlight"
      @sync-inbox="requestManualInboxSync"
      @random-tip="handleHeaderRandomTip"
      @open-command-palette="commandPaletteVisible = true"
      @dragover.prevent
      @drop.prevent="handleBoardDrop"
    >
      <template #workspace-trigger>
        <WorkspaceSwitcher
          :workspaces="state.workspaces"
          :offline="offlineBuild"
          :active-workspace-id="state.activeWorkspaceId"
          :theme="effectiveTheme"
          :language="state.language"
          @switch="switchWorkspace"
          @create="openCreateWorkspace"
          @rename="renameWorkspace"
          @delete="deleteWorkspace"
          @reorder="reorderWorkspaceSections"
          @export-workspace="exportWorkspaceById"
          @import="requestImport"
          @load-example="requestExampleDesktop"
          @pair-inbox="(id: string) => { inboxPairingWorkspaceId = id; }"
        />
      </template>

      <template #status>
        <span
          class="save-status"
          data-testid="save-status"
          :data-state="workspaceDensityStatus"
          :aria-label="workspaceDensityLabel"
          :title="`${workspaceDensityLabel}\n${uiText.app.localStorageHint}`"
          aria-live="polite"
          role="button"
          tabindex="0"
          @click="showSaveStatusTip($event.currentTarget as HTMLElement)"
          @keydown.enter.prevent="showSaveStatusTip($event.currentTarget as HTMLElement)"
          @keydown.space.prevent="showSaveStatusTip($event.currentTarget as HTMLElement)"
        >
          <span class="save-status-label">{{ workspaceDensityLabel }}</span>
        </span>
      </template>

      <template #actions>
        <SettingsMenu
          :ai-enabled="aiEnabled"
          :offline="offlineBuild"
          @toggle-ai="toggleAiEnabled"
          :theme="state.theme"
          :zone-visibility="activeWorkspace.zoneVisibility"
          :app-version="appVersion"
          :update-available="versionPromptVisible"
          :update-checking="updateChecking"
          :orphan-count="orphanUsage.count"
          @menu-open="refreshOrphanUsageForMenu"
          :companion-gif-theme="state.companionGifTheme"
          :custom-companion-gif="state.customCompanionGif"
          :has-custom-companion-gif="Boolean(state.customCompanionGif.light || state.customCompanionGif.dark || state.customCompanionGifStored.light || state.customCompanionGifStored.dark)"
          :language="state.language"
          @create-workspace="openCreateWorkspace"
          @export-workspace="exportCurrentWorkspace"
          @export-all="exportAllData"
          @storage-usage="showStorageUsage"
          @import="requestImport"
          @pair-inbox="inboxPairingWorkspaceId = state.activeWorkspaceId"
          @clear-data="clearData"
          @about="about"
          @suggest="suggestIssue"
          @shortcut-help="shortcutHelpVisible = true"
          @check-update="manualCheckUpdate"
          @language="updateLanguage"
          @theme="(theme) => { state.theme = theme; hideCompanion(); }"
          @toggle-zone="toggleActiveWorkspaceZone"
          @gif-theme="updateCompanionGifTheme"
          @custom-gif="updateCustomCompanionGif"
          @custom-gif-missing="showBubble('customGifMissing', undefined, { force: true, hideCompanionAfter: true })"
          @guide="handleGuideClick"
        />
      </template>


      <template #assets>
        <ImagePanel
          :fullscreen-id="activeWorkspace.fullscreenGroups?.images ?? null"
          @update:fullscreen-id="updateFullscreenGroup('images', $event)"
          :key="state.activeWorkspaceId"
          :title="titles['image-title']"
          :images="activeWorkspace.images"
          :groups="activeWorkspace.imageGroups"
          :move-targets="workspaceMoveTargets"
          :active-preview-id="activePreviewId"
          :paste-feedback="pasteFeedback"
          :language="state.language"
          @title-update="updateTitle"
          @preview="openImagePreview"
          @close-preview="closeImagePreview"
          @copy="copyImage"
          @edit="openImageEditor"
          @delete="deleteImage"
          @request-delete="requestImageCardDeletion"
          @reorder="reorderImages"
          @move-to-bottom="moveImageToBottom"
          @move-to-workspace="moveImageAcrossWorkspaces"
          @move-group-to-workspace="moveImageGroupAcrossWorkspaces"
          @paste="pasteImageFromClipboard"
          @drop-files="addImageFiles"
          @save-group="saveImageGroup"
          @toggle-group-collapsed="toggleImageGroupCollapsed"
          @toggle-all-groups-collapsed="toggleAllImageGroupsCollapsed"
          @delete-group="deleteImageGroup"
          @reorder-groups="reorderImageGroups"
          @move-to-group="moveImageToGroup"
          @guide="handleGuideClick"
        />
      </template>

      <template #notes>
        <QuickButtons
          :workspace-id="state.activeWorkspaceId"
          :fullscreen-id="activeWorkspace.fullscreenGroups?.quick ?? null"
          @update:fullscreen-id="updateFullscreenGroup('quick', $event)"
          :pending-api-ids="pendingApiIds"
          :title="titles['quick-title']"
          :tags="activeWorkspace.quickTags"
          :buttons="activeWorkspace.quickButtons"
          :other-collapsed="activeWorkspace.quickOtherCollapsed"
          :show-hidden="activeWorkspace.showHiddenQuickButtons"
          :compact="activeWorkspace.quickCompact"
          :language="state.language"
          :move-targets="workspaceMoveTargets"
          :polish="aiEnabled ? polishClipboard : undefined"
          @title-update="updateTitle"
          @save="saveQuick"
          @delete="deleteQuick"
          @copy="handleQuickButton"
          @copy-link="copyQuickLink"
          @copy-text="copyQuickText"
          @toggle-hidden="toggleQuickHidden"
          @toggle-show-hidden="toggleShowHiddenQuick"
          @toggle-compact="toggleQuickCompact"
          @reorder="reorderQuickButtons"
          @column-count-change="onQuickColumnCountChange"
          @assign-tag-column="assignQuickTagSections"
          @move-to-tag="moveQuickButtonToTag"
          @move-button-to-workspace="moveQuickButtonAcrossWorkspaces"
          @move-tag-to-workspace="moveQuickTagAcrossWorkspaces"
          @save-tag="saveQuickTag"
          @toggle-tag-collapsed="toggleQuickTagCollapsed"
          @toggle-all-tags-collapsed="toggleAllQuickTagsCollapsed"
          @delete-tag="deleteQuickTag"
          @delete-tag-with-buttons="deleteQuickTagWithButtons"
          @guide="handleGuideClick"
          @declutter="showQuickDeclutterBubble"
          @polish-message="handlePolishStatus"
        />
      </template>

      <template #tasks>
        <TodoPanel
          ref="todoPanel"
          @details="changeTodoDetails"
          @current="changeCurrentTodo"
          @nest="changeTodoParent"
          @tree-drop="handleTreeDrop"
          :workspace-id="state.activeWorkspaceId"
          :fullscreen-id="activeWorkspace.fullscreenGroups?.todos ?? null"
          @update:fullscreen-id="updateFullscreenGroup('todos', $event)"
          :todo-lists="displayTodoLists"
          :inbox-todo-list-id="activeWorkspace.inbox?.todoListId"
          :max-columns="activeWorkspace.todoMaxColumns ?? 1"
          :notify-preset-times="state.notifyPresetTimes"
          :notify-preset-minutes="state.notifyPresetMinutes"
          :edit-list-id="pendingEditTodoListId"
          :notification-flash-keys="notificationFlashKeys"
          :todos="activeWorkspace.todos"
          :titles="titles"
          :show-completed="activeWorkspace.showCompletedTodos"
          :language="state.language"
          :move-targets="workspaceMoveTargets"
          :polish="aiEnabled ? polishClipboard : undefined"
          @title-update="updateTitle"
          @create-list="createTodoList"
          @update-list-title="updateTodoListTitle"
          @toggle-list-collapsed="toggleTodoListCollapsed"
          @toggle-all-lists-collapsed="toggleAllTodoListsCollapsed"
          @toggle-list-compact="toggleTodoListCompact"
          @delete-list="deleteTodoList"
          @column-count-change="onTodoColumnCountChange"
          @max-columns-change="updateTodoMaxColumns"
          @notify-preset-times-change="(times) => { state.notifyPresetTimes = times; persistNow(); }"
          @notify-preset-minutes-change="(minutes) => { state.notifyPresetMinutes = minutes; persistNow(); }"
          @assign-list-column="assignTodoListSections"
          @create="createTodo"
          @create-from-text="createTodosFromText"
          @update="updateTodo"
          @split="splitTodo"
          @complete="complete"
          @star="toggleTodoStar"
          @notify="updateTodoNotify"
          @remove="removeTodo"
          @clear-completed="clearDone"
          @clear-all-completed="(anchor) => clearDone(undefined, anchor)"
          @toggle-completed-visibility="toggleCompletedVisibility"
          @focus-empty="cancelEmptyTodoRemoval"
          @blur-empty="blurEmptyTodo"
          @blur="handleCompanionBlur"
          @move="moveTodo"
          @move-list-to-workspace="moveTodoListAcrossWorkspaces"
          @move-todo-to-workspace="moveTodoAcrossWorkspaces"
          @focus="handleGuideFocus('todos', $event)"
          @guide="handleGuideClick"
          @declutter="showDeclutterBubble"
          @polish-message="handlePolishStatus"
        />
      </template>

      <template #workspace>
        <SpacePanel
          :fullscreen-id="activeWorkspace.fullscreenGroups?.spaces ?? null"
          @update:fullscreen-id="updateFullscreenGroup('spaces', $event)"
          class="workspace-panel"
          :spaces="displaySpaces"
          :inbox-note-target="activeWorkspace.inbox?.noteTarget"
          :active-space-id="activeWorkspace.activeSpaceId"
          :edit-space-id="pendingEditSpaceId"
          :max-columns="activeWorkspace.spaceMaxColumns ?? 1"
          :column-layouts="activeWorkspace.spaceColumnLayouts"
          :language="state.language"
          :move-targets="workspaceMoveTargets"
          :polish="aiEnabled ? polishClipboard : undefined"
          @activate="activateSpace"
          @create="createSpace"
          @rename="renameSpace"
          @edit-done="finishSpaceEdit"
          @update="updateSpaceLines"
          @delete="deleteSpace"
          @reorder="reorderSpaces"
          @update-column-layout="updateSpaceColumnLayout"
          @toggle-collapse="toggleSpaceCollapsed"
          @toggle-all-collapsed="toggleAllSpacesCollapsed"
          @update-color="updateSpaceColor"
          @update-max-columns="updateSpaceMaxColumns"
          @move-space-to-workspace="moveSpaceAcrossWorkspaces"
          @drop-todo="appendDroppedTodoToNote"
          @focus="(_, element) => handleGuideFocus('workspace', element)"
          @guide="(_, anchor, immediate) => handleGuideClick('workspace', anchor, immediate)"
          @blur="handleEditorBlur"
          @polish-message="handlePolishStatus"
        />
      </template>
    </WorkbenchShell>

    <!-- 手机端首页（OpenDesign 原型实现）：未配对=桌面叙事+分组输码；已配对=状态卡+速记卡+同步提示。
         配对校验/换码/复制留在 App.vue，输码分组与 sheet 二次确认在 MobileHome 内部。 -->
    <MobileHome
      v-else
      :code="mobileInboxCode"
      :offline="offlineBuild"
      :checking="mobileInboxCodeChecking"
      :error="mobileInboxCodeError"
      :language="state.language"
      :theme="effectiveTheme"
      @submit="confirmMobileInboxCode"
      @clear-error="mobileInboxCodeError = null"
      @change-code="forgetMobileInboxCode"
      @copy-code="copyMobileInboxCode"
      @theme="handleThemeClick"
    >
      <template v-if="mobileInboxCode">
        <MobileInboxCapture
          ref="mobileCaptureRef"
          v-model="mobileInboxDraftText"
          :code="mobileInboxCode"
          :language="state.language"
          @change-code="forgetMobileInboxCode"
          @sent="handleMobileInboxSent"
        />
      </template>
    </MobileHome>

    <Transition name="mobile-inbox-toast">
      <p v-if="mobileCopyToast" class="mobile-inbox-copy-toast" role="status" aria-live="polite" data-testid="mobile-inbox-copy-toast">
        {{ mobileCopyToast }}
      </p>
    </Transition>

    <WorkspaceInboxDialog
      v-if="!offlineBuild && inboxPairTarget"
      :key="inboxPairTarget.id"
      :workspace="inboxPairTarget"
      :language="state.language"
      @update="handleInboxUpdate"
      @close="inboxPairingWorkspaceId = null"
    />

    <ImagePreview
      v-if="!isMobileBlocked && displayedPreviewId"
      :images="orderedWorkspaceImages"
      :move-targets="workspaceMoveTargets"
      :active-id="displayedPreviewId"
      :edit-id="activeEditorId"
      :closing="imagePreviewClosing"
      :language="state.language"
      @close="clearImagePreview"
      @copy="copyImage"
      @paste="pasteImageFromClipboard"
      @drop-files="addImageFiles"
      @delete="deleteImage"
      @navigate="navigatePreview"
      @reorder="reorderImages"
      @move-to-bottom="moveImageToBottom"
      @move-to-workspace="moveImageAcrossWorkspaces"
      @tips="showPreviewTips"
      @save-edit="saveEditedImage"
    />

    <!-- 伴宠气泡（GIF + 消息）：常挂载，桌面端随编辑/保存触发；移动端速记发送成功时
         经 handleMobileInboxSent 强制在右下角弹出，其余板效仍被 isBoardBlocked 屏蔽。 -->
    <CompanionBubble
      v-if="state.companionGifTheme !== 'none'"
      :visible="companionVisible"
      :dismissing="companionDismissing"
      :action-text="bubbleActionText"
      :message="bubbleMessage"
      :sequence="bubbleSequence"
      :link-text="bubbleLink?.text"
      :link-href="bubbleLink?.href"
      :signature-text="bubbleSignature"
      :confirm="Boolean(pendingConfirm)"
      :confirm-danger="Boolean(pendingConfirm?.danger)"
      :confirm-text="pendingConfirm?.confirmText"
      :cancel-text="pendingConfirm?.cancelText"
      :confirm-hint="pendingConfirm?.confirmHint"
      :secondary-text="pendingConfirm?.secondaryText"
      :clear-signal="bubbleClearSignal"
      :position="companionPosition"
      :theme="effectiveTheme"
      :language="state.language"
      :gif-theme="state.companionGifTheme"
      :custom-gif-light-src="state.customCompanionGif.light"
      :custom-gif-dark-src="state.customCompanionGif.dark"
      @yes="confirmCompanionAction"
      @no="cancelCompanionAction"
      @secondary="secondaryCompanionAction"
      @action="runBubbleAction"
      @pause="pauseBubbleTimer"
      @resume="resumeBubbleTimer"
      @gif-click="handleCompanionGifClick"
      @gif-theme-change="(theme: string) => updateCompanionGifTheme(theme as CompanionGifTheme)"
    />
    <Teleport to="body">
      <Transition name="drag-delete">
        <div v-if="dragDelete" class="drag-delete-zone" :class="{ 'is-over': dragDelete.over, 'is-expanded': dragDelete.expanded }"
          data-drag-delete-zone role="status" :aria-label="uiText.common.dragToDelete"
          @dragover.prevent.stop @drop="dropOnDeleteZone">
          <span class="drag-delete-icon"><Trash2 :size="20" :stroke-width="1.8" /></span>
        </div>
      </Transition>
    </Teleport>
    <Teleport to="body">
    <TransitionGroup v-if="state.companionGifTheme === 'none'" name="default-message-motion" tag="div" class="default-message-stack" aria-live="polite">
      <div v-for="message in defaultMessages" :key="message.id" class="default-message" data-testid="default-message" @mouseenter="pauseDefaultMessage(message.id)" @mouseleave="resumeDefaultMessage(message.id)">
        <NAlert type="info" :bordered="false" closable @close="dismissDefaultMessage(message.id)">
          <span>{{ withoutKaomoji(message.text) }}</span>
          <a v-if="message.link" :href="message.link.href" target="_blank" rel="noopener noreferrer">{{ message.link.text }}</a>
          <span v-if="message.signature">{{ message.signature }}</span>
          <button v-if="message.actionText" type="button" class="default-message-action" data-testid="default-message-action" @click="dismissDefaultMessage(message.id, true)">{{ message.actionText }}</button>
        </NAlert>
      </div>
    </TransitionGroup>
    </Teleport>
    <StyledConfirm v-if="state.companionGifTheme === 'none'" :show="Boolean(pendingConfirm)" :title="pendingConfirm?.danger ? uiText.common.delete : uiText.common.confirm" :message="bubbleMessage" :cancel-text="pendingConfirm?.cancelText ?? uiText.common.cancel" :confirm-text="pendingConfirm?.confirmText ?? uiText.common.confirm" :danger="pendingConfirm?.danger" :hint="pendingConfirm?.confirmHint" :secondary-text="pendingConfirm?.secondaryText" @resolve="(accepted) => accepted ? confirmCompanionAction() : cancelCompanionAction()" @secondary="secondaryCompanionAction" />
    <input ref="importInput" type="file" accept="application/json,.json" hidden @change="importData" />
    <NModal :show="aboutVisible" preset="card" :title="uiText.settings.about" class="workspace-dialog-modal about-modal" :mask-closable="false" @update:show="(show: boolean) => { if (!show) aboutVisible = false; }">
      <div class="about-content" data-testid="about-content">
        <div class="about-heading"><span class="about-name">{{ uiText.app.aboutTitle }}</span><span>{{ uiText.app.aboutSignature }}</span></div>
        <p v-for="paragraph in uiText.app.aboutDescription.split('\n')" :key="paragraph">{{ paragraph }}</p>
        <a :href="GITHUB_REPO_URL" target="_blank" rel="noopener noreferrer"><LogoGithub class="about-github-icon" aria-hidden="true" /><span>{{ GITHUB_REPO_LABEL }}</span></a>
      </div>
    </NModal>
    <ShortcutHelp :show="shortcutHelpVisible" :language="state.language" @close="shortcutHelpVisible = false" />
    <CommandPalette
      v-if="!isMobileBlocked"
      :show="commandPaletteVisible"
      :language="state.language"
      :theme="state.theme"
      :workspaces="state.workspaces"
      :active-workspace-id="state.activeWorkspaceId"
      :zone-visibility="activeWorkspace.zoneVisibility"
      :quick-buttons="activeWorkspace.quickButtons"
      :quick-tags="activeWorkspace.quickTags"
      :todo-lists="displayTodoLists"
      :todos="activeWorkspace.todos"
      :spaces="displaySpaces"
      @close="commandPaletteVisible = false"
      @run-quick-button="runQuickButtonFromPalette"
      @select-todo="selectTodoFromPalette"
      @select-space="selectSpaceFromPalette"
      @switch-workspace="switchWorkspace"
      @set-theme="(theme) => { state.theme = theme; hideCompanion(); }"
      @toggle-zone="toggleActiveWorkspaceZone"
      @create-workspace="openCreateWorkspace"
      @export-workspace="exportCurrentWorkspace()"
      @open-shortcut-help="shortcutHelpVisible = true"
    />
    <NModal
      :show="exampleDialogVisible && !isMobileBlocked"
      :mask-closable="false"
      :closable="false"
      :close-on-esc="!exampleLoading"
      preset="card"
      class="workspace-dialog-modal"
      :title="EXAMPLE_DESKTOP_TEXT[state.language].title"
      style="width: min(474px, calc(100vw - 32px))"
      @update:show="(show: boolean) => { if (!show && !exampleLoading) skipExampleDesktop(); }"
    >
      <WelcomeChoices :language="state.language" :loading="exampleLoading" @blank="skipExampleDesktop" @example="loadExampleDesktop" />
    </NModal>
    <NModal :show="exampleRepeatConfirm" preset="card" class="workspace-dialog-modal" :title="EXAMPLE_DESKTOP_TEXT[state.language].repeatTitle" style="width: min(440px, calc(100vw - 32px))" @update:show="(show: boolean) => { if (!show) exampleRepeatConfirm = false; }">
      <p>{{ EXAMPLE_DESKTOP_TEXT[state.language].repeatDescription }}</p>
      <div class="dialog-actions" style="margin-top: 16px;">
        <NButton :disabled="exampleLoading" @click="exampleRepeatConfirm = false">{{ uiText.common.cancel }}</NButton>
        <NButton type="primary" :loading="exampleLoading" data-testid="confirm-repeat-example" @click="loadExampleDesktop">{{ EXAMPLE_DESKTOP_TEXT[state.language].repeatConfirm }}</NButton>
      </div>
    </NModal>
    <NModal :show="storageUsageVisible" preset="card" class="workspace-dialog-modal" :title="uiText.settings.storageUsage" style="width: min(440px, calc(100vw - 32px))" @update:show="(show: boolean) => { storageUsageVisible = show; }">
      <p>{{ uiText.settings.storageUsageHint }}</p>
      <p v-if="storageUsageLoading">{{ uiText.images.loading }}</p>
      <p v-if="storageUsageError" role="alert">{{ uiText.settings.storageReadFailed }}</p>
      <ul><li v-for="row in storageUsageRows" :key="row.id"><strong>{{ row.title }}</strong> — {{ uiText.settings.storageImages.replace('{count}', String(row.count)).replace('{size}', formatStorageBytes(row.bytes)).replace('{imageSize}', formatStorageBytes(row.imageBytes)) }}</li></ul>
      <p>{{ uiText.settings.orphanUsage.replace('{count}', String(orphanUsage.count)).replace('{size}', formatStorageBytes(orphanUsage.bytes)) }}</p>
      <div class="dialog-actions" style="margin-top: 16px;">
        <NButton type="error" :disabled="storageUsageLoading || orphanScanError || !orphanUsage.count" @click="orphanConfirm = true"><span class="settings-cleanup-label">{{ uiText.settings.cleanOrphans }}<span v-if="orphanUsage.count && !orphanScanError && !storageUsageLoading" class="settings-cleanup-dot" data-testid="storage-cleanup-dot" aria-hidden="true" /></span></NButton>
        <NButton @click="storageUsageVisible = false">{{ uiText.common.close }}</NButton>
      </div>
    </NModal>
    <NModal :show="clearWorkspaceId !== null" preset="card" class="workspace-dialog-modal clear-workspace-modal" :title="uiText.settings.clearData" style="width: min(440px, calc(100vw - 32px))" @update:show="(show: boolean) => { if (!show) clearWorkspaceId = null; }">
      <template v-if="clearWorkspace">
        <p>{{ uiText.settings.clearDataHint }}</p>
        <p>{{ uiText.settings.clearCounts.replace('{todos}', String(Object.values(clearWorkspace.todos).reduce((total, items) => total + items.length, 0))).replace('{images}', String(clearWorkspace.images.length)).replace('{notes}', String(clearWorkspace.spaces.length)) }}</p>
        <button type="button" class="clear-backup-link" @click="() => { const id = clearWorkspaceId; clearWorkspaceId = null; if (id) exportWorkspaceById(id, clearWorkspaceAnchor); }">{{ uiText.settings.backupFirst }}</button>
      </template>
        <div class="dialog-actions">
          <NButton @click="clearWorkspaceId = null">{{ uiText.common.cancel }}</NButton>
          <NButton type="error" data-testid="confirm-clear-workspace" @click="confirmClearData">{{ uiText.settings.clearData }}</NButton>
        </div>
    </NModal>
    <NModal :show="updateCheckVisible" preset="card" class="update-check-modal" :title="uiText.updateCheck.title" style="width: min(400px, calc(100vw - 32px))" @update:show="(show: boolean) => { updateCheckVisible = show; }">
      <p data-testid="update-check-status">{{ availableAppVersion !== appVersion ? uiText.updateCheck.available.replace("{version}", availableAppVersion) : uiText.updateCheck.ready }}</p>
      <div class="dialog-actions" style="margin-top: 16px;">
        <NButton data-testid="update-check-cancel" @click="updateCheckVisible = false">{{ uiText.common.cancel }}</NButton>
        <NButton type="primary" data-testid="update-check-apply" @click="updateStaticVersion">{{ uiText.updateCheck.update }}</NButton>
      </div>
    </NModal>
    <NModal :show="importConflict !== null" :auto-focus="false" preset="card" class="workspace-dialog-modal" :title="uiText.app.importConflictTitle" style="max-width: 440px; width: calc(100vw - 32px)" :mask-closable="false" @update:show="(show: boolean) => { if (!show) { importConflict?.cancel(); importConflict = null; } }">
      <template v-if="importConflict && importPreview">
        <p>{{ uiText.app.importConflictDescription }}</p>
        <p data-testid="import-preview">{{ uiText.app.importPreview.replace("{added}", String(importPreview.added)).replace("{skipped}", String(importPreview.skipped)).replace("{conflicts}", String(importPreview.conflicts)) }}</p>
        <p v-if="importConflict.legacy">{{ uiText.app.importLegacyNotice }}</p>
        <NCheckbox v-if="importPreview.conflicts" v-model:checked="importCopyConflicts" data-testid="import-copy-conflicts">{{ uiText.app.importCopyConflicts }}</NCheckbox>
        <p v-if="importReplaceConfirm">{{ uiText.app.importReplaceWarning }}</p>
        <div class="dialog-actions import-conflict-actions" style="margin-top:16px;">
          <NButton data-testid="import-cancel" @click="importConflict.cancel(); importConflict = null">{{ uiText.common.cancel }}</NButton>
          <NButton data-testid="import-add" @click="() => { const pending = importConflict; importConflict = null; void pending?.add(); }">{{ uiText.app.importAddCopy }}</NButton>
          <NButton v-if="!importReplaceConfirm" data-testid="import-replace" @click="importReplaceConfirm = true">{{ uiText.app.importReplace }}</NButton>
          <NButton v-else type="error" data-testid="import-replace-confirm" @click="() => { const pending = importConflict; importConflict = null; void pending?.replace(); }">{{ uiText.app.importReplaceConfirm }}</NButton>
          <NButton type="primary" data-testid="import-merge" @click="confirmImportMerge">{{ uiText.app.importMerge }}</NButton>
        </div>
      </template>
    </NModal>
    <NModal :show="fullImport !== null" preset="dialog" action-class="dialog-actions" :title="uiText.settings.restoreAll" :content="uiText.settings.restoreAllConfirm" :positive-text="uiText.settings.restoreAll" :negative-text="uiText.common.cancel" @positive-click="restoreFullImport" @negative-click="fullImport = null" @close="fullImport = null" />
    <NModal :show="orphanConfirm" preset="dialog" action-class="dialog-actions" :title="uiText.settings.cleanOrphans" :content="uiText.settings.cleanOrphansConfirm" :positive-text="uiText.settings.cleanOrphans" :negative-text="uiText.common.cancel" @positive-click="cleanOrphans" @negative-click="orphanConfirm = false" @close="orphanConfirm = false" />
    <NModal :show="exportWorkspaceId !== null" :auto-focus="false" preset="card" class="workspace-dialog-modal" :title="uiText.settings.exportCurrentWorkspace" style="max-width: 360px; width: calc(100vw - 32px)" @update:show="(show: boolean) => { if (!show) exportWorkspaceId = null; }">
      <p class="workspace-export-hint">{{ uiText.app.exportScopeHint }}</p>
      <p>{{ uiText.app.exportChooseZones }}</p>
      <div style="display: flex; flex-direction: column; gap: 12px; margin: 16px 0;">
        <NCheckbox v-for="zone in exportZoneKeys" :key="zone" :checked="exportZones.includes(zone)" :data-testid="`export-zone-${zone}`" @update:checked="(checked: boolean) => { exportZones = checked ? [...exportZones, zone] : exportZones.filter((item) => item !== zone); }">{{ uiText.app.exportZoneNames[zone] }}</NCheckbox>
      </div>
      <div class="dialog-actions">
        <NButton @click="exportWorkspaceId = null">{{ uiText.common.cancel }}</NButton>
        <NButton type="primary" data-testid="confirm-workspace-export" :disabled="exportZones.length === 0 || workspaceExporting" @click="confirmWorkspaceExport">{{ uiText.common.confirm }}</NButton>
      </div>
    </NModal>
    <NModal
      v-model:show="workspaceDialogVisible"
      preset="card"
      class="workspace-dialog-modal"
      :title="workspaceDialogMode === 'create' ? uiText.app.newWorkspace : uiText.common.rename"
      style="max-width: 360px"
      :mask-closable="false"
    >
      <div style="display:flex; flex-direction:column; gap:12px;">
        <label style="display:flex; flex-direction:column; gap:4px;">
          <span>{{ uiText.app.workspaceTitle }}</span>
          <NInput v-model:value="workspaceDraftTitle" :maxlength="TITLE_MAX_LENGTH" show-count :placeholder="uiText.app.workspaceTitlePlaceholder" />
        </label>
        <label style="display:flex; flex-direction:column; gap:4px;">
          <span>{{ uiText.app.workspaceSlogan }}</span>
          <NInput v-model:value="workspaceDraftSlogan" :placeholder="uiText.app.workspaceSloganPlaceholder" />
        </label>
        <div class="dialog-actions">
          <NButton @click="workspaceDialogVisible = false">{{ uiText.common.cancel }}</NButton>
          <NButton type="primary" :disabled="!workspaceDraftTitle.trim()" @click="confirmWorkspaceDialog">{{ uiText.common.save }}</NButton>
        </div>
      </div>
    </NModal>
    <StyledConfirm :show="aiConfirmVisible" :auto-focus="false" :title="uiText.common.aiDisclosureTitle" :message="uiText.common.aiDisclosure" :cancel-text="uiText.common.cancel" :confirm-text="uiText.common.aiAgreeAndEnable" :confirm-disabled="!aiConsentChecked" @resolve="(accepted) => resolveAiConfirm(accepted && aiConsentChecked)">
      <div class="ai-disclosure">
        <section aria-labelledby="ai-features-heading">
          <h3 id="ai-features-heading">{{ uiText.common.aiFeaturesHeading }}</h3>
          <ul>
            <li>{{ uiText.common.aiSmartPasteDescription }}</li>
            <li>{{ uiText.common.aiPolishDescription }}</li>
          </ul>
        </section>
        <section aria-labelledby="ai-privacy-heading">
          <h3 id="ai-privacy-heading">{{ uiText.common.aiPrivacyHeading }}</h3>
          <p>{{ uiText.common.aiPrivacyDescription }}</p>
        </section>
        <label class="ai-consent-label" @pointerdown="aiConsentPointerFocus = true" @keydown="aiConsentPointerFocus = false">
          <input v-model="aiConsentChecked" :data-pointer-focus="aiConsentPointerFocus ? '' : undefined" type="checkbox" data-testid="ai-consent-checkbox" @blur="aiConsentPointerFocus = false" />
          <span>{{ uiText.common.aiConsentLabel }}</span>
        </label>
      </div>
    </StyledConfirm>
  </NConfigProvider>
</template>
