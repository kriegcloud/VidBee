import { atom } from "jotai";
import { cookiesIfBridged, cookiesRevisionAtom } from "./RendererBinding.atoms.js";
import type { CookieSetupFailureKind } from "@vidbee/downloader-core/Cookie.model";
import type { ExtensionCookieConnection } from "../../../shared/extension-cookies.js";

type CookieSetupWrite = {
  readonly downloadId?: string;
  readonly failureKind: CookieSetupFailureKind;
};

const bump = (
  set: (next: typeof cookiesRevisionAtom, value: number) => void,
  get: (next: typeof cookiesRevisionAtom) => number
) => {
  set(cookiesRevisionAtom, get(cookiesRevisionAtom) + 1);
};

const emptyConnection = (): ExtensionCookieConnection => ({
  connected: false,
  sites: [],
  sources: [],
});

/**
 * Projects the bound cookie session's setup request.
 *
 * **Example** (Name the request projection)
 *
 * ```ts
 * import { cookieSetupRequestAtom } from "./cookie-setup.strict.js"
 * export const request = cookieSetupRequestAtom;
 * void request
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const cookieSetupRequestAtom = atom(
  (get) => {
    const session = cookiesIfBridged();
    if (session === undefined) return null;
    get(cookiesRevisionAtom);
    return session.readRequest();
  },
  (get, set, next: CookieSetupWrite | null) => {
    const session = cookiesIfBridged();
    if (session === undefined) return;
    session.writeRequest(next);
    bump(set, get);
  }
);

/**
 * Projects the bound cookie session's auto-prompt guard.
 *
 * **Example** (Name the prompt projection)
 *
 * ```ts
 * import { cookieSetupAutoPromptedAtom } from "./cookie-setup.strict.js"
 * export const prompted = cookieSetupAutoPromptedAtom;
 * void prompted
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const cookieSetupAutoPromptedAtom = atom(
  (get) => {
    const session = cookiesIfBridged();
    if (session === undefined) return false;
    get(cookiesRevisionAtom);
    return session.readAutoPrompted();
  },
  (get, set, next: boolean) => {
    const session = cookiesIfBridged();
    if (session === undefined) return;
    session.writeAutoPrompted(next);
    bump(set, get);
  }
);

/**
 * Projects the bound cookie session's extension connection.
 *
 * **Example** (Name the connection projection)
 *
 * ```ts
 * import { extensionConnectionAtom } from "./cookie-setup.strict.js"
 * export const connection = extensionConnectionAtom;
 * void connection
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const extensionConnectionAtom = atom(
  (get) => {
    const session = cookiesIfBridged();
    if (session === undefined) return emptyConnection();
    get(cookiesRevisionAtom);
    return session.readConnection();
  },
  (get, set, next: ExtensionCookieConnection) => {
    const session = cookiesIfBridged();
    if (session === undefined) return;
    session.writeConnection(next);
    bump(set, get);
  }
);
