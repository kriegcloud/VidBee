import { atom } from "jotai";
import type { BrowserCookieSession } from "./BrowserCookies.atoms.js";
import type { MetadataSession } from "./Metadata.atoms.js";

let metadataBound: MetadataSession | undefined;
let cookiesBound: BrowserCookieSession | undefined;

/**
 * Bumps when the bound metadata session changes.
 *
 * **Example** (Name the revision)
 *
 * ```ts
 * import { metadataRevisionAtom } from "./RendererBinding.atoms.js"
 * export const revision = metadataRevisionAtom;
 * void revision
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const metadataRevisionAtom = atom(0);

/**
 * Bumps when the bound cookie session changes.
 *
 * **Example** (Name the cookie revision)
 *
 * ```ts
 * import { cookiesRevisionAtom } from "./RendererBinding.atoms.js"
 * export const revision = cookiesRevisionAtom;
 * void revision
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const cookiesRevisionAtom = atom(0);

/**
 * The strict metadata session, only after an explicit bind.
 *
 * **Example** (Name the metadata lookup)
 *
 * ```ts
 * import { metadataIfBridged } from "./RendererBinding.atoms.js"
 * export const lookup = metadataIfBridged;
 * void lookup
 * ```
 *
 * @category accessors
 * @since 0.0.0
 */
export const metadataIfBridged = (): MetadataSession | undefined => metadataBound;

/**
 * The strict cookie session, only after an explicit bind.
 *
 * **Example** (Name the cookie lookup)
 *
 * ```ts
 * import { cookiesIfBridged } from "./RendererBinding.atoms.js"
 * export const lookup = cookiesIfBridged;
 * void lookup
 * ```
 *
 * @category accessors
 * @since 0.0.0
 */
export const cookiesIfBridged = (): BrowserCookieSession | undefined => cookiesBound;

/**
 * Install or clear the metadata session the projection reads.
 *
 * **Example** (Name the metadata install)
 *
 * ```ts
 * import { installMetadataSession } from "./RendererBinding.atoms.js"
 * export const install = installMetadataSession;
 * void install
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const installMetadataSession = (session: MetadataSession | undefined): void => {
  metadataBound = session;
};

/**
 * Install or clear the cookie session the projection reads.
 *
 * **Example** (Name the cookie install)
 *
 * ```ts
 * import { installCookieSession } from "./RendererBinding.atoms.js"
 * export const install = installCookieSession;
 * void install
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const installCookieSession = (session: BrowserCookieSession | undefined): void => {
  cookiesBound = session;
};
