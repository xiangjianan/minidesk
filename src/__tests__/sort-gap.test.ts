import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSortGap } from '../utils/sortGap';

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function fixture() {
  const root = document.createElement('div');
  root.innerHTML = '<div class="list"><div class="item">A</div><div class="item">B</div><div class="item">C</div></div><div class="list"></div>';
  document.body.append(root);
  const items = Array.from(root.querySelectorAll<HTMLElement>('.item'));
  items.forEach((item, i) => vi.spyOn(item, 'getBoundingClientRect').mockReturnValue({ top: i * 40, left: 0, width: 120, height: 40, bottom: i * 40 + 40 } as DOMRect));
  let hit: Element = items[1]!;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn(() => hit) });
  return { root, items, pointTo: (element: Element) => { hit = element; } };
}
describe('sorting landing gap', () => {
  it('does not measure hundreds of unaffected siblings for a local move', () => {
    const root = document.body.appendChild(document.createElement('div'));
    const items = Array.from({ length: 600 }, (_, index) => {
      const row = root.appendChild(document.createElement('div'));
      row.className = 'item';
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 120, top: index * 40, bottom: index * 40 + 40, width: 120, height: 40 } as DOMRect);
      return row;
    });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => items[2] });
    const gap = createSortGap(items[0]!, '.item');
    gap.update(root, 20, 105);
    expect(gap.anchor).toBe(items[2]);
    for (const row of items.slice(3)) expect(row.getBoundingClientRect).not.toHaveBeenCalled();
    gap.restore();
    expect(root.firstElementChild).toBe(items[0]);
  });

  it('ignores clipped rows in collapsed lists above the expanded source list', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<section class="todo-section is-collapsed"><div class="todo-heading">A</div><div class="todo-list-shell is-hidden"><ul class="todo-list"><li class="todo-item">Hidden A</li></ul></div></section><section class="todo-section is-collapsed"><div class="todo-heading">B</div><div class="todo-list-shell is-hidden"><ul class="todo-list"><li class="todo-item">Hidden B</li></ul></div></section><section class="todo-section"><div class="todo-heading">C</div><ul class="todo-list"><li class="todo-item">Source</li><li class="todo-item">Target</li></ul></section>';
    const items = Array.from(root.querySelectorAll<HTMLElement>('.todo-item'));
    // Collapsing clips the list shell; child rows still have layout rectangles
    // that can overlap visible rows in the section below it.
    items.forEach((item, index) => vi.spyOn(item, 'getBoundingClientRect').mockReturnValue({
      top: index === 2 ? 80 : 120, bottom: index === 2 ? 120 : 160,
      left: 0, right: 120, width: 120, height: 40,
    } as DOMRect));
    let hit: Element = items[3]!;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
    const gap = createSortGap(items[2]!, '.todo-item');
    gap.update(root, 20, 145);
    expect(gap.anchor).toBe(items[3]);
    expect(root.querySelector('.sort-gap')!.parentElement).toBe(items[3]!.parentElement);
    hit = root.querySelector('.todo-heading')!;
    gap.update(root, 20, 10);
    expect(root.querySelector('.sort-gap')!.parentElement).toBe(items[3]!.parentElement);
    gap.restore();
  });

  it('reserves the source size, moves the gap, and restores DOM before commit', () => {
    const { root, items } = fixture();
    const gap = createSortGap(items[0]!, '.item');
    expect(items[0]!.style.display).toBe('none');
    expect(root.querySelector<HTMLElement>('.sort-gap')!.style.height).toBe('40px');
    gap.update(root, 20, 75);
    expect(items[1]!.nextElementSibling?.className).toBe('sort-gap');
    expect(gap.before).toBe(false);
    expect(gap.indexTarget()).toBe(items[1]);
    gap.restore();
    expect(root.querySelector('.sort-gap')).toBeNull();
    expect(items[0]!.style.display).toBe('');
    expect(root.querySelector('.list')!.textContent).toBe('ABC');
  });
  it('keeps the gap when the pointer is over it and supports moving back above a row', () => {
    const { root, items, pointTo } = fixture();
    const gap = createSortGap(items[0]!, '.item');
    gap.update(root, 20, 75);
    pointTo(root.querySelector('.list')!);
    gap.update(root, 20, 75);
    expect(gap.anchor).toBe(items[1]);
    pointTo(items[1]!);
    gap.update(root, 20, 45);
    expect(items[1]!.previousElementSibling?.className).toBe('sort-gap');
    expect(gap.indexTarget()).toBe(items[0]);
    gap.restore();
  });
  it.each([
    ['todo', '.todo-item', 'todo-section', 'todo-heading', 'todo-list'],
    ['quick action', '.quick-button', 'quick-tag-group', 'quick-tag-heading', 'quick-buttons'],
  ])('animates the source list height when dragging a %s to a collapsed list', (_name, selector, groupClass, headingClass, listClass) => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = `<section class="${groupClass}"><div class="${headingClass}">Source</div><div class="${listClass}"><div class="${selector.slice(1)}">Item</div></div></section><section class="${groupClass} is-collapsed"><div class="${headingClass}">Target</div><div class="quick-tag-content is-collapsed"></div></section>`;
    const group = root.firstElementChild as HTMLElement;
    const source = group.querySelector<HTMLElement>(selector)!;
    const heading = root.lastElementChild!.firstElementChild as HTMLElement;
    vi.spyOn(source, 'getBoundingClientRect').mockReturnValue({ height: 40, width: 120 } as DOMRect);
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 120, top: 100, bottom: 140, width: 120, height: 40 } as DOMRect);
    vi.spyOn(group, 'getBoundingClientRect').mockImplementation(() => ({ height: group.querySelector<HTMLElement>('.sort-gap')?.style.display === 'none' ? 40 : 80 } as DOMRect));
    group.animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    let hit: Element = heading;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
    const gap = createSortGap(source, selector);
    gap.update(root, 20, 120);
    expect(group.animate).toHaveBeenCalledWith([{ height: '80px', boxSizing: 'border-box' }, { height: '40px', boxSizing: 'border-box' }], expect.anything());
    hit = group.querySelector(`.${headingClass}`)!;
    gap.update(root, 20, 20);
    expect(group.animate).toHaveBeenCalledTimes(2);
    gap.restore();
  });

  it.each([
    ['.todo-item', 'todo-section', 'todo-list'],
    ['.quick-button', 'quick-tag-group', 'quick-buttons'],
  ])('animates destination rows and the gap when %s enters another group', (selector, groupClass, listClass) => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = `<section class="${groupClass}"><div class="${listClass}"><div class="${selector.slice(1)}">A</div></div></section><section class="${groupClass}"><div class="${listClass}"><div class="${selector.slice(1)}">B</div></div></section>`;
    const [source, target] = Array.from(root.querySelectorAll<HTMLElement>(selector));
    vi.spyOn(source!, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 100, top: 0, bottom: 40, width: 100, height: 40 } as DOMRect);
    vi.spyOn(target!, 'getBoundingClientRect').mockImplementation(() => {
      const top = target!.previousElementSibling?.classList.contains('sort-gap') ? 140 : 100;
      return { left: 0, right: 100, top, bottom: top + 40, width: 100, height: 40 } as DOMRect;
    });
    const animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    target!.animate = animate;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
    const gap = createSortGap(source!, selector);
    const placeholder = root.querySelector<HTMLElement>('.sort-gap')!;
    placeholder.animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    gap.update(root, 20, 110);
    expect(animate).toHaveBeenCalledWith([{ transform: 'translate(0px, -40px)' }, { transform: 'translate(0, 0)' }], expect.anything());
    expect(placeholder.animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], expect.anything());
    gap.restore();
  });

  it('accepts blank space beside a single quick button and animates group height changes', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<section class="quick-tag-group"><div class="quick-buttons"><button class="quick-button">A</button></div></section><section class="quick-tag-group"><div class="quick-buttons"><button class="quick-button">B</button></div></section>';
    const groups = Array.from(root.querySelectorAll<HTMLElement>('.quick-tag-group'));
    const buttons = Array.from(root.querySelectorAll<HTMLElement>('.quick-button'));
    const destination = groups[1]!.querySelector<HTMLElement>('.quick-buttons')!;
    buttons.forEach((button, index) => vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 50, top: index * 100, bottom: index * 100 + 40, width: 50, height: 40 } as DOMRect));
    groups.forEach(group => {
      vi.spyOn(group, 'getBoundingClientRect').mockImplementation(() => ({ height: group.querySelector('.sort-gap') ? 80 : 40 } as DOMRect));
      group.animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => destination });
    const gap = createSortGap(buttons[0]!, '.quick-button');
    gap.update(root, 90, 120);
    expect(buttons[1]!.nextElementSibling?.className).toBe('sort-gap');
    expect(gap.anchor).toBe(buttons[1]);
    expect(groups[0]!.animate).toHaveBeenCalled();
    expect(groups[1]!.animate).toHaveBeenCalled();
    gap.restore();
  });

  it('keeps the nearby slot when leaving a button for blank space in a multi-row group', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<section class="quick-tag-group"><div class="quick-buttons"><button class="quick-button">A</button></div></section><section class="quick-tag-group"><div class="quick-buttons"><button class="quick-button">B</button><button class="quick-button">C</button></div></section>';
    const buttons = Array.from(root.querySelectorAll<HTMLElement>('.quick-button'));
    const destination = buttons[1]!.parentElement!;
    buttons.forEach((button, index) => vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ left: 20, right: 70, top: index * 100, bottom: index * 100 + 40, width: 50, height: 40 } as DOMRect));
    let hit: Element = buttons[1]!;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
    const gap = createSortGap(buttons[0]!, '.quick-button');
    gap.update(root, 30, 110);
    expect(gap.anchor).toBe(buttons[1]);
    const placeholder = root.querySelector('.sort-gap');
    expect(placeholder?.nextElementSibling).toBe(buttons[1]);
    hit = destination;
    gap.update(root, 10, 110);
    expect(placeholder?.nextElementSibling).toBe(buttons[1]);
    expect(gap.anchor).toBe(buttons[1]);
    gap.restore();
  });

  it('does not split another family or indent the gap when dragging a parent', () => {
    const { root, items, pointTo } = fixture();
    const [source, parent, child] = items;
    source!.parentElement!.className = 'todo-list';
    items.forEach(row => row.className = 'todo-item');
    source!.innerHTML = '<button class="step-toggle" aria-expanded="false"></button>';
    parent!.dataset.todoId = 'other';
    child!.dataset.parentId = 'other';
    child!.classList.add('is-subtask');
    const gap = createSortGap(source!, '.todo-item');
    pointTo(parent!);
    gap.update(root, 20, 70);
    expect(gap.anchor).toBe(child);
    expect(gap.before).toBe(false);
    pointTo(child!);
    gap.update(root, 20, 85);
    expect(child!.nextElementSibling?.className).toBe('sort-gap');
    gap.restore();
  });

  it('keeps the preview in the step list at both edges of the current task', () => {
    const { root, items, pointTo } = fixture();
    root.className = 'current-task';
    const list = items[0]!.parentElement!;
    list.className = 'todo-list current-steps';
    items.forEach(el => el.className = 'todo-item is-subtask');
    const gap = createSortGap(items[1]!, '.todo-item');
    pointTo(root);
    gap.update(root, 20, 200);
    const mark = list.querySelector('.sort-gap')!;
    expect(mark.previousElementSibling).toBe(items[2]);
    expect(mark.classList.contains('is-subtask')).toBe(true);
    gap.update(root, 20, -10);
    expect(mark.nextElementSibling).toBe(items[0]);
    expect(mark.classList.contains('is-subtask')).toBe(true);
    // Scrolled rows can extend behind the heading and add button.
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: 30, bottom: 90 } as DOMRect);
    gap.update(root, 20, 95);
    expect(gap.anchor).toBe(items[2]);
    expect(gap.before).toBe(false);
    gap.update(root, 20, 25);
    expect(gap.anchor).toBe(items[0]);
    expect(gap.before).toBe(true);
    gap.restore();
  });

  it('previews child slots separately from dropping below a parent or after the group', () => {
    const { root, items, pointTo } = fixture();
    const list = items[0]!.parentElement!;
    list.className = 'todo-list';
    items.forEach(el => el.className = 'todo-item');
    items[2]!.classList.add('is-subtask');
    const gap = createSortGap(items[0]!, '.todo-item');
    const mark = list.querySelector('.sort-gap')!;
    gap.update(root, 10, 75);
    expect(gap.anchor).toBe(items[1]);
    expect(mark.previousElementSibling).toBe(items[1]);
    expect(mark.classList.contains('is-subtask')).toBe(false);
    pointTo(items[2]!);
    gap.update(root, 110, 85);
    expect(gap.anchor).toBe(items[2]);
    expect(mark.classList.contains('is-subtask')).toBe(true);
    pointTo(list);
    gap.update(root, 110, 140);
    expect(gap.anchor).toBeNull();
    expect(gap.container).toBe(list);
    expect(mark.classList.contains('is-subtask')).toBe(false);
    gap.restore();
  });

  it('previews an empty destination and restores without changing either list', () => {
    const { root, items, pointTo } = fixture();
    items.forEach(el => el.className = 'todo-item');
    root.querySelectorAll('.list').forEach(el => el.className = 'todo-list');
    const empty = root.lastElementChild as HTMLElement;
    const gap = createSortGap(items[0]!, '.todo-item');
    pointTo(empty); gap.update(root, 20, 200);
    expect(gap.container).toBe(empty);
    expect(empty.querySelector('.sort-gap')).not.toBeNull();
    gap.restore();
    expect(empty.children).toHaveLength(0);
    expect(root.firstElementChild!.textContent).toBe('ABC');
  });

  it('uses empty and filled list spacing while a sole reminder moves into an empty list', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<section class="todo-section"><ul class="todo-list"><li class="todo-item">A</li></ul></section><section class="todo-section"><ul class="todo-list todo-empty-list"><li class="todo-empty-hint"></li></ul></section>';
    const lists = Array.from(root.querySelectorAll<HTMLElement>('.todo-list'));
    const row = root.querySelector<HTMLElement>('.todo-item')!;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ left: 8, right: 108, top: 0, bottom: 34, width: 100, height: 34 } as DOMRect);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => lists[1] });
    const gap = createSortGap(row, '.todo-item');
    gap.update(root, 30, 100);
    expect(lists[0]!.classList.contains('is-sort-preview-empty')).toBe(true);
    expect(lists[1]!.classList.contains('is-sort-preview-filled')).toBe(true);
    expect(lists[1]!.querySelector<HTMLElement>('.sort-gap')?.style.width).toBe('100%');
    gap.restore();
    expect(lists[0]!.classList.contains('is-sort-preview-empty')).toBe(false);
    expect(lists[1]!.classList.contains('is-sort-preview-filled')).toBe(false);
  });
});


it('keeps an established gap stable while an animating row passes under the pointer', () => {
  const { root, items } = fixture();
  const list = root.firstElementChild as HTMLElement;
  let moving = false;
  function bounds(element: Element): DOMRect {
    const visible = Array.from(list.children).filter(el => (el as HTMLElement).style.display !== 'none');
    const top = visible.indexOf(element) * 40 + (moving && element === items[1] ? 40 : 0);
    return { left: 0, right: 120, top, bottom: top + 40, width: 120, height: 40 } as DOMRect;
  }
  items.forEach(item => vi.spyOn(item, 'getBoundingClientRect').mockImplementation(() => bounds(item)));
  const cancel = vi.fn();
  const animate = vi.fn(() => {
    moving = true;
    return { cancel } as unknown as Animation;
  });
  items[1]!.animate = animate;
  const gap = createSortGap(items[0]!, '.item');
  const placeholder = root.querySelector<HTMLElement>('.sort-gap')!;
  vi.spyOn(placeholder, 'getBoundingClientRect').mockImplementation(() => bounds(placeholder));
  gap.update(root, 20, 75);
  expect(gap.before).toBe(false);
  expect(animate).toHaveBeenCalledOnce();
  // Native hit testing can still report the row sliding over this reserved slot.
  gap.update(root, 20, 45);
  gap.update(root, 20, 46);
  expect(items[1]!.nextElementSibling).toBe(placeholder);
  expect(gap.before).toBe(false);
  expect(animate).toHaveBeenCalledOnce();
  expect(cancel).not.toHaveBeenCalled();
  gap.restore();
});


it('does not restart rows already settling when a fast upward drag crosses the next row', () => {
  const root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = '<div class="item">A</div><div class="item">B</div><div class="item">C</div><div class="item">D</div>';
  const items = Array.from(root.querySelectorAll<HTMLElement>('.item'));
  const offsets = new Map<HTMLElement, number>();
  const nativeStyle = getComputedStyle;
  vi.stubGlobal('getComputedStyle', (el: HTMLElement) => offsets.has(el)
    ? { transform: `matrix(1, 0, 0, 1, 0, ${offsets.get(el)})` } : nativeStyle(el));
  function bounds(el: HTMLElement): DOMRect {
    const visible = Array.from(root.children).filter(child => (child as HTMLElement).style.display !== 'none');
    const top = visible.indexOf(el) * 40 + (offsets.get(el) ?? 0);
    return { left: 0, right: 120, top, bottom: top + 40, width: 120, height: 40 } as DOMRect;
  }
  const cancels = items.map(() => vi.fn());
  const animates = items.map((el, index) => {
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => bounds(el));
    const animate = vi.fn((frames: Keyframe[]) => {
      const dy = String(frames[0]!.transform).match(/, ([-\d.]+)px/)!;
      offsets.set(el, Number(dy[1]));
      return { cancel: () => { cancels[index]!(); offsets.delete(el); } } as unknown as Animation;
    });
    el.animate = animate as unknown as HTMLElement['animate'];
    return animate;
  });
  let hit: Element = items[1]!;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
  const gap = createSortGap(items[3]!, '.item');
  const placeholder = root.querySelector<HTMLElement>('.sort-gap')!;
  vi.spyOn(placeholder, 'getBoundingClientRect').mockImplementation(() => bounds(placeholder));
  gap.update(root, 20, 45);
  expect(animates[1]).toHaveBeenCalledOnce();
  expect(animates[2]).toHaveBeenCalledOnce();
  hit = items[0]!;
  gap.update(root, 20, 5); // Previous animations have not finished yet.
  expect(root.firstElementChild).toBe(placeholder);
  expect(animates[0]).toHaveBeenCalledOnce();
  expect(animates[1]).toHaveBeenCalledOnce();
  expect(animates[2]).toHaveBeenCalledOnce();
  expect(cancels[1]).not.toHaveBeenCalled();
  expect(cancels[2]).not.toHaveBeenCalled();
  gap.restore();
});
