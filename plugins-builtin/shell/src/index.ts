/**
 * @polaris/plugin-shell — bash execution as a tool (M0/M1).
 *
 * Will use Bun.spawn for spawning, with:
 *   - Per-command timeout (default 60s, max 30m)
 *   - Streamed stdout/stderr surfaced via tool progress events
 *   - cwd locked to the project root
 *   - Output truncation with explicit "..." marker (no silent loss)
 *   - Approval gate enforced via the `bash:*` capability
 *
 * Will NOT:
 *   - Auto-approve (default-off, every time)
 *   - Allow `cd` to escape the project root
 *   - Run interactive commands (we explicitly fail those)
 */
export {};
