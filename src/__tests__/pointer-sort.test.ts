import { afterEach, describe, expect, it, vi } from "vitest";
import { installPointerSort } from "../utils/pointerSort";

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); dispose = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function pointer(target: EventTarget, type: string, y: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 20, clientY: y });
  Object.defineProperty(event, "pointerId", { value: 1 });
  target.dispatchEvent(event);
}
function fixture() {
  vi.stubGlobal("DataTransfer", class {
    values = new Map<string, string>();
    setData(key: string, value: string) { this.values.set(key, value); }
    getData(key: string) { return this.values.get(key) ?? ""; }
  });
  vi.stubGlobal("DragEvent", class extends MouseEvent {
    dataTransfer: DataTransfer | null;
    constructor(type: string, options: DragEventInit) { super(type, options); this.dataTransfer = options.dataTransfer ?? null; }
  });
  const root = document.createElement("div");
  root.style.overflowY = "auto";
  root.innerHTML = '<button draggable="true" class="source">Move</button><div class="target">Drop</div>';
  document.body.appendChild(root);
  Object.defineProperties(root, { scrollHeight: { value: 1000 }, clientHeight: { value: 100 } });
  const source = root.querySelector<HTMLElement>(".source")!;
  const target = root.querySelector<HTMLElement>(".target")!;
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: vi.fn(() => target) });
  const end = vi.fn(); const drop = vi.fn(); const pause = vi.fn();
  source.addEventListener("dragstart", (event) => (event as DragEvent).dataTransfer!.setData("text/plain", "payload"));
  source.addEventListener("dragend", end);
  target.addEventListener("drop", (event) => drop((event as DragEvent).dataTransfer!.getData("text/plain")));
  dispose = installPointerSort(root, ".source", pause);
  return { root, source, target, end, drop, pause };
}

describe("pointer sorting", () => {
  it("sorts from the reminder collapse button while preserving ordinary clicks", () => {
    const { root, source, drop } = fixture();
    const heading = document.createElement("div");
    heading.className = "todo-heading";
    heading.draggable = true;
    heading.innerHTML = '<button class="todo-collapse-button"><span>Toggle</span></button>';
    const section = document.createElement("section");
    section.className = "todo-section";
    source.replaceWith(section);
    section.append(heading);
    dispose?.();
    dispose = installPointerSort(root, ".todo-heading", vi.fn());
    const button = heading.querySelector("button")!;
    const click = vi.fn();
    button.addEventListener("click", click);
    pointer(button, "pointerdown", 20);
    pointer(window, "pointerup", 22);
    button.click();
    expect(click).toHaveBeenCalledTimes(1);

    pointer(button.querySelector("span")!, "pointerdown", 20);
    pointer(window, "pointermove", 26);
    expect(root.querySelector(".sort-gap")).not.toBeNull();
    expect(section.style.display).toBe("none");
    pointer(window, "pointerup", 26);
    button.click();
    expect(click).toHaveBeenCalledTimes(1);
    expect(drop).not.toHaveBeenCalled();
    expect(section.style.display).toBe("");
  });

  it.each([false, true])('preserves quick-button presentation with compact=%s', (compact) => {
    const { root, source } = fixture();
    root.className = `quick-block${compact ? ' is-compact' : ''}`;
    source.classList.add('quick-button');
    source.innerHTML = '<span class="quick-button-content"><span class="quick-button-label">Title</span></span>';
    source.style.minHeight = compact ? '30px' : '44px';
    source.style.borderRadius = compact ? '999px' : '9px';
    source.querySelector<HTMLElement>('.quick-button-content')!.style.gap = '0px';
    source.style.padding = compact ? '5px 12px' : '8px 12px';
    pointer(source, 'pointerdown', 20);
    pointer(window, 'pointermove', 35);
    const preview = document.body.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')!;
    expect(preview.querySelector('.quick-button-label')?.textContent).toBe('Title');
    expect(preview.querySelector('.quick-button-kind')).toBeNull();
    expect(preview.style.borderRadius).toBe(source.style.borderRadius);
    expect(preview.style.minHeight).toBe(source.style.minHeight);
    expect(preview.style.padding).toBe(source.style.padding);
    if (compact) expect(preview.querySelector<HTMLElement>('.quick-button-content')?.style.gap).toBe('0px');
  });

  it.each(["quick", "todo"])("preserves the complete %s list preview in expanded and collapsed states", (kind) => {
    const { source } = fixture();
    const list = document.createElement("section");
    list.className = kind === "quick" ? "quick-tag-group" : "todo-section";
    list.style.setProperty("--quick-list-color", "#3b82f6");
    source.before(list);
    list.append(source);
    source.classList.add(kind === "quick" ? "quick-tag-heading" : "todo-heading");
    const content = document.createElement("div");
    content.className = kind === "quick" ? "quick-tag-content" : "todo-list-shell";
    content.innerHTML = '<button class="quick-button">Action</button><textarea>Reminder</textarea>';
    list.append(content);
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue({ left: 10, top: 5, width: 120, height: 140 } as DOMRect);
    for (const collapsed of [false, true]) {
      content.classList.toggle("is-collapsed", collapsed);
      list.classList.toggle("is-collapsed", collapsed);
      pointer(source, "pointerdown", 20);
      pointer(window, "pointermove", 35);
      const preview = document.body.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')!;
      const clonedList = preview.querySelector<HTMLElement>(`.${list.classList[0]}`)!;
      expect(preview.classList.contains("workbench-shell")).toBe(true);
      expect(preview.style.opacity).toBe("0.85");
      expect(preview.style.height).toBe("140px");
      expect(preview.style.padding).toBe("0px");
      expect(preview.style.overflow).toBe(kind === "todo" ? "visible" : "hidden");
      expect(clonedList.style.height).toBe("140px");
      expect(clonedList.classList.contains("is-collapsed")).toBe(collapsed);
      expect(clonedList.querySelector(".quick-button")?.textContent).toBe("Action");
      expect(clonedList.querySelector("textarea")?.value).toBe("Reminder");
      expect(clonedList.style.getPropertyValue("--quick-list-color")).toBe("#3b82f6");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    }
  });

  it.each(["quick", "todo"])("preserves %s list action styling in the body preview", (kind) => {
    const { root, source } = fixture();
    source.classList.add(kind === "quick" ? "quick-tag-heading" : "todo-heading");
    if (kind === "todo") {
      const section = document.createElement("section");
      section.className = "todo-section";
      source.before(section);
      section.append(source);
    }
    source.innerHTML = kind === "quick"
      ? '<span class="quick-tag-title">List</span><button class="quick-tag-add-button">+</button>'
      : '<span>List</span><div class="todo-heading-actions"><button class="icon-button">+</button></div>';
    const button = source.querySelector<HTMLButtonElement>("button")!;
    button.style.cssText = "width:30px;height:30px;padding:0;border-radius:8px;background:transparent;color:rgb(100, 110, 120)";
    pointer(source, "pointerdown", 20);
    pointer(window, "pointermove", 35);
    const clone = document.body.querySelector<HTMLElement>(':scope > [aria-hidden="true"] :is(.quick-tag-add-button, .todo-heading-actions > button)')!;
    expect(clone.style.width).toBe("30px");
    expect(clone.style.height).toBe("30px");
    expect(clone.style.borderRadius).toBe("8px");
    expect(clone.style.color).toBe("rgb(100, 110, 120)");
  });

  it.each([false, true])("keeps the reminder collapse control at the start when collapsed=%s", (collapsed) => {
    const { source } = fixture();
    source.classList.add("todo-heading");
    const section = document.createElement("section");
    section.className = "todo-section";
    source.before(section);
    section.append(source);
    source.innerHTML = `<button class="todo-collapse-button${collapsed ? " is-collapsed" : ""}" style="position:static;left:auto;transform:none;width:26px"><span class="n-icon" style="transform:${collapsed ? "rotate(-90deg)" : "none"}"></span></button>`;
    pointer(source, "pointerdown", 20);
    pointer(window, "pointermove", 35);
    const button = document.body.querySelector<HTMLElement>(':scope > [aria-hidden="true"] .todo-collapse-button')!;
    expect(button.style.position).toBe("static");
    expect(button.style.left).toBe("auto");
    expect(button.style.transform).toBe("none");
    expect(button.querySelector<HTMLElement>(".n-icon")!.style.transform).toBe(collapsed ? "rotate(-90deg)" : "none");
  });

  it.each(['todo-item', 'todo-section', 'quick-button', 'quick-tag-group'])('keeps the initial grab point for %s', (kind) => {
    const { root, source } = fixture();
    const surface = document.createElement('section');
    surface.className = kind;
    source.before(surface); surface.append(source);
    if (kind === 'todo-section') source.classList.add('todo-heading');
    if (kind === 'quick-button' || kind === 'quick-tag-group') {
      source.classList.add(kind);
      surface.className = '';
    }
    const previewSource = kind.startsWith('quick') ? source : surface;
    vi.spyOn(previewSource, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 5, width: 120, height: 40 } as DOMRect);
    pointer(source, 'pointerdown', 20);
    pointer(window, 'pointermove', 35);
    const preview = document.body.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')!;
    expect(preview.style.left).toBe('10px');
    expect(preview.style.top).toBe('20px');
    expect(preview.style.transform).toBe('none');
    expect(root.contains(preview)).toBe(false);
  });

  it("blocks selection only while dragging without rewriting the page style", () => {
    const { source } = fixture();
    pointer(source, "pointerdown", 20);
    pointer(window, "pointermove", 35);
    const selection = new Event("selectstart", { bubbles: true, cancelable: true });
    document.dispatchEvent(selection);
    expect(selection.defaultPrevented).toBe(true);
    expect(document.body.style.userSelect).toBe("");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    const after = new Event("selectstart", { cancelable: true });
    document.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it.each(['todo', 'quick'])('drops a %s item into an explicitly hovered collapsed heading', (kind) => {
    const { root, source, target, drop } = fixture();
    const row = document.createElement('div');
    row.className = kind === 'todo' ? 'todo-item' : 'quick-button';
    source.before(row); row.append(source);
    const group = document.createElement('section');
    group.className = kind === 'todo' ? 'todo-section is-collapsed' : 'quick-tag-group';
    target.before(group); group.append(target);
    target.className = kind === 'todo' ? 'todo-heading' : 'quick-tag-heading';
    const content = document.createElement('div');
    content.className = kind === 'todo' ? 'todo-list-shell is-hidden' : 'quick-tag-content is-collapsed';
    group.append(content);
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 120, top: 80, bottom: 120, width: 120, height: 40 } as DOMRect);
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 120, top: 0, bottom: 40, width: 120, height: 40 } as DOMRect);
    pointer(source, 'pointerdown', 100);
    pointer(window, 'pointermove', 20);
    expect(target.classList.contains('is-sort-drop-target')).toBe(true);
    expect(row.previousElementSibling?.className).toBe('sort-gap');
    pointer(window, 'pointerup', 20);
    expect(drop).toHaveBeenCalledWith('payload');
    expect(target.classList.contains('is-sort-drop-target')).toBe(false);
    expect(row.style.display).toBe('');
    expect(root.querySelector('.sort-gap')).toBeNull();
    pointer(source, 'pointerdown', 100);
    pointer(window, 'pointermove', 20);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(target.classList.contains('is-sort-drop-target')).toBe(false);
    expect(drop).toHaveBeenCalledOnce();
  });

  it("allows wheel scrolling mid-drag and preserves drop payloads", () => {
    const { root, source, end, drop, pause } = fixture();
    pointer(source, "pointerdown", 20); pointer(window, "pointermove", 35);
    const wheel = new WheelEvent("wheel", { deltaY: 10, deltaMode: 1, cancelable: true });
    window.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(root.scrollTop).toBe(160);
    expect(pause).toHaveBeenCalled();
    pointer(window, "pointerup", 35);
    expect(drop).toHaveBeenCalledWith("payload");
    expect(end).toHaveBeenCalledOnce();
    expect(document.body.style.userSelect).toBe("");
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 20 }));
    expect(root.scrollTop).toBe(160);
  });
  it("preserves the grab point from the initial position and follows movement without lag", () => {
    const { source } = fixture();
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue({ left: 10, top: 5, width: 100, height: 40 } as DOMRect);
    pointer(source, "pointerdown", 20);
    pointer(window, "pointermove", 35);
    const preview = document.body.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')!;
    expect(preview.style.top).toBe("20px");
    expect(preview.style.left).toBe("10px");
    expect(preview.style.transform).toBe("none");
    expect(preview.style.transition).toBe("none");
    expect(preview.style.animation).toBe("none");
    pointer(window, "pointermove", 75);
    expect(preview.style.top).toBe("60px");
    pointer(window, "pointerup", 75);
    expect(preview.isConnected).toBe(false);
  });
  it("keeps ordinary clicks intact and cancels a drag without dropping", () => {
    const { source, drop, end } = fixture();
    pointer(source, "pointerdown", 20); pointer(window, "pointermove", 22); pointer(window, "pointerup", 22);
    expect(drop).not.toHaveBeenCalled(); expect(end).not.toHaveBeenCalled();
    pointer(source, "pointerdown", 20); pointer(window, "pointermove", 35);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    pointer(window, "pointerup", 35);
    expect(drop).not.toHaveBeenCalled(); expect(end).toHaveBeenCalledOnce();
    expect(document.body.style.userSelect).toBe("");
  });
});

it('drops at the reserved row position after restoring layout and removes gaps on Escape', () => {
  const { root, source, target } = fixture();
  source.className = 'todo-drag-handle';
  const row = document.createElement('div');
  row.className = 'todo-item';
  source.before(row); row.append(source);
  target.className = 'todo-item';
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 0, left: 0, width: 120, height: 40 } as DOMRect);
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: 40, left: 0, width: 120, height: 40 } as DOMRect);
  dispose?.();
  dispose = installPointerSort(root, '.todo-drag-handle', () => {});
  const drop = vi.fn((event: Event) => {
    expect(root.querySelector('.sort-gap')).toBeNull();
    expect(root.classList.contains('is-sort-committing')).toBe(true);
    expect(row.style.display).toBe('');
    expect((event as DragEvent).clientY).toBe(75);
  });
  target.addEventListener('drop', drop);
  pointer(source, 'pointerdown', 20);
  pointer(window, 'pointermove', 75);
  expect(target.nextElementSibling?.className).toBe('sort-gap');
  pointer(window, 'pointerup', 75);
  expect(drop).toHaveBeenCalledOnce();
  pointer(source, 'pointerdown', 20);
  pointer(window, 'pointermove', 75);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(root.querySelector('.sort-gap')).toBeNull();
  expect(row.style.display).toBe('');
  expect(drop).toHaveBeenCalledOnce();
});

it('lands on the highlighted reminder instead of a previous insertion gap', () => {
  const { root, source, target } = fixture();
  const row = document.createElement('div');
  row.className = 'todo-item';
  source.before(row); row.append(source);
  target.className = 'todo-item';
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 40));
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 120, 40));
  const drop = vi.fn((event: Event) => (event as DragEvent).clientY);
  target.addEventListener('drop', drop);
  pointer(source, 'pointerdown', 20);
  pointer(window, 'pointermove', 76);
  target.setAttribute('data-drop-parent', '');
  pointer(window, 'pointermove', 60);
  expect(root.querySelector<HTMLElement>('.sort-gap')?.style.visibility).toBe('hidden');
  pointer(window, 'pointerup', 60);
  expect(drop).toHaveReturnedWith(60);
  expect(root.querySelector('.sort-gap')).toBeNull();
});

it('floats all visible steps with their parent and restores them before drop or cancel', () => {
  const { root, source, target, drop } = fixture();
  root.className = 'todo-list';
  const rows = ['parent', 'a', 'b', 'c'].map((id, index) => {
    const row = document.createElement('li');
    row.className = index ? 'todo-item is-subtask' : 'todo-item';
    row.dataset.todoId = id;
    if (index) row.dataset.parentId = 'parent';
    row.innerHTML = '<input class="todo-input">';
    row.querySelector('input')!.value = id;
    target.before(row);
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, index * 50, 240, 50));
    return row;
  });
  rows[0]!.prepend(source);
  target.className = 'todo-item';
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 200, 240, 44));
  target.addEventListener('drop', () => expect(rows.every(row => row.style.display === '')).toBe(true));
  for (const cancel of [true, false]) {
    pointer(source, 'pointerdown', 12);
    pointer(window, 'pointermove', 40);
    const preview = document.body.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')!;
    expect(Array.from(preview.querySelectorAll('input'), input => input.value)).toEqual(['parent', 'a', 'b', 'c']);
    expect(preview.style.maxHeight).not.toBe('180px');
    expect(preview.style.top).toBe('28px');
    expect(rows.every(row => row.style.display === 'none')).toBe(true);
    expect(root.querySelector<HTMLElement>('.sort-gap')!.style.height).toBe('200px');
    pointer(window, 'pointermove', 235);
    expect(preview.style.top).toBe('223px');
    expect(target.nextElementSibling?.className).toBe('sort-gap');
    if (cancel) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else pointer(window, 'pointerup', 235);
    expect(rows.every(row => row.style.display === '')).toBe(true);
    expect(preview.isConnected).toBe(false);
    expect(root.querySelector('.sort-gap')).toBeNull();
  }
  expect(drop).toHaveBeenCalledOnce();
});

it('cancels a drop if a reactive update removed its landing gap', () => {
  const { root, source, target, end } = fixture();
  source.className = 'todo-drag-handle';
  const row = document.createElement('div');
  row.className = 'todo-item';
  source.before(row); row.append(source);
  target.className = 'todo-item';
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 0, left: 0, width: 120, height: 40 } as DOMRect);
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: 40, left: 0, width: 120, height: 40 } as DOMRect);
  dispose?.();
  dispose = installPointerSort(root, '.todo-drag-handle', () => {});
  const drop = vi.fn();
  target.addEventListener('drop', drop);
  pointer(source, 'pointerdown', 20);
  pointer(window, 'pointermove', 75);
  root.querySelector('.sort-gap')!.remove();
  pointer(window, 'pointerup', 75);
  expect(drop).not.toHaveBeenCalled();
  expect(row.style.display).toBe('');
  expect(root.firstElementChild).toBe(row);
  expect(end).toHaveBeenCalledOnce();
  expect(document.body.style.userSelect).toBe('');
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  target.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
});

it('shows a floating group preview and moves a sort-gap placeholder when sorting image groups', () => {
  const { root } = fixture();
  root.className = 'panel image-panel';
  root.innerHTML = `
    <div class="image-groups">
      <section class="image-group" data-group-id="g1" style="--image-group-color:#3b82f6">
        <div class="image-group-heading" draggable="true"><span>随手贴</span></div>
        <div class="image-group-content"><div class="image-list"></div></div>
      </section>
      <section class="image-group" data-group-id="g2">
        <div class="image-group-heading" draggable="true"><span>选题素材</span></div>
        <div class="image-group-content"><div class="image-list"></div></div>
      </section>
    </div>
  `;
  const [group1, group2] = Array.from(root.querySelectorAll<HTMLElement>('.image-group'));
  const heading1 = group1.querySelector<HTMLElement>('.image-group-heading')!;
  const heading2 = group2.querySelector<HTMLElement>('.image-group-heading')!;
  vi.spyOn(group1, 'getBoundingClientRect').mockReturnValue({ top: 0, left: 0, width: 180, height: 110, bottom: 110, right: 180 } as DOMRect);
  vi.spyOn(heading1, 'getBoundingClientRect').mockReturnValue({ top: 0, left: 0, width: 180, height: 36, bottom: 36, right: 180 } as DOMRect);
  vi.spyOn(group2, 'getBoundingClientRect').mockReturnValue({ top: 120, left: 0, width: 180, height: 110, bottom: 230, right: 180 } as DOMRect);
  vi.spyOn(heading2, 'getBoundingClientRect').mockReturnValue({ top: 120, left: 0, width: 180, height: 36, bottom: 156, right: 180 } as DOMRect);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn((_x: number, y: number) => (y >= 120 ? heading2 : heading1)) });

  dispose?.();
  dispose = installPointerSort(root, '.image-group-heading', () => {});
  const dropped = vi.fn((event: Event) => {
    expect((event as DragEvent).clientY).toBeCloseTo(120 + 36 * 0.75);
  });
  heading2.addEventListener('drop', dropped);

  pointer(heading1, 'pointerdown', 18);
  pointer(window, 'pointermove', 150);

  const preview = document.body.querySelector<HTMLElement>(':scope > .workbench-shell[aria-hidden="true"]');
  expect(preview?.querySelector('.image-group')?.getAttribute('data-group-id')).toBe('g1');
  expect(group1.style.display).toBe('none');
  expect(group2.nextElementSibling?.className).toBe('sort-gap');

  pointer(window, 'pointerup', 150);
  expect(dropped).toHaveBeenCalledOnce();
  expect(root.querySelector('.sort-gap')).toBeNull();
  expect(group1.style.display).toBe('');
});
