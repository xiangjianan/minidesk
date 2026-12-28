import { createTodoDragPreview, visibleDragSteps } from "./todoDragPreview";
import { suppressSortCommitMotion } from "./sortCommit";
import { createSortGap } from "./sortGap";
/** Pointer-driven in-page sorting keeps wheel events available during a drag.
 * Existing drag handlers receive synthetic events, preserving their drop rules.
 */
export function installPointerSort(root: HTMLElement, selector: string, pauseAutoScroll: () => void): () => void {
  let gap: ReturnType<typeof createSortGap> | null = null;
  let gapSelector = "";
  let source: HTMLElement | null = null;
  let transfer: DataTransfer | null = null;
  let preview: HTMLElement | null = null;
  let target: Element | null = null;
  let started = false;
  let x = 0, y = 0, startX = 0, startY = 0, pointerId = 0;
  let offsetX = 0, offsetY = 0;
  let suppressClick = false;
  let clickTimer: number | undefined;

  function dispatch(element: Element, type: string): boolean {
    return element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: x, clientY: y }));
  }
  function updateTarget(): void {
    // A reactive list update may replace nodes while a pointer drag is active.
    // Never turn a missing landing slot into a drop at an unrelated raw target.
    if (gap && !gap.intact) { cleanup(); return; }
    const next = document.elementFromPoint(x, y);
    if (next !== target) {
      if (target) dispatch(target, "dragleave");
      if (next) dispatch(next, "dragenter");
      target = next;
    }
    if (target) dispatch(target, "dragover");
    gap?.update(root, x, y);
  }
  function cleanup(): void {
    gap?.restore(); gap = null;
    if (started) suppressClick = true;
    if (started && source) dispatch(source, "dragend");
    preview?.remove();
    source = null; transfer = null; preview = null; target = null; started = false;
    pauseAutoScroll();
  }
  function down(event: PointerEvent): void {
    // Alt preserves native drag-out for destinations outside the page.
    if (event.altKey || event.button !== 0 || (event.pointerType && event.pointerType !== "mouse")) return;
    const element = event.target instanceof Element ? event.target : null;
    const candidate = element?.closest<HTMLElement>(selector);
    if (!candidate || !root.contains(candidate) || candidate.draggable === false) return;
    const collapseButton = element?.closest(".todo-collapse-button");
    const fromCollapseButton = Boolean(collapseButton && candidate.matches(".todo-heading") && candidate.contains(collapseButton));
    if (element?.closest("input, textarea, [contenteditable], button") && !candidate.matches("button") && !fromCollapseButton) return;
    cleanup();
    suppressClick = false;
    source = candidate; pointerId = event.pointerId;
    startX = x = event.clientX; startY = y = event.clientY;
    const surface = candidate.closest<HTMLElement>(".todo-item")
      ?? (candidate.matches(".todo-heading") ? candidate.closest<HTMLElement>(".todo-section") : null)
      ?? (candidate.matches(".quick-tag-heading") ? candidate.closest<HTMLElement>(".quick-tag-group") : null)
      ?? (candidate.matches(".image-group-heading") ? candidate.closest<HTMLElement>(".image-group") : null)
      ?? (candidate.matches(".space-card-head") ? candidate.closest<HTMLElement>(".space-card") : null) ?? candidate;
    const rect = surface.getBoundingClientRect();
    offsetX = startX - rect.left; offsetY = startY - rect.top;
    // Prevent the browser from initiating native drag or selecting heading text.
    if (!fromCollapseButton) event.preventDefault();
  }
  function move(event: PointerEvent): void {
    if (!source || event.pointerId !== pointerId) return;
    x = event.clientX; y = event.clientY;
    if (!started) {
      if (Math.hypot(x - startX, y - startY) < 5) return;
      transfer = new DataTransfer();
      if (!dispatch(source, "dragstart")) { cleanup(); return; }
      started = true;
      const element = source.closest<HTMLElement>(".todo-item")
        ?? (source.matches(".todo-heading") ? source.closest<HTMLElement>(".todo-section") : null)
        ?? (source.matches(".quick-tag-heading") ? source.closest<HTMLElement>(".quick-tag-group") : null)
        ?? (source.matches(".image-group-heading") ? source.closest<HTMLElement>(".image-group") : null)
        ?? (source.matches(".space-card-head") ? source.closest<HTMLElement>(".space-card") : null) ?? source;
      const rect = element.getBoundingClientRect();
      const steps = visibleDragSteps(element);
      if (steps.length) {
        preview = createTodoDragPreview(element, steps);
      } else {
        preview = element.cloneNode(true) as HTMLElement;
        preview.setAttribute("aria-hidden", "true");
        preview.inert = true;
        preview.style.cssText = `position:fixed;z-index:11000;pointer-events:none;width:${rect.width}px;max-height:180px;overflow:hidden;opacity:0.8;margin:0;transform:none;transition:none;animation:none;`;
      }
      if (source.matches(".quick-button")) {
        // The floating clone leaves the compact-mode and workbench ancestors.
        const style = getComputedStyle(element);
        preview.style.minHeight = style.minHeight;
        preview.style.padding = style.padding;
        preview.style.gap = style.gap;
        preview.style.borderRadius = style.borderRadius;
        const content = preview.querySelector<HTMLElement>(".quick-button-content");
        const sourceContent = source.querySelector<HTMLElement>(".quick-button-content");
        if (content && sourceContent) {
          const contentStyle = getComputedStyle(sourceContent);
          content.style.gap = contentStyle.gap;
          content.style.paddingInlineEnd = contentStyle.paddingInlineEnd;
        }

      }
      if (source.matches(".todo-heading, .quick-tag-heading, .image-group-heading, .space-card-head") && element !== source) {
        // Recreate the workbench ancestry so the entire cloned list retains
        // its real styles, including collapsed state, colors and item layout.
        const list = preview;
        list.classList.remove("is-list-dragging", "is-dragging");
        list.querySelector(".quick-tag-heading, .image-group-heading")?.classList.remove("is-dragging");
        // Drop the sticky aurora mask on floating reminder drag previews so no
        // opaque 6px top bleed strip floats above the dragged card.
        const stickyHeader = list.querySelector<HTMLElement>(".todo-heading-sticky");
        if (stickyHeader) {
          stickyHeader.classList.add("is-drag-preview");
          stickyHeader.querySelector<HTMLElement>(".todo-heading")?.style.setProperty("background", "transparent");
        }
        list.style.cssText = element.style.cssText;
        list.style.height = `${rect.height}px`;
        list.style.boxSizing = "border-box";
        const wrapper = document.createElement("div");
        wrapper.className = "workbench-shell";
        wrapper.setAttribute("aria-hidden", "true");
        wrapper.inert = true;
        // Reminder group cards clip their body via .todo-section-surface so the
        // corner overdue badge can sit outside the card bounds without clipping.
        const previewOverflow = source.matches(".todo-heading") ? "visible" : "hidden";
        wrapper.style.cssText = `position:fixed;z-index:11000;pointer-events:none;display:block;width:${rect.width}px;height:${rect.height}px;padding:0;overflow:${previewOverflow};background:transparent;opacity:0.85;margin:0;transform:none;transition:none;animation:none;`;
        const zone = document.createElement("div");
        zone.className = source.matches(".image-group-heading") ? "workbench-zone workbench-zone-assets" : "workbench-zone";
        zone.style.display = "contents";
        const panel = document.createElement("div");
        const originalPanel = source.closest<HTMLElement>(".quick-block, .todo-panel, .space-panel, .image-panel");
        panel.className = originalPanel?.className ?? (source.matches(".todo-heading") ? "todo-panel" : source.matches(".space-card-head") ? "space-panel" : source.matches(".image-group-heading") ? "image-panel" : "quick-block");
        panel.style.display = "contents";
        panel.appendChild(list);
        zone.appendChild(panel);
        wrapper.appendChild(zone);
        const originals = [element, ...element.querySelectorAll<HTMLElement>("*")];
        const clones = [list, ...list.querySelectorAll<HTMLElement>("*")];
        document.body.appendChild(wrapper);
        originals.forEach((original, index) => {
          const clone = clones[index];
          if (!clone) return;
          clone.scrollTop = original.scrollTop;
          clone.scrollLeft = original.scrollLeft;
          if (original instanceof HTMLInputElement && clone instanceof HTMLInputElement) {
            clone.value = original.value;
            clone.checked = original.checked;
          } else if (original instanceof HTMLTextAreaElement && clone instanceof HTMLTextAreaElement) {
            clone.value = original.value;
          }
        });
        preview = wrapper;
      }
      document.body.appendChild(preview);
      const surface = source.closest<HTMLElement>(".todo-item, .todo-section, .quick-button, .quick-tag-group, .image-group, .space-card, .space-tab, .workspace-switcher-item");
      if (surface) {
        gapSelector = '.' + ['todo-item', 'todo-section', 'quick-button', 'quick-tag-group', 'image-group', 'space-card', 'space-tab', 'workspace-switcher-item'].find(name => surface.classList.contains(name));
        gap = createSortGap(surface, gapSelector, steps);
      }
    }
    event.preventDefault();
    if (preview) { preview.style.left = `${x - offsetX}px`; preview.style.top = `${y - offsetY}px`; }
    updateTarget();
  }
  function up(event: PointerEvent): void {
    if (!source || event.pointerId !== pointerId) return;
    if (started) {
      x = event.clientX; y = event.clientY; updateTarget();
      if (!started || !source) return;
      const legacy = source.matches('.space-tab, .workspace-switcher-item');
      const withinRoot = Boolean(target && root.contains(target));
      const directTarget = withinRoot ? gap?.directTarget : null;
      const anchor = directTarget ?? (withinRoot ? (legacy ? gap?.indexTarget() : gap?.anchor) : null);
      const before = gap?.before;
      const container = withinRoot && !directTarget ? gap?.container : null;
      const collapsedTarget = withinRoot ? gap?.collapsedTarget : null;
      const hasGap = Boolean(gap);
      if (hasGap && withinRoot) suppressSortCommitMotion(root);
      gap?.restore(); gap = null;
      if (anchor) {
        const heading = anchor.matches('.todo-section') ? anchor.querySelector('.todo-heading')
          : anchor.matches('.quick-tag-group') ? anchor.querySelector('.quick-tag-heading')
            : anchor.matches('.image-group') ? anchor.querySelector('.image-group-heading')
              : anchor.matches('.space-card') ? anchor.querySelector('.space-card-head') : null;
        const rect = (heading ?? anchor).getBoundingClientRect();
        // Recreate the intended zone after restoring the source changes row positions.
        const edge = anchor.matches('.todo-item') ? 0.125 : 0.25;
        y = rect.top + rect.height * (directTarget ? 0.5 : before ? edge : 1 - edge);
        x = rect.left + rect.width * (before ? 0.25 : 0.75);
        target = anchor.matches('.todo-section') ? anchor.querySelector('.todo-heading') ?? anchor
          : anchor.matches('.quick-tag-group') ? anchor.querySelector('.quick-tag-heading') ?? anchor
            : anchor.matches('.image-group') ? anchor.querySelector('.image-group-heading') ?? anchor
              : anchor.matches('.space-card') ? anchor.querySelector('.space-card-head') ?? anchor : anchor;
      }
      if (container) target = container;
      else if (hasGap && !anchor && target && root.contains(target)) target = null;
      if (collapsedTarget) target = collapsedTarget;
      if (target) dispatch(target, "drop");
      suppressClick = true;
      clickTimer = window.setTimeout(() => { suppressClick = false; }, 0);
    }
    cleanup();
  }
  function cancel(): void { cleanup(); }
  function key(event: KeyboardEvent): void { if (event.key === "Escape") cleanup(); }
  function click(event: MouseEvent): void {
    if (suppressClick) { event.preventDefault(); event.stopImmediatePropagation(); suppressClick = false; }
  }
  function nativeStart(event: DragEvent): void {
    if (source && event.isTrusted) { event.preventDefault(); event.stopImmediatePropagation(); }
  }
  // Cancel selection events instead of changing body's inherited user-select.
  // A global style write invalidates every reminder, action and icon at both
  // ends of a drag, even though pointerdown already prevents native selection.
  function select(event: Event): void { if (started) event.preventDefault(); }
  function wheel(event: WheelEvent): void {
    if (!started) return;
    let container: HTMLElement | null = target instanceof HTMLElement ? target : source;
    while (container) {
      const style = getComputedStyle(container);
      if (container.scrollHeight > container.clientHeight && /auto|scroll/.test(style.overflowY)) break;
      container = container.parentElement;
    }
    if (!container) return;
    event.preventDefault(); event.stopPropagation();
    pauseAutoScroll();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1);
    container.scrollTop = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + delta));
    updateTarget();
  }
  root.addEventListener("pointerdown", down);
  document.addEventListener("selectstart", select);
  root.addEventListener("dragstart", nativeStart, true);
  window.addEventListener("pointermove", move, { passive: false });
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("blur", cancel);
  window.addEventListener("keydown", key);
  window.addEventListener("click", click, true);
  window.addEventListener("wheel", wheel, { capture: true, passive: false });
  return () => {
    cleanup();
    if (clickTimer !== undefined) window.clearTimeout(clickTimer);
    root.removeEventListener("pointerdown", down);
    document.removeEventListener("selectstart", select);
    root.removeEventListener("dragstart", nativeStart, true);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("keydown", key);
    window.removeEventListener("click", click, true);
    window.removeEventListener("wheel", wheel, true);
  };
}
