import { describe, expect, it } from "vitest";
import type { TodoItem, TodoMap } from "../types";
import { defaultWorkspace } from "../state/defaults";
import { moveTodoToWorkspace } from "../state/workspaceMoves";
import { mergeImportedWorkspace } from "../state/workspaceImport";
import { addTodo, dropTodo, completeTodo, getOrderedTodos, getTodoReorderTarget, moveTodo, nestTodo, setCurrentTodo, splitTodo, removeEmptyTodo } from "../state/todos";
import { normalizeTodos } from "../state/storage";

const row = (id: string, props: Partial<TodoItem> = {}): TodoItem => ({ id, text: id, done: false, ...props });
const tree = (): TodoMap => ({
  morning: [row("a"), row("b", { parentId: "a", notifyAt: 20000 }), row("c", { parentId: "a", starred: true }), row("d")],
  noon: [row("e")],
});

describe("reminder families", () => {
  it("keeps children with their parent across pinning, completion and reordering", () => {
    const todos = completeTodo(tree(), "morning", "b", true);
    const rows = getOrderedTodos(todos.morning);
    expect(rows.map(t => t.id)).toEqual(["a", "b", "c", "d"]);
    expect(getTodoReorderTarget(rows, "a", 1)).toEqual({ targetId: "d" });
    expect(getTodoReorderTarget(rows, "c", 1)).toBeNull();
    expect(moveTodo(todos, "morning", "a", "morning", "d").morning.map(t => t.id)).toEqual(["d", "a", "b", "c"]);
    const moved = moveTodo(todos, "morning", "a", "noon", "e");
    expect(moved.morning.map(t => t.id)).toEqual(["d"]);
    expect(moved.noon.map(t => t.id)).toEqual(["a", "b", "c", "e"]);
    expect(moved.noon[1].notifyAt).toBe(20000);
  });
  it("creates siblings and lifts a child without changing its text or creating grandchildren", () => {
    const todos = tree();
    expect(nestTodo(todos, "morning", "a", "d")).toBe(todos);
    expect(nestTodo(todos, "morning", "d", "b")).toBe(todos);
    const nested = nestTodo(todos, "morning", "d", "a");
    expect(nested.morning[3].parentId).toBe("a");
    expect(nestTodo(nested, "morning", "d").morning[3]).toEqual(row("d"));
    expect(addTodo(todos, "morning", row("f"), "b").morning[2].parentId).toBe("a");
    expect(addTodo(todos, "morning", row("g"), "a").morning[3].id).toBe("g");
    expect(splitTodo(todos, "morning", "b", row("h"), "B").morning[2].parentId).toBe("a");
    todos.morning[0].text = "";
    expect(removeEmptyTodo(todos, "morning", "a")).toBe(todos);
  });
  it("does not reopen, unfold or reparent a family when sorting siblings", () => {
    const todos = completeTodo(tree(), "morning", "a", true);
    todos.morning[0].folded = true;
    const result = dropTodo(todos, { period: "morning", id: "c" }, "morning", "b", "a");
    expect(result.morning.map(item => item.id)).toEqual(["a", "c", "b", "d"]);
    expect(result.morning[0]).toMatchObject({ done: true, folded: true });
    expect(result.morning[1]).toMatchObject({ done: true, parentId: "a" });
    expect(dropTodo(result, { period: "morning", id: "d" }, "morning", "b", "a")).toBe(result);
  });

  it("outdents at the source boundary without sending a step to the bottom", () => {
    const lifted = dropTodo(tree(), { period: "morning", id: "c" }, "morning", "c");
    expect(lifted.morning.map(t => t.id)).toEqual(["a", "b", "c", "d"]);
    expect(lifted.morning[2].parentId).toBeUndefined();
    const nested = dropTodo(lifted, { period: "morning", id: "c" }, "morning", "b", "a");
    expect(nested.morning.map(t => t.id)).toEqual(["a", "c", "b", "d"]);
    expect(nested.morning[1].parentId).toBe("a");
  });

  it("remaps parent links on workspace moves and conflict copies without replacing the current task", () => {
    const from = defaultWorkspace("from");
    from.todos.morning = tree().morning;
    from.todos.morning[0].current = true;
    const to = defaultWorkspace("to");
    to.todos.morning = [row("a", { text: "Local", current: true })];
    const [source, target] = moveTodoToWorkspace([from, to], "from", "morning", "a", "to", "morning");
    expect(source.todos.morning).toEqual([row("d")]);
    const imported = mergeImportedWorkspace(to, from, ["tasks"], "zh", true).workspace;
    for (const workspace of [target, imported]) {
      const items = workspace.todos.morning;
      const parent = items.find(item => item.text === "a")!;
      expect(parent.id).not.toBe("a");
      expect(items.filter(item => item.parentId === parent.id).map(item => item.id)).toEqual(["b", "c"]);
      expect(items.filter(item => item.current).map(item => item.text)).toEqual(["Local"]);
    }
  });

  it("only starts top-level reminders and stops a reminder when it becomes a subtask", () => {
    const current = setCurrentTodo(tree(), "morning", "d");
    expect(current.morning[3].current).toBe(true);
    expect(setCurrentTodo(current, "morning", "b")).toBe(current);
    expect(setCurrentTodo(current, "morning", "c")).toBe(current);
    const nested = nestTodo(current, "morning", "d", "a");
    expect(nested.morning[3].parentId).toBe("a");
    expect(nested.morning[3].current).toBeUndefined();
    expect(setCurrentTodo(current, "morning").morning.some(item => item.current)).toBe(false);
    const saved = normalizeTodos({ morning: [row("p"), row("s", { parentId: "p", current: true }), row("r", { current: true })] });
    expect(saved.morning.filter(item => item.current).map(item => item.id)).toEqual(["r"]);
  });

  it("keeps one current item, requires explicit parent completion and reopens a completed parent", () => {
    const current = setCurrentTodo(setCurrentTodo(tree(), "noon", "e"), "morning", "a");
    expect(current.noon[0].current).toBeFalsy();
    const ready = completeTodo(completeTodo(current, "morning", "b", true), "morning", "c", true);
    expect(ready.morning[0]).toMatchObject({ done: false, current: true });
    const done = completeTodo(current, "morning", "a", true);
    expect(done.morning.slice(0, 3).every(t => t.done && !t.current)).toBe(true);
    expect(completeTodo(done, "morning", "c", false).morning[0].done).toBe(false);
  });
  it("loads valid metadata, repairs broken links and preserves legacy whitespace", () => {
    const rows = normalizeTodos({ morning: [
      row("a", { goal: "finish", folded: true, current: true }), row("b", { parentId: "a" }),
      row("c", { parentId: "b", current: true }), row("d", { parentId: "missing", text: "    old" }),
    ] }).morning;
    expect(rows[0]).toMatchObject({ goal: "finish", folded: true, current: true });
    expect(rows[1].parentId).toBe("a");
    expect(rows[2].parentId).toBeUndefined();
    expect(rows[2].current).toBeUndefined();
    expect(rows[3].parentId).toBeUndefined();
    expect(rows[3].text).toBe("    old");
  });
});
