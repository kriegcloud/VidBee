/**
 * Legacy download-engine surface over the historical facade module. Oracle needles remain on `../download-facade.ts`.
 *
 * **Example** (The engine export is defined)
 *
 * ```ts
 * import { downloadEngine } from "./download-facade.js";
 * typeof downloadEngine.startDownload === "function";
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
// biome-ignore lint/performance/noBarrelFile: Preserve oracle module id while re-exporting the characterized facade.
export { downloadEngine } from '../download-facade.js'
