import { atom } from "jotai";
import type { BrowserCookieSession } from "../BrowserCookies.atoms.js";

/**
 * Publish the document's cookie prompt, prompt guard and extension status through Jotai.
 *
 * **Example** (Build the document projection)
 *
 * ```ts
 * import { makeCookieProjection } from "./cookie-setup.projection.js"
 * import { makeBrowserCookieSession } from "../BrowserCookies.atoms.js"
 * const cookies = makeCookieProjection(makeBrowserCookieSession())
 * void cookies.cookieSetupRequestAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const makeCookieProjection = (session: BrowserCookieSession) => {
  const revision = atom(0);
  const cookieSetupRequestAtom = atom(
    (get) => {
      get(revision);
      return session.readRequest();
    },
    (_get, set, request: Parameters<BrowserCookieSession["writeRequest"]>[0]) => {
      session.writeRequest(request);
      set(revision, (current) => current + 1);
    }
  );
  const cookieSetupAutoPromptedAtom = atom(
    (get) => {
      get(revision);
      return session.readAutoPrompted();
    },
    (_get, set, prompted: boolean) => {
      session.writeAutoPrompted(prompted);
      set(revision, (current) => current + 1);
    }
  );
  const extensionConnectionAtom = atom(
    (get) => {
      get(revision);
      return session.readConnection();
    },
    (_get, set, connection: Parameters<BrowserCookieSession["writeConnection"]>[0]) => {
      session.writeConnection(connection);
      set(revision, (current) => current + 1);
    }
  );
  return { cookieSetupRequestAtom, cookieSetupAutoPromptedAtom, extensionConnectionAtom };
};
