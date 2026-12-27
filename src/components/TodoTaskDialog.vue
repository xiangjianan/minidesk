<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from "vue";
import { getUiText } from "../state/i18n";
import type { AppLanguage, TodoItem } from "../types";

type Action = "goal" | "finish" | "finishCurrent" | "delete";
const props = defineProps<{ language: AppLanguage }>();
const ui = computed(() => getUiText(props.language));
const prompt = shallowRef<{ action: Action; target: HTMLElement; title: string; submit: (value: string) => void }>();
const labels = computed(() => ({
  goal: [ui.value.todo.goal, ui.value.common.save],
  finish: [ui.value.todo.finishQuestion, ui.value.todo.finishAll],
  finishCurrent: [ui.value.todo.finishCurrent, ui.value.todo.done],
  delete: [ui.value.todo.deleteFamily, ui.value.common.delete],
}));
const dialog = ref<HTMLDialogElement>();
const value = ref("");

async function open(action: Action, item: TodoItem, anchor: HTMLElement | undefined, submit: (value: string) => void) {
  const target = anchor?.ownerDocument.body ?? document.body;
  value.value = item.goal ?? "";
  prompt.value = { action, target, title: item.text, submit };
  await nextTick();
  dialog.value?.showModal();
  dialog.value?.querySelector("textarea")?.focus();
}
function submit() {
  const handler = prompt.value?.submit;
  dialog.value?.close();
  handler?.(value.value.trim());
}
defineExpose({ open });
</script>
<template>
  <Teleport v-if="prompt" :to="prompt.target">
    <dialog ref="dialog" aria-labelledby="task-question" @close="prompt = undefined" @keydown.stop @contextmenu.stop>
      <form @submit.prevent="submit">
        <strong id="task-question">{{ labels[prompt.action][0] }}</strong>
        <p>{{ prompt.title }}</p>
        <textarea v-if="prompt.action === 'goal'" v-model="value" :aria-label="ui.todo.goal" rows="3" />
        <footer>
          <button type="button" @click="dialog?.close()">{{ ui.common.cancel }}</button>
          <button type="submit" :class="{ danger: prompt.action === 'delete' }">
            {{ labels[prompt.action][1] }}
          </button>
        </footer>
      </form>
    </dialog>
  </Teleport>
</template>
<style scoped>
dialog { margin: auto; width: min(360px, 92vw); max-height: 92vh; padding: 18px; border: 1px solid var(--border); background: var(--card); color: var(--text); border-radius: 16px; box-shadow: 0 12px 60px #0002; font-size: 14px; }
dialog::backdrop { background: #0003; }
p { overflow-wrap: anywhere; color: var(--muted); margin: 8px 0; max-height: 25vh; overflow: auto; }
textarea { width: 100%; resize: vertical; font: inherit; color: inherit; padding: 9px; background: var(--background); border: 1px solid var(--border); border-radius: 8px; }
footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
button { border-radius: 8px; cursor: pointer; padding: 6px 14px; background: var(--muted-surface); color: inherit; border: none; }
button[type=submit] { background: var(--primary); color: var(--primary-foreground); }
button.danger { background: var(--danger); }
</style>
