/**
 * Clipboard helpers shared by the text/todo editors, quick buttons, and tools.
 * Every write prefers the async Clipboard API and falls back to a hidden
 * textarea + `document.execCommand("copy")` for browsers/embedded webviews
 * where `navigator.clipboard` is missing or permission-denied.
 */

export type SelectionRange = { start: number; end: number };

export function hasSelection(target: HTMLTextAreaElement | HTMLInputElement): boolean {
  return (target.selectionStart ?? 0) !== (target.selectionEnd ?? 0);
}

/** Resolve a selection range, falling back to a remembered range (menus blur the field). */
export function getSelectionRange(
  target: HTMLTextAreaElement | HTMLInputElement,
  fallback?: SelectionRange,
): SelectionRange {
  if (hasSelection(target)) {
    return { start: target.selectionStart ?? 0, end: target.selectionEnd ?? 0 };
  }
  if (fallback && fallback.start !== fallback.end && fallback.end <= target.value.length) return fallback;
  const caret = target.selectionStart ?? 0;
  return { start: caret, end: caret };
}

function resolveClipboardWindow(target?: HTMLTextAreaElement | HTMLInputElement | null, targetWindow?: Window): Window {
  return targetWindow ?? target?.ownerDocument?.defaultView ?? window;
}

/** Copy text via the async Clipboard API, falling back to a hidden textarea.
 *  `shouldAbort` runs after a failed async write: returning true skips the
 *  execCommand fallback (e.g. the caller's UI state changed meanwhile). */
export async function copyTextToClipboard(
  text: string,
  shouldAbort: () => boolean = () => false,
  targetWindow?: Window,
): Promise<boolean> {
  const win = targetWindow ?? window;
  const clipboards = win !== window && typeof win.navigator?.clipboard?.writeText === "function"
    ? [win.navigator.clipboard, navigator.clipboard]
    : [navigator.clipboard];
  for (const clipboard of clipboards) {
    if (typeof clipboard?.writeText !== "function") continue;
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to next clipboard or execCommand when async clipboard access is denied.
    }
  }
  if (shouldAbort()) return false;
  return copyTextWithBrowserCommand(text, win);
}

/** Legacy synchronous copy through an off-screen textarea (execCommand). */
export function copyTextWithBrowserCommand(text: string, targetWindow: Window = window): boolean {
  const doc = targetWindow.document ?? document;
  const textarea = doc.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  doc.body.append(textarea);
  textarea.focus();
  textarea.setSelectionRange(0, textarea.value.length);
  const copied = doc.execCommand?.("copy") ?? false;
  textarea.remove();
  return copied;
}

/** Copy the selected slice of an editor field (async API first, execCommand fallback). */
export async function copySelection(
  target: HTMLTextAreaElement | HTMLInputElement,
  range: SelectionRange,
): Promise<void> {
  const selectedText = target.value.slice(range.start, range.end);
  if (!selectedText) return;
  await copyTextToClipboard(selectedText, undefined, resolveClipboardWindow(target));
}

/** Read clipboard text; undefined when the async API is unavailable or denied. */
export async function readClipboardText(targetWindow?: Window): Promise<string | undefined> {
  const win = targetWindow ?? window;
  const clipboards = win !== window && typeof win.navigator?.clipboard?.readText === "function"
    ? [win.navigator.clipboard, navigator.clipboard]
    : [navigator.clipboard];
  for (const clipboard of clipboards) {
    if (typeof clipboard?.readText !== "function") continue;
    try {
      return await clipboard.readText();
    } catch {
      // Try fallback window clipboard if available.
    }
  }
  return undefined;
}

export type TextPasteProbe = { kind: "text"; text: string } | { kind: "image" } | { kind: "empty" };

/** 文字粘贴前的剪贴板诊断：有文字 / 剪贴板里是图片 / 没有可用文字。
 *  readText 区分不了空与图片，图片探测走 clipboard.read() 的类型清单；
 *  读不到格式清单时按「没有文字」口径降级（与图片直读同一套平台限制）。 */
export async function probeClipboardForTextPaste(targetWindow?: Window): Promise<TextPasteProbe> {
  const text = await readClipboardText(targetWindow);
  if (typeof text === "string" && text.trim()) return { kind: "text", text };
  const win = targetWindow ?? window;
  const clipboards = (win !== window && win.navigator?.clipboard ? [win.navigator.clipboard, navigator.clipboard] : [navigator.clipboard]) as Array<
    (Clipboard & { read?: () => Promise<ClipboardItem[]> }) | undefined
  >;
  for (const clipboard of clipboards) {
    if (!clipboard?.read) continue;
    try {
      const items = await clipboard.read();
      const hasImage = items.some((item) => item.types.some((type) => type.startsWith("image/")));
      if (hasImage) return { kind: "image" };
    } catch {
      // 格式清单读不到（权限/平台限制）：按「没有文字」口径提示。
    }
  }
  return { kind: "empty" };
}

/** Paste into an editor field. Returns true when the field value changed. */
export async function pasteIntoField(
  target: HTMLTextAreaElement | HTMLInputElement,
  range: SelectionRange,
): Promise<boolean> {
  const pastedText = await readClipboardText(resolveClipboardWindow(target));
  if (typeof pastedText === "string") {
    if (!pastedText) return false;
    target.setRangeText(pastedText, range.start, range.end, "end");
    return true;
  }
  return pasteWithBrowserCommand(target, range);
}

/** execCommand("paste") fallback (most modern browsers no-op this). */
export function pasteWithBrowserCommand(
  target: HTMLTextAreaElement | HTMLInputElement,
  range: SelectionRange,
): boolean {
  const before = target.value;
  target.focus({ preventScroll: true });
  target.setSelectionRange(range.start, range.end);
  const doc = target.ownerDocument ?? document;
  const pasted = Boolean(doc.execCommand?.("paste"));
  return pasted && target.value !== before;
}

export function hasAsyncClipboard(): boolean {
  return typeof navigator.clipboard?.readText === "function" && typeof navigator.clipboard?.writeText === "function";
}
