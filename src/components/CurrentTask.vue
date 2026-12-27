<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ArrowLeft, PictureInPicture2, Play, Plus, X } from "lucide-vue-next";
import TodoRowsTransition from "./TodoRowsTransition";
import TodoRow from "./TodoRow.vue";
import type { TodoRowActions } from "./TodoPanel.vue";
import { useGroupPip } from "../composables/useGroupPip";
import { getUiText } from "../state/i18n";
import type { AppLanguage, TodoItem } from "../types";

const props = defineProps<{
  period: string;
  actions: TodoRowActions;
  task: TodoItem;
  parent?: TodoItem;
  steps: TodoItem[];
  workspaceId?: string;
  language: AppLanguage;
  focused: boolean;
}>();
const emit = defineEmits<{
  stop: [];
  focus: [value: boolean];
  add: [];
  parent: [];
}>();
const ui = computed(() => getUiText(props.language));
const step = computed(() => props.steps.find(item => !item.done));
const count = computed(() => props.steps.filter(item => item.done).length);
const card = ref<HTMLElement>();
const { pipSupported, pipTarget, togglePip, closePip } = useGroupPip(
  () => props.workspaceId, () => [{ id: "current", title: props.task.text }], "current-task-root", () => undefined,
);
watch(() => props.task.id, () => {
  const list = card.value?.querySelector<HTMLElement>(".current-steps");
  if (list) list.scrollTop = 0;
}, { flush: "post" });

// Focus the card's own editor, including in a Document PiP window. The same
// reminder may have another input mounted in the (possibly hidden) source list.
async function add() {
  if (props.parent) return;
  if (!props.steps.some(item => !item.done && !item.text.trim())) emit("add");
  await nextTick();
  const input = Array.from(card.value?.querySelectorAll<HTMLInputElement>(".current-steps .todo-item:not(.todo-move-leave-active) .todo-input") ?? [])
    .find(item => !item.value.trim() && !item.readOnly);
  if (!input) return;
  input.focus({ preventScroll: true });

  // During expansion the new row temporarily overflows the list. Scrolling
  // then would shift every existing row up and back down again.
  const list = input.closest<HTMLElement>(".current-steps");
  if (!list) return;
  await Promise.allSettled((list.getAnimations?.() ?? []).map(animation => animation.finished));
  if (input.ownerDocument.activeElement === input && list.scrollHeight > list.clientHeight) {
    list.scrollTop = list.scrollHeight;
  }
}

const blankSelector = ".current-task, .current-body, .current-steps, .current-root";
function activeStep() {
  return card.value?.querySelector<HTMLInputElement>(".current-steps .todo-input:focus");
}

// Pointerdown precedes native blur. Let the existing empty-row cleanup run
// instead of focusing the same draft again when the click arrives.
let wasEditingStep = false;
function rememberStepFocus(event: PointerEvent) {
  wasEditingStep = (event.target as Element).matches(blankSelector) && Boolean(activeStep());
}

function onBlank(event: MouseEvent) {
  if (!expanded.value || !(event.target as Element).matches(blankSelector)) return;
  const input = activeStep();
  if (wasEditingStep || input) {
    wasEditingStep = false;
    input?.blur();
    return;
  }
  void add();
}
const poppedOut = computed(() => Boolean(pipTarget.value));
const expanded = computed(() => props.focused || poppedOut.value);
defineExpose({ add, poppedOut });
</script>

<template>
  <button v-if="pipTarget" type="button" class="current-return" :aria-label="ui.space.returnFromPopOut"
    :title="ui.space.floatingPlaceholder" @click="closePip">
    <PictureInPicture2 :size="15" /><span>{{ task.text }}</span>{{ ui.space.returnFromPopOut }}
  </button>
  <Teleport :to="pipTarget ?? 'body'" :disabled="!pipTarget">
    <section ref="card" class="current-task" :class="{ 'is-focused': expanded }"
      :aria-label="ui.todo.current" @contextmenu.stop @pointerdown.capture="rememberStepFocus" @click="onBlank"
      @dragover.prevent @drop="actions.cardDrop($event)">
      <header @click.stop>
        <span v-if="poppedOut" class="current-label">{{ ui.todo.current }}</span>
        <button v-else class="current-label" type="button"
          :title="focused ? ui.todo.leaveFocus : task.text" @click="emit('focus', !focused)">
          <ArrowLeft v-if="focused" :size="14" />
          <Play v-else :size="12" fill="currentColor" />
          {{ focused ? ui.todo.leaveFocus : ui.todo.enterFocus }}
        </button>
        <span v-if="steps.length && expanded" class="count" :aria-label="ui.todo.progress">{{ count }}/{{ steps.length }}</span>
        <button v-if="pipSupported" type="button" :aria-label="pipTarget ? ui.space.returnFromPopOut : ui.space.popOut"
          :title="pipTarget ? ui.space.returnFromPopOut : ui.space.popOut" @click="togglePip('current')">
          <PictureInPicture2 />
        </button>
        <span class="spacer" />
        <button type="button" :title="ui.todo.stop" :aria-label="ui.todo.stop" @click="emit('stop')"><X /></button>
      </header>
      <div v-if="expanded" class="current-body">
        <button v-if="parent" type="button" class="parent-task" :title="ui.todo.viewParent" @click="emit('parent')">{{ parent.text }}</button>
        <ul class="todo-list current-root">
          <TodoRow class="current-title" primary :period="period" :todo="task" :actions="actions" :language="language" in-card />
        </ul>
        <Transition name="step-progress">
          <progress v-if="steps.length" :max="steps.length" :value="count" :aria-label="ui.todo.progress" />
        </Transition>
        <TodoRowsTransition :key="task.id" :memo="[steps, step?.id, period, language]" name="todo-move" tag="ul"
          class="todo-list todo-move current-steps">
          <TodoRow v-for="item in steps" :key="item.id" :period="period" :todo="item" :actions="actions"
            :language="language" in-card :aria-current="step === item ? 'step' : undefined" />
        </TodoRowsTransition>
        <button v-if="!parent" type="button" class="todo-add-row current-add" @click.stop="add()">
          <Plus :size="16" />{{ ui.todo.addChild }}
        </button>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.current-task {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  min-height: 0;
  overflow: hidden;
  margin: var(--desk-group-top, 6px) 0 var(--desk-group-gap, 10px);
  border-radius: var(--desk-card-radius, 12px);
  color: var(--text);
  background: var(--desk-group-content, var(--card));
  box-shadow: var(--desk-card-shadow);
  font-size: 14px;
}
.current-task.is-focused { flex: 1; }
.current-task-root .current-task { margin: 0; border-radius: 0; }
.current-body { min-height: 0; flex: 1 1 auto; display: flex; flex-direction: column; overflow: auto; scrollbar-width: thin; }
.current-body > * { flex-shrink: 0; }
.current-task .current-steps { position: relative; flex: 0 1 auto; min-height: 0; overflow-y: auto; padding-block: 0; scrollbar-width: thin; }
.current-task .current-root { flex: none; padding-block: 8px; }
.current-task .current-steps:not(:empty) { min-height: 48px; padding-top: 4px; }
header { flex: none; display: flex; align-items: center; gap: 2px; padding: 5px 6px 5px 12px; background: var(--desk-group-surface, var(--card)); }
header .current-label svg { flex: none; width: 13px; height: 13px; }
header .current-label {
  display: flex;
  align-items: center;
  gap: 5px;
  width: auto;
  min-width: 0;
  padding-inline: 3px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-foreground);
  white-space: nowrap;
  overflow: hidden;
}

.count { font-size: 12px; }
.count { flex: none; margin-inline: 4px; font-variant-numeric: tabular-nums; color: var(--muted); }
.current-return span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spacer { flex: 1; }
header button, .parent-task, .current-return { border: 0; color: var(--muted); background: transparent; cursor: pointer; padding: 0; }
header button { display: grid; flex: none; place-items: center; width: 26px; height: 26px; border-radius: 7px; }
header button:hover:not(:disabled), .parent-task:hover, .current-return:hover { color: var(--text); background: var(--accent); }
header button svg { width: 15px; height: 15px; }
.current-return { flex: none; display: flex; align-items: center; gap: 8px; padding: 0 10px; height: 34px; font-size: 12px; border-radius: 8px; white-space: nowrap; }
.current-return svg { flex: none; color: var(--primary); }
.current-return span { flex: 1; text-align: left; }
.parent-task { display: block; margin: 0 12px 4px 68px; white-space: pre-wrap; font-size: 13px; line-height: 1.5; text-align: left; overflow-wrap: anywhere; }
progress { display: block; width: calc(100% - 32px); height: 3px; margin: 4px 16px 6px; accent-color: var(--primary); border-radius: 4px; overflow: hidden; }
.step-progress-enter-active, .step-progress-leave-active {
  transition: height var(--motion-medium) var(--motion-ease), margin var(--motion-medium) var(--motion-ease);
}
.step-progress-enter-from, .step-progress-leave-to { height: 0; margin-block: 0; }
progress::-webkit-progress-bar { background: var(--muted-surface); }
progress::-webkit-progress-value { background: var(--primary); border-radius: 4px; }
@container (max-width: 310px) {
  header { padding-inline: 6px; gap: 0; }
  header button { width: 22px; }
  .count { margin-inline: 3px; }
}
@container (max-width: 266px) {
  header .current-label svg { display: none; }
  header .current-label { padding-inline: 6px; }
  header { padding-inline: 5px; }
  header button { width: 21px; }
}
@container (max-width: 200px) {
  .count { display: none; }
}
</style>
