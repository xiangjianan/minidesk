<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ArrowLeft } from "lucide-vue-next";
import { renderIcon } from "../utils/dropdownIcons";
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
  "data-pip-branch": option.pipBranch ? "true" : undefined,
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
let menuResize: ResizeObserver | undefined;

// PiP windows have no room for adjacent flyouts. Keep a single menu surface.
const backKey = "pip-menu-back";
const path = ref<string[]>([]);
const level = computed(() => {
  let options = organizedOptions.value;
  let parent: DropdownOption | undefined;
  for (const key of path.value) {
    const branch = options.find(item => item.key === key);
    if (!branch?.children) break;
    parent = branch;
    options = branch.children as DropdownOption[];
  }
  return { parent, options };
});
const visibleOptions = computed<DropdownOption[]>(() => {
  if (!getExternalContainer()) return organizedOptions.value;
  const { parent, options } = level.value;
  const rows = options.map(item => item.children?.length
    ? { ...item, children: undefined, pipBranch: true }
    : item);
  if (parent) rows.unshift(
    { key: backKey, label: parent.label, icon: renderIcon(ArrowLeft) },
    { type: "divider", key: "pip-back-divider" },
  );
  return rows;
});

function selectItem(key: string): void {
  if (getExternalContainer()) {
    if (key === backKey) {
      path.value.pop();
      return;
    }
    if (level.value.options.some(item => item.key === key && item.children?.length)) {
      path.value.push(key);
      return;
    }
  }
  emit("select", key);
}

watch(() => [props.x, props.y, props.to] as const, () => { path.value = []; });
watch(() => path.value.length, () => {
  const menu = getExternalContainer()?.querySelector<HTMLElement>(".n-dropdown-menu");
  if (menu) menu.scrollTop = 0;
  scheduleExternalClamp();
});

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
  if (menu && !menuResize && typeof ResizeObserver !== "undefined") {
    menuResize = new ResizeObserver(clampExternalMenu);
    menuResize.observe(menu);
  }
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
  menuResize?.disconnect();
  menuResize = undefined;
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
    if (path.value.length) return selectItem(backKey);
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

  externalCleanup = () => {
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
    :x="resolvedX" :y="resolvedY" :z-index="CONTEXT_MENU_Z_INDEX" :options="visibleOptions"
    :render-label="polishLabels ? renderPolishMenuLabel : undefined"
    :menu-props="hoverMenuProps" :node-props="itemProps"
    @select="selectItem" @clickoutside="(event?: Event) => emit('clickoutside', event)">
    <span class="dropdown-anchor" :style="{ left: `${resolvedX}px`, top: `${resolvedY}px` }" aria-hidden="true" />
  </NDropdown>
</template>
