import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SpacePanel from "../components/SpacePanel.vue";
import TodoPanel from "../components/TodoPanel.vue";
import { defaultState, defaultWorkspace, STORAGE_KEY } from "../state/defaults";
import { loadState } from "../state/storage";
import { useUndoHistory } from "../composables/useUndoHistory";
import type { LineItem } from "../types";
import { mountApp } from "./helpers/mount-app";

vi.mock("naive-ui", async () => {
  const { createNaiveUiStubModule } = await import("./helpers/naive-ui-mock");
  return createNaiveUiStubModule();
});

async function undo() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
  await flushPromises();
}

describe("typing on the board", () => {
  beforeEach(() => {
    localStorage.clear();
    const state = defaultState();
    state.workspaces[0].todos.morning = [{ id: "a", text: "原文", done: false }, { id: "b", text: "第二条", done: false }];
    state.workspaces.push(defaultWorkspace("other"));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("begins a new undo step after a pause, even in the same reminder", async () => {
    vi.useFakeTimers();
    const wrapper = mountApp();
    try {
      await flushPromises();
      const todo = wrapper.getComponent(TodoPanel);
      todo.vm.$emit("update", "morning", "a", "初");
      todo.vm.$emit("update", "morning", "a", "初稿");
      await vi.advanceTimersByTimeAsync(1000);
      expect(loadState().workspaces[0].todos.morning[0].text).toBe("初稿");
      todo.vm.$emit("update", "morning", "a", "初稿修");
      todo.vm.$emit("update", "morning", "a", "初稿修订");
      await undo();
      await vi.advanceTimersByTimeAsync(1000);
      expect(loadState().workspaces[0].todos.morning[0].text).toBe("初稿");
      await undo();
      expect(loadState().workspaces[0].todos.morning[0].text).toBe("原文");
    } finally { wrapper.unmount(); }
  });

  it("isolates pending history from later changes to marks, list order and API headers", () => {
    const state = defaultState();
    const workspace = state.workspaces[0];
    workspace.todoListOrder = ["morning"];
    workspace.quickButtons = [{
      id: "button", title: "Test", type: "api", value: "", tagId: "tag", hidden: false,
      apiHeaders: [{ key: "header", value: "initial" }],
    }];
    const history = useUndoHistory(state, {
      isMounted: () => true, cancelPendingEdits() {}, clearTransientUi() {}, persistAfterRestore() {},
    });
    for (const text of ["草", "草稿"]) {
      const lines: LineItem[] = [{ text, indent: 0, marks: [{ type: "bold", start: 0, end: 1 }] }];
      workspace.spaces[0].lines = lines;
      history.recordTextEdit({ kind: "space", id: "workspace", lines });
    }
    workspace.spaces[0].lines[0].marks![0].end = 2;
    workspace.quickButtons[0].apiHeaders![0].value = "changed";
    workspace.todoListOrder.push("other");
    history.recordUndoCheckpoint();
    const before = JSON.parse(history.undoSnapshots.value.at(-1)!.text).workspaces[0];
    expect(before.spaces[0].lines[0].text).toBe("草稿");
    expect(before.spaces[0].lines[0].marks[0].end).toBe(1);
    expect(before.quickButtons[0].apiHeaders[0].value).toBe("initial");
    expect(before.todoListOrder).toEqual(["morning"]);
  });

  it("groups typing by reminder, including undo before autosave", async () => {
    const wrapper = mountApp();
    try {
      await flushPromises();
      const todo = wrapper.getComponent(TodoPanel);
      todo.vm.$emit("update", "morning", "a", "草");
      todo.vm.$emit("update", "morning", "a", "草稿");
      todo.vm.$emit("update", "morning", "b", "下一");
      todo.vm.$emit("update", "morning", "b", "下一条");
      await undo();
      expect(loadState().workspaces[0].todos.morning.map(t => t.text)).toEqual(["草稿", "第二条"]);
      await undo();
      expect(loadState().workspaces[0].todos.morning.map(t => t.text)).toEqual(["原文", "第二条"]);
    } finally { wrapper.unmount(); }
  });

  it("preserves the complete draft when undoing a split and writes the structural save only once", async () => {
    const wrapper = mountApp();
    try {
      await flushPromises();
      const todo = wrapper.getComponent(TodoPanel);
      const writes = vi.spyOn(Storage.prototype, "setItem");
      todo.vm.$emit("update", "morning", "a", "草");
      todo.vm.$emit("update", "morning", "a", "草稿");
      todo.vm.$emit("split", "morning", "a", "草", "稿");
      expect(writes.mock.calls.filter(([key]) => key === STORAGE_KEY)).toHaveLength(1);
      await undo();
      expect(loadState().workspaces[0].todos.morning.map(t => t.text)).toEqual(["草稿", "第二条"]);
      await undo();
      expect(loadState().workspaces[0].todos.morning[0].text).toBe("原文");
    } finally { wrapper.unmount(); }
  });

  it("avoids serializing other workspaces while typing and flushes both editors on page exit", async () => {
    const wrapper = mountApp();
    try {
      await flushPromises();
      const todo = wrapper.getComponent(TodoPanel);
      const notebook = wrapper.getComponent(SpacePanel);
      const stringify = vi.spyOn(JSON, "stringify");
      for (const text of ["草", "草稿", "草稿文"]) todo.vm.$emit("update", "morning", "a", text);
      for (const text of ["记", "记录", "记录文"]) notebook.vm.$emit("update", "workspace", [{ text, indent: 0 }]);
      expect(stringify.mock.calls.filter(([value]) => value?.workspaces).length).toBeLessThanOrEqual(1);
      stringify.mockRestore();
      window.dispatchEvent(new Event("beforeunload"));
      const saved = loadState().workspaces[0];
      expect(saved.todos.morning[0].text).toBe("草稿文");
      expect(saved.spaces[0].lines[0].text).toBe("记录文");
      await undo();
      expect(loadState().workspaces[0].spaces[0].lines).toEqual([]);
      expect(loadState().workspaces[0].todos.morning[0].text).toBe("草稿文");
    } finally { wrapper.unmount(); }
  });
});
