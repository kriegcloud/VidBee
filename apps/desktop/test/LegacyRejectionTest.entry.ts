import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { makeDesktopDocument } from "../src/renderer/src/runtime/DesktopAtomRuntime.entry.js";
import { makeRendererDocumentOwner } from "../src/renderer/src/runtime/RendererInvocation.entry.js";
import { makeResourceBudget, makeRetentionLedger } from "../src/renderer/src/transport/ElectronRpc.model.js";

/**
 * Acquires an empty native runtime and the actual document owner for focused departure tests.
 * The caller closes the document before disposing the borrowed runtime.
 *
 * **Example** (Own an isolated document)
 * ```ts
 * import { own } from "./LegacyRejectionTest.entry.js";
 * export const isolated = own();
 * isolated.document.close();
 * export const disposed = isolated.runtime.dispose();
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const own = () => {
  const runtime = ManagedRuntime.make(Layer.empty);
  const ledger = makeRetentionLedger();
  ledger.connect("document", "window");
  const account = ledger.document("document");
  if (account === undefined) throw new Error("missing retention account");
  const resources = makeResourceBudget(account);
  let disposed = 0;
  const document = makeRendererDocumentOwner({
    runtime,
    resources,
    disposeRegistry: () => {
      disposed++;
    },
  });
  return { document, ledger, runtime, disposed: () => disposed };
};

/**
 * Exposes native entrypoint execution for the inert document graph proof.
 * **Example** (Construct without selecting a binding)
 * ```ts
 * import { inertDocument } from "./LegacyRejectionTest.entry.js";
 * export const document = inertDocument();
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const inertDocument = () => {
  let connects = 0;
  let subscribes = 0;
  let disconnects = 0;
  let releases = 0;
  const frames: string[] = [];
  const document = makeDesktopDocument({
    bridge: {
      connect: () => {
        connects++;
        return Promise.resolve({ session: "document", generation: 0, version: 1 });
      },
      subscribe: () => {
        subscribes++;
        return () => {
          releases++;
        };
      },
      send: (frame) => {
        frames.push(frame);
      },
      disconnect: () => {
        disconnects++;
      },
    },
    sendLog: () => {},
  });
  return {
    document,
    acquire: () => document.runtime.runPromise(document.capabilityGraph),
    close: document.close,
    stats: () => ({ connects, subscribes, disconnects, releases, frames: frames.length }),
  };
};
