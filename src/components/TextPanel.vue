<script setup lang="ts">
import SmartPasteIcon from "./SmartPasteIcon.vue";
import ContextMenu from "./ContextMenu.vue";
import { computed, h, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import type { Component, VNode } from "vue";
import { NIcon } from "naive-ui";
import type { DropdownOption } from "naive-ui";
import {
  CircleHelp as HelpCircleOutline,
  Trash2 as TrashOutline,
  Scissors as CutOutline,
} from "lucide-vue-next";
import { Bold, Italic, ListMinus, ListOrdered, Paintbrush, RotateCcw, RemoveFormatting, Strikethrough, Underline } from "lucide-vue-next";
import { POLISH_STYLE_ENTRIES } from "../state/polishStyles";
import SparklesOutlineIcon from "./SparklesOutlineIcon.vue";
import type { LineItem, MarkColor, TextMark } from "../types";
import { GUIDE_MENU_OPTION } from "../state/defaults";
import { getUiText } from "../state/i18n";
import type { AppLanguage } from "../types";
import {
  computeCaretRevealScroll,
  continueListPaste,
  editorStateFromLines,
  getLineTextStartOffset,
  handleTextareaTab,
  insertIndentedLineBreak,
  insertPlainLineBreak,
  joinNextListItem,
  linesFromEditorState,
  moveCaretToLineBoundary,
  moveTextareaLineWithMarks,
  renumberOrderedListText,
  setTextareaListStyle,
} from "../utils/textEditor";
import { clearMarksInRange, MARK_COLORS, toggleMarkInRange, buildMirrorSegments, translateMarksForEdit, type MirrorSegment } from "../utils/textMarks";
import { createExclusiveContextMenu } from "../utils/contextMenu";
import { copySelection, copyTextToClipboard, getSelectionRange, hasSelection, pasteWithBrowserCommand, probeClipboardForTextPaste } from "../utils/clipboard";
import { renderIcon, CopyActionIcon as CopyOutline, PasteActionIcon as ClipboardOutline } from "../utils/dropdownIcons";
import { clampCaret, setStickySelection } from "../utils/caret";
import { isImeComposing } from "../utils/ime";
import type { PolishKind, PolishResult, PolishStyle } from "../sync/polishClient";
import { runSelectionPolish, runSmartPaste, selectionPolishMessages, smartPasteMessages } from "../utils/smartPaste";
import type { SmartPastePhase } from "../utils/smartPaste";
import EditableTitle from "./EditableTitle.vue";

const props = withDefaults(defineProps<{
  titleId: string;
  title: string;
  lines: LineItem[];
  placeholder?: string;
  split?: boolean;
  hideHeader?: boolean;
  autoGrow?: boolean;
  delegateBlankContextMenu?: boolean;
  language?: AppLanguage;
  polish?: (kind: PolishKind, text: string, style?: PolishStyle) => Promise<PolishResult>;
}>(), {
  language: "zh",
});

const emit = defineEmits<{
  titleUpdate: [id: string, value: string];
  update: [lines: LineItem[]];
  focus: [element: HTMLElement];
  blur: [element: HTMLElement];
  guide: [element: HTMLElement, immediate?: boolean];
  blankContextMenu: [event: MouseEvent];
  polishMessage: [phase: SmartPastePhase, message: string, anchor: HTMLElement | undefined];
}>();

const isDragHover = ref(false);
const isLocalDrag = ref(false);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const initialEditorState = editorStateFromLines(props.lines);
const text = ref(initialEditorState.text);
const editorMarks = ref<TextMark[]>(initialEditorState.marks);
const committedText = ref(initialEditorState.text);
const mirrorRef = ref<HTMLElement | null>(null);
const selectionMirrorRef = ref<HTMLElement | null>(null);
// Skew short runs after layout so the caret keeps the same glyph advances.
// Keep whitespace in normal flow and allow wrapping between CJK characters.
function italicRuns(segment: MirrorSegment): MirrorSegment[] {
  if (!segment.italic) return [segment];
  const runs = segment.chunk.split(/(\s+|[（《「『【“‘]*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]\p{M}*[，。！？、：；）》」』】”’]*)/u);
  return runs.filter(Boolean).map(chunk => ({ ...segment, chunk, italic: !!chunk.trim() }));
}
const baseMirrorSegments = computed(() => {
  const segments = buildMirrorSegments(text.value, editorMarks.value);
  return segments.some(segment => segment.italic) ? segments.flatMap(italicRuns) : segments;
});
const showSelectionToolbar = ref(false);
const toolbarElement = ref<HTMLElement | null>(null);
const visibleSelection = ref<{ start: number; end: number } | null>(null);
type SelectionPart = MirrorSegment & { selected: boolean };
type SelectionSegment = SelectionPart | { parts: SelectionPart[] };
const mirrorSegments = computed(() => {
  const selection = visibleSelection.value;
  let offset = 0;
  return baseMirrorSegments.value.flatMap<SelectionSegment>((segment) => {
    const start = offset;
    const end = start + segment.chunk.length;
    offset = end;
    const boundaries = [start, end];
    // Keep newline characters in their own spans so WebKit does not paint a
    // selected inline fragment across the remainder of the preceding line.
    for (let i = 0; i < segment.chunk.length; i++) {
      if (segment.chunk[i] === "\n") boundaries.push(start + i, start + i + 1);
    }
    if (selection) {
      if (selection.start > start && selection.start < end) boundaries.push(selection.start);
      if (selection.end > start && selection.end < end) boundaries.push(selection.end);
    }
    const uniqueBoundaries = [...new Set(boundaries)].sort((a, b) => a - b);
    const parts = uniqueBoundaries.slice(0, -1).map((point, index) => ({
      ...segment,
      chunk: segment.chunk.slice(point - start, uniqueBoundaries[index + 1] - start),
      selected: Boolean(selection && point >= selection.start && point < selection.end),
    }));
    // Keep a split italic run in one skewed box so selection edges cannot introduce line breaks.
    return segment.italic && parts.length > 1 ? [{ parts }] : parts;
  });
});
/** textarea 会为结尾 \n 多出一行可滚动空行（光标要能落上去），pre-wrap 的 div 不渲染
 *  这条尾随空行——两层 scrollHeight 差一行，滚到接近底部时镜像被钳制、原生选区/光标与
 *  镜像字形错位一行。结尾补一个零宽字符把末行空行的行盒撑出来，滚动范围对齐。 */
const hasTrailingLineBreak = computed(() => text.value.endsWith("\n"));
const focused = ref(false);
const windowHasEditorFocus = ref(true);
const portalTarget = ref<string | HTMLElement>("body");
let mountedOwnerDoc: Document = document;
let mountedOwnerWin: Window = window;

function getOwnerDocument(): Document {
  return textareaRef.value?.ownerDocument ?? mountedOwnerDoc;
}

function getOwnerWindow(): Window {
  return getOwnerDocument().defaultView ?? mountedOwnerWin;
}

function handleWindowBlur(): void {
  windowHasEditorFocus.value = false;
  // Chromium may retain the textarea as activeElement when focus moves to the
  // browser chrome, then paint a stationary caret on return. Release that stale
  // focus so only a new editor focus can show the caret again.
  if (getOwnerDocument().activeElement === textareaRef.value) textareaRef.value?.blur();
}
const editing = ref(false);
const titleRef = ref<{ openMenuAt: (x: number, y: number, event?: Event) => void } | null>(null);
interface EditorSelection {
  start: number;
  end: number;
  direction?: HTMLTextAreaElement["selectionDirection"];
}

interface EditorSnapshot {
  text: string;
  marks: TextMark[];
  selection: EditorSelection;
}

const undoStack: EditorSnapshot[] = [];
const redoStack: EditorSnapshot[] = [];
let beforeInput: EditorSelection | undefined;
let compositionStart: EditorSnapshot | undefined;
let typing: { end: number; time: number } | undefined;
const lastCaret = ref<number | null>(null);
const lastTextSelection = ref<{ start: number; end: number } | null>(null);
const menu = ref<{
  x: number;
  y: number;
  anchor: HTMLElement;
  target?: HTMLTextAreaElement;
  canPaste?: boolean;
  selectionText?: string;
} | null>(null);
const uiText = computed(() => getUiText(props.language));
const guideMenuOption = computed<DropdownOption>(() => ({
  ...GUIDE_MENU_OPTION,
  label: uiText.value.common.tips,
}));
const exclusiveMenu = createExclusiveContextMenu(closeMenu);
const canDragSelectedText = computed(() => {
  const selection = lastTextSelection.value;
  return Boolean(selection && selection.start !== selection.end);
});

function mirrorSegmentClasses(segment: MirrorSegment & { selected?: boolean }): string[] {
  const classes: string[] = [];
  if (segment.highlight) classes.push(`mark-highlight-${segment.highlight}`);
  if (segment.color) classes.push(`mark-text-${segment.color}`);
  if (segment.strike) classes.push("mark-strike");
  if (segment.underline) classes.push("mark-underline");
  if (segment.bold) classes.push("mark-bold");
  if (segment.italic) classes.push("mark-italic");
  if (segment.selected) classes.push("is-selected");
  if (segment.chunk === "\n") classes.push("mirror-newline");
  return classes;
}

function syncMirrorScroll(event: Event): void {
  const textarea = event.currentTarget as HTMLTextAreaElement;
  if (props.autoGrow && textarea.scrollTop !== 0 && textarea.scrollHeight <= textarea.clientHeight + 1) {
    textarea.scrollTop = 0;
  }
  if (mirrorRef.value) mirrorRef.value.scrollTop = textarea.scrollTop;
  if (selectionMirrorRef.value) selectionMirrorRef.value.scrollTop = textarea.scrollTop;
}

let isUnmounted = false;
let pasteScrollFrame = 0;
let editorRevision = 0;
let textDragPreview: HTMLElement | null = null;

function clearTextDragPreview(): void {
  textDragPreview?.remove();
  textDragPreview = null;
}

function handleTextDragEnd(): void {
  clearTextDragPreview();
  handleDragLeaveClear();
}

function syncActiveSelection(): void {
  const textarea = textareaRef.value;
  if (textarea && getOwnerDocument().activeElement === textarea) syncVisibleSelection(textarea);
}

onMounted(() => {
  mountedOwnerDoc = textareaRef.value?.ownerDocument ?? document;
  mountedOwnerWin = mountedOwnerDoc.defaultView ?? window;
  portalTarget.value = mountedOwnerDoc !== document && mountedOwnerDoc.body ? mountedOwnerDoc.body : "body";
  exclusiveMenu.mount();
  mountedOwnerDoc.addEventListener("selectionchange", syncActiveSelection);
  mountedOwnerWin.addEventListener("blur", handleWindowBlur);
});
onUnmounted(() => {
  if (pasteScrollFrame) cancelAnimationFrame(pasteScrollFrame);
  cancelToolbarMenuClose();
  isUnmounted = true;
  clearTextDragPreview();
  mountedOwnerDoc.removeEventListener("selectionchange", syncActiveSelection);
  mountedOwnerWin.removeEventListener("blur", handleWindowBlur);
  exclusiveMenu.unmount();
});


const MARK_COLOR_LABEL_KEYS = {
  amber: "markColorAmber",
  rose: "markColorRose",
  green: "markColorGreen",
  blue: "markColorBlue",
  violet: "markColorViolet",
} as const;

function restoreDefaultOption(key: string): DropdownOption {
  return { key, label: uiText.value.common.restoreDefault, icon: renderIcon(RotateCcw) };
}

/** 「高亮 / 文字颜色」共用的色板子菜单：5 色 + 清除项。色点用 icon 槽渲染，label 保持纯字符串。 */
function buildColorSubmenu(type: "highlight" | "color"): DropdownOption[] {
  return [
    ...MARK_COLORS.map((color) => ({
      label: uiText.value.common[MARK_COLOR_LABEL_KEYS[color]],
      key: `format-${type}-${color}`,
      icon: () => h("span", { class: `mark-swatch mark-swatch-${color}` }),
    })),
    { type: "divider", key: `format-${type}-divider` },
    restoreDefaultOption(`format-${type}-clear`),
  ];
}

function parseMarkColor(value: string): MarkColor | null {
  return (MARK_COLORS as readonly string[]).includes(value) ? (value as MarkColor) : null;
}

/** 格式变更的统一落点：换 marks → 入撤销栈 → 上报。文本不动。 */
function applyMarkChange(next: TextMark[]): void {
  editorRevision++;
  recordUndoState();
  editorMarks.value = next;
  emit("update", linesFromEditorState(text.value, next));
}

function finishFormatChange(target: HTMLTextAreaElement, caret: number): void {
  lastTextSelection.value = null;
  lastCaret.value = caret;
  collapseSelection(target, caret);
  target.draggable = false;
  syncVisibleSelection(target);
  window.setTimeout(() => {
    if (!hasSelection(target)) syncVisibleSelection(target);
  });
}

const textStyles = [
  { type: "bold", icon: Bold },
  { type: "italic", icon: Italic },
  { type: "underline", icon: Underline },
  { type: "strike", icon: Strikethrough },
] as const;
const textStyleOptions = computed<DropdownOption[]>(() => textStyles.map(({ type, icon }) => ({
  label: uiText.value.common[type], key: `format-${type}`, icon: renderIcon(icon),
})));

/** 右键「格式」组：toggle 施加/取消选区格式；父级 key（自身带子菜单）忽略。 */
function applyFormatFromMenu(key: string, target: HTMLTextAreaElement): void {
  if (key === "format" || key === "format-highlight" || key === "format-color") return;
  const range = getTextSelectionRange(target);
  if (range.start === range.end) return;
  if (!editing.value || target.readOnly) startEditingFromTextarea(target);
  const textValue = text.value;
  const apply = (marks: TextMark[]) => {
    applyMarkChange(marks);
    finishFormatChange(target, range.end);
  };
  if (key === "format-clear-all") {
    apply(clearMarksInRange(editorMarks.value, range));
    return;
  }
  if (key === "format-style-clear") {
    apply(clearMarksInRange(editorMarks.value, range, textStyles.map(style => style.type)));
    return;
  }
  if (key === "format-highlight-clear") {
    apply(clearMarksInRange(editorMarks.value, range, "highlight"));
    return;
  }
  if (key === "format-color-clear") {
    apply(clearMarksInRange(editorMarks.value, range, "color"));
    return;
  }
  const style = textStyles.find(({ type }) => key === `format-${type}`);
  if (style) {
    apply(toggleMarkInRange(textValue, editorMarks.value, range, style.type));
    return;
  }
  const highlightColor = key.startsWith("format-highlight-") ? parseMarkColor(key.slice("format-highlight-".length)) : null;
  if (highlightColor) {
    apply(toggleMarkInRange(textValue, editorMarks.value, range, "highlight", highlightColor));
    return;
  }
  const textColor = key.startsWith("format-color-") ? parseMarkColor(key.slice("format-color-".length)) : null;
  if (textColor) {
    apply(toggleMarkInRange(textValue, editorMarks.value, range, "color", textColor));
  }
}

interface FormatShortcut {
  type: TextMark["type"];
  color?: MarkColor;
}

function getFormatShortcut(event: KeyboardEvent): FormatShortcut | null {
  if (event.repeat) return null;
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (!event.shiftKey && key === "b") return { type: "bold" };
  if (!event.shiftKey && key === "i") return { type: "italic" };
  if (!event.shiftKey) return null;
  if (key === "h") return { type: "highlight", color: "amber" };
  if (key === "x") return { type: "strike" };
  if (key === "u") return { type: "underline" };
  return null;
}

/** 快捷键格式化：要求非空选区，无选区静默不动作（与菜单口径一致）。 */
function applyFormatShortcut(textarea: HTMLTextAreaElement, shortcut: FormatShortcut): void {
  const range = getTextSelectionRange(textarea);
  if (range.start === range.end) return;
  applyMarkChange(toggleMarkInRange(text.value, editorMarks.value, range, shortcut.type, shortcut.color));
  finishFormatChange(textarea, range.end);
}

const listStyleOptions = computed<DropdownOption[]>(() => [
  { label: uiText.value.common.numberedList, key: "list-numbered", icon: renderIcon(ListOrdered) },
  { label: uiText.value.common.dashList, key: "list-bullet", icon: renderIcon(ListMinus) },
  restoreDefaultOption("list-plain"),
]);

const menuOptions = computed<DropdownOption[]>(() => {
  const options: DropdownOption[] = [];
  const target = menu.value?.target;
  if (target) {
    if (canCopyTextSelection(target)) options.push({ label: uiText.value.common.cut, key: "cut", icon: renderIcon(CutOutline) });
    options.push({ label: uiText.value.common.copy, key: "copy", disabled: !canCopyTextSelection(target), icon: renderIcon(CopyOutline) });
    options.push({ label: uiText.value.common.paste, key: "paste", disabled: !menu.value?.canPaste, icon: renderIcon(ClipboardOutline) });
    if (props.polish) {
      options.push({ label: uiText.value.common.smartPaste, key: "smart-paste", disabled: !menu.value?.canPaste, icon: renderIcon(SmartPasteIcon) });
    }
    if (props.polish) {
      options.push({
        label: uiText.value.common.smartPolish,
        key: "smart-polish",
        disabled: !menu.value?.selectionText,
        icon: renderIcon(SparklesOutlineIcon, false, 14),
        children: POLISH_STYLE_ENTRIES.map(({ key, labelKey }) => ({ label: uiText.value.common[labelKey], key })),
      });
    }
    options.push({
      label: uiText.value.common.listStyle, key: "list-style",
      icon: renderIcon(ListOrdered), children: listStyleOptions.value,
    });
    {
      options.push({
        label: uiText.value.common.format,
        key: "format",
        disabled: !menu.value?.selectionText,
        icon: renderIcon(Paintbrush),
        children: [
          {
            label: uiText.value.common.highlight,
            key: "format-highlight",
            icon: () => h("span", { class: "selection-color-icon selection-background-icon", "aria-hidden": "true" }, "A"),
            children: buildColorSubmenu("highlight"),
          },
          {
            label: uiText.value.common.textColor,
            key: "format-color",
            icon: () => h("span", { class: "selection-color-icon selection-foreground-icon", "aria-hidden": "true" }, "A"),
            children: buildColorSubmenu("color"),
          },
          ...textStyleOptions.value,
          { type: "divider", key: "format-divider" },
          { label: uiText.value.common.clearAllMarks, key: "format-clear-all", icon: renderIcon(RemoveFormatting) },
        ],
      });
    }
    options.push({ label: uiText.value.common.delete, key: "delete", disabled: !menu.value?.selectionText, icon: renderIcon(TrashOutline, true) });
  }
  if (!target) options.push({ ...guideMenuOption.value, icon: renderIcon(HelpCircleOutline) });
  return options;
});

watch(
  () => props.lines,
  (lines) => {
    const next = editorStateFromLines(lines);
    if (next.text === text.value && isSameMarks(next.marks, editorMarks.value)) return;
    editorRevision++;
    text.value = next.text;
    committedText.value = next.text;
    editorMarks.value = next.marks;
    undoStack.length = redoStack.length = 0;
    beforeInput = undefined;
    compositionStart = undefined;
    typing = undefined;
  },
  { deep: true },
);

// marks 恒按 start 有序（normalizeMarkList/mergeMarkList 排序，translate/双向转换保序），故逐位比较即集合比较。
function isSameMarks(left: TextMark[], right: TextMark[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((mark, index) => {
    const other = right[index];
    return mark.type === other.type && mark.start === other.start && mark.end === other.end && mark.color === other.color;
  });
}

const textPanelClasses = computed(() => ({
  panel: !props.split,
  "is-focused": focused.value,
  "split-block": props.split,
}));

function handleBeforeInput(event: Event): void {
  const textarea = event.currentTarget as HTMLTextAreaElement;
  const type = (event as InputEvent).inputType;
  if (event.cancelable && (type === "historyUndo" || type === "historyRedo")) {
    event.preventDefault();
    if (type === "historyUndo") undoLastTextChange(textarea);
    else redoLastTextChange(textarea);
    return;
  }
  beforeInput = readSelection(textarea);
}

function handleInput(event: Event): void {
  const selection = beforeInput;
  beforeInput = undefined;
  update(selection, (event as InputEvent).inputType);
}

// Vue may send a final input event on compositionend. Keep the live mirror
// updated while composing, but never put intermediate spellings in history.
function finishComposition(): void {
  const previous = compositionStart;
  if (!previous) return;
  if (textareaRef.value?.value !== committedText.value) update();
  compositionStart = undefined;
  beforeInput = undefined;
  if (previous.text !== committedText.value || !isSameMarks(previous.marks, editorMarks.value)) {
    pushUndo(previous);
  }
}

function update(selection?: EditorSelection, inputType?: string): void {
  if (!editing.value) return;
  const textarea = textareaRef.value;
  if (textarea) syncVisibleSelection(textarea);
  const previous = editorStateFromLines(props.lines);
  if (committedText.value === previous.text && (textarea?.value ?? text.value) === previous.text && isSameMarks(previous.marks, editorMarks.value)) return;
  if (textarea) normalizeTextareaText(textarea, selection, inputType);
  else commitEditorText(text.value);
  if (previous.text === text.value && isSameMarks(previous.marks, editorMarks.value)) return;
  emit("update", linesFromEditorState(text.value, editorMarks.value));
}

function handleKeydown(event: KeyboardEvent): void {
  const textarea = textareaRef.value;
  if (!textarea) return;
  if (!editing.value) return;
  if (isImeComposing(event)) return;
  const formatShortcut = getFormatShortcut(event);
  if (formatShortcut) {
    event.preventDefault();
    applyFormatShortcut(textarea, formatShortcut);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) redoLastTextChange(textarea);
    else undoLastTextChange(textarea);
    return;
  }
  if (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redoLastTextChange(textarea);
    return;
  }
  if (!event.shiftKey && (event.metaKey || event.ctrlKey) && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    const edge = event.key === "ArrowLeft" ? "start" : "end";
    lastCaret.value = moveCaretToLineBoundary(textarea, edge);
    return;
  }
  if (!event.shiftKey && (event.metaKey || event.ctrlKey) && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    event.preventDefault();
    const selection = readSelection(textarea);
    const moved = moveTextareaLineWithMarks(textarea, event.key === "ArrowUp" ? -1 : 1, editorMarks.value);
    if (moved !== undefined) {
      commitEditorText(moved.text, moved.marks, selection);
      update();
    }
    return;
  }
  if (event.key === "Delete" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const selection = readSelection(textarea);
    if (joinNextListItem(textarea)) {
      event.preventDefault();
      update(selection);
      nextTick(() => revealCaretInTextarea(textarea));
    }
    return;
  }
  if (event.key === "Tab") {
    event.preventDefault();
    const selection = readSelection(textarea);
    handleTextareaTab(textarea, event.shiftKey);
    update(selection);
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const selection = readSelection(textarea);
    if (event.shiftKey) insertPlainLineBreak(textarea);
    else insertIndentedLineBreak(textarea);
    normalizeTextareaText(textarea, selection);
    // 两跳 nextTick：update() 的重编号改写 text.value 后再等一帧镜像层渲染完毕，
    // reveal 才能按镜像实测光标行的视觉矩形（折行也准）。
    nextTick(() => {
      update();
      nextTick(() => revealCaretInTextarea(textarea));
    });
  }
}

/**
 * 合成 Enter（setRangeText）不走浏览器原生的「光标可见化」滚动：滚到底部时新行
 * 落到视口外，光标随回车逐行走出视野而视口冻结。优先用镜像层 Range 实测光标行
 * 的视觉矩形（镜像与 textarea 排版契约同步，软折行/长行也准）；镜像不可用或无
 * 布局（jsdom）时退回 computeCaretRevealScroll 的逻辑行估算（不感知折行）。
 * 需要滚动时滚动 textarea 并同步镜像层。
 */
function revealCaretInTextarea(textarea: HTMLTextAreaElement): void {
  const style = getOwnerWindow().getComputedStyle(textarea);
  const fontSize = parseFloat(style.fontSize) || 16;
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.2;
  const paddingTop = parseFloat(style.paddingTop) || 0;
  const paddingBottom = parseFloat(style.paddingBottom) || 0;
  if (props.autoGrow) {
    revealCaretInScrollableAncestor(textarea, mirrorRef.value, lineHeight);
    return;
  }
  const measured = measureCaretLineShift(textarea, mirrorRef.value, { paddingTop, paddingBottom, lineHeight });
  let shift: number | null;
  if (measured !== null) {
    shift = measured;
  } else {
    const target = computeCaretRevealScroll({
      value: textarea.value,
      caret: textarea.selectionStart ?? textarea.value.length,
      scrollTop: textarea.scrollTop,
      clientHeight: textarea.clientHeight,
      lineHeight,
      paddingTop,
      paddingBottom,
    });
    shift = target === null ? null : target - textarea.scrollTop;
  }
  if (shift === null || Math.abs(shift) < 1) return;
  const maxScroll = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
  const next = Math.max(0, Math.min(textarea.scrollTop + shift, maxScroll));
  if (Math.abs(next - textarea.scrollTop) < 1) return;
  textarea.scrollTop = next;
  if (mirrorRef.value) mirrorRef.value.scrollTop = textarea.scrollTop;
  if (selectionMirrorRef.value) selectionMirrorRef.value.scrollTop = textarea.scrollTop;
}

/**
 * 镜像层实测光标行的可见性：按字符偏移在镜像文本节点上建 Range 覆盖整行，取包
 * 围盒与 textarea 视口（去上下内边距）比较。空行的行盒由换行符归属上一行测不出
 * ——改为测上方最近非空行的盒底，加空行步数×行高推算。返回需要的滚动量（正=向
 * 下滚）；镜像未就绪/无布局（jsdom 全零矩形）返回 null 交由调用方走估算兜底。
 */
function measureCaretLineRect(
  textarea: HTMLTextAreaElement,
  mirror: HTMLElement | null,
  lineHeight: number,
): { top: number; bottom: number } | null {
  if (!mirror || typeof Range.prototype.getBoundingClientRect !== "function") return null;
  const value = textarea.value;
  const caret = Math.max(0, Math.min(textarea.selectionStart ?? value.length, value.length));
  const lineStart = caret <= 0 ? 0 : value.lastIndexOf("\n", caret - 1) + 1;
  const nextBreak = value.indexOf("\n", caret);
  const lineEnd = nextBreak === -1 ? value.length : nextBreak;

  if (lineEnd > lineStart) {
    const positioned = buildMirrorRange(mirror, lineStart, Math.min(value.length, lineEnd + 1));
    if (!positioned) return null;
    const rect = positioned.getBoundingClientRect();
    if (rect.height <= 0) return null;
    return { top: rect.top, bottom: rect.bottom };
  }

  let probeEnd = lineStart - 1;
  let steps = 1;
  while (probeEnd >= 0) {
    const probeStart = probeEnd <= 0 ? 0 : value.lastIndexOf("\n", probeEnd - 1) + 1;
    if (probeEnd > probeStart) {
      const positioned = buildMirrorRange(mirror, probeStart, probeEnd + 1);
      if (positioned) {
        const rect = positioned.getBoundingClientRect();
        if (rect.height > 0) {
          const top = rect.bottom + (steps - 1) * lineHeight;
          return { top, bottom: top + lineHeight };
        }
      }
      return null;
    }
    steps += 1;
    probeEnd = probeStart - 1;
  }
  return null;
}

function findScrollableAncestor(element: HTMLElement, allowUnfilled = false): HTMLElement | null {
  let parent = element.parentElement;
  while (parent) {
    const overflowY = getComputedStyle(parent).overflowY;
    if (/auto|scroll/.test(overflowY) && (allowUnfilled || parent.scrollHeight > parent.clientHeight + 1)) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

function revealCaretInScrollableAncestor(
  textarea: HTMLTextAreaElement,
  mirror: HTMLElement | null,
  lineHeight: number,
): void {
  const scrollContainer = findScrollableAncestor(textarea);
  if (!scrollContainer) return;
  const caretRect = measureCaretLineRect(textarea, mirror, lineHeight);
  if (!caretRect) return;
  const view = scrollContainer.getBoundingClientRect();
  const stickyHead = textarea.closest<HTMLElement>(".space-card")?.querySelector<HTMLElement>(".space-card-head");
  const topInset = (stickyHead?.getBoundingClientRect().height || 0) + 8;
  const bottomInset = 12;
  let delta = 0;
  if (caretRect.bottom > view.bottom - bottomInset) {
    delta = caretRect.bottom - (view.bottom - bottomInset);
  } else if (caretRect.top < view.top + topInset) {
    delta = caretRect.top - (view.top + topInset);
  }
  if (Math.abs(delta) < 1) return;
  const maxScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
  scrollContainer.scrollTop = Math.max(0, Math.min(maxScroll, scrollContainer.scrollTop + delta));
}

function measureCaretLineShift(
  textarea: HTMLTextAreaElement,
  mirror: HTMLElement | null,
  pads: { paddingTop: number; paddingBottom: number; lineHeight: number },
): number | null {
  const rect = measureCaretLineRect(textarea, mirror, pads.lineHeight);
  if (!rect) return null;
  return caretShiftFromRect(rect.top, rect.bottom, textarea, pads);
}

function caretShiftFromRect(
  rectTop: number,
  rectBottom: number,
  textarea: HTMLTextAreaElement,
  pads: { paddingTop: number; paddingBottom: number },
): number | null {
  const view = textarea.getBoundingClientRect();
  const viewTop = view.top + pads.paddingTop;
  const viewBottom = view.bottom - pads.paddingBottom;
  if (rectBottom > viewBottom + 0.5) return rectBottom - viewBottom;
  if (rectTop < viewTop - 0.5) return rectTop - viewTop;
  return 0;
}

/** 在镜像层文本节点上按全文偏移建 Range（镜像渲染同一全文，按标记边界分段）；
 *  偏移越界（渲染滞后/尾垫差异）返回 null。 */
function buildMirrorRange(mirror: HTMLElement, start: number, end: number): Range | null {
  const ownerDoc = mirror.ownerDocument ?? getOwnerDocument();
  const range = ownerDoc.createRange();
  const walker = ownerDoc.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  let consumed = 0;
  let anchor: { node: Text; offset: number } | null = null;
  let head: { node: Text; offset: number } | null = null;
  let node = walker.nextNode();
  while (node) {
    const text = node as Text;
    const length = text.length;
    if (anchor === null && start <= consumed + length) anchor = { node: text, offset: start - consumed };
    if (head === null && end <= consumed + length) head = { node: text, offset: end - consumed };
    if (anchor && head) break;
    consumed += length;
    node = walker.nextNode();
  }
  if (!anchor || !head) return null;
  range.setStart(anchor.node, Math.min(anchor.offset, anchor.node.length));
  range.setEnd(head.node, Math.min(head.offset, head.node.length));
  return range;
}

function handleFocus(event: FocusEvent): void {
  focused.value = true;
  windowHasEditorFocus.value = true;
  syncVisibleSelection(event.currentTarget as HTMLTextAreaElement);
  emit("focus", event.currentTarget as HTMLElement);
}

function handleBlur(event: FocusEvent): void {
  focused.value = false;
  showSelectionToolbar.value = false;
  syncVisibleSelection(event.currentTarget as HTMLTextAreaElement);
  finishComposition();
  beforeInput = typing = undefined;
  if (editing.value) update();
  editing.value = false;
  emit("blur", event.currentTarget as HTMLElement);
}

function openTitleMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest("button, input, textarea")) return;
  event.preventDefault();
  event.stopPropagation();
  titleRef.value?.openMenuAt(event.clientX, event.clientY, event);
}

function acceptsTextDrag(event: DragEvent): boolean {
  const types = Array.from(event.dataTransfer?.types ?? []);
  return !types.includes("Files") && ["text/plain", "text/uri-list", "application/x-todo-text", "application/x-quick-text"]
    .some((type) => types.includes(type));
}

function handleDragEnter(event: DragEvent): void {
  if (isLocalDrag.value) return;
  if (acceptsTextDrag(event)) isDragHover.value = true;
}

function handleDragLeaveClear(): void {
  isDragHover.value = false;
  isLocalDrag.value = false;
}

function getTextOffsetAtPoint(textarea: HTMLTextAreaElement, clientX: number, clientY: number): number {
  const rect = textarea.getBoundingClientRect();
  const style = getOwnerWindow().getComputedStyle(textarea);
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
  const paddingTop = parseFloat(style.paddingTop) || 0;
  const paddingLeft = parseFloat(style.paddingLeft) || 0;

  const y = clientY - rect.top - paddingTop + textarea.scrollTop;
  const lines = textarea.value.split("\n");
  const lineIndex = Math.max(0, Math.min(Math.floor(y / lineHeight), lines.length - 1));

  const canvas = getOwnerDocument().createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return textarea.value.length;
  ctx.font = `${style.fontSize} ${style.fontFamily}`;
  const lineText = lines[lineIndex];
  const x = clientX - rect.left - paddingLeft + textarea.scrollLeft;

  let col = 0;
  for (let i = 0; i < lineText.length; i++) {
    if (ctx.measureText(lineText.slice(0, i + 1)).width >= x) break;
    col = i + 1;
  }

  return lines.slice(0, lineIndex).reduce((sum, l) => sum + l.length + 1, 0) + col;
}

function handleDragOver(event: DragEvent): void {
  if (isLocalDrag.value) {
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    return;
  }
  if (acceptsTextDrag(event)) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    isDragHover.value = true;
  }
}

function handleTextareaDragOver(event: DragEvent): void {
  if (isLocalDrag.value) {
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    return;
  }
  event.preventDefault();
}

function handleTextareaDrop(event: DragEvent): void {
  if (isLocalDrag.value) {
    event.preventDefault();
    event.stopPropagation();
    isLocalDrag.value = false;
    return;
  }
}

function forwardWheelToScrollableAncestor(textarea: HTMLTextAreaElement, event: WheelEvent): void {
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? textarea.clientHeight : 1);
  if (!delta) return;
  let parent = textarea.parentElement;
  while (parent) {
    const overflowY = getComputedStyle(parent).overflowY;
    const maxParentScroll = parent.scrollHeight - parent.clientHeight;
    if (maxParentScroll > 1 && /auto|scroll/.test(overflowY)) {
      const nextScrollTop = Math.max(0, Math.min(maxParentScroll, parent.scrollTop + delta));
      if (nextScrollTop !== parent.scrollTop) {
        parent.scrollTop = nextScrollTop;
        return;
      }
    }
    parent = parent.parentElement;
  }
}

function handleTextareaWheel(event: WheelEvent): void {
  // 自适应撑高模式下 textarea 不承担内部滚动，直接交由浏览器原生滚轮驱动外层容器。
  if (props.autoGrow) return;
  // Ctrl+滚轮也用于触控板缩放，不拦截；横向滚轮不参与纵向边界判断。
  if (event.ctrlKey || event.deltaY === 0) return;
  const textarea = event.currentTarget as HTMLTextAreaElement;
  const maxScrollTop = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
  if (
    maxScrollTop <= 1 ||
    (event.deltaY < 0 && textarea.scrollTop <= 0) ||
    (event.deltaY > 0 && textarea.scrollTop >= maxScrollTop)
  ) {
    // 镜像只能同步 scrollTop，无法跟随原生输入框的边界回弹或外层滚动。
    // 在边界消耗原生滚轮并保持镜像贴合，同时把余量传递给外层可滚动分组容器。
    event.preventDefault();
    textarea.scrollTop = maxScrollTop <= 1 ? 0 : Math.max(0, Math.min(textarea.scrollTop, maxScrollTop));
    syncMirrorScroll(event);
    forwardWheelToScrollableAncestor(textarea, event);
  }
}

function handleExternalTextDrop(event: DragEvent): void {
  isDragHover.value = false;
  const wasLocal = isLocalDrag.value;
  isLocalDrag.value = false;
  if (wasLocal) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length > 0) return;
  const transfer = event.dataTransfer;
  const internalText = ["application/x-todo-text", "application/x-quick-text"]
    .map((type) => transfer?.getData(type) ?? "")
    .find((text) => text.trim()) ?? "";
  const dropped = internalText || transfer?.getData("text/plain") || "";
  if (!dropped.trim()) return;
  event.preventDefault();
  event.stopPropagation();
  const textarea = textareaRef.value;
  if (textarea && !editing.value) startEditingFromTextarea(textarea);
  const current = text.value;
  const inserted = current && !current.endsWith("\n") ? `\n${dropped}` : dropped;
  const next = current + inserted;
  applyEditorText(next);
  if (textarea) {
    const cursorPos = next.length;
    textarea.setSelectionRange(cursorPos, cursorPos);
    void nextTick(() => { textarea.scrollTop = textarea.scrollHeight; });
  }
  emit("update", linesFromEditorState(text.value, editorMarks.value));
}

async function startEditing(event: MouseEvent): Promise<void> {
  const textarea = event.currentTarget as HTMLTextAreaElement;
  if (editing.value) return;
  const preservedSelection = getRememberedSelection(textarea);
  startEditingFromTextarea(textarea);
  await nextTick();
  textareaRef.value?.focus({ preventScroll: true });
  if (textareaRef.value) {
    if (preservedSelection) {
      restoreSelection(textareaRef.value, preservedSelection);
    } else {
      const caret = lastCaret.value ?? textarea.selectionStart ?? textarea.value.length;
      collapseSelection(textareaRef.value, caret);
      lastTextSelection.value = null;
    }
  }
}

function handlePointerDown(event: PointerEvent): void {
  const textarea = event.currentTarget as HTMLTextAreaElement;
  if (!hasSelection(textarea)) {
    lastTextSelection.value = null;
    textarea.draggable = false;
  } else {
    rememberTextSelection(textarea);
  }

  const prev = lastTextSelection.value;
  if (prev && prev.start !== prev.end) {
    try {
      const offset = getTextOffsetAtPoint(textarea, event.clientX, event.clientY);
      const onSelection = offset >= prev.start && offset < prev.end;
      textarea.draggable = onSelection;
      if (!onSelection) lastTextSelection.value = null;
    } catch {
      textarea.draggable = true;
    }
  }

  if (event.pointerType !== "touch") return;
  unlockTextareaBeforeNativeFocus(textarea);
}

function handleTouchStart(event: TouchEvent): void {
  if (typeof window.PointerEvent !== "undefined") return;
  unlockTextareaBeforeNativeFocus(event.currentTarget as HTMLTextAreaElement);
}

function startEditingFromTextarea(textarea: HTMLTextAreaElement, keyboardFocus = false): void {
  const preservedSelection = getRememberedSelection(textarea);
  const caret = preservedSelection?.start ?? lastCaret.value ?? textarea.selectionStart ?? textarea.value.length;
  editing.value = true;
  typing = undefined;
  unlockTextareaForMobileKeyboard(textarea, caret, keyboardFocus);
  if (preservedSelection) restoreSelection(textarea, preservedSelection);
}

function focusEditor(): void {
  const textarea = textareaRef.value;
  if (!textarea) return;
  startEditingFromTextarea(textarea, true);
}

async function appendPaste(): Promise<void> {
  const target = textareaRef.value;
  if (!target) return;
  const end = text.value.length;
  await pasteTextFromClipboard(target, { start: end, end }, true);
  await nextTick();
  if (!isUnmounted) scrollToEnd();
}

/** Header paste always appends to this editor, independently of its selection. */
async function appendSmartPaste(): Promise<void> {
  const target = textareaRef.value;
  if (!target || !props.polish) return;
  const end = text.value.length;
  await smartPasteFromClipboard(target, { range: { start: end, end }, baseline: text.value });
  await nextTick();
  if (!isUnmounted) scrollToEnd();
}

/** 外部（拖拽粘贴）追加行后滚到编辑器末尾，让新行可见。 */
function scrollToEnd(): void {
  const target = textareaRef.value;
  if (!target) return;
  const scroll = (element: HTMLElement, getTop: () => number) => {
    if (pasteScrollFrame) cancelAnimationFrame(pasteScrollFrame);
    const start = element.scrollTop;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      element.scrollTop = getTop();
      pasteScrollFrame = 0;
      return;
    }
    let startTime: number | undefined;
    const tick = (now: number) => {
      startTime ??= now;
      const progress = Math.min((now - startTime) / 220, 1);
      element.scrollTop = start + (getTop() - start) * (1 - (1 - progress) ** 3);
      pasteScrollFrame = progress < 1 ? requestAnimationFrame(tick) : 0;
    };
    pasteScrollFrame = requestAnimationFrame(tick);
  };
  if (props.autoGrow) {
    target.scrollTop = 0;
    if (mirrorRef.value) mirrorRef.value.scrollTop = 0;
    if (selectionMirrorRef.value) selectionMirrorRef.value.scrollTop = 0;
    const scrollContainer = findScrollableAncestor(target, true);
    if (scrollContainer) {
      scroll(scrollContainer, () => {
        const targetRect = target.getBoundingClientRect();
        const view = scrollContainer.getBoundingClientRect();
        const maxScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
        return targetRect.bottom > view.bottom - 12
          ? Math.max(0, Math.min(maxScroll, scrollContainer.scrollTop + targetRect.bottom - view.bottom + 16))
          : scrollContainer.scrollTop;
      });
    }
    return;
  }
  scroll(target, () => target.scrollHeight);
}

defineExpose({
  appendPaste,
  appendSmartPaste,
  focusEditor,
  scrollToEnd,
});

function unlockTextareaBeforeNativeFocus(textarea: HTMLTextAreaElement): void {
  if (editing.value) return;
  editing.value = true;
  textarea.readOnly = false;
  textarea.removeAttribute("readonly");
  textarea.inputMode = "text";
  textarea.setAttribute("inputmode", "text");
}

function unlockTextareaForMobileKeyboard(textarea: HTMLTextAreaElement, caret: number, keyboardFocus = false): void {
  textarea.readOnly = false;
  textarea.removeAttribute("readonly");
  textarea.inputMode = "text";
  textarea.setAttribute("inputmode", "text");
  if (keyboardFocus) {
    if (getOwnerDocument().activeElement === textarea) textarea.blur();
    textarea.focus();
  } else {
    textarea.focus({ preventScroll: true });
  }
  collapseSelection(textarea, caret);
}

function updateSelectionToolbar(): void {
  const textarea = textareaRef.value;
  showSelectionToolbar.value = Boolean(textarea && getOwnerDocument().activeElement === textarea
    && hasSelection(textarea) && (!menu.value || toolbarMenuKind.value));
}

// Only the active selection tracks layout, in its own document (including PiP).
watch(toolbarElement, (toolbar, _, onCleanup) => {
  const textarea = textareaRef.value;
  const mirror = selectionMirrorRef.value;
  if (!toolbar || !textarea || !mirror) return;
  const win = textarea.ownerDocument.defaultView ?? window;
  const column = findScrollableAncestor(textarea, true);
  const heading = textarea.closest(".space-card")?.querySelector(".space-card-head");
  const spans = mirror.getElementsByClassName("is-selected");
  const gap = 8;

  const position = () => {
    const first = spans[0]?.getClientRects()[0] ?? spans[0]?.getBoundingClientRect();
    const last = spans[spans.length - 1]?.getBoundingClientRect();
    const frame = textarea.getBoundingClientRect();
    const clip = column?.getBoundingClientRect();
    const top = Math.max(0, frame.top, clip?.top ?? 0, heading?.getBoundingClientRect().bottom ?? 0);
    const bottom = Math.min(win.innerHeight, frame.bottom, clip?.bottom ?? win.innerHeight);
    if (!first || !last || top >= bottom || last.bottom <= top || first.top >= bottom) {
      toolbar.style.visibility = "hidden";
      return;
    }
    const { width, height } = toolbar.getBoundingClientRect();
    const left = Math.max(gap, Math.min(first.left, win.innerWidth - width - gap));
    const above = first.top - height - gap;
    const below = last.bottom + gap;
    const y = above < top && below + height <= bottom ? below : Math.max(gap, above);
    Object.assign(toolbar.style, { left: `${left}px`, top: `${y}px`, visibility: "visible" });
  };

  function onLayoutChange(): void {
    if (toolbarMenuKind.value) closeMenu();
    position();
  }
  const stop = watch(visibleSelection, position, { immediate: true, flush: "post" });
  const resize = win.ResizeObserver && new win.ResizeObserver(position);
  resize?.observe(textarea);
  resize?.observe(toolbar);
  textarea.addEventListener("scroll", onLayoutChange);
  column?.addEventListener("scroll", onLayoutChange);
  win.addEventListener("resize", onLayoutChange);
  onCleanup(() => {
    stop();
    resize?.disconnect();
    textarea.removeEventListener("scroll", onLayoutChange);
    column?.removeEventListener("scroll", onLayoutChange);
    win.removeEventListener("resize", onLayoutChange);
  });
}, { flush: "post" });

let toolbarMenuCloseTimer: ReturnType<typeof setTimeout> | undefined;
function cancelToolbarMenuClose(): void {
  clearTimeout(toolbarMenuCloseTimer);
}
function hasHoverMenu(): boolean {
  return toolbarMenuKind.value !== null && toolbarMenuKind.value !== "polish";
}
function closeHoverMenu(): void {
  cancelToolbarMenuClose();
  if (hasHoverMenu()) closeMenu();
}
function scheduleToolbarMenuClose(): void {
  cancelToolbarMenuClose();
  if (hasHoverMenu()) {
    toolbarMenuCloseTimer = setTimeout(closeMenu, 150);
  }
}

type ToolbarMenu = "highlight" | "color" | "style" | "list" | "polish";
function openToolbarMenu(event: MouseEvent, kind: ToolbarMenu): void {
  cancelToolbarMenuClose();
  const target = textareaRef.value;
  if (!target) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = { x: rect.left, y: rect.bottom, anchor: event.currentTarget as HTMLElement, target, selectionText: selectedTextareaText(target) };
  toolbarMenuKind.value = kind;
}
const toolbarMenuKind = ref<ToolbarMenu | null>(null);
const activeMenuOptions = computed<DropdownOption[]>(() => {
  const kind = toolbarMenuKind.value;
  if (kind === "style") return [...textStyleOptions.value, restoreDefaultOption("format-style-clear")];
  if (kind === "list") return listStyleOptions.value;
  if (kind === "polish") return POLISH_STYLE_ENTRIES.map(({ key, labelKey }) => ({ label: uiText.value.common[labelKey], key }));
  return kind ? buildColorSubmenu(kind) : menuOptions.value;
});
function toolbarBold(): void {
  closeMenu();
  if (textareaRef.value) applyFormatFromMenu("format-bold", textareaRef.value);
}

function rememberCaret(event: MouseEvent): void {
  const textarea = event.currentTarget as HTMLTextAreaElement;
  syncVisibleSelection(textarea);
  updateSelectionToolbar();
  if (hasSelection(textarea)) {
    rememberTextSelection(textarea);
    return;
  }
  if (event.button !== 2) lastTextSelection.value = null;
  textarea.draggable = false;
  lastCaret.value = textarea.selectionStart ?? textarea.value.length;
}

function rememberSelection(event: Event): void {
  const textarea = event.currentTarget as HTMLTextAreaElement;
  syncVisibleSelection(textarea);
  if (!hasSelection(textarea)) lastTextSelection.value = null;
  rememberTextSelection(textarea);
  textarea.draggable = hasSelection(textarea);
  updateSelectionToolbar();
  // 仅当 textarea 仍持焦点（用户正在拖选）才借此进入编辑态：浏览器在失焦后
  // 还会补发迟到的 select 事件，此时重夺焦点会让图片预览「打开即失焦」，
  // 空格打在复活的选区上把选中文字替换成一个空格。
  if (hasSelection(textarea) && !editing.value && getOwnerDocument().activeElement === textarea) {
    startEditingFromTextarea(textarea);
    restoreSelection(textarea, getTextSelectionRange(textarea));
  }
}

function syncVisibleSelection(textarea: HTMLTextAreaElement): void {
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  visibleSelection.value = start < end ? { start, end } : null;
  if (start === end) showSelectionToolbar.value = false;
}

function openTextMenu(event: MouseEvent): void {
  showSelectionToolbar.value = false;
  const rawTarget = event.target;
  const target = rawTarget === textareaRef.value
    ? (textareaRef.value ?? undefined)
    : (rawTarget instanceof HTMLTextAreaElement ? rawTarget : undefined);
  if (!target && props.delegateBlankContextMenu) {
    event.preventDefault();
    event.stopPropagation();
    emit("blankContextMenu", event);
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  toolbarMenuKind.value = null;
  if (target && hasSelection(target)) rememberTextSelection(target);
  exclusiveMenu.notifyOpen(event, { replacingExistingMenu: Boolean(menu.value) });
  menu.value = {
    x: event.clientX,
    y: event.clientY,
    anchor: event.currentTarget as HTMLElement,
    target,
    canPaste: target ? canPasteText(target) : false,
    selectionText: target ? selectedTextareaText(target) : "",
  };
}

function closeMenu(): void {
  menu.value = null;
  toolbarMenuKind.value = null;
}

function handleTextDragStart(event: DragEvent): void {
  const target = event.currentTarget as HTMLTextAreaElement;
  const range = getTextSelectionRange(target);
  const selectedText = target.value.slice(range.start, range.end);
  if (!selectedText.trim() || !event.dataTransfer) {
    event.preventDefault();
    return;
  }
  isLocalDrag.value = true;
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData("text/plain", selectedText);
  clearTextDragPreview();
  if (event.dataTransfer.setDragImage) {
    const ownerDoc = getOwnerDocument();
    const preview = ownerDoc.createElement("div");
    preview.className = "notebook-text-drag-preview";
    preview.textContent = selectedText;
    preview.setAttribute("aria-hidden", "true");
    const style = getOwnerWindow().getComputedStyle(target);
    preview.style.font = style.font;
    preview.style.lineHeight = style.lineHeight;
    ownerDoc.body.appendChild(preview);
    textDragPreview = preview;
    event.dataTransfer.setDragImage(preview, 12, 12);
  }
}

async function handleMenuSelect(key: string): Promise<void> {
  const current = menu.value;
  const anchor = current?.anchor;
  const target = current?.target;
  const canPaste = Boolean(current?.canPaste);
  closeMenu();
  if (key === "cut" && target) {
    const range = getTextSelectionRange(target);
    const baseline = target.value;
    const revision = editorRevision;
    const selected = baseline.slice(range.start, range.end);
    if (!selected || !await copyTextToClipboard(selected, () => isUnmounted || editorRevision !== revision, getOwnerWindow())) return;
    if (isUnmounted || editorRevision !== revision || target.value !== baseline) return;
    target.setSelectionRange(range.start, range.end);
    deleteTextSelection(target);
    return;
  }
  if (key === "copy" && target) {
    if (!canCopyTextSelection(target)) return;
    await copyTextSelection(target);
    return;
  }
  if (key === "paste" && target) {
    if (!canPaste) return;
    await pasteTextFromClipboard(target);
    return;
  }
  if (key === "smart-paste" && target) {
    if (!canPaste) return;
    await smartPasteFromClipboard(target);
    return;
  }
  const polishStyle = POLISH_STYLE_ENTRIES.find((entry) => entry.key === key)?.style;
  if (polishStyle && target) {
    const selectionText = selectedTextareaText(target);
    if (!selectionText.trim()) return;
    await polishSelection(target, selectionText, polishStyle);
    return;
  }
  const listStyle = key.startsWith("list-") ? key.slice("list-".length) : null;
  if (target && (listStyle === "numbered" || listStyle === "bullet" || listStyle === "plain")) {
    const range = getTextSelectionRange(target);
    if (!editing.value || target.readOnly) startEditingFromTextarea(target);
    target.setSelectionRange(range.start, range.end);
    setTextareaListStyle(target, listStyle);
    finishTextEdit(target, range);
    return;
  }
  if (key.startsWith("format-") && target) {
    applyFormatFromMenu(key, target);
    return;
  }
  if (key === "delete" && target) {
    deleteTextSelection(target);
    return;
  }
  if (key === "guide" && anchor) emit("guide", anchor, true);
}

function rememberTextSelection(target: HTMLTextAreaElement): void {
  if (!hasSelection(target)) return;
  lastTextSelection.value = {
    start: target.selectionStart ?? 0,
    end: target.selectionEnd ?? 0,
  };
}

function getTextSelectionRange(target: HTMLTextAreaElement): { start: number; end: number } {
  return getSelectionRange(target, lastTextSelection.value ?? undefined);
}

function canCopyTextSelection(target: HTMLTextAreaElement): boolean {
  const range = getTextSelectionRange(target);
  return range.start !== range.end;
}

function canPasteText(target: HTMLTextAreaElement): boolean {
  const ownerClipboard = getOwnerWindow().navigator?.clipboard;
  return Boolean(target && (ownerClipboard?.readText || navigator.clipboard?.readText));
}

async function copyTextSelection(target: HTMLTextAreaElement | HTMLInputElement): Promise<void> {
  const range = target.tagName === "TEXTAREA"
    ? getTextSelectionRange(target as HTMLTextAreaElement)
    : { start: target.selectionStart ?? 0, end: target.selectionEnd ?? target.selectionStart ?? 0 };
  await copySelection(target, range);
}

/** 删除（便签区选中文本）：清除记忆选区并把光标塌缩到删除点，与AI润色落位后的清理同语义。 */
function deleteTextSelection(target: HTMLTextAreaElement): void {
  const range = getTextSelectionRange(target);
  if (range.start === range.end) return;
  if (!editing.value || target.readOnly) startEditingFromTextarea(target);
  target.setSelectionRange(range.start, range.end);
  target.setRangeText("", range.start, range.end, "end");
  normalizeTextareaText(target, range);
  lastTextSelection.value = null;
  collapseSelection(target, target.selectionStart ?? 0);
  emit("update", linesFromEditorState(text.value, editorMarks.value));
}

function handleListPaste(event: ClipboardEvent): void {
  if (!editing.value || event.defaultPrevented) return;
  const target = event.currentTarget as HTMLTextAreaElement;
  const range = readSelection(target);
  const replacement = continueListPaste(target.value, range, event.clipboardData?.getData("text/plain") ?? "");
  if (replacement === undefined) return;
  event.preventDefault();
  target.setRangeText(replacement, range.start, range.end, "end");
  finishTextEdit(target, range);
}

async function pasteTextFromClipboard(target: HTMLTextAreaElement, range = getTextSelectionRange(target), appendOnNewLine = false): Promise<void> {
  if (!editing.value || target.readOnly) startEditingFromTextarea(target);
  const revision = editorRevision;
  target.setSelectionRange(range.start, range.end);
  const probe = await probeClipboardForTextPaste(getOwnerWindow());
  if (isUnmounted || editorRevision !== revision) return;
  if (probe.kind === "text") {
    const replacement = continueListPaste(target.value, range, probe.text);
    target.setRangeText(replacement ?? probe.text, range.start, range.end, "end");
    if (replacement !== undefined) appendOnNewLine = false;
  } else if (!pasteWithBrowserCommand(target, range)) {
    // 剪贴板没有文字（或是图片）：不再静默返回，出对应气泡——图片还给出去向
    //（Ctrl+V 会贴到贴图区）。
    const message = probe.kind === "image"
      ? uiText.value.app.pasteImageClipboard
      : uiText.value.app.pasteEmptyClipboard;
    emit("polishMessage", "fallback", message, target.closest<HTMLElement>(".text-panel") ?? undefined);
    return;
  }
  if (appendOnNewLine && range.start > 0 && target.value[range.start - 1] !== "\n") {
    const end = target.selectionEnd;
    target.setRangeText("\n", range.start, range.start, "end");
    target.setSelectionRange(end + 1, end + 1);
  }
  finishTextEdit(target, range);
}

function finishTextEdit(target: HTMLTextAreaElement, range: EditorSelection): void {
  normalizeTextareaText(target, range);
  finishFormatChange(target, target.selectionEnd);
  emit("update", linesFromEditorState(text.value, editorMarks.value));
}

/** 智能粘贴（便签区）：剪贴板全文交服务端排版润色，失败退化为原文粘贴。 */
async function smartPasteFromClipboard(
  target: HTMLTextAreaElement,
  landing: PolishLanding = { range: getTextSelectionRange(target), baseline: text.value },
): Promise<void> {
  if (!props.polish) return;
  await runSmartPaste({
    kind: "note",
    polish: props.polish,
    messages: smartPasteMessages(uiText.value, "note"),
    anchor: target.closest<HTMLElement>(".text-panel") ?? undefined,
    insert: (items) => insertTextsAtSelection(target, items.map((item) => item.text), landing),
    fallbackTexts: (raw) => [raw],
    notify: (phase, message, anchor) => emit("polishMessage", phase, message, anchor),
  });
}

/** AI 润色（便签区选中文本）：选中内容按所选风格交服务端排版润色并原位替换选区，失败/超长保留原文。 */
async function polishSelection(target: HTMLTextAreaElement, selectionText: string, style: PolishStyle): Promise<void> {
  if (!props.polish) return;
  const landing: PolishLanding = { range: getTextSelectionRange(target), baseline: text.value };
  await runSelectionPolish({
    text: selectionText,
    kind: "note",
    style,
    polish: props.polish,
    messages: selectionPolishMessages(uiText.value),
    anchor: target.closest<HTMLElement>(".text-panel") ?? undefined,
    apply: (texts) => insertTextsAtSelection(target, texts, landing, "replace"),
    notify: (phase, message, anchor) => emit("polishMessage", phase, message, anchor),
  });
}

/** 进入流程时捕获的落位上下文：选区与基线文本，迟到结果应用前据此做过期判断。 */
interface PolishLanding {
  range: { start: number; end: number };
  baseline: string;
}

/** 整理结果落位到捕获选区：进入编辑态、替换选区、编号归一化、上报 update，与普通粘贴同语义。
 *  mode="block"（智能粘贴）：整理结果视为整行条目，插入点在既有行中间时补前后换行；
 *  mode="replace"（选中文本 AI 润色）：原位替换选区，不额外另起一行，保持原有行号与位置。
 *  流程途中组件被卸载或文本已被改动（用户编辑/并发的另一条流程先落位）时丢弃结果，避免旧内容写进新现场。
 *  落位后取消选区：光标塌缩到插入块末尾，并清除记忆选区——旧偏移在结果文本上已错位，保留会被
 *  getSelectionRange 复活，让下次右键/粘贴作用于错误的文本。 */
function insertTextsAtSelection(
  target: HTMLTextAreaElement,
  texts: string[],
  landing: PolishLanding,
  mode: "block" | "replace" = "block",
): void {
  if (texts.length === 0) return;
  if (isUnmounted || text.value !== landing.baseline) return;
  const { range } = landing;
  if (!editing.value || target.readOnly) startEditingFromTextarea(target);
  target.setSelectionRange(range.start, range.end);
  const block = texts.join("\n");
  const replacement = mode === "replace"
    ? polishedSelectionForRange(landing.baseline, range, texts)
    : continueListPaste(landing.baseline, range, block) ?? textBlockForRange(landing.baseline, range, block);
  target.setRangeText(replacement, range.start, range.end, "end");
  finishTextEdit(target, range);
}

/** 整理结果是整行条目：插入点落在既有行中间时在块前后补换行，避免把整理结果拼进行内。 */
function textBlockForRange(value: string, range: { start: number; end: number }, block: string): string {
  const before = value.slice(0, range.start);
  const after = value.slice(range.end);
  const leadBreak = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
  const tailBreak = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
  return `${leadBreak}${block}${tailBreak}`;
}

/** 选中文本 AI 润色的原位替换：不插入额外换行，保留选区原有的前后空白与行首缩进；
 *  若选区仅覆盖单行中的部分内容（行内选区），将多条结果合并为单行，避免拆断原行。 */
function polishedSelectionForRange(value: string, range: { start: number; end: number }, texts: string[]): string {
  const selected = value.slice(range.start, range.end);
  const leading = selected.match(/^(\s*)/)?.[1] ?? "";
  const trailing = leading.length < selected.length ? (selected.match(/(\s*)$/)?.[1] ?? "") : "";
  const core = selected.slice(leading.length, selected.length - trailing.length);
  const coreEnd = range.end - trailing.length;
  const lastNewlineInLeading = leading.lastIndexOf("\n");
  const leadingIndent = leading.slice(lastNewlineInLeading + 1);
  const beforeLeadingIndent = range.start + (lastNewlineInLeading >= 0 ? lastNewlineInLeading + 1 : 0);
  const startsAtLineStart = beforeLeadingIndent === 0 || value[beforeLeadingIndent - 1] === "\n";
  const endsAtLineEnd = coreEnd === value.length || value[coreEnd] === "\n";
  const isInlineSelection = !core.includes("\n") && (!startsAtLineStart || !endsAtLineEnd);
  const lineIndent = startsAtLineStart ? leadingIndent : "";

  const normalizedItems = texts.map((item) => item.replace(/\r\n?/g, "\n"));
  let body: string;
  if (isInlineSelection) {
    body = normalizedItems.map((item) => item.replace(/\n+/g, " ").trim()).filter(Boolean).join(" ");
  } else {
    body = normalizedItems.map((item, index) => {
      let next = item;
      if (index === 0 && leading) next = next.trimStart();
      if (index === normalizedItems.length - 1 && trailing) next = next.trimEnd();
      if (lineIndent && index > 0) next = `${lineIndent}${next.trimStart()}`;
      return next;
    }).join("\n");
  }
  if (!body.trim()) return selected;
  return `${leading}${body}${trailing}`;
}

/** 右键时刻目标编辑器里的选中文本（无选区返回空串）。 */
function selectedTextareaText(target: HTMLTextAreaElement): string {
  const range = getTextSelectionRange(target);
  return range.start === range.end ? "" : target.value.slice(range.start, range.end);
}


function applyEditorText(next: string): void {
  commitEditorText(next);
}

function normalizeTextareaText(textarea: HTMLTextAreaElement, selection?: EditorSelection, inputType?: string): void {
  const insertionHint = selection && selection.start === selection.end ? selection.start : undefined;
  const raw = textarea.value;
  const normalized = renumberOrderedListText(raw);
  if (normalized !== raw) {
    const selectionStart = textarea.selectionStart ?? raw.length;
    const selectionEnd = textarea.selectionEnd ?? selectionStart;
    const nextSelectionStart = getAdjustedSelectionOffset(raw, normalized, selectionStart);
    const nextSelectionEnd = getAdjustedSelectionOffset(raw, normalized, selectionEnd);
    textarea.value = normalized;
    if (mirrorRef.value) mirrorRef.value.scrollTop = textarea.scrollTop;
    if (selectionMirrorRef.value) selectionMirrorRef.value.scrollTop = textarea.scrollTop;
    textarea.setSelectionRange(nextSelectionStart, nextSelectionEnd);
  }
  // Keep the structural edit separate from cascading renumbering when mapping
  // marks, while recording the whole user action as a single undo snapshot.
  const rawMarks = translateMarksForEdit(editorMarks.value, committedText.value, raw, insertionHint);
  commitEditorText(normalized, translateMarksForEdit(rawMarks, raw, normalized), selection, inputType);
}

/** 重编号后的光标平移。重编号是逐行等量映射（行数不变、只改写行内标记），因此按
 *  「行号 + 行内偏移」定位：行未变则原位；行内标记被改写（如 1.→3.）则标记后的
 *  偏移随新标记平移、标记内的偏移吸附到新标记末尾。旧实现按公共前后缀圈出变化
 *  区域，光标落在区域内时直接丢到区域末尾——级联重编号时区域会跨到最后一行，
 *  把 Shift+Tab 反缩进的光标甩到最后一条编号行上。 */
function getAdjustedSelectionOffset(raw: string, normalized: string, offset: number): number {
  const prefixLength = getCommonPrefixLength(raw, normalized);
  if (prefixLength >= offset) return offset;
  const rawLines = raw.split("\n");
  const normalizedLines = normalized.split("\n");
  let rawStart = 0;
  let normalizedStart = 0;
  for (let index = 0; index < rawLines.length; index += 1) {
    const rawLine = rawLines[index] ?? "";
    const normalizedLine = normalizedLines[index] ?? rawLine;
    if (offset <= rawStart + rawLine.length) {
      const position = offset - rawStart;
      if (rawLine === normalizedLine) return normalizedStart + position;
      const rawTextStart = getLineTextStartOffset(rawLine);
      const normalizedTextStart = normalizedStart + getLineTextStartOffset(normalizedLine);
      return clampSelectionOffset(
        position <= rawTextStart ? normalizedTextStart : normalizedTextStart + (position - rawTextStart),
        normalized.length,
      );
    }
    rawStart += rawLine.length + 1;
    normalizedStart += normalizedLine.length + 1;
  }
  return clampSelectionOffset(normalized.length, normalized.length);
}

function getCommonPrefixLength(left: string, right: string): number {
  const maxLength = Math.min(left.length, right.length);
  let index = 0;
  while (index < maxLength && left[index] === right[index]) index += 1;
  return index;
}

function clampSelectionOffset(offset: number, textLength: number): number {
  return Math.max(0, Math.min(offset, textLength));
}

function readSelection(textarea: HTMLTextAreaElement): EditorSelection {
  return { start: textarea.selectionStart, end: textarea.selectionEnd, direction: textarea.selectionDirection };
}

function snapshot(selection = readSelection(textareaRef.value!)): EditorSnapshot {
  return { text: committedText.value, marks: [...editorMarks.value], selection };
}

function pushUndo(previous: EditorSnapshot): void {
  typing = undefined;
  redoStack.length = 0;
  if (undoStack.length >= 50) undoStack.shift();
  undoStack.push(previous);
}

function recordUndoState(selection?: EditorSelection, inputType?: string): void {
  if (compositionStart) return;
  const textarea = textareaRef.value;
  const inserting = inputType === "insertText" && !!selection && !!textarea;
  const now = Date.now();
  if (!inserting || !typing || selection.start !== selection.end || typing.end !== selection.start || now - typing.time > 800) {
    pushUndo(snapshot(selection));
  }
  if (inserting) typing = { end: textarea.selectionEnd, time: now };
}

/** 所有文本变更的唯一入口：marks 平移、undo 快照、text/DOM 同步都在这里。 */
function commitEditorText(next: string, marks?: TextMark[], selection?: EditorSelection, inputType?: string): void {
  if (next === committedText.value && (!marks || isSameMarks(marks, editorMarks.value))) return;
  editorRevision++;
  // Programmatic edits and some browsers do not dispatch beforeinput.
  if (!selection && textareaRef.value?.value !== committedText.value) {
    const start = getCommonPrefixLength(committedText.value, next);
    selection = { start, end: start };
  }
  recordUndoState(selection, inputType);
  editorMarks.value = marks ?? translateMarksForEdit(editorMarks.value, committedText.value, next);
  committedText.value = next;
  text.value = next;
  const textarea = textareaRef.value;
  if (textarea && textarea.value !== next) textarea.value = next;
}

function undoLastTextChange(textarea: HTMLTextAreaElement): void {
  const previous = undoStack.pop();
  if (!previous) return;
  redoStack.push(snapshot());
  restoreEditorSnapshot(textarea, previous);
}

function redoLastTextChange(textarea: HTMLTextAreaElement): void {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(snapshot());
  restoreEditorSnapshot(textarea, next);
}

function restoreEditorSnapshot(textarea: HTMLTextAreaElement, previous: EditorSnapshot): void {
  editorRevision++;
  beforeInput = typing = undefined;
  if (pasteScrollFrame) cancelAnimationFrame(pasteScrollFrame);
  const scrollTop = textarea.scrollTop;
  editorMarks.value = [...previous.marks];
  committedText.value = previous.text;
  text.value = previous.text;
  textarea.value = previous.text;
  const { start, end, direction } = previous.selection;
  textarea.setSelectionRange(start, end, direction);
  lastCaret.value = direction === "backward" ? start : end;
  lastTextSelection.value = start === end ? null : { start, end };
  syncVisibleSelection(textarea);
  textarea.scrollTop = scrollTop;
  emit("update", linesFromEditorState(previous.text, previous.marks));
  nextTick(() => {
    if (textarea !== textareaRef.value || getOwnerDocument().activeElement !== textarea) return;
    if (mirrorRef.value) mirrorRef.value.scrollTop = textarea.scrollTop;
    if (selectionMirrorRef.value) selectionMirrorRef.value.scrollTop = textarea.scrollTop;
    revealCaretInTextarea(textarea);
  });
}

function collapseSelection(textarea: HTMLTextAreaElement, caret: number): void {
  const position = clampCaret(caret, textarea.value.length);
  setStickySelection(textarea, position, position);
}

function getRememberedSelection(textarea: HTMLTextAreaElement): { start: number; end: number } | null {
  const selection = lastTextSelection.value;
  if (!selection || selection.start === selection.end || selection.end > textarea.value.length) return null;
  if ((textarea.selectionStart ?? 0) !== selection.start || (textarea.selectionEnd ?? 0) !== selection.end) return null;
  return selection;
}

function restoreSelection(textarea: HTMLTextAreaElement, selection: { start: number; end: number }): void {
  setStickySelection(textarea, selection.start, selection.end);
}
</script>

<template>
  <section class="text-panel" :class="[textPanelClasses, { 'drag-hover': isDragHover }]" @dragenter="handleDragEnter" @dragleave="handleDragLeaveClear" @drop="handleDragLeaveClear" @dragend="handleTextDragEnd">
    <div v-if="!hideHeader" class="panel-header" @contextmenu="openTitleMenu">
      <h2>
        <EditableTitle
          ref="titleRef"
          :id="titleId"
          :value="title"
          :edit-label="uiText.common.rename"
          @update="(id, value) => emit('titleUpdate', id, value)"
        />
      </h2>
      <slot name="actions" />
    </div>
    <div class="text-editor-frame" @contextmenu="openTextMenu" @dragover="handleDragOver" @drop="handleExternalTextDrop">
      <div ref="mirrorRef" class="text-mirror" aria-hidden="true"><span
        v-for="(segment, index) in baseMirrorSegments"
        :key="index"
        :class="mirrorSegmentClasses(segment)"
      >{{ segment.chunk }}</span><span v-if="hasTrailingLineBreak" class="mirror-trailing-pad">&#8203;</span></div>
      <div ref="selectionMirrorRef" class="text-mirror text-selection-mirror" aria-hidden="true">
        <span
          v-for="(segment, index) in mirrorSegments"
          :key="index"
          :class="'parts' in segment ? 'mark-italic' : mirrorSegmentClasses(segment)"
        >
          <template v-if="'parts' in segment">
            <span v-for="(part, i) in segment.parts" :key="i" :class="mirrorSegmentClasses(part)">{{ part.chunk }}</span>
          </template>
          <template v-else>{{ segment.chunk }}</template>
        </span>
        <span v-if="hasTrailingLineBreak" class="mirror-trailing-pad">&#8203;</span>
      </div>
      <textarea
        ref="textareaRef"
        v-model="text"
        class="text-editor-textarea board-textarea large-textarea"
        :class="{ 'window-unfocused': !windowHasEditorFocus }"
        :rows="autoGrow ? 1 : undefined"
        :placeholder="placeholder"
        :readonly="!editing"
        :inputmode="editing ? 'text' : 'none'"
        :draggable="canDragSelectedText"
        spellcheck="false"
        @paste="handleListPaste"
        @beforeinput="handleBeforeInput"
        @compositionstart="compositionStart = snapshot()"
        @compositionend="finishComposition"
        @input="handleInput"
        @palette-reveal="revealCaretInTextarea($event.currentTarget as HTMLTextAreaElement)"
        @keydown="handleKeydown"
        @mouseup="rememberCaret"
        @pointerdown="handlePointerDown"
        @touchstart="handleTouchStart"
        @dragstart="handleTextDragStart"
        @dragover="handleTextareaDragOver"
        @drop="handleTextareaDrop"
        @wheel="handleTextareaWheel"
        @scroll="syncMirrorScroll"
        @select="rememberSelection"
        @selectionchange="syncActiveSelection"
        @click="startEditing"
        @dblclick="startEditing"
        @focus="handleFocus"
        @blur="handleBlur"
      />
    </div>
    <Teleport :to="portalTarget">
      <div v-if="showSelectionToolbar" ref="toolbarElement" class="selection-toolbar" @mousedown.prevent @mouseenter="cancelToolbarMenuClose" @mouseleave="scheduleToolbarMenuClose">
        <button type="button" :aria-label="uiText.common.highlight" :title="uiText.common.highlight" @mouseenter="openToolbarMenu($event, 'highlight')" @click="openToolbarMenu($event, 'highlight')"><span class="selection-color-icon selection-background-icon" aria-hidden="true">A</span></button>
        <button type="button" :aria-label="uiText.common.textColor" :title="uiText.common.textColor" @mouseenter="openToolbarMenu($event, 'color')" @click="openToolbarMenu($event, 'color')"><span class="selection-color-icon selection-foreground-icon" aria-hidden="true">A</span></button>
        <button type="button" :aria-label="uiText.common.bold" :title="uiText.common.bold" aria-haspopup="menu" :aria-expanded="toolbarMenuKind === 'style'" @mouseenter="openToolbarMenu($event, 'style')" @click="toolbarBold"><Bold :size="16" /></button>
        <button type="button" :aria-label="uiText.common.listStyle" :title="uiText.common.listStyle" @mouseenter="openToolbarMenu($event, 'list')" @click="openToolbarMenu($event, 'list')"><ListOrdered :size="16" /></button>
        <button v-if="polish" type="button" :aria-label="uiText.common.smartPolish" :title="uiText.common.smartPolish" @mouseenter="closeHoverMenu" @click="openToolbarMenu($event, 'polish')"><SparklesOutlineIcon class="selection-toolbar-icon" /><span>{{ uiText.common.smartPolish }}</span></button>
      </div>
    </Teleport>
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :options="activeMenuOptions" :to="portalTarget"
      :polish-labels="true"
      @mouseenter="cancelToolbarMenuClose" @mouseleave="scheduleToolbarMenuClose" @select="handleMenuSelect" @clickoutside="exclusiveMenu.handleClickOutside" />
  </section>
</template>
