import { MOTION_DURATION_MEDIUM, MOTION_EASE } from "../state/motion";

/** Temporary layout only: restore before Vue commits the actual order. */
export function createSortGap(source: HTMLElement, selector: string, steps: HTMLElement[] = []) {
  const parent = source.parentElement!;
  const next = source.nextSibling;
  const moving = new Map([source, ...steps].map(row => [row, row.style.display]));
  const stepsHeight = steps.reduce((sum, step) => sum + step.getBoundingClientRect().height, 0);
  const movingParent = steps.length > 0 || (selector === '.todo-item' && !!source.querySelector('.step-toggle'));
  const gap = document.createElement(source.tagName);
  const rect = source.getBoundingClientRect();
  gap.className = 'sort-gap';
  gap.setAttribute('aria-hidden', 'true');
  gap.inert = true;
  gap.style.cssText = `height:${rect.height + stepsHeight}px;width:${rect.width}px;max-width:100%;flex-shrink:0;border:0;padding:0;pointer-events:none;box-sizing:border-box;`;
  if (selector === '.todo-item' || selector === '.image-card') gap.style.width = '100%';
  if (selector === '.todo-item') gap.classList.toggle('is-subtask', source.classList.contains('is-subtask'));
  source.before(gap);
  moving.forEach((_, row) => { row.style.display = 'none'; });
  let anchor: HTMLElement | null = null;
  let before = true;
  let container: HTMLElement | null = null;
  let directTarget: HTMLElement | null = null;
  let collapsedTarget: HTMLElement | null = null;
  function clearCollapsedTarget() {
    collapsedTarget?.classList.remove('is-sort-drop-target');
    collapsedTarget = null;
  }
  const animations = new Map<HTMLElement, Animation>();
  const heightAnimations = new Map<HTMLElement, Animation>();
  const previewLists = new Set<HTMLElement>();
  const previewGroups = new Set<HTMLElement>();
  function syncTodoPreview(list: HTMLElement | null) {
    if (selector !== '.todo-item' || !list?.matches('.todo-list')) return;
    previewLists.add(list);
    const hasRow = Array.from(list.querySelectorAll<HTMLElement>('.todo-item')).some(row => !moving.has(row));
    const hasGap = gap.parentElement === list;
    list.classList.toggle('is-sort-preview-empty', !hasRow && !hasGap);
    list.classList.toggle('is-sort-preview-filled', list.classList.contains('todo-empty-list') && hasGap);
  }
  function syncImagePreview(list: HTMLElement | null) {
    if (selector !== '.image-card' || !list?.matches('.image-list')) return;
    previewLists.add(list);
    const hasCard = Array.from(list.querySelectorAll<HTMLElement>('.image-card')).some(card => card !== source);
    const hasGap = gap.parentElement === list && gap.style.display !== 'none';
    list.classList.toggle('is-sort-preview-empty', !hasCard && !hasGap);
    const group = list.closest<HTMLElement>('.image-group');
    if (group) {
      previewGroups.add(group);
      group.classList.toggle('is-sort-preview-filled', group.classList.contains('is-empty') && hasGap);
    }
  }
  function moveGap(move: () => void, destination: HTMLElement) {
    const oldParent = gap.parentElement;
    const groupSelector = selector === '.quick-button' ? '.quick-tag-group'
      : selector === '.todo-item' ? '.todo-section'
      : selector === '.image-card' ? '.image-group' : '';
    const groups = groupSelector ? Array.from(new Set([gap.parentElement?.closest<HTMLElement>(groupSelector), destination.closest<HTMLElement>(groupSelector)].filter((el): el is HTMLElement => Boolean(el)))) : [];
    const heights = groups.map(group => group.getBoundingClientRect().height);
    const animateRows = selector === '.todo-item' || selector === '.quick-button' || selector === '.image-card';
    const listSelector = selector === '.todo-item' ? '.todo-list' : selector === '.quick-button' ? '.quick-buttons' : '.image-list';
    const parents = animateRows ? Array.from(new Set([oldParent, destination.closest<HTMLElement>(listSelector) ?? destination].filter((el): el is HTMLElement => el instanceof HTMLElement))) : [];
    const rows = parents.flatMap(parent => Array.from(parent.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el.matches(selector) && !moving.has(el)));
    const positions = rows.map(el => ({ visual: el.getBoundingClientRect(), layout: layoutBounds(el) }));
    const wasVisible = gap.style.display !== 'none';
    groups.forEach(group => { heightAnimations.get(group)?.cancel(); heightAnimations.delete(group); });
    move();
    if (animateRows && oldParent !== gap.parentElement) gap.style.display = '';
    syncTodoPreview(oldParent);
    syncTodoPreview(gap.parentElement);
    syncImagePreview(oldParent);
    syncImagePreview(gap.parentElement);
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const destinations = rows.map(el => layoutBounds(el));
    rows.forEach((el, index) => {
      const from = positions[index]!;
      const to = destinations[index]!;
      if (from.layout.left === to.left && from.layout.top === to.top) return;
      animations.get(el)?.cancel();
      animations.delete(el);
      if (!el.animate || reducedMotion) return;
      const animation = el.animate([
        { transform: `translate(${from.visual.left - to.left}px, ${from.visual.top - to.top}px)` },
        { transform: 'translate(0, 0)' },
      ], { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE });
      animations.set(el, animation);
      const finish = () => { if (animations.get(el) === animation) animations.delete(el); };
      void animation.finished?.then(finish, finish);
    });
    if (animateRows && gap.style.display !== 'none' && (!wasVisible || oldParent !== gap.parentElement) && gap.animate && !reducedMotion) {
      gap.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE });
    }
    groups.forEach((group, index) => {
      const height = group.getBoundingClientRect().height;
      if (height === heights[index] || !group.animate || reducedMotion) return;
      const animation = group.animate([
        { height: `${heights[index]}px`, boxSizing: 'border-box' },
        { height: `${height}px`, boxSizing: 'border-box' },
      ], { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE });
      heightAnimations.set(group, animation);
      const finish = () => { if (heightAnimations.get(group) === animation) heightAnimations.delete(group); };
      void animation.finished?.then(finish, finish);
    });
  }
  function isClippedContent(element: HTMLElement): boolean {
    return Boolean(element.closest('.todo-section.is-collapsed, .todo-list-shell.is-hidden, .quick-tag-content.is-collapsed, .image-group-content.is-collapsed'));
  }
  function layoutBounds(element: HTMLElement): DOMRect {
    const bounds = element.getBoundingClientRect();
    if (!animations.has(element)) return bounds;
    // Hit testing must use the destination, not the row moving across the pointer.
    const transform = getComputedStyle(element).transform;
    const values = transform.match(/^matrix(3d)?\((.+)\)$/);
    if (!values) return bounds;
    const matrix = values[2]!.split(',').map(Number);
    const dx = matrix[values[1] ? 12 : 4] ?? 0;
    const dy = matrix[values[1] ? 13 : 5] ?? 0;
    return { ...bounds, left: bounds.left - dx, right: bounds.right - dx,
      top: bounds.top - dy, bottom: bounds.bottom - dy, width: bounds.width, height: bounds.height } as DOMRect;
  }
  function contains(bounds: DOMRect, x: number, y: number): boolean {
    return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
  }
  function update(root: HTMLElement, x: number, y: number) {
    clearCollapsedTarget();
    const hit = document.elementFromPoint?.(x, y);
    // Keep the layout still while the row itself accepts the drop. Moving
    // the insertion gap here would shift the highlighted row out of reach.
    if (selector === '.todo-item') {
      directTarget = root.contains(hit) ? hit?.closest<HTMLElement>('.todo-item[data-drop-parent]') ?? null : null;
      gap.style.visibility = directTarget ? 'hidden' : '';
      if (directTarget) return;
    }
    const groupSelector = selector === '.todo-item' ? '.todo-section'
      : selector === '.quick-button' ? '.quick-tag-group'
      : selector === '.image-card' ? '.image-group' : '';
    const gapGroup = groupSelector ? gap.closest(groupSelector) : null;
    const nextDisplay = gapGroup && !gapGroup.contains(hit) ? 'none' : '';
    if (gap.style.display !== nextDisplay && gap.parentElement) {
      moveGap(() => { gap.style.display = nextDisplay; }, gap.parentElement);
    }
    if (!root.contains(hit)) return;
    // Enter a closed group only through its actually hit, visible heading.
    // Hide the previous gap while the heading highlights the destination.
    const hitHeading = selector === '.todo-item'
      ? hit?.closest<HTMLElement>('.todo-section.is-collapsed .todo-heading')
      : selector === '.quick-button'
        ? hit?.closest<HTMLElement>('.quick-tag-heading')
        : selector === '.image-card'
          ? hit?.closest<HTMLElement>('.image-group-heading') : null;
    const closedQuickGroup = hitHeading?.parentElement?.querySelector(':scope > .quick-tag-content.is-collapsed');
    const closedImageGroup = hitHeading?.parentElement?.querySelector(':scope > .image-group-content.is-collapsed');
    if (hitHeading && (selector === '.todo-item' || closedQuickGroup || closedImageGroup) &&
      !hitHeading.closest('.todo-section, .quick-tag-group, .image-group')?.contains(source) && contains(hitHeading.getBoundingClientRect(), x, y)) {
      collapsedTarget = hitHeading;
      hitHeading.classList.add('is-sort-drop-target');
      return;
    }
    const card = selector === '.todo-item' ? hit?.closest<HTMLElement>('.current-task') : null;
    const sortingSteps = card?.contains(parent) && parent.classList.contains('current-steps');
    // A scrolled row (or gap) can extend behind the title or add button.
    // Outside the step list, use the first/last sibling regardless of scroll.
    const stepEdgeBefore = sortingSteps && !parent.contains(hit)
      ? y < parent.getBoundingClientRect().top : undefined;
    if (stepEdgeBefore === undefined && contains(gap.getBoundingClientRect(), x, y)) return;
    const todoList = sortingSteps ? parent : selector === '.todo-item' ? hit?.closest('.todo-list') : null;
    if (selector === '.todo-item' && !todoList && !hit?.closest('.todo-section')) {
      const area = card ?? hit?.closest<HTMLElement>('.todo-column');
      if (area) {
        anchor = null;
        container = area;
        return;
      }
    }
    // Grid collapse clips content without removing its children's rectangles.
    // Those invisible rows can geometrically overlap a visible list below.
    const candidates = Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(el => !moving.has(el) && (!todoList || todoList.contains(el)) &&
      (!['.todo-item', '.quick-button', '.image-card'].includes(selector) || !isClippedContent(el)));
    const hitItem = hit?.closest<HTMLElement>(selector);
    let item = stepEdgeBefore !== undefined ? candidates.at(stepEdgeBefore ? 0 : -1)
      : candidates.find(el => contains(layoutBounds(el), x, y))
        ?? (hitItem && candidates.includes(hitItem) && !animations.has(hitItem) ? hitItem : null);
    if (!item) {
      const containers: Record<string, string> = {
        '.todo-item': '.todo-list', '.quick-button': '.quick-buttons', '.image-card': '.image-list',
        '.todo-section': '.todo-column', '.quick-tag-group': '.quick-tag-column', '.image-group': '.image-groups',
        '.space-card': '.space-card-column',
      };
      const destination = (containers[selector] ? hit?.closest<HTMLElement>(containers[selector]) : null)
        ?? (selector === '.todo-item' ? hit?.closest('.todo-section')?.querySelector<HTMLElement>('.todo-list')
          : selector === '.quick-button' ? hit?.closest('.quick-tag-group:not(:has(.is-collapsed))')?.querySelector<HTMLElement>('.quick-buttons')
          : selector === '.image-card' ? hit?.closest('.image-group:not(.is-collapsed)')?.querySelector<HTMLElement>('.image-list') : null);
      if (destination && !isClippedContent(destination)) {
        const items = Array.from(destination.querySelectorAll<HTMLElement>(selector)).filter(el => !moving.has(el));
        const first = items[0];
        const last = items.at(-1);
        if (!last) {
          if (selector === '.todo-item') gap.classList.toggle('is-subtask', destination.classList.contains('current-steps'));
          moveGap(() => destination.append(gap), destination); container = destination; anchor = null;
        } else if (selector === '.image-card' && first && y < layoutBounds(first).top) {
          moveGap(() => first.before(gap), destination); anchor = first; before = true; container = null;
        } else if (y > layoutBounds(last).bottom || ((selector === '.quick-button' || selector === '.image-card') && items.length === 1 &&
          gap.parentElement !== destination && y >= layoutBounds(last).top && y <= layoutBounds(last).bottom)) {
          if (selector === '.todo-item') gap.classList.toggle('is-subtask', destination.classList.contains('current-steps'));
          moveGap(() => last.after(gap), destination);
          // Below the last indented row, the list background belongs to the
          // outer list, even though its last visible row is a child.
          const outsideSteps = selector === '.todo-item' && !sortingSteps && last.classList.contains('is-subtask');
          anchor = outsideSteps ? null : last;
          before = false;
          container = outsideSteps ? destination : null;
        }
      }
      return;
    }
    if (item === source) return;
    if (selector === '.todo-item') gap.classList.toggle('is-subtask', !movingParent && item.classList.contains('is-subtask'));
    const heading = item.matches('.todo-section') ? item.querySelector('.todo-heading')
      : item.matches('.quick-tag-group') ? item.querySelector('.quick-tag-heading')
        : item.matches('.image-group') ? item.querySelector('.image-group-heading')
          : item.matches('.space-card') ? item.querySelector('.space-card-head') : null;
    const layout = layoutBounds(item);
    const visual = item.getBoundingClientRect();
    const headingBounds = heading?.getBoundingClientRect();
    const bounds = headingBounds ? { left: headingBounds.left - (visual.left - layout.left),
      top: headingBounds.top - (visual.top - layout.top), width: headingBounds.width, height: headingBounds.height } : layout;
    const style = getComputedStyle(item.parentElement!);
    const horizontal = (style.flexDirection === 'row' && style.display === 'flex') || (style.display === 'grid' && style.gridTemplateColumns.split(' ').length > 1);
    let insertBefore = stepEdgeBefore ?? (horizontal ? x < bounds.left + bounds.width / 2 : y < bounds.top + bounds.height / 2);
    // A parent can't nest. Match dropTodo's placement after the entire target family.
    if (movingParent && (!insertBefore || item.dataset.parentId)) {
      insertBefore = false;
      const parentId = item.dataset.parentId || item.dataset.todoId;
      while (parentId && item.nextElementSibling instanceof HTMLElement && item.nextElementSibling.dataset.parentId === parentId) {
        item = item.nextElementSibling;
      }
    }
    if (anchor === item && before === insertBefore) return;
    anchor = item; container = null; before = insertBefore;
    // Keep the gap next to the hit row. Jumping past an entire family
    // here would move its first child away before the pointer could reach it.
    if (before ? item.previousElementSibling === gap : item.nextElementSibling === gap) return;
    if (selector === '.todo-item' || selector === '.quick-button' || selector === '.image-card') {
      moveGap(() => { if (before) item.before(gap); else item.after(gap); }, item);
    } else {
      // Within one list, only the siblings between the old and new gap move.
      // Measuring every other list (often hundreds of rows) cannot change the
      // result, and forces expensive off-screen layout on every pointer move.
      let elements = candidates;
      if (gap.parentElement === item.parentElement) {
        const siblings = Array.from(item.parentElement!.children);
        const start = siblings.indexOf(gap);
        const end = siblings.indexOf(item);
        const affected = new Set(siblings.slice(Math.min(start, end), Math.max(start, end) + 1));
        elements = candidates.filter(element => affected.has(element));
      }
      const positions = elements.map(el => ({ visual: el.getBoundingClientRect(), layout: layoutBounds(el) }));
      moveGap(() => { if (before) item.before(gap); else item.after(gap); }, item);
      // Finish all reads before cancellation/animation writes. Interleaving them
      // would force style/layout again for each subsequent row.
      const destinations = elements.map(el => layoutBounds(el));
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      elements.forEach((el, i) => {
        const to = destinations[i]!;
        const from = positions[i]!;
        // Fast pointer movement often changes only the next row's destination.
        // Leave every other row's in-flight animation (and easing clock) intact.
        if (from.layout.left === to.left && from.layout.top === to.top) return;
        animations.get(el)?.cancel();
        animations.delete(el);
        if (!el.animate || reducedMotion) return;
        const animation = el.animate([
          { transform: `translate(${from.visual.left - to.left}px, ${from.visual.top - to.top}px)` }, { transform: 'translate(0, 0)' },
        ], { duration: MOTION_DURATION_MEDIUM, easing: MOTION_EASE });
        animations.set(el, animation);
        const finish = () => { if (animations.get(el) === animation) animations.delete(el); };
        void animation.finished?.then(finish, finish);
      });
    }
  }
  function restore() {
    clearCollapsedTarget();
    gap.remove();
    previewLists.forEach(list => list.classList.remove('is-sort-preview-empty', 'is-sort-preview-filled'));
    previewGroups.forEach(group => group.classList.remove('is-sort-preview-filled'));
    if (source.parentElement !== parent || source.nextSibling !== next) parent.insertBefore(source, next?.parentNode === parent ? next : null);
    moving.forEach((display, row) => { row.style.display = display; });
    animations.forEach(animation => animation.cancel());
    heightAnimations.forEach(animation => animation.cancel());
  }
  function indexTarget(): HTMLElement | null {
    if (!anchor) return null;
    const items = Array.from(parent.querySelectorAll<HTMLElement>(selector));
    const sourceIndex = items.indexOf(source);
    const others = items.filter(el => !moving.has(el));
    const index = others.indexOf(anchor) + (before ? 0 : 1);
    return items[index] ?? items[sourceIndex] ?? null;
  }
  return { update, restore, indexTarget,
    get directTarget() { return directTarget; },
    get collapsedTarget() { return collapsedTarget; },
    get intact() { return gap.parentElement !== null && source.parentElement === parent && steps.every(step => step.isConnected); },
    get visible() { return gap.style.display !== 'none'; },
    get container() { return container; }, get anchor() { return anchor; }, get before() { return before; } };
}
