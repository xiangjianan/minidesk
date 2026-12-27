<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ChevronDown, ChevronUp, Maximize2, Minimize2, PictureInPicture2, Play, Plus, Target, X } from "lucide-vue-next";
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
  goal: [anchor: HTMLElement];
  add: [afterId?: string];
  parent: [];
}>();
const ui = computed(() => getUiText(props.language));
const step = computed(() => props.steps.find(item => !item.done));
const count = computed(() => props.steps.filter(item => item.done).length);
const compact = ref(false);
const card = ref<HTMLElement>();
const { pipSupported, pipTarget, togglePip, closePip } = useGroupPip(
  () => props.workspaceId, () => [{ id: "current", title: props.task.text }], "current-task-root", () => undefined,
);
watch(() => props.task.id, () => { if (compact.value) toggleCompact(); });
watch(pipTarget, () => { compact.value = false; });
watch([card, compact, () => step.value?.id], () => {
  const list = card.value?.querySelector<HTMLElement>(".current-steps");
  const active = list?.querySelector<HTMLElement>(".is-next");
  if (list && active) list.scrollTop = Math.max(0, active.offsetTop - active.offsetHeight);
}, { flush: "post", immediate: true });

let expandedHeight = 310;
function toggleCompact() {
  compact.value = !compact.value;
  const win = pipTarget.value?.ownerDocument.defaultView;
  if (win) {
    if (compact.value) expandedHeight = win.outerHeight;
    win.resizeTo(win.outerWidth, compact.value ? 96 : expandedHeight);
  }
}

// Focus the card's own editor, including in a Document PiP window. The same
// reminder may have another input mounted in the (possibly hidden) source list.
async function add(afterId?: string) {
  if (props.parent) return;
  if (compact.value) toggleCompact();
  if (!props.steps.some(item => !item.done && !item.text.trim())) emit("add", afterId);
  await nextTick();
  const input = Array.from(card.value?.querySelectorAll<HTMLInputElement>(".current-steps .todo-input") ?? [])
    .find(item => !item.value.trim() && !item.readOnly);
  input?.focus({ preventScroll: true });
  input?.scrollIntoView({ block: "nearest" });
}

function onBlank(event: MouseEvent) {
  if (compact.value || !(event.target as Element).matches(".current-task, .current-body, .current-steps, .current-root")) return;
  void add();
}
defineExpose({ add });
</script>

<template>
  <button v-if="pipTarget" type="button" class="current-return" :aria-label="ui.space.returnFromPopOut"
    :title="ui.space.floatingPlaceholder" @click="closePip">
    <PictureInPicture2 :size="15" /><span>{{ task.text }}</span>{{ ui.space.returnFromPopOut }}
  </button>
  <Teleport :to="pipTarget ?? 'body'" :disabled="!pipTarget">
    <section ref="card" class="current-task" :class="{ 'is-focused': focused || pipTarget, 'is-compact': compact }"
      :aria-label="ui.todo.current" @contextmenu.stop @click="onBlank">
      <header @click.stop>
        <Play class="play" :size="12" fill="currentColor" />
        <strong v-if="!compact">{{ ui.todo.current }}</strong>
        <span v-else class="summary" :title="step?.text || task.text">{{ step?.text || task.text }}</span>
        <span v-if="steps.length" class="count" :aria-label="ui.todo.progress">{{ count }}/{{ steps.length }}</span>
        <span class="spacer" />
        <button v-if="!parent" type="button" :aria-label="ui.todo.addChild" :title="ui.todo.addChild" @click="add()"><Plus /></button>
        <button type="button" :aria-label="ui.todo.editGoal" :title="ui.todo.editGoal"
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
        <button type="button" :title="ui.todo.stop" :aria-label="ui.todo.stop" @click="emit('stop')"><X /></button>
      </header>
      <div v-if="!compact" class="current-body">
        <button v-if="parent" type="button" class="goal" :title="ui.todo.viewParent" @click="emit('parent')">{{ parent.text }}</button>
        <ul class="todo-list current-root">
          <slot name="row" :item="task" :next="false" />
        </ul>
        <button v-if="task.goal" class="goal" type="button" :title="ui.todo.editGoal"
          @click="emit('goal', $event.currentTarget as HTMLElement)">{{ task.goal }}</button>
        <progress v-if="steps.length" :max="steps.length" :value="count" :aria-label="ui.todo.progress" />
        <ul v-if="steps.length" class="todo-list current-steps">
          <template v-for="item in steps" :key="item.id">
            <slot name="row" :item="item" :next="step === item" />
          </template>
        </ul>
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
  max-height: 38%;
  overflow: hidden;
  margin: var(--desk-group-top, 6px) 0 var(--desk-group-gap, 10px);
  border-radius: var(--desk-card-radius, 12px);
  color: var(--text);
  background: var(--desk-group-content, var(--card));
  box-shadow: var(--desk-card-shadow);
  font-size: 14px;
}
.current-task.is-focused { flex: 1; max-height: none; }
.current-task.is-compact { flex: none; }
.current-task-root .current-task { margin: 0; border-radius: 0; }
.current-body { min-height: 0; flex: 1 1 auto; display: flex; flex-direction: column; overflow: auto; scrollbar-width: thin; }
.current-body > * { flex-shrink: 0; }
.current-task .current-steps { position: relative; flex: 0 1 auto; min-height: 44px; overflow-y: auto; padding-block: 0; scrollbar-width: thin; }
.current-task .current-root { flex: none; padding-block: 4px 0; }
header { flex: none; display: flex; align-items: center; gap: 2px; padding: 5px 6px 5px 12px; background: var(--desk-group-surface, var(--card)); }
.play { flex: none; color: var(--primary); margin-right: 4px; }
strong, .count { font-size: 12px; }
strong { color: var(--accent-foreground); }
.count { flex: none; margin-inline: 4px; font-variant-numeric: tabular-nums; color: var(--muted); }
.summary, strong, .current-return span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spacer { flex: 1; }
header button, .goal, .current-return { border: 0; color: var(--muted); background: transparent; cursor: pointer; padding: 0; }
header button { display: grid; flex: none; place-items: center; width: 26px; height: 26px; border-radius: 7px; }
header button:hover, .goal:hover, .current-return:hover { color: var(--text); background: var(--accent); }
header button svg { width: 15px; height: 15px; }
.current-return { flex: none; display: flex; align-items: center; gap: 8px; padding: 0 10px; height: 34px; font-size: 12px; border-radius: 8px; white-space: nowrap; }
.current-return svg { flex: none; color: var(--primary); }
.current-return span { flex: 1; text-align: left; }
.goal { display: block; margin: 0 12px 4px 68px; white-space: pre-wrap; font-size: 13px; line-height: 1.5; text-align: left; overflow-wrap: anywhere; }
progress { display: block; width: calc(100% - 32px); height: 3px; margin: 4px 16px 6px; accent-color: var(--primary); border-radius: 4px; overflow: hidden; }
progress::-webkit-progress-bar { background: var(--muted-surface); }
progress::-webkit-progress-value { background: var(--primary); border-radius: 4px; }
@container (max-width: 310px) {
  header { padding-inline: 6px; gap: 0; }
  header button { width: 22px; }
  .count { margin-inline: 3px; }
}
@container (max-width: 266px) {
  .play { display: none; }
  header { padding-inline: 5px; }
  header button { width: 21px; }
}
</style>
