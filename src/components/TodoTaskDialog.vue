<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from "vue";
import { getUiText } from "../state/i18n";
import type { AppLanguage, TodoItem } from "../types";

type Action = "finish" | "finishCurrent" | "delete";
const props = defineProps<{ language: AppLanguage }>();
const ui = computed(() => getUiText(props.language));
const prompt = shallowRef<{ action: Action; target: HTMLElement; title: string; submit: () => void }>();
const labels = computed(() => ({
  finish: [ui.value.todo.finishQuestion, ui.value.todo.finishAll],
  finishCurrent: [ui.value.todo.finishCurrent, ui.value.todo.done],
  delete: [ui.value.todo.deleteFamily, ui.value.common.delete],
}));
const dialog = ref<HTMLDialogElement>();

async function open(action: Action, item: TodoItem, anchor: HTMLElement | undefined, submit: () => void) {
  const target = anchor?.ownerDocument.body ?? document.body;
  prompt.value = { action, target, title: item.text, submit };
  await nextTick();
  dialog.value?.showModal();
}
function submit() {
  const handler = prompt.value?.submit;
  dialog.value?.close();
  handler?.();
}
defineExpose({ open });
</script>
<template>
  <Teleport v-if="prompt" :to="prompt.target">
    <dialog ref="dialog" aria-labelledby="task-question" @close="prompt = undefined" @keydown.stop @contextmenu.stop>
      <form @submit.prevent="submit">
        <strong id="task-question">{{ labels[prompt.action][0] }}</strong>
        <p>{{ prompt.title }}</p>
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
footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
button { border-radius: 8px; cursor: pointer; padding: 6px 14px; background: var(--muted-surface); color: inherit; border: none; }
button[type=submit] { background: var(--primary); color: var(--primary-foreground); }
button.danger { background: var(--danger); }
</style>
