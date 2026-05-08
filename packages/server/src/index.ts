/**
 * @polaris/server — HTTP + SSE daemon (M1).
 *
 * Will expose the engine over a stable wire protocol generated from an
 * OpenAPI spec, so non-TS clients (TUI, web, IDE plugins, polyglot tooling)
 * can speak to it without reverse-engineering anything.
 *
 * Endpoints (planned):
 *   POST /v1/sessions                     create a session
 *   GET  /v1/sessions/:id                 fetch
 *   POST /v1/sessions/:id/turns           run a turn (streaming SSE)
 *   GET  /v1/sessions/:id/events          tail SSE
 *   POST /v1/sessions/:id/fork/:turnId    fork
 *   GET  /v1/tools                        list active tools
 *   GET  /v1/providers                    list providers + models
 *   POST /v1/permissions/:requestId       answer an approval ask
 */
export {};
