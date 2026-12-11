<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount } from "vue";
import { NDropdown } from "naive-ui";
import type { DropdownOption } from "naive-ui";
import { createMenuAim, menuAimProps } from "../utils/menuAim";
import { CONTEXT_MENU_Z_INDEX, organizeContextMenu, renderPolishMenuLabel } from "../utils/contextMenu";
const props = defineProps<{ x: number; y: number; options: DropdownOption[]; polishLabels?: boolean; to?: string | HTMLElement | false }>();
const emit = defineEmits<{ select: [key: string]; clickoutside: [event?: Event]; mouseenter: []; mouseleave: [] }>();
const aim = createMenuAim();
const { menuProps, nodeProps } = menuAimProps(aim);
onMounted(aim.start);
onBeforeUnmount(aim.stop);
const hoverMenuProps = () => ({ ...menuProps(), onMouseenter: () => emit("mouseenter"), onMouseleave: () => emit("mouseleave") }) as unknown as Record<string, string>;
const organizedOptions = computed(() => organizeContextMenu(props.options));
</script>

<template>
  <NDropdown placement="bottom-start" trigger="manual" :show="true" :to="props.to"
    :x="x" :y="y" :z-index="CONTEXT_MENU_Z_INDEX" :options="organizedOptions"
    :render-label="polishLabels ? renderPolishMenuLabel : undefined"
    :menu-props="hoverMenuProps" :node-props="nodeProps"
    @select="(key: string) => emit('select', key)" @clickoutside="(event?: Event) => emit('clickoutside', event)">
    <span class="dropdown-anchor" :style="{ left: `${x}px`, top: `${y}px` }" aria-hidden="true" />
  </NDropdown>
</template>
