export const EXAMPLE_DESKTOP_TEXT = {
  zh: {
    title: "欢迎使用 Mini Desk",
    skip: "从空白开始",
    blankHint: "贴一张图、添加提醒，或写下第一个想法。",
    load: "载入示例桌面",
    loading: "正在载入示例…",
    description: "看看海边周末指南的素材、提醒和草稿。你可以随时编辑或删除示例。",
    workspace: "示例桌面",
    repeatTitle: "再载入一份示例桌面？",
    repeatDescription: "你已经载入过示例桌面。再次载入会新建一份，原来的内容不会改变。",
    repeatConfirm: "载入新示例",
  },
  en: {
    title: "Welcome to Mini Desk",
    skip: "Start with a blank desk",
    blankHint: "Paste an image, add a reminder or jot down your first idea.",
    load: "Load example desk",
    loading: "Loading example…",
    description: "Explore a weekend guide by the sea. You can edit or delete any of the examples.",
    workspace: "Example desk",
    repeatTitle: "Load another example desk?",
    repeatDescription: "You already have an example desk. Loading another creates a new workspace and keeps the existing one unchanged.",
    repeatConfirm: "Load new example",
  },
} as const;

/** Recognize examples cleared by older versions that discarded their marker. */
export function hasExampleWorkspace(workspaces: Array<{ isExample?: true; customTitles: Record<string, string> }>): boolean {
  return workspaces.some((workspace) => {
    if (workspace.isExample) return true;
    const title = workspace.customTitles["board-title"]?.trim();
    return Object.values(EXAMPLE_DESKTOP_TEXT).some(({ workspace: name }) =>
      title === name || Boolean(title?.startsWith(`${name} `) && /^[2-9]\d*$|^1\d+$/.test(title.slice(name.length + 1))),
    );
  });
}
