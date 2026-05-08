/**
 * @polaris/server — HTTP+SSE daemon. The second Adapter on top of the
 * Engine (the first being the SDK / CLI). Same Module graph, different
 * surface — the design tenet "one daemon, many surfaces" materialized.
 *
 * Endpoints (v1):
 *   GET    /v1/health
 *   GET    /v1/providers
 *   GET    /v1/tools
 *   GET    /v1/skills
 *   GET    /v1/skills/:name
 *   GET    /v1/sessions
 *   POST   /v1/sessions
 *   GET    /v1/sessions/:id
 *   GET    /v1/sessions/:id/turns
 *   POST   /v1/sessions/:id/turns      → SSE stream
 */
export { startPolarisServer } from './serve.ts';
export type { PolarisServer, PolarisServerOptions } from './serve.ts';
