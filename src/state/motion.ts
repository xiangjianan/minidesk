/**
 * Shared motion tokens mirrored 1:1 with `:root` in `src/styles.css`.
 * Keeps Web Animations, Vue `<Transition>` durations, and post-transition
 * cleanup timers aligned on one consistent duration and easing language.
 */
export const MOTION_DURATION_FAST = 150;
export const MOTION_DURATION_MEDIUM = 200;
export const MOTION_DURATION_SLOW = 280;
export const MOTION_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Small buffer after `--motion-medium` so CSS transitions settle before DOM cleanup. */
export const MOTION_CLEANUP_BUFFER_MS = 20;
