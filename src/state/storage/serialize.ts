import { normalizeZoneWidthRatios } from "../layoutPrefs";
import { normalizeSpaceMaxColumns, normalizeTodoColumnLayouts, normalizeTodoMaxColumns } from "../columns";
import { normalizeQuickColor } from "../quickColors";
import { DEFAULT_SPACE_ID, DEFAULT_WORKSPACE_ID } from "../defaults";
import { isValidNotifyAt, normalizeNotifyPresetTimes, normalizeNotifyPresetMinutes } from "../deadlines";
import type {
  BoardState,
  CompanionCustomGif,
  CompanionCustomGifStored,
  ImageGroup,
  LineItem,
  QuickButton,
  QuickTag,
  SerializableOptions,
  TodoCompletedVisibility,
  TodoItem,
  TodoListConfig,
  TodoMap,
  WorkspaceData,
  WorkspaceSpace,
} from "../../types";
import { normalizeSyncState } from "./shared";
import { normalizeFullscreenGroups, normalizeZoneVisibility } from "./normalize";

export function getSerializableWorkspace(
  workspace: WorkspaceData,
  options: SerializableOptions = {},
): WorkspaceData {
  const todoLists = cloneTodoLists(workspace.todoLists);
  return {
    ...(workspace.isExample ? { isExample: true as const } : {}),
    id: workspace.id,
    createdAt: workspace.createdAt,
    customTitles: { ...workspace.customTitles },
    noteLines: cloneLines(workspace.noteLines),
    workspaceLines: cloneLines(workspace.workspaceLines),
    storageLines: cloneLines(workspace.storageLines),
    spaces: cloneSpaces(workspace.spaces),
    ...normalizeFullscreenGroups(workspace.fullscreenGroups, workspace),
    activeSpaceId: workspace.spaces.some((space) => space.id === workspace.activeSpaceId)
      ? workspace.activeSpaceId
      : workspace.spaces[0]?.id ?? DEFAULT_SPACE_ID,
    imageGroups: cloneImageGroups(workspace.imageGroups),
    images: workspace.images.map((image) => {
      if (options.includeImageData) return { ...image };
      return {
        id: image.id,
        ...(image.payloadId ? { payloadId: image.payloadId } : {}),
        ...(image.groupId ? { groupId: image.groupId } : {}),
        createdAt: image.createdAt,
        ...(image.displayWidth ? { displayWidth: image.displayWidth } : {}),
        ...(image.displayHeight ? { displayHeight: image.displayHeight } : {}),
      };
    }),
    todoLists,
    showCompletedTodos: cloneCompletedVisibility(workspace.showCompletedTodos, todoLists),
    todos: cloneTodos(workspace.todos, todoLists),
    quickTags: cloneQuickTags(workspace.quickTags),
    quickButtons: workspace.quickButtons.map((button) => {
      const next: QuickButton = { ...button };
      if (button.apiHeaders) next.apiHeaders = button.apiHeaders.map(header => ({ ...header }));
      if (options.omitQuickButtonClicks) delete next.clicks;
      return next;
    }),
    quickOtherCollapsed: workspace.quickOtherCollapsed,
    showHiddenQuickButtons: workspace.showHiddenQuickButtons,
    quickCompact: workspace.quickCompact,
    quickLayoutManual: workspace.quickLayoutManual,
    todoLayoutManual: workspace.todoLayoutManual,
    todoMaxColumns: normalizeTodoMaxColumns(workspace.todoMaxColumns),
    spaceMaxColumns: normalizeSpaceMaxColumns(workspace.spaceMaxColumns),
    spaceColumnLayouts: normalizeTodoColumnLayouts(workspace.spaceColumnLayouts, workspace.spaces),
    ...(normalizeZoneWidthRatios(workspace.zoneWidthRatios) ? { zoneWidthRatios: normalizeZoneWidthRatios(workspace.zoneWidthRatios) } : {}),
    todoListOrder: workspace.todoListOrder?.slice() ?? workspace.todoLists.map((list) => list.id),
    todoColumnLayouts: normalizeTodoColumnLayouts(workspace.todoColumnLayouts ?? (workspace.todoLayoutManual ? { 1: workspace.todoLists.map((list) => ({ id: list.id, column: 0 })) } : {}), workspace.todoLists),
    zoneVisibility: normalizeZoneVisibility(workspace.zoneVisibility),
    ...(workspace.inbox && !options.omitInbox ? { inbox: { ...workspace.inbox } } : {}),
  };
}

export function getSerializableState(
  state: BoardState,
  options: SerializableOptions = {},
): BoardState {
  // Fields are listed explicitly (not spread from `state`) so that un-cloned
  // references don't leak into the serialized output. When adding a new global
  // preference, register it both here and in normalizeImportedState's `shared`.
  return {
    sync: { ...normalizeSyncState(state.sync) },
    language: state.language,
    notifyPresetTimes: normalizeNotifyPresetTimes(state.notifyPresetTimes),
    notifyPresetMinutes: normalizeNotifyPresetMinutes(state.notifyPresetMinutes),
    theme: state.theme,
    companionGifTheme: state.companionGifTheme,
    customCompanionGif: options.includeCustomGifData ? cloneCustomCompanionGif(state.customCompanionGif) : {},
    customCompanionGifStored: getCustomCompanionGifStoredState(state.customCompanionGif, state.customCompanionGifStored),
    ...(state.polishCode ? { polishCode: state.polishCode } : {}),
    workspaces: state.workspaces.map((workspace) => getSerializableWorkspace(workspace, options)),
    activeWorkspaceId: state.workspaces.some((workspace) => workspace.id === state.activeWorkspaceId)
      ? state.activeWorkspaceId
      : state.workspaces[0]?.id ?? DEFAULT_WORKSPACE_ID,
  };
}

export function exportUndoSnapshotState(state: BoardState, options: SerializableOptions = {}): string {
  return JSON.stringify(getSerializableState(state, options));
}

export function serializeTextLines(value = ""): LineItem[] {
  if (!value) return [];
  return value.split("\n").map((line) => {
    const tabs = line.match(/^\t*/)?.[0].length ?? 0;
    return {
      text: line.slice(tabs),
      indent: tabs,
    };
  });
}

export function textLinesToText(lines: LineItem[]): string {
  return lines.map((line) => `${"\t".repeat(line.indent)}${line.text}`).join("\n");
}

function cloneTodoLists(todoLists: TodoListConfig[]): TodoListConfig[] {
  return todoLists.map((list) => ({ ...list }));
}

function cloneCompletedVisibility(
  visibility: TodoCompletedVisibility,
  todoLists: TodoListConfig[],
): TodoCompletedVisibility {
  return Object.fromEntries(
    todoLists.map((list) => [list.id, Boolean(visibility[list.id])]),
  ) as TodoCompletedVisibility;
}

function cloneImageGroups(groups: ImageGroup[] | undefined): ImageGroup[] {
  return (groups ?? []).map((group) => {
    const backgroundColor = normalizeQuickColor(group.backgroundColor);
    return {
      id: group.id,
      title: group.title,
      ...(backgroundColor ? { backgroundColor } : {}),
      ...(group.collapsed === true ? { collapsed: true } : {}),
    };
  });
}

function cloneQuickTags(tags: QuickTag[] | undefined): QuickTag[] {
  return (tags ?? []).map((tag) => ({ ...tag }));
}

function cloneTodos(todos: TodoMap, todoLists: TodoListConfig[]): TodoMap {
  return Object.fromEntries(
    todoLists.map((list) => [list.id, (todos[list.id] ?? []).map((todo) => cloneTodo(todo))]),
  ) as TodoMap;
}

function cloneTodo(todo: TodoItem): TodoItem {
  const next: TodoItem = { ...todo };
  delete next.deadlineAt;
  if (!isValidNotifyAt(next.notifyAt)) delete next.notifyAt;
  return next;
}

function cloneCustomCompanionGif(value: CompanionCustomGif | undefined): CompanionCustomGif {
  return {
    ...(value?.light ? { light: value.light } : {}),
    ...(value?.dark ? { dark: value.dark } : {}),
  };
}

function getCustomCompanionGifStoredState(
  customGif: CompanionCustomGif | undefined,
  stored: CompanionCustomGifStored | undefined,
): CompanionCustomGifStored {
  return {
    ...((stored?.light || customGif?.light) ? { light: true } : {}),
    ...((stored?.dark || customGif?.dark) ? { dark: true } : {}),
  };
}

export function cloneLines(lines: LineItem[]): LineItem[] {
  return lines.map((line) => (line.marks
    ? { ...line, marks: line.marks.map((mark) => ({ ...mark })) }
    : { ...line }));
}

function cloneSpaces(spaces: WorkspaceSpace[]): WorkspaceSpace[] {
  return spaces.map((space) => {
    const backgroundColor = normalizeQuickColor(space.backgroundColor);
    return {
      id: space.id,
      title: space.title,
      lines: cloneLines(space.lines),
      ...(backgroundColor ? { backgroundColor } : {}),
      ...(typeof space.collapsed === "boolean" ? { collapsed: space.collapsed } : {}),
      ...(space.pinned === true ? { pinned: true } : {}),
    };
  });
}

