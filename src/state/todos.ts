import type { TodoCompletedVisibility, TodoItem, TodoListConfig, TodoListId, TodoMap, TodoPeriod } from "../types";
import { createId } from "./storage/shared";
import { isValidNotifyAt } from "./deadlines";
import { assignColumn, distributeColumns } from "./columns";

/** 可见提醒条数超过该阈值时，点击/聚焦列表会弹瘦身提示（App.vue 与 TodoPanel 共用）。 */
export const TODO_DENSITY_THRESHOLD = 7;

/** Stable identity key for a todo within its list (used by undo timers, menus, edit state). */
export function todoKey(period: TodoPeriod, id: string): string {
  return `${period}:${id}`;
}

export function getOrderedTodos(todos: TodoItem[] = [], deferredDoneIds: ReadonlySet<string> = new Set()): TodoItem[] {
  const roots = todos.filter(todo => !todo.parentId);
  const open = (todo: TodoItem) => !todo.done || deferredDoneIds.has(todo.id);
  return groupTodos(todos, [...prioritizeStarred(roots.filter(open)), ...roots.filter(todo => !open(todo))]);
}

/** Only roots participate in pinning and the completed section. Steps keep their manual order. */
function groupTodos(items: TodoItem[], roots = items.filter(todo => !todo.parentId)): TodoItem[] {
  const children = indexChildren(items);
  return roots.flatMap(root => [root, ...(children.get(root.id) ?? [])]);
}

export function indexChildren(items: TodoItem[]): Map<string, TodoItem[]> {
  const children = new Map<string, TodoItem[]>();
  for (const item of items) {
    if (!item.parentId) continue;
    if (!children.has(item.parentId)) children.set(item.parentId, []);
    children.get(item.parentId)!.push(item);
  }
  return children;
}

/** Keep malformed or deeper imported rows as independent reminders, never discard them. */
export function repairTodoList(items: TodoItem[]): TodoItem[] {
  const roots = new Map(items.filter(item => !item.parentId).map(item => [item.id, item]));
  for (const item of items) {
    if (!item.parentId) continue;
    const parent = roots.get(item.parentId);
    if (!parent) delete item.parentId;
    else if (!item.done) parent.done = false;
  }
  return groupTodos(items);
}

export function canStartTodo(todo: TodoItem): boolean {
  return Boolean(!todo.parentId && !todo.done && !todo.current && todo.text.trim());
}

export function setCurrentTodo(todos: TodoMap, period: string, id?: string): TodoMap {
  if (id !== undefined && !todos[period]?.some(item => item.id === id && canStartTodo(item))) return todos;
  const next = cloneTodoMap(todos);
  for (const [listId, items] of Object.entries(next)) {
    for (const item of items) {
      if (listId === period && item.id === id) item.current = true;
      else delete item.current;
    }
  }
  return next;
}

export function editTodoDetails(todos: TodoMap, period: string, id: string, changes: Pick<TodoItem, "folded">): TodoMap {
  const list = todos[period]?.slice();
  const index = list?.findIndex(todo => todo.id === id) ?? -1;
  if (index < 0) return todos;
  const todo = { ...list[index], ...changes };
  if (!todo.folded) delete todo.folded;
  list[index] = todo;
  return { ...todos, [period]: list };
}

/** Copy a family between lists, preserving references even if a destination ID collides. */
export function copyTodoRows(items: TodoItem[], destination: TodoItem[], clearCurrent = false): TodoItem[] {
  const taken = new Set(destination.map(item => item.id));
  const ids = new Map<string, string>();
  for (const item of items) {
    let id = item.id;
    while (taken.has(id)) id = createId();
    ids.set(item.id, id);
    taken.add(id);
  }
  return items.map(item => {
    const copy = { ...item, id: ids.get(item.id)! };
    if (clearCurrent) delete copy.current;
    if (item.parentId && ids.has(item.parentId)) copy.parentId = ids.get(item.parentId);
    else delete copy.parentId;
    return copy;
  });
}

function afterFamily(list: TodoItem[], index: number): number {
  const parent = list[index];
  if (!parent) return list.length;
  while (list[index + 1]?.parentId === parent.id) index++;
  return index + 1;
}

export function nestTodo(todos: TodoMap, period: string, id: string, parentId?: string): TodoMap {
  const item = todos[period]?.find(todo => todo.id === id);
  if (!item || item.parentId === parentId || id === parentId) return todos;
  return dropTodo(todos, { period, id }, period, undefined, parentId, !parentId);
}

export function addTodo(
  todos: TodoMap,
  period: TodoPeriod,
  todo: TodoItem,
  afterId?: string,
): TodoMap {
  const next = cloneTodoMap(todos);
  const list = ensureTodoList(next, period);
  const index = afterId ? list.findIndex(item => item.id === afterId) : findLastOpenTodoIndex(list);
  const parentId = todo.parentId ?? (afterId ? list[index]?.parentId : undefined);
  const parent = list.find(item => item.id === parentId && !item.parentId && !item.done);
  if (parent) {
    delete parent.folded;
    const position = list[index]?.parentId === parent.id ? index + 1 : afterFamily(list, list.indexOf(parent));
    list.splice(position, 0, { ...todo, parentId: parent.id });
  } else {
    const position = index >= 0 ? afterFamily(list, index) : afterId ? list.length : 0;
    list.splice(position, 0, todo);
  }
  return next;
}

export function splitTodo(
  todos: TodoMap,
  period: TodoPeriod,
  id: string,
  nextTodo: TodoItem,
  before: string,
): TodoMap {
  if (!todos[period]?.some(item => item.id === id)) return todos;
  return addTodo(updateTodoText(todos, period, id, before), period, nextTodo, id);
}

export function updateTodoText(
  todos: TodoMap,
  period: TodoPeriod,
  id: string,
  text: string,
): TodoMap {
  const list = todos[period];
  const index = list?.findIndex(item => item.id === id) ?? -1;
  if (index < 0 || list[index].text === text) return todos;
  const next = list.slice();
  next[index] = { ...list[index], text };
  return { ...todos, [period]: next };
}

export function completeTodo(
  todos: TodoMap,
  period: TodoPeriod,
  id: string,
  done: boolean,
): TodoMap {
  const next = cloneTodoMap(todos);
  const todo = next[period]?.find((item) => item.id === id);
  if (!todo) return todos;
  todo.done = done;
  for (const item of next[period]) {
    if (done && item.parentId === id) item.done = true;
    if (item.done) delete item.current;
    if (!done && todo.parentId === item.id) item.done = false;
  }
  return next;
}

export function starTodo(
  todos: TodoMap,
  period: TodoPeriod,
  id: string,
  starred: boolean,
): TodoMap {
  const next = cloneTodoMap(todos);
  const todo = next[period]?.find((item) => item.id === id);
  if (!todo) return next;
  todo.starred = starred;
  delete todo.deadlineAt;
  return next;
}

export function setTodoNotifyAt(
  todos: TodoMap,
  period: TodoPeriod,
  id: string,
  notifyAt?: number,
): TodoMap {
  const next = cloneTodoMap(todos);
  const todo = next[period]?.find((item) => item.id === id);
  if (!todo) return next;
  if (isValidNotifyAt(notifyAt)) {
    todo.notifyAt = notifyAt;
  } else {
    delete todo.notifyAt;
  }
  delete todo.deadlineAt;
  return next;
}

export function removeTodo(todos: TodoMap, period: TodoPeriod, id: string): TodoMap {
  const next = cloneTodoMap(todos);
  if (!next[period]) return next;
  next[period] = next[period].filter((todo) => todo.id !== id && todo.parentId !== id);
  return next;
}

export function clearCompleted(todos: TodoMap, period: TodoPeriod): TodoMap {
  const next = cloneTodoMap(todos);
  if (!next[period]) return next;
  next[period] = next[period].filter((todo) => !todo.done);
  return next;
}

export function removeEmptyTodo(todos: TodoMap, period: TodoPeriod, id: string): TodoMap {
  const todo = todos[period]?.find((item) => item.id === id);
  if (!todo || todo.text.trim() || todo.goal || todos[period].some(item => item.parentId === id)) return todos;
  return removeTodo(todos, period, id);
}

/** Convert a drag insertion boundary (beforeId) to moveTodo's original-index target. */
export function getTodoDropMoveTarget(
  todos: TodoMap,
  sourcePeriod: TodoPeriod,
  id: string,
  destinationPeriod: TodoPeriod,
  beforeId?: string,
): string | undefined {
  if (!beforeId || sourcePeriod !== destinationPeriod || id === beforeId) return beforeId;
  const items = todos[destinationPeriod] ?? [];
  const sourceIndex = items.findIndex((todo) => todo.id === id);
  const targetIndex = items.findIndex((todo) => todo.id === beforeId);
  return sourceIndex >= 0 && sourceIndex < targetIndex ? items[targetIndex - 1]?.id : beforeId;
}

export function moveTodo(
  todos: TodoMap,
  sourcePeriod: TodoPeriod,
  id: string,
  destinationPeriod: TodoPeriod,
  targetId?: string,
): TodoMap {
  if (sourcePeriod === destinationPeriod && id === targetId) return todos;

  const source = todos[sourcePeriod] ?? [];
  const index = source.findIndex(todo => todo.id === id);
  const parentId = sourcePeriod === destinationPeriod ? source[index]?.parentId : undefined;
  const target = source.findIndex(todo => todo.id === targetId);
  // Keyboard moves target the original index, drag moves target an insertion boundary.
  const before = sourcePeriod === destinationPeriod && target > index
    ? source[afterFamily(source, target)]?.id : targetId;
  return dropTodo(todos, { period: sourcePeriod, id }, destinationPeriod, before, parentId);
}

export function dropTodo(
  todos: TodoMap, source: { period: string; id: string }, period: string,
  beforeId?: string, parentId?: string, liftInPlace = false,
): TodoMap {
  const from = todos[source.period];
  const dest = todos[period];
  const item = from?.find(row => row.id === source.id);
  if (!item || !dest) return todos;
  const same = source.period === period;
  const family = from.filter(row => row.id === item.id || row.parentId === item.id);
  const parent = dest.find(row => row.id === parentId);
  const sortingSiblings = same && item.parentId === parentId;
  if (parentId && (!parent || parent.parentId || (parent.done && !sortingSiblings) || family.length > 1 || (same && parent.id === item.id))) return todos;
  if (same && beforeId && family.some(row => row.id === beforeId) && item.parentId === parentId) return todos;
  const remaining = from.filter(row => row.id !== item.id && row.parentId !== item.id);
  const list = same ? remaining : dest.slice();
  const moved = copyTodoRows(family, list);
  const before = list.find(row => row.id === beforeId);
  let position = list.length;
  if (parent) {
    moved[0].parentId = parent.id;
    delete moved[0].current;
    const index = list.indexOf(parent);
    if (parent.folded && !sortingSiblings) list[index] = { ...parent, folded: false };
    position = before?.parentId === parent.id ? list.indexOf(before) : afterFamily(list, index);
  } else if (liftInPlace || (same && beforeId === item.id && item.parentId)) {
    position = afterFamily(list, list.findIndex(row => row.id === item.parentId));
  } else if (before) {
    position = before.parentId ? afterFamily(list, list.findIndex(row => row.id === before.parentId)) : list.indexOf(before);
  }
  list.splice(position, 0, ...moved);
  return { ...todos, [source.period]: remaining, [period]: list };
}

export function removeTodoListData(
  todos: TodoMap,
  showCompleted: TodoCompletedVisibility,
  listId: TodoListId,
): { todos: TodoMap; showCompletedTodos: TodoCompletedVisibility } {
  const nextTodos = cloneTodoMap(todos);
  const nextVisibility = { ...showCompleted };
  delete nextTodos[listId];
  delete nextVisibility[listId];
  return { todos: nextTodos, showCompletedTodos: nextVisibility };
}

/**
 * Auto-distribute lists across `columnCount` columns (see [columns.ts](./columns.ts)
 * for the algorithm). Runs only while the layout is not yet manual.
 */
export function distributeTodoListColumns(
  lists: TodoListConfig[],
  columnCount: number,
): TodoListConfig[] {
  return distributeColumns(lists, columnCount);
}

/**
 * Move the dragged list into `targetColumn`, positioned relative to an anchor
 * list (`anchorId === null` → appended after the last list currently in
 * `targetColumn`). See [columns.ts](./columns.ts).
 */
export function assignTodoListColumn(
  lists: TodoListConfig[],
  draggedId: TodoListId,
  targetColumn: number,
  anchorId: TodoListId | null,
  insertBefore: boolean,
): TodoListConfig[] {
  return assignColumn(lists, draggedId, targetColumn, anchorId, insertBefore);
}

export function cloneTodoMap(todos: TodoMap): TodoMap {
  return Object.fromEntries(
    Object.entries(todos).map(([period, list]) => [period, list.map((todo) => ({ ...todo }))]),
  ) as TodoMap;
}

function ensureTodoList(todos: TodoMap, period: TodoPeriod): TodoItem[] {
  todos[period] ??= [];
  return todos[period];
}

function findLastOpenTodoIndex(todos: TodoItem[]): number {
  for (let index = todos.length - 1; index >= 0; index -= 1) {
    if (!todos[index].done && !todos[index].parentId) return index;
  }
  return -1;
}

function prioritizeStarred(todos: TodoItem[]): TodoItem[] {
  return todos
    .map((todo, index) => ({ todo, index }))
    .sort((left, right) => {
      const leftRank = getOpenTodoRank(left.todo);
      const rightRank = getOpenTodoRank(right.todo);
      if (leftRank !== rightRank) return leftRank - rightRank;
      return left.index - right.index;
    })
    .map((entry) => entry.todo);
}

function getOpenTodoRank(todo: TodoItem): number {
  if (todo.starred) return 0;
  return 1;
}

function getTodoGroupKey(todo: TodoItem): string {
  return `${todo.done ? "done" : "open"}:${todo.starred ? "starred" : "plain"}`;
}

/**
 * Ctrl/Cmd+Up/Down 的移动目标，按 moveTodo() 的落位语义表达（targetIndex
 * 在移除被移条目前计算：上移 = 插到目标前，下移 = 落在目标原索引处，即
 * 目标之后）。`ordered` 是该列表的可见显示顺序（getOrderedTodos 的结果）。
 * 移动限制在同一视觉分组（相同 done + starred）：跨组换位在显示上没有
 * 效果。上移 → 上一个同组成员；下移 → 下一个同组成员；组内无移动空间
 * 或找不到条目返回 null（无操作，不触发保存）。
 */
export function getTodoReorderTarget(ordered: TodoItem[], id: string, direction: -1 | 1): { targetId: string } | null {
  const index = ordered.findIndex((todo) => todo.id === id);
  if (index < 0) return null;
  const key = getTodoGroupKey(ordered[index]);

  const step = direction === -1 ? -1 : 1;
  for (let i = index + step; i >= 0 && i < ordered.length; i += step) {
    if (ordered[i].parentId === ordered[index].parentId && (ordered[index].parentId || getTodoGroupKey(ordered[i]) === key)) return { targetId: ordered[i].id };
  }
  return null;
}

/** Count non-done reminders whose scheduled notification time has passed. */
export function countOverdueTodos(todos: readonly TodoItem[] = [], now = Date.now()): number {
  let count = 0;
  for (const todo of todos) {
    if (!todo.done && isValidNotifyAt(todo.notifyAt) && todo.notifyAt < now) {
      count += 1;
    }
  }
  return count;
}

/** Format an overdue badge count like an app notification badge (caps at 99+). */
export function formatOverdueBadgeCount(count: number): string {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}
