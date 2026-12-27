import { nextTick } from "vue";
import { MOTION_CLEANUP_BUFFER_MS, MOTION_DURATION_MEDIUM } from "../state/motion";

export const STICKY_COLLAPSE_CLEANUP_MS = MOTION_DURATION_MEDIUM + MOTION_CLEANUP_BUFFER_MS;

export interface StickyCollapseParams {
  scrollContainer: HTMLElement | null | undefined;
  card: HTMLElement | null | undefined;
  /** Use the visible heading edge when the sticky inset is nonzero. */
  stickyHeading?: HTMLElement | null;
  /** First in-flow child inside the `overflow: hidden` grid clip box. */
  body: HTMLElement | null | undefined;
  /** Optional clip box holding the body (plus siblings like an add-row) to measure full scrollable body height. */
  contentBox?: HTMLElement | null | undefined;
  /** Optional callback to mirror `marginTop` into reactive `:style` bindings during the collapse transition. */
  onOffsetChange?: (offsetPx: number | null) => void;
}

/**
 * Coordinates collapsing a card whose sticky header is pinned at the top of its scroll container:
 * 1. Clips the already-scrolled-past portion of the body via negative `marginTop` and aligns
 *    `scrollTop` to the card's top edge in the same frame (zero downward jump).
 * 2. Lets the CSS Grid collapse pull lower cards upward while the header stays pinned at top;
 *    if lower content hits the bottom of the viewport, the browser naturally lowers `scrollTop`
 *    in lockstep so the header glides downward smoothly.
 */
export function createStickyCollapseController() {
  const timers = new Map<string, number>();
  const cleanups = new Map<string, () => void>();

  function clear(key: string): void {
    const timer = timers.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.delete(key);
    }
    const cleanup = cleanups.get(key);
    if (cleanup) {
      cleanups.delete(key);
      cleanup();
    }
  }

  function prepare(key: string, params: StickyCollapseParams): boolean {
    clear(key);
    const { scrollContainer, card, body, contentBox, onOffsetChange } = params;
    if (!scrollContainer || !card) return false;
    const pinnedTop = (params.stickyHeading ?? scrollContainer).getBoundingClientRect().top;
    const cardRect = card.getBoundingClientRect();
    const scrolledPast = pinnedTop - cardRect.top;
    if (scrolledPast <= 0.5) return false;

    const targetScrollTop = Math.max(0, Math.floor(scrollContainer.scrollTop - scrolledPast));
    const measuredHeight = contentBox?.getBoundingClientRect().height || body?.getBoundingClientRect().height || 0;
    const marginOffset = measuredHeight > 0 ? Math.min(Math.round(scrolledPast), Math.round(measuredHeight)) : 0;

    if (body && marginOffset > 0) {
      onOffsetChange?.(marginOffset);
      body.style.marginTop = `-${marginOffset}px`;
      const cleanup = () => {
        body.style.marginTop = "";
        onOffsetChange?.(null);
      };
      cleanups.set(key, cleanup);
      timers.set(
        key,
        window.setTimeout(() => {
          timers.delete(key);
          cleanups.delete(key);
          cleanup();
        }, STICKY_COLLAPSE_CLEANUP_MS),
      );
    }

    scrollContainer.scrollTop = targetScrollTop;
    void card.offsetHeight;
    void nextTick(() => {
      if (scrollContainer.isConnected && scrollContainer.scrollTop > targetScrollTop) {
        scrollContainer.scrollTop = targetScrollTop;
      }
    });
    return true;
  }

  function dispose(): void {
    for (const timer of timers.values()) window.clearTimeout(timer);
    timers.clear();
    cleanups.clear();
  }

  return { prepare, clear, dispose };
}
