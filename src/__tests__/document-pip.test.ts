import { describe, expect, it, vi } from "vitest";
import {
  isDocumentPictureInPictureSupported,
  openDocumentPipWindow,
  type DocumentPictureInPictureApi,
} from "../utils/documentPip";

function createFakePipWindow() {
  const doc = document.implementation.createHTMLDocument("");
  const listeners = new Map<string, Set<EventListener>>();
  let closed = false;
  const fakeWindow = {
    document: doc,
    get closed() {
      return closed;
    },
    focus: vi.fn(),
    close: vi.fn(() => {
      if (closed) return;
      closed = true;
      dispatch("pagehide");
    }),
    addEventListener(type: string, listener: EventListener) {
      let bucket = listeners.get(type);
      if (!bucket) {
        bucket = new Set();
        listeners.set(type, bucket);
      }
      bucket.add(listener);
    },
    removeEventListener(type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event: Event) {
      dispatch(event.type, event);
      return true;
    },
  };

  function dispatch(type: string, event: Event = new Event(type)) {
    for (const listener of Array.from(listeners.get(type) ?? [])) {
      listener(event);
    }
  }

  return {
    window: fakeWindow as unknown as Window,
    doc,
    dispatch,
    closeSpy: fakeWindow.close,
    focusSpy: fakeWindow.focus,
  };
}

describe("documentPip", () => {
  it("detects Document Picture-in-Picture support accurately", () => {
    const unsupportedWin = {} as Window;
    expect(isDocumentPictureInPictureSupported(unsupportedWin)).toBe(false);

    const supportedWin = {
      documentPictureInPicture: {
        window: null,
        requestWindow: vi.fn(),
      } satisfies DocumentPictureInPictureApi,
    } as unknown as Window;
    expect(isDocumentPictureInPictureSupported(supportedWin)).toBe(true);
  });

  it("mirrors stylesheets, dynamic head styles, and theme attributes into the PiP window", async () => {
    const openerStyle = document.createElement("style");
    openerStyle.textContent = ".space-pip-shell { color: red; }";
    document.head.appendChild(openerStyle);

    const openerLink = document.createElement("link");
    openerLink.rel = "stylesheet";
    openerLink.setAttribute("href", "/assets/desk.css");
    document.head.appendChild(openerLink);

    document.documentElement.setAttribute("data-theme", "dark");

    const fakePip = createFakePipWindow();
    const requestWindow = vi.fn().mockResolvedValue(fakePip.window);
    const prevApi = (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi }).documentPictureInPicture;
    (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi }).documentPictureInPicture = {
      window: null,
      requestWindow,
    };

    const onClose = vi.fn();
    try {
      const session = await openDocumentPipWindow({
        width: 400,
        height: 480,
        title: "灵感草稿",
        bodyClassName: "pip-body workbench-shell",
        mountClassName: "pip-space-root",
        onClose,
      });

      expect(session).not.toBeNull();
      expect(requestWindow).toHaveBeenCalledWith({ width: 400, height: 480 });
      expect(fakePip.doc.title).toBe("灵感草稿");
      expect(fakePip.doc.documentElement.getAttribute("data-theme")).toBe("dark");
      expect(fakePip.doc.body.className).toBe("pip-body workbench-shell");
      expect(fakePip.doc.body.contains(session!.mountTarget)).toBe(true);

      const mirroredStyles = Array.from(fakePip.doc.head.querySelectorAll("style"));
      expect(mirroredStyles.some((el) => el.textContent?.includes(".space-pip-shell"))).toBe(true);
      const mirroredLinks = Array.from(fakePip.doc.head.querySelectorAll('link[rel="stylesheet"]'));
      expect(mirroredLinks.some((el) => el.getAttribute("href")?.endsWith("/assets/desk.css"))).toBe(true);

      // Dynamically inserted style and theme flips propagate to the PiP document.
      const dynamicStyle = document.createElement("style");
      dynamicStyle.textContent = ".n-dropdown-menu { opacity: 1; }";
      document.head.appendChild(dynamicStyle);
      document.documentElement.setAttribute("data-theme", "light");
      await Promise.resolve();

      expect(Array.from(fakePip.doc.head.querySelectorAll("style")).some((el) => el.textContent?.includes(".n-dropdown-menu"))).toBe(true);
      expect(fakePip.doc.documentElement.getAttribute("data-theme")).toBe("light");

      session!.setTitle("已重命名");
      expect(fakePip.doc.title).toBe("已重命名");

      // Closing externally fires onClose once and tears down the mount target.
      fakePip.dispatch("pagehide");
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(fakePip.doc.body.contains(session!.mountTarget)).toBe(false);

      dynamicStyle.remove();
    } finally {
      openerStyle.remove();
      openerLink.remove();
      document.documentElement.removeAttribute("data-theme");
      if (prevApi === undefined) {
        delete (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi }).documentPictureInPicture;
      } else {
        (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi }).documentPictureInPicture = prevApi;
      }
    }
  });
});
