/** 工作区独立的本地布局偏好。删除空间时一并清理，保留旧版共享宽度。 */
export const WORKBENCH_WIDTH_STORAGE_KEY = "mini-desk-workbench-widths";
export const LEGACY_WORKBENCH_WIDTH_STORAGE_KEY = "todo-board-workbench-widths";

/** 某个工作区独占的存储键；workspaceId 为空时回落旧的共享键。 */
export function workbenchWidthStorageKey(workspaceId: string): string {
  return workspaceId ? `${WORKBENCH_WIDTH_STORAGE_KEY}:${workspaceId}` : WORKBENCH_WIDTH_STORAGE_KEY;
}

// A stored task ID means the user chose All Reminders for that task.
// Absence keeps the default focus behavior for new tasks and older installs.
function allRemindersKey(workspaceId: string): string {
  return `mini-desk-all-reminders:${workspaceId}`;
}

export function readAllRemindersTask(workspaceId: string): string | null {
  try {
    return localStorage.getItem(allRemindersKey(workspaceId));
  } catch { return null; }
}

export function rememberAllRemindersTask(workspaceId?: string, taskId?: string): void {
  if (!workspaceId) return;
  try {
    if (taskId) localStorage.setItem(allRemindersKey(workspaceId), taskId);
    else localStorage.removeItem(allRemindersKey(workspaceId));
  } catch { /* The view still works when storage is unavailable. */ }
}

export function removeWorkspaceLayoutPrefs(workspaceId: string): void {
  if (!workspaceId) return;
  rememberAllRemindersTask(workspaceId);
  try {
    localStorage.removeItem(workbenchWidthStorageKey(workspaceId));
  } catch {
    // Storage may be unavailable in restricted contexts; cleanup is best-effort.
  }
}

/** Relative widths in visible-zone order; older files simply omit this field. */
export function normalizeZoneWidthRatios(value: unknown): number[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4 || !value.every((width) => typeof width === "number" && Number.isFinite(width) && width > 0)) return undefined;
  const total = value.reduce((sum, width) => sum + width, 0);
  if (!Number.isFinite(total)) return undefined;
  return value.map((width) => width / total);
}

export function readWorkbenchWidthRatios(workspaceId: string): number[] | undefined {
  try {
    const raw = workspaceId
      ? localStorage.getItem(workbenchWidthStorageKey(workspaceId))
      : localStorage.getItem(WORKBENCH_WIDTH_STORAGE_KEY) ?? localStorage.getItem(LEGACY_WORKBENCH_WIDTH_STORAGE_KEY);
    return normalizeZoneWidthRatios(JSON.parse(raw ?? "null"));
  } catch { return undefined; }
}

export function restoreWorkbenchWidthRatios(workspaceId: string, value: unknown): void {
  const ratios = normalizeZoneWidthRatios(value);
  if (!ratios) return;
  try {
    localStorage.setItem(workbenchWidthStorageKey(workspaceId), JSON.stringify(ratios.map((ratio) => ratio * 10000)));
  } catch { /* Layout storage is optional. */ }
}
