import { nextTick, ref } from "vue";
import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";

export interface GroupFocusMorphConfig {
  getPanel: () => HTMLElement | null;
  getStage: () => HTMLElement | null;
  findCard: (id: string) => HTMLElement | null;
  cardAttr: string;
  getScrollContainers: () => HTMLElement[];
  headSelector: string;
  cornerBadgeSelector?: string;
  titleSelector: string;
  dotSelector: string;
  chevronSelector: string;
  exitFocusSelector?: string;
  actionsSelectors: string[];
  scrollSyncSelector?: string;
}

interface HeaderMorphMetrics {
  headRect: DOMRect;
  titleOffsetX: number | null;
  dotOffsetX: number | null;
  actionOffsetsRight: Map<string, number>;
  chevron: HTMLElement | null;
  chevronRect: DOMRect | null;
}

function prefersReducedMotion(): boolean {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function computeCardMorphGeometry(cardRect: DOMRect, focusRect: DOMRect) {
  const clampedW = Math.min(cardRect.width, focusRect.width);
  const clampedH = Math.min(cardRect.height, focusRect.height);
  const clampedLeft = Math.max(focusRect.left, Math.min(cardRect.left, focusRect.right - clampedW));
  const clampedTop = Math.max(focusRect.top, Math.min(cardRect.top, focusRect.bottom - clampedH));
  return {
    dx: clampedLeft - focusRect.left,
    dy: clampedTop - focusRect.top,
    rightInset: Math.max(0, focusRect.width - clampedW),
    bottomInset: Math.max(0, focusRect.height - clampedH),
  };
}

export function createGroupFocusMorph(config: GroupFocusMorphConfig) {
  const isMorphing = ref(false);
  let generation = 0;
  const overlays = new Set<HTMLElement>();
  const animations = new Set<Animation>();
  const cleanups = new Set<() => void>();
  let savedScrollTops: number[] = [];

  function cleanup(): void {
    generation++;
    for (const animation of animations) animation.cancel();
    animations.clear();
    for (const overlay of overlays) overlay.remove();
    overlays.clear();
    for (const restore of cleanups) restore();
    cleanups.clear();
    isMorphing.value = false;
  }

  function trackAnimation(animation: Animation): Animation {
    animations.add(animation);
    const remove = () => { animations.delete(animation); };
    animation.addEventListener?.("finish", remove, { once: true });
    animation.addEventListener?.("cancel", remove, { once: true });
    return animation;
  }

  function syncClonedScrollPositions(source: HTMLElement, clone: HTMLElement): void {
    const selector = config.scrollSyncSelector ?? ".n-scrollbar-container, .todo-column, .image-group-clip, .quick-tag-clip, .todo-list-scrollbar";
    const originals = source.querySelectorAll<HTMLElement>(selector);
    const copies = clone.querySelectorAll<HTMLElement>(selector);
    const count = Math.min(originals.length, copies.length);
    for (let i = 0; i < count; i++) {
      if (originals[i].scrollTop > 0) copies[i].scrollTop = originals[i].scrollTop;
    }
    if (source.scrollTop > 0) clone.scrollTop = source.scrollTop;
  }

  function createVisualOverlay(
    root: HTMLElement,
    source: HTMLElement,
    sourceRect: DOMRect,
    panelRect: DOMRect,
    zIndex: string,
    role: "backdrop" | "focus",
  ): HTMLElement {
    const overlay = source.cloneNode(true) as HTMLElement;
    overlay.inert = true;
    overlay.setAttribute("aria-hidden", "true");
    overlay.dataset.focusMorphOverlay = role;
    overlay.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    overlay.querySelectorAll<HTMLElement>(".n-scrollbar-rail").forEach((el) => el.remove());
    Object.assign(overlay.style, {
      position: "absolute",
      left: `${sourceRect.left - panelRect.left}px`,
      top: `${sourceRect.top - panelRect.top}px`,
      width: `${sourceRect.width}px`,
      height: `${sourceRect.height}px`,
      margin: "0",
      pointerEvents: "none",
      zIndex,
    });
    root.appendChild(overlay);
    syncClonedScrollPositions(source, overlay);
    overlays.add(overlay);
    return overlay;
  }

  function captureHeaderMetrics(container: HTMLElement, containerRect: DOMRect): HeaderMorphMetrics {
    const head = container.querySelector<HTMLElement>(config.headSelector);
    const measuredHeadRect = head?.getBoundingClientRect();
    const headRect = measuredHeadRect && measuredHeadRect.width > 0 ? measuredHeadRect : containerRect;
    const titleRect = head?.querySelector<HTMLElement>(config.titleSelector)?.getBoundingClientRect();
    const dotRect = head?.querySelector<HTMLElement>(config.dotSelector)?.getBoundingClientRect();
    const chevron = head?.querySelector<HTMLElement>(config.chevronSelector) ?? null;
    const chevronRect = chevron?.getBoundingClientRect() ?? null;
    const actionOffsetsRight = new Map<string, number>();
    for (const selector of config.actionsSelectors) {
      const actionRect = head?.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
      if (actionRect && actionRect.width > 0) {
        actionOffsetsRight.set(selector, actionRect.right - headRect.left);
      }
    }
    return {
      headRect,
      titleOffsetX: titleRect && titleRect.width > 0 ? titleRect.left - headRect.left : null,
      dotOffsetX: dotRect && dotRect.width > 0 ? dotRect.left - headRect.left : null,
      actionOffsetsRight,
      chevron,
      chevronRect: chevronRect && chevronRect.width > 0 ? chevronRect : null,
    };
  }

  function animateHeader(
    head: HTMLElement | null,
    cardMetrics: HeaderMorphMetrics,
    focusMetrics: HeaderMorphMetrics,
    direction: "enter" | "exit",
    options: KeyframeAnimationOptions,
  ): void {
    if (!head) return;
    const animateShiftX = (selector: string, deltaX: number | null) => {
      if (deltaX === null || Math.abs(deltaX) <= 0.5) return;
      const el = head.querySelector<HTMLElement>(selector);
      if (!el || typeof el.animate !== "function") return;
      const frames = direction === "enter"
        ? [{ transform: `translateX(${deltaX}px)` }, { transform: "translateX(0px)" }]
        : [{ transform: "translateX(0px)" }, { transform: `translateX(${deltaX}px)` }];
      trackAnimation(el.animate(frames, options));
    };

    animateShiftX(
      config.titleSelector,
      cardMetrics.titleOffsetX !== null && focusMetrics.titleOffsetX !== null
        ? cardMetrics.titleOffsetX - focusMetrics.titleOffsetX
        : null,
    );
    animateShiftX(
      config.dotSelector,
      cardMetrics.dotOffsetX !== null && focusMetrics.dotOffsetX !== null
        ? cardMetrics.dotOffsetX - focusMetrics.dotOffsetX
        : null,
    );
    for (const selector of config.actionsSelectors) {
      const cardRight = cardMetrics.actionOffsetsRight.get(selector);
      const focusRight = focusMetrics.actionOffsetsRight.get(selector);
      if (cardRight !== undefined && focusRight !== undefined) {
        const deltaX = cardRight - focusRight;
        if (Math.abs(deltaX) > 0.5) {
          const el = head.querySelector<HTMLElement>(selector);
          if (el && typeof el.animate === "function") {
            const frames = direction === "enter"
              ? [{ transform: `translateX(${deltaX}px)` }, { transform: "translateX(0px)" }]
              : [{ transform: "translateX(0px)" }, { transform: `translateX(${deltaX}px)` }];
            trackAnimation(el.animate(frames, { ...options, fill: "forwards" }));
          }
        }
      }
    }

    if (config.exitFocusSelector) {
      const exitBtn = head.querySelector<HTMLElement>(config.exitFocusSelector);
      if (exitBtn && typeof exitBtn.animate === "function") {
        const exitFrames = direction === "enter"
          ? [{ opacity: 0, transform: "scale(0.82)" }, { opacity: 1, transform: "scale(1)" }]
          : [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.82)" }];
        // The live button is reused after exit. Only the departing overlay
        // should retain its last frame, so CSS can hide the idle button.
        trackAnimation(exitBtn.animate(exitFrames, { ...options, fill: direction === "enter" ? "backwards" : "both" }));
      }
    }

    if (cardMetrics.chevron && cardMetrics.chevronRect) {
      const chevronClone = cardMetrics.chevron.cloneNode(true) as HTMLElement;
      chevronClone.inert = true;
      chevronClone.setAttribute("aria-hidden", "true");
      chevronClone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      Object.assign(chevronClone.style, {
        position: "absolute",
        left: `${cardMetrics.chevronRect.left - cardMetrics.headRect.left}px`,
        top: `${cardMetrics.chevronRect.top - cardMetrics.headRect.top}px`,
        width: `${cardMetrics.chevronRect.width}px`,
        height: `${cardMetrics.chevronRect.height}px`,
        margin: "0",
        pointerEvents: "none",
      });
      head.appendChild(chevronClone);
      overlays.add(chevronClone);
      if (typeof chevronClone.animate === "function") {
        const chevronFrames = direction === "enter"
          ? [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.85)" }]
          : [{ opacity: 0, transform: "scale(0.85)" }, { opacity: 1, transform: "scale(1)" }];
        trackAnimation(chevronClone.animate(chevronFrames, options));
      }
    }
  }

  function animateCard(
    card: HTMLElement,
    { dx, dy, rightInset, bottomInset }: ReturnType<typeof computeCardMorphGeometry>,
    direction: "enter" | "exit",
    options: KeyframeAnimationOptions,
  ): Animation {
    const badge = config.cornerBadgeSelector ? card.querySelector<HTMLElement>(config.cornerBadgeSelector) : null;
    // Match the reminder card's top clearance and keep the badge on the
    // moving right edge when expanding a column into the full panel.
    const radius = "var(--desk-card-radius, 14px)";
    const clip = (right: number, bottom: number) => badge
      ? `inset(-8px ${right}px ${bottom}px 0px round 0 0 ${radius} ${radius})`
      : `inset(0px ${right}px ${bottom}px 0px round ${radius})`;
    if (badge && rightInset > 0) {
      const shifts = [{ transform: `translateX(-${rightInset}px)` }, { transform: "translateX(0px)" }];
      trackAnimation(badge.animate(direction === "enter" ? shifts : shifts.reverse(), options));
    }
    const frames = [
      { transform: `translate(${dx}px, ${dy}px)`, clipPath: clip(rightInset, bottomInset) },
      { transform: "translate(0px, 0px)", clipPath: clip(0, 0) },
    ];
    return trackAnimation(card.animate(direction === "enter" ? frames : frames.reverse(), options));
  }

  function enter(id: string, applyState: () => void): void {
    cleanup();
    const root = config.getPanel();
    const stage = config.getStage();
    const sourceCard = config.findCard(id);
    const panelRect = root?.getBoundingClientRect();
    const stageRect = stage?.getBoundingClientRect();
    const sourceRect = sourceCard?.getBoundingClientRect();

    savedScrollTops = config.getScrollContainers().map((el) => el.scrollTop);

    const canMorph = Boolean(
      root
      && sourceCard
      && panelRect
      && sourceRect
      && panelRect.width > 0
      && sourceRect.width > 0
      && sourceRect.height > 0
      && !prefersReducedMotion(),
    );
    const cardMetrics = canMorph && sourceCard && sourceRect
      ? captureHeaderMetrics(sourceCard, sourceRect)
      : null;
    let backdropGhost: HTMLElement | null = null;
    if (canMorph && root && stage && stageRect && panelRect && stageRect.width > 0 && stageRect.height > 0) {
      backdropGhost = createVisualOverlay(root, stage, stageRect, panelRect, "6", "backdrop");
      const ghostCard = Array.from(backdropGhost.querySelectorAll<HTMLElement>(`[${config.cardAttr}]`))
        .find((el) => el.getAttribute(config.cardAttr) === id);
      if (ghostCard) ghostCard.style.visibility = "hidden";
    }

    if (canMorph) isMorphing.value = true;
    const gen = generation;
    applyState();

    if (!canMorph || !sourceRect || !cardMetrics) return;
    void nextTick(() => {
      if (gen !== generation) return;
      for (const container of config.getScrollContainers()) {
        if (container.scrollTop !== 0) container.scrollTop = 0;
      }
      const liveStage = config.getStage();
      const focusCard = config.findCard(id);
      const targetRect = focusCard?.getBoundingClientRect();
      if (!focusCard || !targetRect || targetRect.width <= 0 || targetRect.height <= 0 || typeof focusCard.animate !== "function") {
        cleanup();
        return;
      }

      if (liveStage) {
        const prevStageZIndex = liveStage.style.zIndex;
        liveStage.style.zIndex = "7";
        cleanups.add(() => { liveStage.style.zIndex = prevStageZIndex; });
      }
      const prevZIndex = focusCard.style.zIndex;
      focusCard.style.zIndex = "7";
      cleanups.add(() => { focusCard.style.zIndex = prevZIndex; });

      const options: KeyframeAnimationOptions = { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE };
      const geometry = computeCardMorphGeometry(sourceRect, targetRect);
      const focusMetrics = captureHeaderMetrics(focusCard, targetRect);
      animateHeader(
        focusCard.querySelector<HTMLElement>(config.headSelector),
        cardMetrics,
        focusMetrics,
        "enter",
        options,
      );

      if (backdropGhost && typeof backdropGhost.animate === "function") {
        trackAnimation(backdropGhost.animate(
          [
            { opacity: 1, transform: "scale(1)" },
            { opacity: 0, transform: "scale(0.985)" },
          ],
          options,
        ));
      }

      const primary = animateCard(focusCard, geometry, "enter", options);
      const finish = () => {
        if (gen === generation) cleanup();
      };
      primary.onfinish = finish;
      primary.oncancel = finish;
    });
  }

  function exit(id: string | null, applyState: () => void): void {
    cleanup();
    const root = config.getPanel();
    const focusCard = id ? config.findCard(id) : null;
    const panelRect = root?.getBoundingClientRect();
    const focusRect = focusCard?.getBoundingClientRect();
    const canMorph = Boolean(
      id
      && root
      && focusCard
      && panelRect
      && focusRect
      && panelRect.width > 0
      && focusRect.width > 0
      && focusRect.height > 0
      && !prefersReducedMotion(),
    );
    const focusMetrics = canMorph && focusCard && focusRect
      ? captureHeaderMetrics(focusCard, focusRect)
      : null;
    let focusGhost: HTMLElement | null = null;
    if (canMorph && root && focusCard && panelRect && focusRect) {
      focusGhost = createVisualOverlay(root, focusCard, focusRect, panelRect, "7", "focus");
    }

    if (canMorph) isMorphing.value = true;
    const gen = generation;
    applyState();

    void nextTick(() => {
      const containers = config.getScrollContainers();
      for (let i = 0; i < Math.min(containers.length, savedScrollTops.length); i++) {
        if (containers[i].scrollTop !== savedScrollTops[i]) {
          containers[i].scrollTop = savedScrollTops[i];
        }
      }
      savedScrollTops = [];

      if (!canMorph || gen !== generation || !id || !focusRect || !focusGhost || !focusMetrics) return;
      const stage = config.getStage();
      const targetCard = config.findCard(id);
      const cardRect = targetCard?.getBoundingClientRect();
      if (!targetCard || !cardRect || cardRect.width <= 0 || cardRect.height <= 0 || typeof focusGhost.animate !== "function") {
        cleanup();
        return;
      }

      const prevVisibility = targetCard.style.visibility;
      targetCard.style.visibility = "hidden";
      cleanups.add(() => { targetCard.style.visibility = prevVisibility; });

      const options: KeyframeAnimationOptions = { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE };
      const geometry = computeCardMorphGeometry(cardRect, focusRect);
      const cardMetrics = captureHeaderMetrics(targetCard, cardRect);
      animateHeader(
        focusGhost.querySelector<HTMLElement>(config.headSelector),
        cardMetrics,
        focusMetrics,
        "exit",
        options,
      );

      if (stage && typeof stage.animate === "function") {
        trackAnimation(stage.animate(
          [
            { opacity: 0, transform: "scale(0.985)" },
            { opacity: 1, transform: "scale(1)" },
          ],
          options,
        ));
      }

      const primary = animateCard(focusGhost, geometry, "exit", options);
      const finish = () => {
        if (gen === generation) cleanup();
      };
      primary.onfinish = finish;
      primary.oncancel = finish;
    });
  }

  return {
    isMorphing,
    enter,
    exit,
    cleanup,
  };
}
