<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import type { Component } from "vue";
import { NIcon } from "naive-ui";
import {
  AppWindow,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleX,
  Circle,
  CloudDownload,
  CloudUpload,
  Copy,
  KeyRound,
  Layers,
  Link,
  Moon,
  Plus,
  Search,
  Sun,
  Contrast,
} from "lucide-vue-next";
import { ImagesAreaIcon, NotesAreaIcon, QuickAreaIcon, RemindersAreaIcon } from "../utils/areaIcons";
import { isImeComposing } from "../utils/ime";
import { setStickySelection } from "../utils/caret";
import HighlightText from "./HighlightText.vue";
import { getUiText } from "../state/i18n";
import { getWorkspaceBoardTitle } from "../state/workspaces";
import type {
  AppLanguage,
  QuickButton,
  QuickTag,
  ThemeMode,
  TodoListConfig,
  TodoMap,
  WorkspaceData,
  WorkspaceSpace,
  ZoneKey,
  ZoneVisibility,
} from "../types";

const groupKeys = ["quick", "todos", "notes", "workspaces", "commands"] as const;
type PaletteGroupKey = typeof groupKeys[number];
type Scope = "all" | PaletteGroupKey;
const pageSize = 40;

interface PaletteItem {
  id: string;
  group: PaletteGroupKey;
  title: string;
  subtitle?: string;
  icon: Component;
  checked?: boolean;
  done?: boolean;
  keywords?: string;
  action?: string;
  keepOpen?: boolean;
  run: () => void;
}

const props = withDefaults(defineProps<{
  show: boolean;
  language?: AppLanguage;
  theme: ThemeMode;
  workspaces: WorkspaceData[];
  activeWorkspaceId: string;
  zoneVisibility: ZoneVisibility;
  quickButtons: QuickButton[];
  quickTags: QuickTag[];
  todoLists: TodoListConfig[];
  todos: TodoMap;
  spaces: WorkspaceSpace[];
}>(), {
  language: "zh",
});

const emit = defineEmits<{
  close: [];
  runQuickButton: [id: string];
  selectTodo: [period: string, id: string];
  selectSpace: [id: string, query: string];
  switchWorkspace: [id: string];
  setTheme: [theme: ThemeMode];
  toggleZone: [zone: ZoneKey];
  createWorkspace: [];
  exportWorkspace: [];
  openShortcutHelp: [];
}>();

const uiText = computed(() => getUiText(props.language));
const resultId = useId();
const query = ref("");
const scope = ref<Scope>("all");
const limit = ref(pageSize);
const scopes = computed<Scope[]>(() => ["all", ...groupKeys.filter(key => key !== "workspaces" || props.workspaces.length > 1)]);
let returnFocus: (() => void) | null = null;

function rememberFocus(): (() => void) | null {
  const target = document.activeElement;
  if (!(target instanceof HTMLElement) || target === document.body) return null;
  // Desk editors switch back to read-only on blur. Restore their editing
  // state as well as the caret, without clicking arbitrary focused controls.
  if ((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
    !target.readOnly && target.matches(".text-editor-textarea, .todo-input, .today-focus-input")) {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? start;
    return () => {
      if (!target.isConnected) return;
      if (target.readOnly) target.click();
      target.focus({ preventScroll: true });
      void nextTick(() => {
        if (document.activeElement === target) setStickySelection(target, start, end);
      });
    };
  }
  return () => { if (target.isConnected) target.focus({ preventScroll: true }); };
}
const activeIndex = ref(0);
const composing = ref(false);
let compositionEndedAt = 0;
const inputRef = ref<HTMLInputElement | null>(null);
const listRef = ref<HTMLElement | null>(null);

function handleCompositionStart(): void {
  composing.value = true;
}

function handleCompositionEnd(): void {
  composing.value = false;
  compositionEndedAt = Date.now();
}

function isComposingKeydown(event: KeyboardEvent): boolean {
  if (composing.value || isImeComposing(event)) return true;
  // Safari dispatches `compositionend` immediately before the confirming Enter `keydown`.
  return event.key === "Enter" && Date.now() - compositionEndedAt < 80;
}

const normalizedQuery = computed(() => query.value.trim().toLowerCase());

function quickIcon(type: QuickButton["type"]): Component {
  if (type === "text") return Copy;
  if (type === "api") return CloudUpload;
  if (type === "app") return AppWindow;
  return Link;
}

function matchingExcerpt(text: string, needle: string): string {
  const offset = needle ? Math.max(0, text.toLowerCase().indexOf(needle) - 20) : 0;
  const end = offset + Math.max(60, needle.length + 20);
  return (offset ? "…" : "") + text.slice(offset, end) + (text.length > end ? "…" : "");
}

function summarizeValue(value: string, needle: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (!compact) return "";
  try {
    const url = new URL(compact);
    return url.host + (url.pathname === "/" ? "" : url.pathname);
  } catch {
    return matchingExcerpt(compact, needle);
  }
}

function findMatchingNoteSnippet(space: WorkspaceSpace, needle: string): string | undefined {
  const hit = needle ? space.lines.find(line => matchesQuery(needle, line.text)) : undefined;
  const line = hit ?? space.lines.find(line => line.text.trim());
  return line && matchingExcerpt(line.text.trim(), needle);
}

function matchesQuery(needle: string, ...fields: Array<string | undefined>): boolean {
  if (!needle) return true;
  return fields.some((field) => field && field.toLowerCase().includes(needle));
}

const tagTitleMap = computed(() => {
  const map = new Map<string, string>();
  for (const tag of props.quickTags) map.set(tag.id, tag.title);
  return map;
});

const matchesByGroup = computed(() => {
  const needle = normalizedQuery.value;
  const items: Record<PaletteGroupKey, PaletteItem[]> = { quick: [], todos: [], notes: [], workspaces: [], commands: [] };
  const cp = uiText.value.commandPalette;

  // 1. Quick actions
  for (const button of props.quickButtons) {
    if (button.hidden) continue;
    const tagTitle = button.tagId ? tagTitleMap.value.get(button.tagId) : undefined;
    if (!matchesQuery(needle, button.title, button.value, tagTitle)) continue;
    items.quick.push({
      id: `quick:${button.id}`,
      group: "quick",
      title: button.title,
      subtitle: [tagTitle, summarizeValue(button.value, needle)].filter(Boolean).join(" · "),
      icon: quickIcon(button.type),
      action: button.type === "text" ? uiText.value.common.copy : button.type === "api" ? cp.send : cp.open,
      run: () => emit("runQuickButton", button.id),
    });
  }

  // 2. Reminders
  for (const list of props.todoLists) {
    const listItems = props.todos[list.id] ?? [];
    for (const todo of listItems) {
      const text = todo.text.trim();
      if (!text) continue;
      if (!matchesQuery(needle, text, list.title)) continue;
      items.todos.push({
        id: `todo:${list.id}:${todo.id}`,
        group: "todos",
        title: needle && text.length > 40 ? matchingExcerpt(text, needle) : text,
        subtitle: list.title,
        icon: todo.done ? CheckCircle2 : Circle,
        done: todo.done,
        run: () => emit("selectTodo", list.id, todo.id),
      });
    }
  }

  // 3. Notebooks
  for (const space of props.spaces) {
    if (!matchesQuery(needle, space.title) && !space.lines.some(line => matchesQuery(needle, line.text))) continue;
    items.notes.push({
      id: `space:${space.id}`,
      group: "notes",
      title: space.title,
      subtitle: findMatchingNoteSnippet(space, needle),
      icon: NotesAreaIcon,
      run: () => emit("selectSpace", space.id, needle),
    });
  }

  // 4. Other workspaces
  if (props.workspaces.length > 1) {
    for (const workspace of props.workspaces) {
      if (workspace.id === props.activeWorkspaceId) continue;
      const title = getWorkspaceBoardTitle(workspace);
      const slogan = workspace.customTitles["board-slogan"]?.trim();
      if (!matchesQuery(needle, title, slogan, "workspace 空间")) continue;
      items.workspaces.push({
        id: `ws:${workspace.id}`,
        group: "workspaces",
        title,
        subtitle: slogan || undefined,
        icon: Layers,
        run: () => emit("switchWorkspace", workspace.id),
      });
    }
  }

  // 5. Commands
  const commands: PaletteItem[] = [
    {
      id: "cmd:theme-light",
      group: "commands",
      title: cp.commands.themeLight,
      icon: Sun,
      checked: props.theme === "light",
      keywords: "theme light appearance 浅色 亮色 外观 主题",
      run: () => emit("setTheme", "light"),
    },
    {
      id: "cmd:theme-dark",
      group: "commands",
      title: cp.commands.themeDark,
      icon: Moon,
      checked: props.theme === "dark",
      keywords: "theme dark appearance 深色 暗色 外观 主题",
      run: () => emit("setTheme", "dark"),
    },
    {
      id: "cmd:theme-auto",
      group: "commands",
      title: cp.commands.themeAuto,
      icon: Contrast,
      checked: props.theme === "auto",
      keywords: "theme system auto 跟随系统 外观 主题",
      run: () => emit("setTheme", "auto"),
    },
    {
      id: "cmd:zone-assets",
      group: "commands",
      title: cp.commands.toggleAssets,
      icon: ImagesAreaIcon,
      checked: props.zoneVisibility.assets,
      keywords: "zone images assets 贴图 区域 显示 隐藏",
      run: () => emit("toggleZone", "assets"),
    },
    {
      id: "cmd:zone-notes",
      group: "commands",
      title: cp.commands.toggleNotes,
      icon: QuickAreaIcon,
      checked: props.zoneVisibility.notes,
      keywords: "zone quick buttons 快捷动作 按钮 区域 显示 隐藏",
      run: () => emit("toggleZone", "notes"),
    },
    {
      id: "cmd:zone-tasks",
      group: "commands",
      title: cp.commands.toggleTasks,
      icon: RemindersAreaIcon,
      checked: props.zoneVisibility.tasks,
      keywords: "zone reminders todos 提醒事项 待办 区域 显示 隐藏",
      run: () => emit("toggleZone", "tasks"),
    },
    {
      id: "cmd:zone-workspace",
      group: "commands",
      title: cp.commands.toggleWorkspace,
      icon: NotesAreaIcon,
      checked: props.zoneVisibility.workspace,
      keywords: "zone notebook notes 记事本 区域 显示 隐藏",
      run: () => emit("toggleZone", "workspace"),
    },
    {
      id: "cmd:new-workspace",
      group: "commands",
      title: cp.commands.newWorkspace,
      icon: Plus,
      keywords: "new workspace create 新建 空间 工作空间",
      run: () => emit("createWorkspace"),
    },
    {
      id: "cmd:export-workspace",
      group: "commands",
      title: cp.commands.exportWorkspace,
      icon: CloudDownload,
      keywords: "export backup workspace 导出 备份 空间",
      run: () => emit("exportWorkspace"),
    },
    {
      id: "cmd:shortcut-help",
      group: "commands",
      title: cp.commands.shortcutHelp,
      icon: KeyRound,
      keywords: "help shortcuts keyboard 帮助 快捷键",
      run: () => emit("openShortcutHelp"),
    },
  ];
  for (const command of commands) {
    if (matchesQuery(needle, command.title, command.keywords)) {
      items.commands.push(command);
    }
  }

  return items;
});

const groupedItems = computed(() => {
  if (!props.show) return [];
  const cp = uiText.value.commandPalette;
  const previewSize = normalizedQuery.value ? 8 : 4;
  let flatIndex = 0;
  return groupKeys.flatMap(key => {
    if (scope.value !== "all" && scope.value !== key) return [];
    const matches = matchesByGroup.value[key];
    if (!matches.length) return [];
    const size = scope.value === "all" && key !== "commands" ? previewSize : limit.value;
    const visible = matches.slice(0, size);
    const truncated = visible.length < matches.length;
    if (truncated && scope.value !== "all") {
      visible.push({
        id: `more:${key}`, group: key, title: cp.more, icon: ChevronDown, action: cp.more, keepOpen: true,
        run: () => {
          limit.value += pageSize;
          inputRef.value?.focus({ preventScroll: true });
        },
      });
    }
    return [{
      key, label: cp.groups[key], total: matches.length, showAll: truncated && scope.value === "all",
      items: visible.map(item => ({ ...item, flatIndex: flatIndex++ })),
    }];
  });
});

const flatOrderedItems = computed(() => groupedItems.value.flatMap((group) => group.items));

const selected = computed(() => flatOrderedItems.value[activeIndex.value]);
const actionLabel = computed(() => {
  const item = selected.value;
  if (!item) return "";
  if (item.action) return item.action;
  const cp = uiText.value.commandPalette;
  if (item.group === "workspaces") return cp.switch;
  return item.group === "commands" ? cp.hintSelect : cp.locate;
});

function selectScope(key: Scope): void {
  scope.value = key;
  inputRef.value?.focus({ preventScroll: true });
}

function clearSearch(): void {
  query.value = "";
  inputRef.value?.focus({ preventScroll: true });
}

watch([query, scope], () => {
  activeIndex.value = 0;
  limit.value = pageSize;
  if (listRef.value) listRef.value.scrollTop = 0;
});

watch(
  () => props.show,
  async (open) => {
    if (!open) {
      returnFocus?.();
      returnFocus = null;
      return;
    }
    returnFocus = rememberFocus();
    composing.value = false;
    compositionEndedAt = 0;
    query.value = "";
    scope.value = "all";
    activeIndex.value = 0;
    await nextTick();
    inputRef.value?.focus({ preventScroll: true });
  },
  { immediate: true },
);

watch(
  () => flatOrderedItems.value.length,
  (count) => {
    if (count === 0) activeIndex.value = 0;
    else if (activeIndex.value >= count) activeIndex.value = 0;
  },
);

function scrollActiveIntoView(): void {
  void nextTick(() => {
    const active = listRef.value?.querySelector<HTMLElement>(".command-palette-item.is-active");
    active?.scrollIntoView?.({ block: "nearest" });
  });
}

function executeItem(item: PaletteItem | undefined): void {
  if (!item) return;
  if (!item.keepOpen) {
    returnFocus = null;
    emit("close");
  }
  item.run();
}

function handleInputKeydown(event: KeyboardEvent): void {
  if (isComposingKeydown(event)) return;
  const total = flatOrderedItems.value.length;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    emit("close");
    return;
  }
  if (event.key === "Tab") {
    event.preventDefault();
    const keys = scopes.value;
    const next = keys.indexOf(scope.value) + (event.shiftKey ? -1 : 1);
    selectScope(keys[(next + keys.length) % keys.length]);
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (total > 0) {
      activeIndex.value = (activeIndex.value + 1) % total;
      scrollActiveIntoView();
    }
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    if (total > 0) {
      activeIndex.value = (activeIndex.value - 1 + total) % total;
      scrollActiveIntoView();
    }
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    executeItem(flatOrderedItems.value[activeIndex.value]);
  }
}

function handleBackdropKeydown(event: KeyboardEvent): void {
  if (props.show && event.key === "Escape" && !composing.value && !isImeComposing(event)) {
    event.preventDefault();
    event.stopPropagation();
    emit("close");
  }
}

onMounted(() => window.addEventListener("keydown", handleBackdropKeydown, true));
onBeforeUnmount(() => window.removeEventListener("keydown", handleBackdropKeydown, true));
</script>

<template>
  <Teleport to="body">
    <Transition name="command-palette">
      <div
        v-if="show"
        class="command-palette-backdrop"
        data-testid="command-palette-backdrop"
        @mousedown.self="emit('close')"
      >
        <div
          class="command-palette-dialog"
          role="dialog"
          aria-modal="true"
          :aria-label="uiText.commandPalette.title"
          data-testid="command-palette"
        >
          <div class="command-palette-input-row">
            <NIcon class="command-palette-search-icon" :component="Search" :size="16" />
            <input
              ref="inputRef"
              v-model="query"
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              :aria-controls="resultId"
              :aria-activedescendant="selected ? `${resultId}-${activeIndex}` : undefined"
              class="command-palette-input"
              data-testid="command-palette-input"
              :placeholder="uiText.commandPalette.placeholder"
              :aria-label="uiText.commandPalette.placeholder"
              autocomplete="off"
              spellcheck="false"
              @compositionstart="handleCompositionStart"
              @compositionend="handleCompositionEnd"
              @keydown="handleInputKeydown"
            />
            <button
              v-if="query"
              class="command-palette-clear"
              type="button"
              :aria-label="uiText.commandPalette.clear"
              :title="uiText.commandPalette.clear"
              @mousedown.prevent
              @click="clearSearch"
            >
              <NIcon :component="CircleX" :size="16" />
            </button>
            <button
              type="button"
              class="command-palette-kbd"
              data-testid="command-palette-close"
              :aria-label="uiText.common.close"
              :title="`${uiText.common.close} (Esc)`"
              @click="emit('close')"
            >
              Esc
            </button>
          </div>

          <div class="command-palette-scopes" role="group" :aria-label="uiText.commandPalette.hintCategory" @mousedown.prevent>
            <button
              v-for="key in scopes"
              :key="key"
              type="button"
              :data-scope="key"
              :aria-pressed="scope === key"
              @click="selectScope(key)"
            >{{ key === "all" ? uiText.commandPalette.all : uiText.commandPalette.groups[key] }}</button>
          </div>

          <div v-if="!groupedItems.length" class="command-palette-empty" role="status">
            <p data-testid="command-palette-empty">{{ uiText.commandPalette.empty }}</p>
            <button v-if="scope !== 'all'" type="button" @mousedown.prevent @click="selectScope('all')">
              {{ uiText.commandPalette.searchAll }}
            </button>
          </div>
          <div :id="resultId" ref="listRef" class="command-palette-results" role="listbox" :aria-label="uiText.commandPalette.title">
            <section v-for="group in groupedItems" :key="group.key" class="command-palette-group" role="group" :aria-label="group.label">
              <div class="command-palette-group-header">
                <h3 class="command-palette-group-title">{{ group.label }} <span>{{ group.total }}</span></h3>
                <button
                  v-if="group.showAll"
                  type="button"
                  :data-show-all="group.key"
                  @mousedown.prevent
                  @click="selectScope(group.key)"
                >{{ uiText.commandPalette.showAll }}<NIcon :component="ChevronRight" :size="12" /></button>
              </div>
              <button
                v-for="item in group.items"
                :key="item.id"
                type="button"
                role="option"
                :id="`${resultId}-${item.flatIndex}`"
                tabindex="-1"
                class="command-palette-item"
                :class="{ 'is-active': item.flatIndex === activeIndex, 'is-done': item.done }"
                :aria-selected="item.flatIndex === activeIndex"
                :data-command-id="item.id"
                @mousemove="activeIndex = item.flatIndex"
                @mousedown.prevent
                @click="executeItem(item)"
              >
                <span class="command-palette-item-icon" aria-hidden="true">
                  <NIcon :component="item.icon" :size="15" />
                </span>
                <span class="command-palette-item-text">
                  <HighlightText class="command-palette-item-title" :text="item.title" :query="query" />
                  <HighlightText v-if="item.subtitle" class="command-palette-item-subtitle" :text="item.subtitle" :query="query" />
                </span>
                <span v-if="item.checked" class="command-palette-item-check" aria-hidden="true">
                  <NIcon :component="Check" :size="14" />
                </span>
              </button>
            </section>
          </div>

          <div class="command-palette-footer" aria-hidden="true">
            <span><kbd>↑</kbd><kbd>↓</kbd> {{ uiText.commandPalette.hintNavigate }}</span>
            <span><kbd>Tab</kbd> {{ uiText.commandPalette.hintCategory }}</span>
            <span><kbd>Esc</kbd> {{ uiText.commandPalette.hintClose }}</span>
            <span v-if="selected" class="command-palette-action">{{ actionLabel }} <kbd>↵</kbd></span>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
