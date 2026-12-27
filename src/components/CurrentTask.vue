<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ChevronDown, ChevronUp, Maximize2, Minimize2, PictureInPicture2, Play, Target, X } from "lucide-vue-next";
import { useGroupPip } from "../composables/useGroupPip";
import { getUiText } from "../state/i18n";
import type { AppLanguage, TodoItem } from "../types";

const props = defineProps<{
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
  check: [id: string, done: boolean, anchor: HTMLElement];
  goal: [anchor: HTMLElement];
}>();
const ui = computed(() => getUiText(props.language));
const step = computed(() => props.steps.find(item => !item.done));
const count = computed(() => props.steps.filter(item => item.done).length);
const compact = ref(false);
const card = ref<HTMLElement>();
const { pipSupported, pipTarget, togglePip, closePip } = useGroupPip(
  () => props.workspaceId, () => [{ id: "current", title: props.task.text }], "current-task-root", () => undefined,
);
watch(() => props.task.id, () => { compact.value = false; });
watch(pipTarget, () => { compact.value = false; });
watch([card, compact, () => step.value?.id], () => {
  const list = card.value?.querySelector<HTMLElement>(".current-steps");
  const active = list?.querySelector<HTMLElement>(".is-next");
  if (list && active) list.scrollTop = Math.max(0, active.offsetTop - 32);
}, { flush: "post", immediate: true });

function toggleCompact() {
  compact.value = !compact.value;
  const win = pipTarget.value?.ownerDocument.defaultView;
  if (win) win.resizeTo(Math.max(win.outerWidth, 260), compact.value ? 96 : 310);
}

function check(item: TodoItem, event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  input.checked = item.done;
  emit("check", item.id, !item.done, input);
}
</script>

<template>
  <button v-if="pipTarget" type="button" class="space-pip-placeholder" @click="closePip">{{ ui.space.floatingPlaceholder }}</button>
  <Teleport :to="pipTarget ?? 'body'" :disabled="!pipTarget">
    <section ref="card" class="current-task" :class="{ 'is-focused': focused || pipTarget, 'is-compact': compact }"
      :aria-label="ui.todo.current" @contextmenu.stop>
      <header>
        <Play class="play" :size="12" fill="currentColor" />
        <strong v-if="!compact">{{ ui.todo.current }}</strong>
        <span v-else class="summary" :title="step?.text || task.text">{{ step?.text || task.text }}</span>
        <span v-if="steps.length" class="count" :aria-label="ui.todo.progress">{{ count }}/{{ steps.length }}</span>
        <span class="spacer" />
        <button v-if="!compact" type="button" :aria-label="ui.todo.editGoal" :title="ui.todo.editGoal"
          @click="emit('goal', $event.currentTarget as HTMLElement)"><Target /></button>
        <button v-if="!pipTarget" type="button" :aria-label="focused ? ui.todo.leaveFocus : ui.todo.enterFocus"
          :title="focused ? ui.todo.leaveFocus : ui.todo.enterFocus" @click="compact = false; emit('focus', !focused)">
          <Minimize2 v-if="focused" /><Maximize2 v-else />
        </button>
        <button v-if="pipSupported" type="button" :aria-label="pipTarget ? ui.space.returnFromPopOut : ui.space.popOut"
          :title="pipTarget ? ui.space.returnFromPopOut : ui.space.popOut" @click="emit('focus', false); togglePip('current')">
          <PictureInPicture2 />
        </button>
        <button type="button" :aria-label="compact ? ui.todo.expandCard : ui.todo.collapseCard"
          :title="compact ? ui.todo.expandCard : ui.todo.collapseCard" @click="toggleCompact">
          <ChevronDown v-if="compact" /><ChevronUp v-else />
        </button>
        <button v-if="!compact" type="button" :title="ui.todo.stop" :aria-label="ui.todo.stop" @click="emit('stop')"><X /></button>
      </header>
      <template v-if="!compact">
        <div class="current-body">
          <small v-if="parent">{{ parent.text }}</small>
          <label class="current-title">
            <input class="todo-checkbox" type="checkbox" :checked="task.done" :aria-label="ui.todo.done" @change="check(task, $event)" />
            <span>{{ task.text }}</span>
          </label>
          <button v-if="task.goal || focused" class="goal" type="button" :title="ui.todo.editGoal"
            @click="emit('goal', $event.currentTarget as HTMLElement)">{{ task.goal || ui.todo.addGoal }}</button>
          <progress v-if="steps.length" :max="steps.length" :value="count" :aria-label="ui.todo.progress" />
        </div>
        <div v-if="steps.length" class="current-steps">
          <label v-for="item in steps" :key="item.id" :class="{ 'is-next': step === item, 'is-checked': item.done }"
            :aria-current="step === item ? 'step' : undefined" :title="step === item ? ui.todo.nextStep : undefined">
            <input class="todo-checkbox" type="checkbox" :checked="item.done" @change="check(item, $event)" />
            <span>{{ item.text }}</span>
          </label>
        </div>
      </template>
    </section>
  </Teleport>
</template>

<style scoped>
.current-task {
  container-type: inline-size;
  flex: 0 1 auto;
  min-height: 0;
  max-height: 34%;
  overflow: auto;
  margin: var(--desk-group-top, 6px) 0 var(--desk-group-gap, 10px);
  border-radius: var(--desk-card-radius, 12px);
  color: var(--text);
  background: var(--desk-group-content, var(--card));
  box-shadow: var(--desk-card-shadow);
  font-size: 14px;
  scrollbar-width: thin;
}
.current-task.is-focused { flex: 1; max-height: none; }
.current-task.is-compact { flex: none; }
.current-task-root .current-task { margin: 0; border-radius: 0; }
header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 2px; padding: 5px 6px 5px 12px; background: var(--desk-group-surface, var(--card)); }
.play { flex: none; color: var(--primary); margin-right: 4px; }
strong, .count, small { font-size: 12px; }
strong { color: var(--accent-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.count { margin-inline: 4px; font-variant-numeric: tabular-nums; color: var(--muted); }
.summary { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spacer { flex: 1; }
button { border: 0; color: var(--muted); background: transparent; cursor: pointer; padding: 0; }
header button { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 7px; }
button:hover { color: var(--text); background: var(--accent); }
header button svg { width: 15px; height: 15px; }
.current-body { padding: 8px 12px; overflow-wrap: anywhere; }
small { color: var(--muted); display: block; margin: 0 0 6px 24px; }
label { display: flex; align-items: flex-start; gap: 9px; line-height: 20px; cursor: pointer; overflow-wrap: anywhere; }
.current-task .todo-checkbox { flex: none; margin: -2px -4px; }
.current-title { font-size: 15px; font-weight: 600; }
.goal { display: block; margin: 4px 0 0 24px; white-space: pre-wrap; font-size: 13px; line-height: 1.5; text-align: left; overflow-wrap: anywhere; }
progress { display: block; width: 100%; height: 4px; margin: 10px 0 1px; accent-color: var(--primary); border-radius: 4px; overflow: hidden; }
progress::-webkit-progress-bar { background: var(--muted-surface); }
progress::-webkit-progress-value { background: var(--primary); border-radius: 4px; }
.current-steps { position: relative; margin: 0 4px 6px; max-height: 112px; overflow-y: auto; scrollbar-width: thin; }
.is-focused .current-steps { max-height: none; }
.current-steps label { padding: 6px 8px; border-radius: 8px; }
.current-steps label:hover { background: var(--desk-row-hover); }
.current-steps .is-next { color: var(--accent-foreground); background: var(--accent); font-weight: 550; }
.is-checked span { text-decoration: line-through; color: var(--muted); }
@container (max-width: 285px) {
  header { padding-inline: 6px; gap: 0; }
  header button { width: 22px; }
  .count { margin-inline: 3px; }
}
</style>
