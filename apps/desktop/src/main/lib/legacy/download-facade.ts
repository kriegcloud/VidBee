import { downloadEngine as engine } from '../download-facade.js'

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
export const downloadEngine = engine
