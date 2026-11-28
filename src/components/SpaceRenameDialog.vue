<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { NButton, NInput, NModal } from "naive-ui";
import type { InputInst } from "naive-ui";
import type { AppLanguage } from "../types";
import { getUiText } from "../state/i18n";
import { TITLE_MAX_LENGTH, limitTitle } from "../state/titleLimits";

const props = withDefaults(defineProps<{ language?: AppLanguage }>(), { language: "zh" });
const emit = defineEmits<{
  confirm: [id: string, title: string];
  cancel: [id: string];
}>();

const uiText = computed(() => getUiText(props.language));
const show = ref(false);
const inputRef = ref<InputInst | null>(null);
const editingId = ref<string | null>(null);
const title = ref("");
let confirmed = false;

const canSubmit = computed(() => Boolean(limitTitle(title.value)));

async function open(id: string, currentTitle: string): Promise<void> {
  editingId.value = id;
  title.value = currentTitle;
  confirmed = false;
  show.value = true;
  await nextTick();
  inputRef.value?.focus();
  inputRef.value?.select?.();
}

function close(): void {
  const id = editingId.value;
  show.value = false;
  if (id && !confirmed) emit("cancel", id);
}

function confirm(): void {
  const id = editingId.value;
  const trimmed = limitTitle(title.value);
  if (!id || !trimmed) {
    inputRef.value?.focus();
    return;
  }
  confirmed = true;
  show.value = false;
  emit("confirm", id, trimmed);
}

function clear(): void {
  if (show.value) return;
  editingId.value = null;
  title.value = "";
  confirmed = false;
}

defineExpose({ open });
</script>

<template>
  <NModal
    :show="show"
    preset="card"
    class="quick-dialog space-rename-dialog"
    :mask-closable="false"
    :title="uiText.common.rename"
    :aria-label="uiText.common.rename"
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
            class: 'space-tab-edit-input',
            name: 'mini-desk-space-title',
            autocomplete: 'off',
          }"
        />
      </label>
      <div class="dialog-actions">
        <NButton class="quick-dialog-action space-rename-cancel" @click="close">{{ uiText.common.cancel }}</NButton>
        <NButton class="quick-dialog-action quick-dialog-submit space-rename-confirm" type="primary" attr-type="submit" :disabled="!canSubmit">{{ uiText.common.save }}</NButton>
      </div>
    </form>
  </NModal>
</template>
