/**
 * @polaris/repo-map — tree-sitter + PageRank context (M3).
 *
 * Aider's killer feature, generalized. Indexes the repo, ranks definitions
 * and references, and exposes a `repo_map.relevant(query, k)` tool the
 * model queries on demand. The opencode/Claude-Code class of harness lacks
 * this and routinely wastes context loading whole files when one symbol
 * was the actual ask.
 *
 * Public surface (planned):
 *   createRepoMap({ root, languages? })   Promise<RepoMap>
 *   repoMap.relevant(query, k)            ranked symbols
 *   repoMap.invalidate(path)              after edits
 *   repoMap.export()                      serialize for caching
 */
export {};
