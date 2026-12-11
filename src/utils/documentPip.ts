export interface DocumentPictureInPictureOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
}

export interface DocumentPictureInPictureApi {
  readonly window: Window | null;
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
}

export interface DocumentPipSession {
  readonly window: Window;
  readonly mountTarget: HTMLElement;
  setTitle: (title: string) => void;
  focus: () => void;
  close: () => void;
}

type WindowWithDocumentPip = Window & {
  documentPictureInPicture?: DocumentPictureInPictureApi;
};

const ROOT_SYNC_ATTRIBUTES = ["data-theme", "lang", "class", "style"] as const;

export function getDocumentPictureInPictureApi(win: Window = window): DocumentPictureInPictureApi | undefined {
  return (win as WindowWithDocumentPip).documentPictureInPicture;
}

/** True only in browsers exposing the Document Picture-in-Picture API. */
export function isDocumentPictureInPictureSupported(win: Window = window): boolean {
  const api = getDocumentPictureInPictureApi(win);
  return Boolean(api && typeof api.requestWindow === "function");
}

function isSyncableHeadNode(node: Node): node is HTMLStyleElement | HTMLLinkElement {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  if (el.tagName === "STYLE") return true;
  if (el.tagName === "LINK") {
    const rel = el.getAttribute("rel")?.toLowerCase() ?? "";
    return rel.split(/\s+/).includes("stylesheet");
  }
  return false;
}

function readStyleElementCss(styleEl: HTMLStyleElement): string {
  if (styleEl.textContent) return styleEl.textContent;
  try {
    if (styleEl.sheet?.cssRules) {
      return Array.from(styleEl.sheet.cssRules, (rule) => rule.cssText).join("\n");
    }
  } catch {
    // Ignore cross-origin or inaccessible stylesheets.
  }
  return "";
}

function cloneHeadStyleNode(source: HTMLStyleElement | HTMLLinkElement, targetDoc: Document): HTMLElement {
  if (source.tagName === "LINK") {
    const sourceLink = source as HTMLLinkElement;
    const link = targetDoc.createElement("link");
    link.rel = "stylesheet";
    // Resolve against the opener origin because PiP documents run at about:blank.
    link.href = sourceLink.href || sourceLink.getAttribute("href") || "";
    const media = sourceLink.getAttribute("media");
    if (media) link.media = media;
    const crossOrigin = sourceLink.getAttribute("crossorigin");
    if (crossOrigin !== null) link.setAttribute("crossorigin", crossOrigin);
    return link;
  }

  const sourceStyle = source as HTMLStyleElement;
  const style = targetDoc.createElement("style");
  for (const attr of Array.from(sourceStyle.attributes)) {
    style.setAttribute(attr.name, attr.value);
  }
  style.textContent = readStyleElementCss(sourceStyle);
  return style;
}

function syncRootAttributes(sourceDoc: Document, targetDoc: Document): void {
  const sourceRoot = sourceDoc.documentElement;
  const targetRoot = targetDoc.documentElement;
  if (!sourceRoot || !targetRoot) return;
  for (const attr of ROOT_SYNC_ATTRIBUTES) {
    const value = sourceRoot.getAttribute(attr);
    if (value === null) targetRoot.removeAttribute(attr);
    else if (targetRoot.getAttribute(attr) !== value) targetRoot.setAttribute(attr, value);
  }
}

export interface OpenDocumentPipOptions extends DocumentPictureInPictureOptions {
  title?: string;
  bodyClassName?: string;
  mountClassName?: string;
  openerWindow?: Window;
  onClose?: () => void;
}

/**
 * Open a Document Picture-in-Picture window, mirror stylesheets and theme
 * attributes from the opener document, and prepare a mount element for Vue
 * `<Teleport>`.
 */
export async function openDocumentPipWindow(options: OpenDocumentPipOptions = {}): Promise<DocumentPipSession | null> {
  const openerWin = options.openerWindow ?? window;
  const api = getDocumentPictureInPictureApi(openerWin);
  if (!api || typeof api.requestWindow !== "function") return null;

  const pipWin = await api.requestWindow({
    width: options.width ?? 380,
    height: options.height ?? 460,
    ...(options.disallowReturnToOpener !== undefined ? { disallowReturnToOpener: options.disallowReturnToOpener } : {}),
  });

  const sourceDoc = openerWin.document;
  const targetDoc = pipWin.document;

  syncRootAttributes(sourceDoc, targetDoc);
  if (options.title) targetDoc.title = options.title;

  const mirroredNodes = new Map<Node, HTMLElement>();
  const syncHeadNode = (node: Node): void => {
    if (!isSyncableHeadNode(node)) return;
    const existing = mirroredNodes.get(node);
    if (existing) {
      if (node.tagName === "STYLE") {
        existing.textContent = readStyleElementCss(node as HTMLStyleElement);
      } else {
        const nextHref = (node as HTMLLinkElement).href || node.getAttribute("href") || "";
        if (existing.getAttribute("href") !== nextHref) existing.setAttribute("href", nextHref);
      }
      return;
    }
    const cloned = cloneHeadStyleNode(node, targetDoc);
    targetDoc.head.appendChild(cloned);
    mirroredNodes.set(node, cloned);
  };

  for (const child of Array.from(sourceDoc.head.childNodes)) {
    syncHeadNode(child);
  }

  let headObserver: MutationObserver | undefined;
  let rootObserver: MutationObserver | undefined;
  if (typeof MutationObserver !== "undefined") {
    headObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "childList") {
          for (const added of Array.from(record.addedNodes)) {
            if (isSyncableHeadNode(added)) {
              syncHeadNode(added);
            } else if (record.target instanceof Node && isSyncableHeadNode(record.target)) {
              syncHeadNode(record.target);
            }
          }
          for (const removed of Array.from(record.removedNodes)) {
            const mirrored = mirroredNodes.get(removed);
            if (mirrored) {
              mirrored.remove();
              mirroredNodes.delete(removed);
            } else if (record.target instanceof Node && isSyncableHeadNode(record.target)) {
              syncHeadNode(record.target);
            }
          }
        } else if (record.type === "characterData") {
          const parent = record.target.parentNode;
          if (parent && isSyncableHeadNode(parent)) syncHeadNode(parent);
        } else if (record.type === "attributes" && isSyncableHeadNode(record.target)) {
          syncHeadNode(record.target);
        }
      }
    });
    headObserver.observe(sourceDoc.head, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "rel", "media"],
    });

    rootObserver = new MutationObserver(() => {
      syncRootAttributes(sourceDoc, targetDoc);
    });
    rootObserver.observe(sourceDoc.documentElement, {
      attributes: true,
      attributeFilter: [...ROOT_SYNC_ATTRIBUTES],
    });
  }

  if (options.bodyClassName) {
    targetDoc.body.className = options.bodyClassName;
  }
  const mountTarget = targetDoc.createElement("div");
  if (options.mountClassName) mountTarget.className = options.mountClassName;
  targetDoc.body.appendChild(mountTarget);

  let closed = false;
  const cleanup = (notify: boolean): void => {
    if (closed) return;
    closed = true;
    headObserver?.disconnect();
    headObserver = undefined;
    rootObserver?.disconnect();
    rootObserver = undefined;
    mirroredNodes.clear();
    pipWin.removeEventListener("pagehide", handlePipClose);
    pipWin.removeEventListener("unload", handlePipClose);
    openerWin.removeEventListener("pagehide", handleOpenerClose);
    mountTarget.remove();
    if (notify) options.onClose?.();
  };

  const handlePipClose = (): void => {
    cleanup(true);
  };

  const handleOpenerClose = (): void => {
    try {
      if (!pipWin.closed) pipWin.close();
    } catch {
      // Ignore if the browser already closed the PiP window.
    }
    cleanup(false);
  };

  pipWin.addEventListener("pagehide", handlePipClose);
  pipWin.addEventListener("unload", handlePipClose);
  openerWin.addEventListener("pagehide", handleOpenerClose);

  return {
    window: pipWin,
    mountTarget,
    setTitle(title: string) {
      if (!closed && !pipWin.closed) {
        targetDoc.title = title;
      }
    },
    focus() {
      if (!closed && !pipWin.closed) {
        try {
          pipWin.focus();
        } catch {
          // Ignore focus failures when the browser disallows programmatic focus.
        }
      }
    },
    close() {
      const wasClosed = closed;
      cleanup(false);
      if (!wasClosed) {
        try {
          if (!pipWin.closed) pipWin.close();
        } catch {
          // Ignore if already closed.
        }
      }
    },
  };
}
