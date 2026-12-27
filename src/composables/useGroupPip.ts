import { computed, onBeforeUnmount, shallowRef, watch, watchEffect } from "vue";
import { isDocumentPictureInPictureSupported, openDocumentPipWindow, type DocumentPipSession } from "../utils/documentPip";

export function useGroupPip(
  workspaceId: () => string | undefined,
  groups: () => readonly { id: string; title?: string }[],
  mountClass: "quick-tag-group" | "todo-section" | "current-task-root",
  getColor: (id: string) => string | undefined,
) {
  const pipSupported = isDocumentPictureInPictureSupported();
  const current = shallowRef<{ id: string; session: DocumentPipSession } | null>(null);
  const pipId = computed(() => current.value?.id);
  const pipTarget = computed(() => current.value?.session.mountTarget);
  const find = (id: string) => groups().find(group => group.id === id);
  let generation = 0;

  function closePip() {
    generation++;
    const previous = current.value;
    current.value = null;
    previous?.session.close();
  }

  async function togglePip(id: string) {
    if (pipId.value === id) return closePip();
    const group = find(id);
    if (!group) return;
    const request = ++generation;
    if (current.value && !current.value.session.window.closed) {
      current.value = { id, session: current.value.session };
      current.value.session.focus();
      return;
    }
    let session: DocumentPipSession | null;
    try {
      session = await openDocumentPipWindow({
        title: group.title,
        bodyClassName: "pip-body workbench-shell",
        mountClassName: "group-pip-root " + (mountClass === "todo-section" ? "todo-section is-compact" : mountClass),
        ...(mountClass === "current-task-root" ? { height: 272, width: 360 } : {}),
        onClose: () => {
          if (current.value?.session === session) current.value = null;
        },
      });
    } catch {
      return;
    }
    if (!session) return;
    if (request !== generation || !find(id) || session.window.closed) {
      session.close();
      return;
    }
    current.value = { id, session };
  }

  watchEffect(() => {
    if (!current.value) return;
    const { id, session } = current.value;
    const property = mountClass === "quick-tag-group" ? "--quick-list-color" : "--todo-list-color";
    const color = getColor(id);
    if (color) session.mountTarget.style.setProperty(property, color);
    else session.mountTarget.style.removeProperty(property);
  });
  watch(workspaceId, closePip);
  watch(() => pipId.value && find(pipId.value)?.title, title => {
    if (title === undefined && current.value) closePip();
    else if (title) current.value?.session.setTitle(title);
  });
  onBeforeUnmount(closePip);
  return { pipSupported, pipId, pipTarget, togglePip, closePip };
}
