import type { getUiText } from "./i18n";

type UiText = ReturnType<typeof getUiText>;

export type ImageContextMenuKey =
  | "create-group"
  | "toggle-all-collapsed"
  | "preview"
  | "close-preview"
  | "copy"
  | "paste"
  | "upload"
  | "edit"
  | "delete"
  | "pin-top"
  | "pin-bottom"
  | "tips";

export interface ImageContextMenuItem {
  key: ImageContextMenuKey;
  label: string;
}

export function getImageItemContextMenuItems(
  uiText: UiText,
  previewOpen: boolean,
): ImageContextMenuItem[] {
  return [
    {
      label: previewOpen ? uiText.preview.close : uiText.common.preview,
      key: previewOpen ? "close-preview" : "preview",
    },
    { label: uiText.common.copy, key: "copy" },
    { label: uiText.common.edit, key: "edit" },
    { label: uiText.common.pinToTop, key: "pin-top" },
    { label: uiText.common.pinToBottom, key: "pin-bottom" },
    { label: uiText.common.delete, key: "delete" },
  ];
}

export function getBlankImageContextMenuItems(
  uiText: UiText,
  options: { showCollapseAll?: boolean; allCollapsed?: boolean } = {},
): ImageContextMenuItem[] {
  return [
    { label: uiText.images.newGroup, key: "create-group" },
    { label: uiText.images.pasteImage, key: "paste" },
    { label: uiText.images.uploadImage, key: "upload" },
    ...(options.showCollapseAll
      ? [{
          label: options.allCollapsed ? uiText.space.expandAll : uiText.space.collapseAll,
          key: "toggle-all-collapsed" as const,
        }]
      : []),
    { label: uiText.common.tips, key: "tips" },
  ];
}
