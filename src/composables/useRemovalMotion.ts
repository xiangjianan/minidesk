import { onBeforeUnmount, onUpdated, watch, type Ref } from "vue";
import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";

// Measure each row within its own list. A moving ancestor or a change in
// scrollTop must never count as a second movement of every child.
function position(row: HTMLElement) {
  const parent = row.parentElement!;
  return { parent, top: row.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop };
}

export function useRemovalMotion(
  panel: Ref<HTMLElement | null>, count: () => number, selector: string,
  { animateInsertions = false } = {},
) {
  let inserting = false;
  const before = new Map<HTMLElement, ReturnType<typeof position>>();
  const running = new WeakMap<HTMLElement, Animation>();
  let root: HTMLElement | null = null;
  const scrollPositions = new Map<HTMLElement, number>();
  const cleanups = new Set<() => void>();
  function clearInsets() {
    for (const cleanup of cleanups) cleanup();
    cleanups.clear();
  }
  onBeforeUnmount(clearInsets);
  watch(count, (next, previous) => {
    const element = panel.value;
    inserting = next > previous;
    if (inserting && !animateInsertions) {
      clearInsets();
      return;
    }
    if (!element || element.matches(".is-sort-committing, .is-focus-morphing")) return;
    root = element;
    for (const scroller of root.querySelectorAll<HTMLElement>(".image-list-scrollbar > .n-scrollbar-container, .quick-buttons-scrollbar > .n-scrollbar-container, .todo-column, .space-card-column")) {
      if (scroller.scrollTop > 0) scrollPositions.set(scroller, scroller.scrollTop);
    }
    if (!inserting) clearInsets();

    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    for (const row of root.querySelectorAll<HTMLElement>(selector)) {
      if (typeof row.animate === "function") before.set(row, position(row));
    }
    for (const row of before.keys()) running.get(row)?.cancel();
  });

  onUpdated(() => {
    if (!root) return;
    const element = root;
    root = null;
    if (inserting) clearInsets();
    // At the end of the list the browser clamps scrollTop as content shrinks.
    // Reserve only the lost scroll range, releasing it as the user scrolls up.
    for (const [scroller, top] of scrollPositions) {
      const lost = Math.min(top - scroller.scrollTop, scroller.clientHeight / 2);
      if (lost <= 0 || !scroller.isConnected) continue;
      const list = scroller.querySelector<HTMLElement>(".image-groups, .quick-tag-groups") ?? scroller;
      const original = list.style.paddingBottom;
      const base = parseFloat(getComputedStyle(list).paddingBottom) || 0;
      const limit = scroller.scrollTop;
      const cleanup = () => {
        list.style.paddingBottom = original;
        scroller.removeEventListener("scroll", release);
        cleanups.delete(cleanup);
      };
      let remaining = lost;
      const release = () => {
        remaining = Math.min(remaining, scroller.scrollTop - limit);
        if (remaining <= 0) cleanup();
        else list.style.paddingBottom = `${base + remaining}px`;
      };
      list.style.paddingBottom = `${base + lost}px`;
      scroller.scrollTop = top;
      scroller.addEventListener("scroll", release, { passive: true });
      cleanups.add(cleanup);
    }
    scrollPositions.clear();
    const moves = new Map<HTMLElement, number>();
    for (const [row, old] of before) {
      if (row.parentElement !== old.parent || !row.isConnected) continue;
      const distance = old.top - position(row).top;
      if (inserting ? distance < -0.5 : distance > 0.5) moves.set(row, distance);
    }
    if (inserting && before.size) {
      for (const row of element.querySelectorAll<HTMLElement>(selector)) {
        if (before.has(row)) continue;
        row.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE });
      }
    }
    before.clear();
    for (const [row, distance] of moves) {
      running.set(row, row.animate(
        [{ transform: `translateY(${distance}px)` }, { transform: "translateY(0)" }],
        { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE },
      ));
    }
  });
  return () => root !== null;
}
