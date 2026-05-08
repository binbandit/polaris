/**
 * @polaris/plugin-todos — task list tool (M1).
 *
 * Persisted in the session's SQLite db so a list survives restarts and
 * forks. The TUI's sidebar (M3) renders the active list with progress
 * markers. Goose's "agentic amnesia" pain (tool-call args lost between
 * turns) is avoided by keeping todos out of the prompt and addressable
 * by stable ids.
 */
export {};
