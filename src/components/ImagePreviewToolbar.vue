<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { NIcon } from "naive-ui";
import { ChevronDown, ChevronUp, CircleHelp, Copy, Pencil, Trash2, X, ZoomIn, ZoomOut } from "lucide-vue-next";
import { getUiText } from "../state/i18n";
import { MAX_SCALE, MIN_SCALE, ZOOM_STEP } from "../composables/useImageTransform";
import type { AppLanguage } from "../types";

const props = withDefaults(defineProps<{
  language?: AppLanguage;
  scale: number;
  canNavigatePrevious: boolean;
  canNavigateNext: boolean;
  canEdit?: boolean;
}>(), { language: "zh", canEdit: true });
const emit = defineEmits<{ navigate: [direction: number]; zoom: [delta: number]; copy: []; edit: []; delete: [event: MouseEvent]; close: [] }>();
const uiText = computed(() => getUiText(props.language));
const helpOpen = ref(false);
const helpButton = ref<HTMLButtonElement | null>(null);
const helpPanel = ref<HTMLElement | null>(null);

function closeHelpOnOutsideClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Node) || helpButton.value?.contains(target) || helpPanel.value?.contains(target)) return;
  helpOpen.value = false;
}

onMounted(() => document.addEventListener("click", closeHelpOnOutsideClick, true));
onUnmounted(() => document.removeEventListener("click", closeHelpOnOutsideClick, true));
</script>

<template>
  <div class="preview-actions image-preview-actions" role="toolbar" aria-orientation="vertical" :aria-label="uiText.preview.help" @keydown.enter.stop>
    <div class="preview-toolbar-group">
    <button
      type="button"
      class="preview-toolbar-button is-close"
      :aria-label="uiText.preview.close"
      @click.stop.prevent="emit('close')"
      @keydown.enter.stop.prevent="emit('close')"
      @keydown.space.stop.prevent="emit('close')"
    >
      <NIcon size="18">
        <X />
      </NIcon>
    </button>
    <div class="preview-toolbar-divider" role="separator" aria-orientation="horizontal"></div>
    <button type="button" class="preview-toolbar-button preview-zoom-button is-zoom-in" :disabled="scale >= MAX_SCALE" :aria-label="uiText.preview.zoomIn" :title="uiText.preview.zoomIn" @click.stop.prevent="emit('zoom', ZOOM_STEP)">
      <NIcon size="18">
        <ZoomIn />
      </NIcon>
    </button>
    <button type="button" class="preview-toolbar-button preview-zoom-button is-zoom-out" :disabled="scale <= MIN_SCALE" :aria-label="uiText.preview.zoomOut" :title="uiText.preview.zoomOut" @click.stop.prevent="emit('zoom', -ZOOM_STEP)">
      <NIcon size="18">
        <ZoomOut />
      </NIcon>
    </button>
    <div class="preview-toolbar-divider" role="separator" aria-orientation="horizontal"></div>
    <button type="button" class="preview-toolbar-button is-copy" data-testid="preview-copy" :aria-label="uiText.preview.copy" :title="uiText.preview.copy" @click.stop.prevent="emit('copy')">
      <NIcon size="18">
        <Copy />
      </NIcon>
    </button>
    <button v-if="canEdit" type="button" class="preview-toolbar-button is-edit" :aria-label="uiText.common.edit" :title="uiText.common.edit" @click.stop.prevent="emit('edit')">
      <NIcon size="18">
        <Pencil />
      </NIcon>
    </button>
    <button type="button" class="preview-toolbar-button is-delete" :aria-label="uiText.common.delete" :title="uiText.common.delete" @click.stop.prevent="emit('delete', $event)">
      <NIcon size="18">
        <Trash2 />
      </NIcon>
    </button>
    <button ref="helpButton" type="button" class="preview-toolbar-button" data-testid="preview-help" :aria-label="uiText.preview.shortcuts" :title="uiText.preview.shortcuts" :aria-expanded="helpOpen" @click.stop="helpOpen = !helpOpen" @keydown.esc.stop="helpOpen = false">
      <NIcon size="18"><CircleHelp /></NIcon>
    </button>
    <div v-if="helpOpen" ref="helpPanel" class="preview-shortcut-help" data-testid="preview-shortcut-help" role="status">
      <div class="preview-shortcut-title">{{ uiText.preview.shortcuts }}</div>
      <dl class="preview-shortcut-list">
        <div v-for="row in uiText.preview.shortcutRows" :key="row.action" class="preview-shortcut-row">
          <dt>{{ row.action }}</dt>
          <dd>{{ row.keys }}</dd>
        </div>
      </dl>
    </div>
    </div>
    <div class="preview-toolbar-group">
    <button
      type="button"
      class="preview-toolbar-button preview-nav-button is-previous"
      :aria-label="uiText.preview.previous"
      :aria-disabled="!canNavigatePrevious"
      :disabled="!canNavigatePrevious"
      @click.stop.prevent="emit('navigate', -1)"
      @keydown.enter.stop.prevent="emit('navigate', -1)"
      @keydown.space.stop.prevent="emit('close')"
    >
      <NIcon size="20">
        <ChevronUp />
      </NIcon>
    </button>
    <button
      type="button"
      class="preview-toolbar-button preview-nav-button is-next"
      :aria-label="uiText.preview.next"
      :aria-disabled="!canNavigateNext"
      :disabled="!canNavigateNext"
      @click.stop.prevent="emit('navigate', 1)"
      @keydown.enter.stop.prevent="emit('navigate', 1)"
      @keydown.space.stop.prevent="emit('close')"
    >
      <NIcon size="20">
        <ChevronDown />
      </NIcon>
    </button>
    </div>
  </div>
</template>
