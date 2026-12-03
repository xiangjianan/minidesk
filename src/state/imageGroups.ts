import type { AppLanguage, ImageGroup, StoredImage } from "../types";
import { getUiText } from "./i18n";
import { createId } from "./storage/shared";

export const DEFAULT_IMAGE_GROUP_ID = "image-general";

export interface ImageGroupSection {
  id: string;
  title: string;
  images: StoredImage[];
  collapsed: boolean;
  backgroundColor?: string;
}

/**
 * Ensure every workspace has at least one persisted image group and every
 * stored image belongs to an existing group.
 */
export function normalizeImageGroups(
  groups: ImageGroup[],
  images: StoredImage[],
  language: AppLanguage,
): { imageGroups: ImageGroup[]; images: StoredImage[] } {
  const ids = new Set(groups.map((group) => group.id));
  const orphaned = images.some((image) => !image.groupId || !ids.has(image.groupId));
  if (groups.length > 0 && !orphaned) return { imageGroups: groups, images };

  let imageGroups = groups;
  if (imageGroups.length === 0) {
    const title = getUiText(language).images.defaultGroup;
    let id = DEFAULT_IMAGE_GROUP_ID;
    while (ids.has(id)) id = createId();
    imageGroups = [{ id, title, collapsed: false }];
  }

  const fallbackId = imageGroups[0].id;
  const validIds = new Set(imageGroups.map((group) => group.id));
  return {
    imageGroups,
    images: images.map((image) =>
      image.groupId && validIds.has(image.groupId) ? image : { ...image, groupId: fallbackId },
    ),
  };
}

/**
 * Group images into ordered visual sections. When `groups` is empty (e.g. a
 * standalone mount without explicit groups), falls back to a single default
 * section so all images remain visible and interactive.
 */
export function buildImageGroupSections(
  images: StoredImage[],
  groups: ImageGroup[],
  defaultGroupTitle: string,
): ImageGroupSection[] {
  const effectiveGroups: ImageGroup[] = groups.length > 0
    ? groups
    : [{ id: DEFAULT_IMAGE_GROUP_ID, title: defaultGroupTitle, collapsed: false }];
  const buckets = new Map<string, StoredImage[]>(
    effectiveGroups.map((group) => [group.id, []]),
  );
  const fallbackId = effectiveGroups[0].id;
  for (const image of images) {
    const targetBucket = image.groupId ? buckets.get(image.groupId) : undefined;
    (targetBucket ?? buckets.get(fallbackId)!).push(image);
  }
  return effectiveGroups.map((group) => ({
    id: group.id,
    title: group.title,
    images: buckets.get(group.id) ?? [],
    collapsed: Boolean(group.collapsed),
    ...(group.backgroundColor ? { backgroundColor: group.backgroundColor } : {}),
  }));
}

/** Flatten images into exact visual display order (by group order, then per-group order). */
export function orderImagesByGroups(images: StoredImage[], groups: ImageGroup[]): StoredImage[] {
  if (groups.length <= 1) return images;
  const buckets = new Map<string, StoredImage[]>(groups.map((group) => [group.id, []]));
  const fallbackId = groups[0].id;
  for (const image of images) {
    const bucket = image.groupId ? buckets.get(image.groupId) : undefined;
    (bucket ?? buckets.get(fallbackId)!).push(image);
  }
  return groups.flatMap((group) => buckets.get(group.id) ?? []);
}

/** Resolve the effective group ID of an image given the workspace's groups. */
export function resolveImageGroupId(image: StoredImage, groups: ImageGroup[]): string {
  if (image.groupId && groups.some((group) => group.id === image.groupId)) return image.groupId;
  return groups[0]?.id ?? DEFAULT_IMAGE_GROUP_ID;
}

/** Insert an image into the flat images array at the end of its group (or after `afterId`). */
export function insertImageIntoGroupList(
  images: StoredImage[],
  image: StoredImage,
  groups: ImageGroup[],
  afterId?: string,
): void {
  if (afterId) {
    const index = images.findIndex((item) => item.id === afterId);
    if (index >= 0) {
      images.splice(index + 1, 0, image);
      return;
    }
  }
  const groupId = resolveImageGroupId(image, groups);
  let lastIndex = -1;
  for (let i = 0; i < images.length; i += 1) {
    if (resolveImageGroupId(images[i], groups) === groupId) lastIndex = i;
  }
  if (lastIndex >= 0) {
    images.splice(lastIndex + 1, 0, image);
  } else {
    images.push(image);
  }
}

/** Move an image to the bottom of its own group. */
export function moveImageToGroupBottom(
  images: StoredImage[],
  id: string,
  groups: ImageGroup[],
): boolean {
  const index = images.findIndex((image) => image.id === id);
  if (index < 0) return false;
  const groupId = resolveImageGroupId(images[index], groups);
  let lastIndex = index;
  for (let i = index + 1; i < images.length; i += 1) {
    if (resolveImageGroupId(images[i], groups) === groupId) lastIndex = i;
  }
  if (lastIndex === index) return false;
  const [image] = images.splice(index, 1);
  images.splice(lastIndex, 0, image);
  return true;
}

/** Move an image to a target group (optionally positioned before or after `targetId`). */
export function moveImageToGroupList(
  images: StoredImage[],
  imageId: string,
  targetGroupId: string,
  groups: ImageGroup[],
  targetId?: string,
  insertBefore = true,
): boolean {
  if (!groups.some((group) => group.id === targetGroupId)) return false;
  const sourceIndex = images.findIndex((image) => image.id === imageId);
  if (sourceIndex < 0) return false;
  const currentGroupId = resolveImageGroupId(images[sourceIndex], groups);
  if (!targetId && currentGroupId === targetGroupId) return false;

  const [image] = images.splice(sourceIndex, 1);
  image.groupId = targetGroupId;
  if (targetId) {
    const targetIndex = images.findIndex((item) => item.id === targetId);
    if (targetIndex >= 0) {
      images.splice(insertBefore ? targetIndex : targetIndex + 1, 0, image);
      return true;
    }
  }
  insertImageIntoGroupList(images, image, groups);
  return true;
}
