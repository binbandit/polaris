/**
 * @polaris/tui — calm line-oriented renderer for the Polaris CLI (M3).
 *
 * Pure presenter functions that turn a `TranscriptObserver` snapshot into
 * indented, width-wrapped lines. The renderer that actually streams these
 * to stdout is owned by `@polaris/cli`; this package keeps the visual
 * contract testable in isolation.
 *
 * Design tenet: calm by default — no animation, no flicker, copy-paste
 * friendly, screen-reader friendly. Works in every terminal because it
 * doesn't try to: lines stream out, the cost summary prints once per turn,
 * the (optional) status hint prints once at startup. tmux-friendly,
 * CI-friendly, screen-reader-friendly.
 */
export * from './calm-renderer.ts';
export * from './presenter.ts';
