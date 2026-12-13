import { getImagePayloadId } from "../state/images";
import { ref } from "vue";
import { saveStateWithConflictCheck } from "../state/storage";
import type { SaveScope, SaveStateOptions } from "../state/storage";
import type { BoardState } from "../types";

export type SaveStatusKind = "saved" | "saving" | "dirty";

export interface PersistOptions {
  force?: boolean;
  /** 跳过保存前的撤销快照记录：专注计时落盘等高频、无撤销语义的保存专用。 */
  recordCheckpoint?: boolean;
  imagePlacement?: SaveStateOptions["imagePlacement"];
  imageReplacement?: SaveStateOptions["imageReplacement"];
}

export interface BoardPersistenceDeps {
  state: BoardState;
  clientId: string;
  /** Called before each save attempt (records undo checkpoints). */
  onBeforeSave: (scope?: SaveScope) => void;
  /** Conflict path: show the toast + mark dirty. */
  onConflict: () => void;
  /** The browser rejected a write; leave edits pending for a later retry. */
  onSaveError: (error: unknown) => void;
  /** Save succeeded: merge visible images when the save merged cross-tab state. */
  onMerged: (savedImages: unknown[]) => void;
  /** Save succeeded: broadcast to other tabs. */
  onSaved: (savedState: BoardState) => void;
  /** Schedule IndexedDB payload pruning when image references change. */
  scheduleImagePayloadPrune: () => void;
  /** Bubble celebration for explicit saves (not debounced auto-saves). */
  showSaveBubble: () => void;
}

/**
 * Board persistence pipeline: the debounced text/todo save channel (generation
 * baseline + two independent timers), immediate full saves with cross-tab
 * conflict handling, and the saved/saving/dirty status indicator.
 */
export function useBoardPersistence(deps: BoardPersistenceDeps) {
  const payloadIds = (board: BoardState) =>
    new Set(board.workspaces.flatMap(workspace => workspace.images.map(getImagePayloadId)));
  let savedPayloadIds = payloadIds(deps.state);

  function checkImageReferences(board: BoardState, schedule = true): void {
    const nextIds = payloadIds(board);
    if (nextIds.size !== savedPayloadIds.size || [...nextIds].some(id => !savedPayloadIds.has(id))) {
      savedPayloadIds = nextIds;
      if (schedule) deps.scheduleImagePayloadPrune();
    }
  }

  const saveStatus = ref<SaveStatusKind>("saved");
  const textSaveTimer = ref<number | undefined>();
  const todoSaveTimer = ref<number | undefined>();
  const saveStatusTimer = ref<number | undefined>();
  let textEditGeneration = 0;
  let savedTextGeneration = 0;

  function scheduleTextSave(): void {
    window.clearTimeout(textSaveTimer.value);
    textSaveTimer.value = window.setTimeout(() => {
      textSaveTimer.value = undefined;
      void persistPendingText();
    }, 3000);
  }

  // Todo input saves share the text pipeline's generation baseline so a debounced
  // todo edit and a debounced line edit can never overwrite each other, while the
  // separate timer keeps "stop typing in todos" from delaying a pending line save
  // (and vice versa).
  function scheduleTodoSave(): void {
    window.clearTimeout(todoSaveTimer.value);
    todoSaveTimer.value = window.setTimeout(() => {
      todoSaveTimer.value = undefined;
      void persistPendingText();
    }, 1000);
  }

  function flushTodoSave(): void {
    const pending = todoSaveTimer.value !== undefined;
    window.clearTimeout(todoSaveTimer.value);
    todoSaveTimer.value = undefined;
    if (pending) void persistPendingText();
  }

  function flushTextSave(): void {
    window.clearTimeout(textSaveTimer.value);
    textSaveTimer.value = undefined;
    void persistPendingText();
  }

  function cancelEditTimers(): void {
    window.clearTimeout(textSaveTimer.value);
    textSaveTimer.value = undefined;
    window.clearTimeout(todoSaveTimer.value);
    todoSaveTimer.value = undefined;
  }

  function resetTextGenerationBaseline(): void {
    cancelEditTimers();
    savedTextGeneration = textEditGeneration;
  }

  function bumpTextGeneration(): void {
    textEditGeneration += 1;
  }

  async function persistPendingText(options: { retryOnce?: boolean } = {}): Promise<void> {
    if (textEditGeneration === savedTextGeneration) return;
    const attemptGeneration = textEditGeneration;
    const persisted = persistNow("text");
    if (!persisted) {
      if (options.retryOnce && textEditGeneration !== savedTextGeneration) scheduleTextSave();
      return;
    }
    savedTextGeneration = Math.max(savedTextGeneration, attemptGeneration);
    if (textEditGeneration !== savedTextGeneration) {
      scheduleTextSave();
      return;
    }
    deps.showSaveBubble();
  }

  function persistNow(scope: SaveScope = "all", options: PersistOptions = {}): boolean {
    // 专注计时等高频保存跳过快照：每分钟一条快照会以 50 条/8MB 上限挤掉真实撤销
    // 历史，且 Ctrl+Z 会把计时器回滚到上一个 checkpoint。
    if (options.recordCheckpoint !== false) deps.onBeforeSave(scope);
    markSaving();
    // A direct save supersedes any pending debounced todo/text save: it persists
    // the whole in-memory state anyway, so retire the timers and adopt the current
    // generation as saved to keep persistPendingText from double-saving (and
    // double-bubbling) right after. Capture the generation BEFORE saving — an
    // edit injected mid-save (e.g. re-entrant from a storage spy) must stay dirty.
    const generationAtSave = textEditGeneration;
    const supersededPendingEdit = generationAtSave !== savedTextGeneration;
    if (supersededPendingEdit) cancelEditTimers();
    let result: ReturnType<typeof saveStateWithConflictCheck>;
    try {
      result = saveStateWithConflictCheck(deps.state, {
        clientId: deps.clientId,
        force: options.force,
        scope,
        imagePlacement: options.imagePlacement,
        imageReplacement: options.imageReplacement,
      });
    } catch (error) {
      window.clearTimeout(saveStatusTimer.value);
      saveStatus.value = "dirty";
      deps.onSaveError(error);
      return false;
    }
    if (result.status === "conflict") {
      window.clearTimeout(saveStatusTimer.value);
      saveStatus.value = "dirty";
      deps.onConflict();
      return false;
    }
    if (supersededPendingEdit) savedTextGeneration = generationAtSave;
    deps.state.sync = result.state.sync;
    if (result.status === "merged") {
      const savedActive = result.state.workspaces.find((w) => w.id === deps.state.activeWorkspaceId) ?? result.state.workspaces[0];
      deps.onMerged(savedActive?.images ?? []);
    }
    deps.onSaved(result.state);
    markSavedSoon();
    checkImageReferences(result.state);
    return true;
  }

  function markDirty(options: { recordCheckpoint?: boolean } = {}): void {
    if (options.recordCheckpoint !== false) deps.onBeforeSave();
    window.clearTimeout(saveStatusTimer.value);
    saveStatus.value = "dirty";
  }

  function markSaving(): void {
    window.clearTimeout(saveStatusTimer.value);
    saveStatus.value = "saving";
  }

  function markSavedNow(): void {
    window.clearTimeout(saveStatusTimer.value);
    saveStatus.value = "saved";
  }

  function markSavedSoon(): void {
    window.clearTimeout(saveStatusTimer.value);
    saveStatusTimer.value = window.setTimeout(() => {
      saveStatus.value = "saved";
    }, 100);
  }

  function hasUnsavedLocalChanges(): boolean {
    return textEditGeneration !== savedTextGeneration || saveStatus.value === "dirty";
  }

  /** True while a debounced edit has not been persisted yet (beforeunload flush). */
  function hasPendingEdits(): boolean {
    return textEditGeneration !== savedTextGeneration;
  }

  function clearTimers(): void {
    window.clearTimeout(textSaveTimer.value);
    window.clearTimeout(todoSaveTimer.value);
    window.clearTimeout(saveStatusTimer.value);
    textSaveTimer.value = undefined;
    todoSaveTimer.value = undefined;
    saveStatusTimer.value = undefined;
  }

  return {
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
    clearTimers,
  };
}
