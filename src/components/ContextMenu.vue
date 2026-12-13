<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { NDropdown } from "naive-ui";
import type { DropdownOption } from "naive-ui";
import { createMenuAim, menuAimProps } from "../utils/menuAim";
import { isImeComposing } from "../utils/ime";
import {
  clampMenuPositionToViewport,
  CONTEXT_MENU_Z_INDEX,
  organizeContextMenu,
  renderPolishMenuLabel,
} from "../utils/contextMenu";

const EXTERNAL_VIEWPORT_MARGIN = 8;

const props = defineProps<{ x: number; y: number; options: DropdownOption[]; polishLabels?: boolean; to?: string | HTMLElement }>();
const emit = defineEmits<{ select: [key: string]; clickoutside: [event?: Event]; mouseenter: []; mouseleave: [] }>();
const aim = createMenuAim();
const { menuProps, nodeProps } = menuAimProps(aim);
const hoverMenuProps = () => ({ ...menuProps(), role: "menu", onMouseenter: () => emit("mouseenter"), onMouseleave: () => emit("mouseleave") }) as unknown as Record<string, string>;
const itemProps = (option: DropdownOption) => ({
  ...nodeProps(),
  role: "menuitem",
  "aria-disabled": option.disabled ? "true" as const : undefined,
  "aria-haspopup": option.children?.length ? "menu" as const : undefined,
});
const organizedOptions = computed(() => organizeContextMenu(props.options));

function getInitialExternalPosition(): { x: number; y: number } {
  const container = getExternalContainer();
  if (!container) return { x: props.x, y: props.y };
  const { width, height } = getViewportSize(container.ownerDocument);
  if (width <= 0 || height <= 0) return { x: props.x, y: props.y };
  return clampMenuPositionToViewport(props.x, props.y, 180, 220, width, height, EXTERNAL_VIEWPORT_MARGIN);
}

const initialPosition = getInitialExternalPosition();
const resolvedX = ref(initialPosition.x);
const resolvedY = ref(initialPosition.y);

function getExternalContainer(): HTMLElement | null {
  const target = props.to;
  if (!target || typeof target === "string") return null;
  const ownerDoc = target.ownerDocument;
  if (!ownerDoc || ownerDoc === document) return null;
  return target;
}

function getViewportSize(doc: Document): { width: number; height: number } {
  const win = doc.defaultView;
  return {
    width: win?.innerWidth || doc.documentElement?.clientWidth || 0,
    height: win?.innerHeight || doc.documentElement?.clientHeight || 0,
  };
}

let clampFrame = 0;
let clampingSubmenus = false;

function clampExternalSubmenus(container: HTMLElement, viewportWidth: number, viewportHeight: number): void {
  if (clampingSubmenus || viewportWidth <= 0 || viewportHeight <= 0) return;
  clampingSubmenus = true;
  try {
    const followers = Array.from(container.querySelectorAll<HTMLElement>(".v-binder-follower-content"));
    // Index 0 is the root dropdown managed via resolvedX / resolvedY; clamp any nested submenu popovers.
    for (let index = 1; index < followers.length; index += 1) {
      const follower = followers[index];
      const menu = follower.querySelector<HTMLElement>(".n-dropdown-menu");
      if (!menu) continue;
      follower.style.left = "";
      follower.style.top = "";
      const rect = menu.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      let shiftX = 0;
      let shiftY = 0;
      if (rect.right > viewportWidth - EXTERNAL_VIEWPORT_MARGIN) {
        shiftX = viewportWidth - EXTERNAL_VIEWPORT_MARGIN - rect.right;
      }
      if (rect.left + shiftX < EXTERNAL_VIEWPORT_MARGIN) {
        shiftX = EXTERNAL_VIEWPORT_MARGIN - rect.left;
      }
      if (rect.bottom > viewportHeight - EXTERNAL_VIEWPORT_MARGIN) {
        shiftY = viewportHeight - EXTERNAL_VIEWPORT_MARGIN - rect.bottom;
      }
      if (rect.top + shiftY < EXTERNAL_VIEWPORT_MARGIN) {
        shiftY = EXTERNAL_VIEWPORT_MARGIN - rect.top;
      }
      if (shiftX !== 0) follower.style.left = `${Math.round(shiftX)}px`;
      if (shiftY !== 0) follower.style.top = `${Math.round(shiftY)}px`;
    }
  } finally {
    clampingSubmenus = false;
  }
}

function clampExternalMenu(): void {
  const container = getExternalContainer();
  if (!container) {
    resolvedX.value = props.x;
    resolvedY.value = props.y;
    return;
  }
  const doc = container.ownerDocument;
  const { width: viewportWidth, height: viewportHeight } = getViewportSize(doc);
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    resolvedX.value = props.x;
    resolvedY.value = props.y;
    return;
  }
  const menu = container.querySelector<HTMLElement>(".n-dropdown-menu");
  const rect = menu?.getBoundingClientRect();
  const menuWidth = rect && rect.width > 0 ? rect.width : 180;
  const menuHeight = rect && rect.height > 0 ? rect.height : 220;
  const clamped = clampMenuPositionToViewport(
    props.x,
    props.y,
    menuWidth,
    menuHeight,
    viewportWidth,
    viewportHeight,
    EXTERNAL_VIEWPORT_MARGIN,
  );
  resolvedX.value = clamped.x;
  resolvedY.value = clamped.y;
  clampExternalSubmenus(container, viewportWidth, viewportHeight);
}

function scheduleExternalClamp(): void {
  const container = getExternalContainer();
  if (!container) {
    resolvedX.value = props.x;
    resolvedY.value = props.y;
    return;
  }
  void nextTick(() => {
    clampExternalMenu();
    const targetWin = container.ownerDocument.defaultView ?? window;
    if (clampFrame) targetWin.cancelAnimationFrame?.(clampFrame);
    if (typeof targetWin.requestAnimationFrame === "function") {
      clampFrame = targetWin.requestAnimationFrame(() => {
        clampFrame = 0;
        clampExternalMenu();
      });
    }
  });
}

let externalCleanup: (() => void) | undefined;

function teardownExternalListeners(): void {
  externalCleanup?.();
  externalCleanup = undefined;
}

function setupMenuListeners(): void {
  teardownExternalListeners();
  const container = getExternalContainer();
  const targetDoc = container?.ownerDocument ?? document;
  // Dismiss only the menu, leaving the editor and any fullscreen group in place.
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || event.defaultPrevented || isImeComposing(event)) return;
    event.preventDefault();
    event.stopPropagation();
    emit("clickoutside", event);
  };
  targetDoc.addEventListener("keydown", handleKeyDown, true);
  if (!container) {
    externalCleanup = () => targetDoc.removeEventListener("keydown", handleKeyDown, true);
    return;
  }
  const targetWin = targetDoc.defaultView;

  const handlePointerDown = (event: Event): void => {
    const rawTarget = event.target as (Element & { closest?: (selector: string) => Element | null }) | null;
    if (rawTarget && typeof rawTarget.closest === "function") {
      if (rawTarget.closest(".n-dropdown-menu, .v-binder-follower-content, .selection-toolbar")) return;
    }
    emit("clickoutside", event);
  };

  const handleWindowBlur = (event: Event): void => {
    emit("clickoutside", event);
  };

  const handleWindowResize = (): void => {
    clampExternalMenu();
  };

  targetDoc.addEventListener("pointerdown", handlePointerDown, true);
  targetDoc.addEventListener("mousedown", handlePointerDown, true);
  targetWin?.addEventListener("blur", handleWindowBlur);
  targetWin?.addEventListener("resize", handleWindowResize);

  let observer: MutationObserver | undefined;
  if (typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => {
      if (clampingSubmenus) return;
      const { width, height } = getViewportSize(targetDoc);
      clampExternalSubmenus(container, width, height);
    });
    observer.observe(container, { childList: true, subtree: true });
  }

  externalCleanup = () => {
    observer?.disconnect();
    targetDoc.removeEventListener("pointerdown", handlePointerDown, true);
    targetDoc.removeEventListener("mousedown", handlePointerDown, true);
    targetDoc.removeEventListener("keydown", handleKeyDown, true);
    targetWin?.removeEventListener("blur", handleWindowBlur);
    targetWin?.removeEventListener("resize", handleWindowResize);
    if (clampFrame) {
      (targetWin ?? window).cancelAnimationFrame?.(clampFrame);
      clampFrame = 0;
    }
  };
}

watch(
  () => [props.x, props.y, props.options, props.to] as const,
  ([nextX, nextY], prev) => {
    if (prev[3] !== props.to) setupMenuListeners();
    if (!getExternalContainer()) {
      resolvedX.value = nextX;
      resolvedY.value = nextY;
    } else {
      scheduleExternalClamp();
    }
  },
);

onMounted(() => {
  aim.start();
  setupMenuListeners();
  scheduleExternalClamp();
});

onBeforeUnmount(() => {
  teardownExternalListeners();
  aim.stop();
});
</script>

<template>
  <NDropdown placement="bottom-start" trigger="manual" :show="true" :to="props.to"
    :x="resolvedX" :y="resolvedY" :z-index="CONTEXT_MENU_Z_INDEX" :options="organizedOptions"
    :render-label="polishLabels ? renderPolishMenuLabel : undefined"
    :menu-props="hoverMenuProps" :node-props="itemProps"
    @select="(key: string) => emit('select', key)" @clickoutside="(event?: Event) => emit('clickoutside', event)">
    <span class="dropdown-anchor" :style="{ left: `${resolvedX}px`, top: `${resolvedY}px` }" aria-hidden="true" />
  </NDropdown>
</template>
