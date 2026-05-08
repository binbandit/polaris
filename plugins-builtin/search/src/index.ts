/**
 * @polaris/plugin-search — ripgrep + glob (M1).
 *
 * Tools (planned):
 *   search.grep   regex over file contents (rg-backed; falls back to JS scanner)
 *   search.glob   file-path matching with .gitignore awareness
 *
 * Both stream partial matches via tool progress events so the model can
 * see results before the full search finishes — important for repos large
 * enough that a full scan takes seconds.
 */
export {};
