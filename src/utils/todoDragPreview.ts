/** Limit the preview to the rendered list. Folded and filtered steps stay hidden. */
export function visibleDragSteps(row: HTMLElement): HTMLElement[] {
  if (!row.matches(".todo-item[data-todo-id]") || row.dataset.parentId) return [];
  const list = row.closest(".current-task")?.querySelector(".current-steps") ?? row.parentElement;
  if (!list) return [];
  return Array.from(list.querySelectorAll<HTMLElement>(":scope > .todo-item[data-parent-id]:not(.todo-move-leave-active)"))
    .filter(step => step.dataset.parentId === row.dataset.todoId);
}

export function createTodoDragPreview(row: HTMLElement, steps: HTMLElement[]) {
  const doc = row.ownerDocument;
  const wrapper = doc.createElement("div");
  wrapper.className = "workbench-shell";
  const section = doc.createElement("div");
  section.className = row.matches(".current-title") ? "current-task" : "todo-section is-compact";
  section.style.display = "contents";
  const list = doc.createElement("ul");
  list.className = row.matches(".current-title") ? "todo-list current-root" : "todo-list";
  list.style.cssText = "padding:0;overflow:visible";
  for (const item of [row, ...steps]) {
    const clone = item.cloneNode(true) as HTMLElement;
    clone.classList.remove("is-menu-selected", "is-editing");
    clone.style.transform = "none";
    list.append(clone);
  }
  section.append(list);
  wrapper.append(section);
  wrapper.inert = true;
  wrapper.setAttribute("aria-hidden", "true");
  wrapper.style.cssText = `position:fixed;z-index:11000;pointer-events:none;display:block;width:${row.getBoundingClientRect().width}px;height:auto;min-height:0;padding:0;margin:0;overflow:visible;background:var(--card);border-radius:var(--desk-card-radius);box-shadow:var(--desk-card-shadow);opacity:0.9;transform:none;transition:none;animation:none;`;
  return wrapper;
}
