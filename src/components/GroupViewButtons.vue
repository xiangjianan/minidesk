<script setup lang="ts">
import { computed, ref } from "vue";
import { NIcon } from "naive-ui";
import { Maximize2, Minimize2, PictureInPicture2 } from "lucide-vue-next";
import { getUiText } from "../state/i18n";
import type { AppLanguage } from "../types";

const props = defineProps<{
  kind: "image-group" | "quick-tag" | "todo-list";
  language: AppLanguage;
  focused: boolean;
  pipSupported?: boolean;
  poppedOut?: boolean;
}>();
const emit = defineEmits<{ focus: []; pip: [] }>();
const ui = computed(() => getUiText(props.language));
const pipLabel = computed(() => props.poppedOut ? ui.value.space.returnFromPopOut : ui.value.space.popOut);
const focusLabel = computed(() => props.focused ? ui.value.common.exitFullscreen : ui.value.common.fullscreen);
const suppressHover = ref(false);
</script>

<template>
  <button
    v-if="pipSupported"
    type="button"
    class="group-pip-button icon-button"
    :class="{ 'is-pip-active': poppedOut }"
    :aria-label="pipLabel"
    :aria-pressed="poppedOut"
    :title="pipLabel"
    @mousedown.prevent
    @click.stop="emit('pip')"
    @dblclick.stop
  >
    <NIcon :component="PictureInPicture2" />
  </button>
  <button
    type="button"
    :class="[`${kind === 'todo-list' ? 'todo-heading' : kind}-focus-button`, 'icon-button', { 'is-hover-suppressed': suppressHover }]"
    :data-testid="`${kind}-${focused ? 'exit-focus' : 'focus-button'}`"
    :aria-label="focusLabel"
    :title="focusLabel"
    @mousedown.prevent
    @click.stop="suppressHover = focused; emit('focus')"
    @pointermove="($event.movementX || $event.movementY) && (suppressHover = false)"
    @dblclick.stop
  >
    <NIcon :component="focused ? Minimize2 : Maximize2" />
  </button>
</template>
