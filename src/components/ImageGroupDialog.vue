<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { NButton, NInput, NModal } from "naive-ui";
import type { InputInst } from "naive-ui";
import type { AppLanguage, ImageGroup } from "../types";
import { getUiText } from "../state/i18n";
import { TITLE_MAX_LENGTH, limitTitle } from "../state/titleLimits";
import { QUICK_COLORS } from "../state/quickColors";

const props = defineProps<{ language: AppLanguage; groups: ImageGroup[] }>();
const emit = defineEmits<{ confirm: [payload: { id?: string; title: string; backgroundColor: string | null }] }>();
const text = computed(() => getUiText(props.language));
const show = ref(false);
const input = ref<InputInst | null>(null);
const id = ref<string>();
const title = ref("");
const color = ref<string | null>(null);
const customColor = ref("#80aed5");
const attempted = ref(false);
const duplicate = computed(() =>
  props.groups.some((group) => group.id !== id.value && group.title.trim() === limitTitle(title.value)),
);
const canSubmit = computed(() => Boolean(limitTitle(title.value)) && !duplicate.value);

async function open(_anchor?: HTMLElement, group?: ImageGroup) {
  if (_anchor === document.activeElement) _anchor.blur();
  id.value = group?.id;
  title.value = group?.title ?? "";
  color.value = group?.backgroundColor ?? null;
  customColor.value = color.value ?? "#80aed5";
  attempted.value = false;
  show.value = true;
  await nextTick();
  input.value?.focus();
}

function confirm() {
  attempted.value = true;
  const name = limitTitle(title.value);
  if (!name || duplicate.value) {
    input.value?.focus();
    return;
  }
  emit("confirm", { id: id.value, title: name, backgroundColor: color.value });
  show.value = false;
}

defineExpose({ open });
</script>

<template>
  <NModal
    v-model:show="show"
    preset="card"
    class="quick-dialog image-group-dialog"
    :mask-closable="false"
    :title="id ? text.common.rename : text.images.newGroup"
    :aria-label="id ? text.common.rename : text.images.newGroup"
  >
    <form class="quick-form" autocomplete="off" @submit.prevent="confirm">
      <label>
        <span>{{ text.images.groupName }}</span>
        <NInput
          ref="input"
          v-model:value="title"
          :maxlength="TITLE_MAX_LENGTH"
          show-count
          :status="duplicate && (attempted || Boolean(limitTitle(title))) ? 'error' : undefined"
        />
      </label>
      <p v-if="duplicate && (attempted || Boolean(limitTitle(title)))" role="alert">{{ text.todo.duplicateList }}</p>
      <fieldset v-if="!id" class="quick-list-colors">
        <legend>{{ text.images.groupColor }}</legend>
        <button
          type="button"
          class="quick-color-none"
          :class="{ selected: color === null }"
          :aria-label="text.quick.noColor"
          :title="text.quick.noColor"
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
              :aria-label="text.quick.customColor"
              @input="color = ($event.target as HTMLInputElement).value"
            />
          </span>
          <span class="quick-color-custom-label">{{ text.quick.customColor }}</span>
        </label>
      </fieldset>
      <div class="dialog-actions">
        <NButton @click="show = false">{{ text.common.cancel }}</NButton>
        <NButton class="quick-dialog-submit" type="primary" attr-type="submit" :disabled="!canSubmit">{{ text.common.save }}</NButton>
      </div>
    </form>
  </NModal>
</template>
