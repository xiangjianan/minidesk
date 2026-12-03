import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMAGE_GROUP_ID,
  buildImageGroupSections,
  insertImageIntoGroupList,
  moveImageToGroupBottom,
  moveImageToGroupList,
  normalizeImageGroups,
  orderImagesByGroups,
} from "../state/imageGroups";
import { getSerializableWorkspace, normalizeWorkspaceData } from "../state/storage";
import { defaultWorkspace } from "../state/defaults";
import { moveImageGroupToWorkspace, moveImageToWorkspace } from "../state/workspaceMoves";
import { mergeImportedWorkspace } from "../state/workspaceImport";
import type { ImageGroup, StoredImage, WorkspaceData } from "../types";

function makeWorkspace(id: string, overrides: Partial<WorkspaceData> = {}): WorkspaceData {
  return {
    ...defaultWorkspace(id),
    ...overrides,
  };
}

describe("image groups state", () => {
  it.each(["zh", "en"] as const)("creates a persisted default group for an empty workspace (%s)", (language) => {
    const workspace = normalizeWorkspaceData({}, language);
    expect(workspace.imageGroups).toEqual([
      { id: DEFAULT_IMAGE_GROUP_ID, title: language === "zh" ? "随手贴" : "Clips", collapsed: false },
    ]);
    expect(workspace.images).toEqual([]);
    const restored = normalizeWorkspaceData(getSerializableWorkspace(workspace), language);
    expect(restored.imageGroups).toHaveLength(1);
    expect(restored.imageGroups[0]).toMatchObject({
      id: workspace.imageGroups[0].id,
      title: workspace.imageGroups[0].title,
    });
    expect(Boolean(restored.imageGroups[0].collapsed)).toBe(false);
  });

  it("migrates legacy ungrouped images and dangling groupIds into the first group", () => {
    const legacy = normalizeWorkspaceData({
      images: [
        { id: "img-1", createdAt: 1, displayWidth: 200, displayHeight: 100 },
        { id: "img-2", groupId: "missing-group", createdAt: 2 },
      ],
    });
    expect(legacy.imageGroups).toHaveLength(1);
    expect(legacy.imageGroups[0].id).toBe(DEFAULT_IMAGE_GROUP_ID);
    expect(legacy.images.map((image) => image.groupId)).toEqual([DEFAULT_IMAGE_GROUP_ID, DEFAULT_IMAGE_GROUP_ID]);
    expect(legacy.images[0]).toMatchObject({ displayWidth: 200, displayHeight: 100 });
  });

  it("preserves valid group colors and collapsed state while stripping invalid colors", () => {
    const workspace = normalizeWorkspaceData({
      imageGroups: [
        { id: "g1", title: "参考图", backgroundColor: "#3B82F6", collapsed: true },
        { id: "g2", title: "截图", backgroundColor: "javascript:alert(1)" },
      ],
      images: [
        { id: "i1", groupId: "g1", createdAt: 1 },
        { id: "i2", groupId: "g2", createdAt: 2 },
      ],
    });
    expect(workspace.imageGroups[0]).toEqual({ id: "g1", title: "参考图", backgroundColor: "#3b82f6", collapsed: true });
    expect(workspace.imageGroups[1]).toEqual({ id: "g2", title: "截图" });
    const restored = normalizeWorkspaceData(getSerializableWorkspace(workspace));
    expect(restored.imageGroups).toEqual(workspace.imageGroups);
    expect(restored.images).toEqual(workspace.images);
  });

  it("builds grouped sections, orders images by group, and supports group insert/move/bottom", () => {
    const groups: ImageGroup[] = [
      { id: "g1", title: "A" },
      { id: "g2", title: "B", collapsed: true },
    ];
    const images: StoredImage[] = [
      { id: "a1", groupId: "g1", createdAt: 1 },
      { id: "b1", groupId: "g2", createdAt: 2 },
      { id: "a2", groupId: "g1", createdAt: 3 },
    ];

    const sections = buildImageGroupSections(images, groups, "常用");
    expect(sections.map((section) => [section.id, section.images.map((item) => item.id)])).toEqual([
      ["g1", ["a1", "a2"]],
      ["g2", ["b1"]],
    ]);
    expect(orderImagesByGroups(images, groups).map((item) => item.id)).toEqual(["a1", "a2", "b1"]);

    // Insert into g1 appends right after a2.
    insertImageIntoGroupList(images, { id: "a3", groupId: "g1", createdAt: 4 }, groups);
    expect(images.filter((item) => item.groupId === "g1").map((item) => item.id)).toEqual(["a1", "a2", "a3"]);

    // Move a1 to bottom of its own group (g1).
    expect(moveImageToGroupBottom(images, "a1", groups)).toBe(true);
    expect(images.filter((item) => item.groupId === "g1").map((item) => item.id)).toEqual(["a2", "a3", "a1"]);

    // Move a2 to g2 before b1, then move a3 to g2 after b1.
    expect(moveImageToGroupList(images, "a2", "g2", groups, "b1", true)).toBe(true);
    expect(moveImageToGroupList(images, "a3", "g2", groups, "b1", false)).toBe(true);
    expect(images.filter((item) => item.groupId === "g2").map((item) => item.id)).toEqual(["a2", "b1", "a3"]);
    expect(images.filter((item) => item.groupId === "g1").map((item) => item.id)).toEqual(["a1"]);
  });

  it("moves single images and entire image groups across workspaces cleanly", () => {
    const source = makeWorkspace("ws-a", {
      imageGroups: [
        { id: "g1", title: "常用" },
        { id: "g2", title: "设计稿", backgroundColor: "#3b82f6" },
      ],
      images: [
        { id: "img-1", groupId: "g1", createdAt: 1 },
        { id: "img-2", groupId: "g2", createdAt: 2 },
      ],
    });
    const target = makeWorkspace("ws-b", {
      imageGroups: [
        { id: "tb-1", title: "默认" },
        { id: "tb-2", title: "归档" },
      ],
      images: [],
    });

    const movedOne = moveImageToWorkspace([source, target], "ws-a", "img-1", "ws-b", "tb-2");
    expect(movedOne[0].images.map((item) => item.id)).toEqual(["img-2"]);
    expect(movedOne[1].images).toEqual([
      expect.objectContaining({ id: "img-1", payloadId: "img-1", groupId: "tb-2" }),
    ]);

    const movedGroup = moveImageGroupToWorkspace(movedOne, "ws-a", "g2", "ws-b", "zh");
    expect(movedGroup[0].imageGroups.map((group) => group.id)).toEqual(["g1"]);
    expect(movedGroup[0].images).toEqual([]);
    expect(movedGroup[1].imageGroups.map((group) => group.title)).toEqual(["默认", "归档", "设计稿"]);
    expect(movedGroup[1].images).toHaveLength(2);
    expect(movedGroup[1].images[1]).toMatchObject({ id: "img-2", payloadId: "img-2", groupId: "g2" });

    // Moving the last remaining group still preserves a default group on the source workspace.
    const movedLast = moveImageGroupToWorkspace(movedGroup, "ws-a", "g1", "ws-b", "zh");
    expect(movedLast[0].imageGroups).toHaveLength(1);
    expect(movedLast[0].imageGroups[0].id).toBe(DEFAULT_IMAGE_GROUP_ID);
  });

  it("merges image groups and remaps image groupIds during workspace import", () => {
    const target = makeWorkspace("ws-target", {
      imageGroups: [{ id: "g-target", title: "常用" }],
      images: [],
    });
    const source = makeWorkspace("ws-source", {
      imageGroups: [
        { id: "g-src-common", title: "常用" },
        { id: "g-src-extra", title: "灵感", backgroundColor: "#22c55e" },
      ],
      images: [
        { id: "i1", groupId: "g-src-common", src: "data:image/png;base64,MQ==", createdAt: 1 },
        { id: "i2", groupId: "g-src-extra", src: "data:image/png;base64,Mg==", createdAt: 2 },
      ],
    });

    const merged = mergeImportedWorkspace(target, source, ["assets"], "zh");
    expect(merged.workspace.imageGroups.map((group) => group.title)).toEqual(["常用", "灵感"]);
    expect(merged.workspace.images.map((image) => image.groupId)).toEqual(["g-target", "g-src-extra"]);
  });

  it("does not duplicate an existing group when normalizing", () => {
    const custom: ImageGroup[] = [{ id: "custom", title: "参考" }];
    const normalized = normalizeImageGroups(custom, [{ id: "img-1", createdAt: 1 }], "zh");
    expect(normalized.imageGroups).toEqual(custom);
    expect(normalized.images[0].groupId).toBe("custom");
  });
});
