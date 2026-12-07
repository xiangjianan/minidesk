<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { NButton, NInput, NModal } from "naive-ui";
import type { InputInst } from "naive-ui";
import type { AppLanguage } from "../types";
import { getUiText } from "../state/i18n";
import { TITLE_MAX_LENGTH, limitTitle } from "../state/titleLimits";
import { QUICK_COLORS } from "../state/quickColors";

const props = withDefaults(defineProps<{ language?: AppLanguage; spaces?: { id: string; title: string }[] }>(), { language: "zh" });
const emit = defineEmits<{
  confirm: [payload: { id?: string; title: string; backgroundColor: string | null }];
  cancel: [id?: string];
}>();

const uiText = computed(() => getUiText(props.language));
const show = ref(false);
const inputRef = ref<InputInst | null>(null);
const editingId = ref<string | undefined>(undefined);
const title = ref("");
const color = ref<string | null>(null);
const showDuplicate = ref(false);
watch(title, () => { showDuplicate.value = false; });
const customColor = ref("#3b82f6");
let confirmed = false;

const isRename = computed(() => Boolean(editingId.value));
const dialogTitle = computed(() => (isRename.value ? uiText.value.common.rename : uiText.value.space.create));
const duplicate = computed(() => props.spaces?.some((space) => space.id !== editingId.value && space.title.trim() === limitTitle(title.value)) ?? false);
const canSubmit = computed(() => Boolean(limitTitle(title.value)));

async function openCreate(defaultColor: string | null = null): Promise<void> {
  editingId.value = undefined;
  title.value = "";
  color.value = defaultColor;
  customColor.value = defaultColor ?? "#3b82f6";
  confirmed = false;
  showDuplicate.value = false;
  show.value = true;
  await nextTick();
  inputRef.value?.focus();
}

async function openRename(id: string, currentTitle: string, currentColor?: string): Promise<void> {
  editingId.value = id;
  title.value = currentTitle;
  color.value = currentColor ?? null;
  customColor.value = currentColor ?? "#3b82f6";
  confirmed = false;
  showDuplicate.value = false;
  show.value = true;
  await nextTick();
  inputRef.value?.focus();
}

function close(): void {
  const id = editingId.value;
  show.value = false;
  if (!confirmed) emit("cancel", id);
}

function confirm(): void {
  const trimmed = limitTitle(title.value);
  if (!trimmed || duplicate.value) {
    showDuplicate.value = Boolean(trimmed && duplicate.value);
    inputRef.value?.focus();
    return;
  }
  confirmed = true;
  show.value = false;
  emit("confirm", { id: editingId.value, title: trimmed, backgroundColor: color.value });
}

function clear(): void {
  if (show.value) return;
  editingId.value = undefined;
  title.value = "";
  color.value = null;
  customColor.value = "#3b82f6";
  confirmed = false;
}

defineExpose({ openCreate, openRename });
</script>

<template>
  <NModal
    :show="show"
    preset="card"
    class="quick-dialog space-rename-dialog"
    :mask-closable="false"
    :title="dialogTitle"
    :aria-label="dialogTitle"
    @close="close"
    @esc="close"
    @after-leave="clear"
  >
    <form class="quick-form" autocomplete="off" @submit.prevent="confirm">
      <label for="space-rename-input">
        <span>{{ uiText.space.editName }}</span>
        <NInput
          ref="inputRef"
          v-model:value="title"
          :maxlength="TITLE_MAX_LENGTH"
          show-count
          :input-props="{
            id: 'space-rename-input',
            class: 'space-rename-input',
            name: 'mini-desk-space-title',
            autocomplete: 'off',
          }"
        />
      </label>
      <div v-if="showDuplicate" role="alert">{{ uiText.todo.duplicateList }}</div>
      <fieldset v-if="!isRename" class="quick-list-colors">
        <legend>{{ uiText.space.color }}</legend>
        <button
          type="button"
          class="quick-color-none"
          :class="{ selected: color === null }"
          :aria-label="uiText.space.clearColor"
          :title="uiText.space.clearColor"
          :aria-pressed="color === null"
          @click="color = null"
        >∅</button>
        <button
          v-for="swatch in QUICK_COLORS"
          :key="swatch"
          type="button"
          class="quick-color-swatch"
          :class="{ selected: color === swatch }"
          :style="{ '--quick-list-color': swatch }"
          :aria-label="swatch"
          :aria-pressed="color === swatch"
          @click="color = swatch"
        />
        <label class="quick-color-custom">
          <span class="quick-color-custom-preview" :style="{ '--quick-list-color': customColor }">
            <input
              v-model="customColor"
              type="color"
              :aria-label="uiText.quick.customColor"
              @input="color = ($event.target as HTMLInputElement).value"
            />
          </span>
          <span class="quick-color-custom-label">{{ uiText.quick.customColor }}</span>
        </label>
      </fieldset>
      <div class="dialog-actions">
        <NButton class="quick-dialog-action space-rename-cancel" @click="close">{{ uiText.common.cancel }}</NButton>
        <NButton class="quick-dialog-action quick-dialog-submit space-rename-confirm" type="primary" attr-type="submit" :disabled="!canSubmit">{{ uiText.common.save }}</NButton>
      </div>
    </form>
  </NModal>
</template>
