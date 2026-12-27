<script setup lang="ts">
import { computed } from "vue";
import { NIcon } from "naive-ui";
import { AlarmClock as AlarmOutline, ChevronDown as ChevronDownOutline, Link as LinkOutline, Star as StarOutline, Target } from "lucide-vue-next";
import { getUiText } from "../state/i18n";
import type { TodoItem, AppLanguage } from "../types";
import type { TodoRowActions } from "./TodoPanel.vue";

const props = defineProps<{
  period: string;
  todo: TodoItem;
  steps?: TodoItem[];
  inCard?: boolean;
  language: AppLanguage;
  actions: TodoRowActions;
}>();
const uiText = computed(() => getUiText(props.language));
const link = computed(() => props.actions.getTodoLink(props.todo));
const time = computed(() => props.actions.getTodoCompactNotifyLabel(props.todo));
</script>

<template>
  <li
    class="todo-item"
    :data-todo-id="todo.id"
    :class="[
      {
        'is-subtask': todo.parentId && !(inCard && todo.current),
        'is-current-task': !inCard && todo.current,
        'is-done': todo.done,
        'is-starred': todo.starred,
        'is-editing': actions.isTodoEditing(period, todo.id),
        'is-menu-selected': actions.isTodoHighlighted(period, todo.id),
        'is-notify-flashing': actions.isTodoNotificationFlashing(period, todo.id),
        'has-notify': Boolean(time),
        'has-link': Boolean(link),
      },
      actions.getTodoDeadlineClass(todo),
    ]"
    @contextmenu.stop="actions.openMenu($event, period, todo.id)"
    @dragover.prevent
    @drop="inCard ? actions.cardDrop($event, todo) : actions.handleTodoItemDrop($event, period, todo.id)"
    @mouseenter="actions.handleTodoHover($event, true)"
    @mouseleave="actions.handleTodoHover($event, false)"
  >
    <button
      class="todo-drag-handle"
      type="button"
      draggable="true"
      :aria-label="uiText.todo.dragTodo"
      @dragstart="actions.handleTodoDragStart($event, period, todo)"
      @dragend.stop="actions.endDrag($event)"
    />
    <input
      type="checkbox"
      class="todo-checkbox"
      :tabindex="inCard ? 0 : -1"
      :checked="todo.done"
      :aria-label="uiText.todo.done"
      @change="actions.handleChecked(period, todo.id, ($event.target as HTMLInputElement).checked, $event.currentTarget as HTMLElement)"
    />
    <input
      class="todo-input"
      tabindex="-1"
      :data-testid="inCard ? undefined : `todo-input-${period}`"
      :data-todo-id="todo.id"
      :data-period="period"
      :value="todo.text"
      :readonly="!actions.isTodoEditable(period, todo)"
      :title="inCard ? todo.text : undefined"
      draggable="false"
      @input="actions.update(period, todo.id, ($event.target as HTMLInputElement).value)"
      @compositionstart="actions.handleInputComposition"
      @compositionend="actions.handleInputComposition"
      @keydown.enter="inCard ? actions.cardEnter($event, period, todo) : actions.handleEnter($event, period, todo)"
      @keydown.up="actions.handleTodoArrowKey($event, period, todo, true)"
      @keydown.down="actions.handleTodoArrowKey($event, period, todo, true)"
      @keydown.left="actions.handleTodoHorizontalArrow"
      @keydown.right="actions.handleTodoHorizontalArrow"
      @keydown.tab="!inCard && actions.handleTodoTab($event, period, todo)"
      @mouseup="actions.rememberTodoCaret(period, todo.id, $event)"
      @select="actions.handleTodoSelection(period, todo.id, $event)"
      @contextmenu.stop="actions.openTodoTextMenu($event, period, todo)"
      @click="actions.startTodoEdit($event, period, todo.id)"
      @focus="actions.handleInputFocus(period, todo, $event)"
      @blur="actions.handleInputBlur(period, todo.id)"
    />
    <button v-if="!inCard && steps?.length" class="step-toggle" type="button"
      :aria-expanded="!todo.folded" :title="todo.folded ? uiText.todo.unfold : uiText.todo.fold"
      :aria-label="todo.folded ? uiText.todo.unfold : uiText.todo.fold"
      @click.stop="actions.toggleSteps(period, todo)">
      <ChevronDownOutline :size="13" />
      {{ steps.filter(step => step.done).length }}/{{ steps.length }}
    </button>
    <a
      v-if="link"
      class="todo-link-button"
      :href="link"
      target="_blank"
      rel="noopener noreferrer"
      :aria-label="uiText.todo.openLink"
      @click.stop
    >
      <NIcon :component="LinkOutline" />
    </a>
    <button
      class="todo-notify-button"
      :class="{ 'todo-deadline-slot': Boolean(time), 'has-time': Boolean(time) }"
      type="button"
      :aria-label="time ? uiText.todo.editNotify : uiText.todo.setNotify"
      :title="time || undefined"
      @click="actions.handleNotifyClick($event, period, todo)"
    >
      <span v-if="time" class="todo-deadline-label">
        {{ time }}
      </span>
      <NIcon v-else class="todo-notify-icon" :component="AlarmOutline" />
    </button>
    <button
      class="todo-star-button"
      :class="{ 'is-starred': todo.starred }"
      type="button"
      :aria-label="todo.starred ? uiText.todo.unpin : uiText.todo.pin"
      @click="actions.handleStarClick($event, period, todo)"
    >
      <NIcon :component="StarOutline" />
    </button>
    <div v-if="!inCard && todo.goal" class="todo-details">
      <button class="step-goal" type="button" :title="todo.goal"
        :aria-label="uiText.todo.editGoal" @click.stop="actions.editGoal(period, todo, $event.currentTarget as HTMLElement)">
        <Target :size="13" /> {{ todo.goal }}
      </button>
    </div>
  </li>
</template>
