import { makeCollections } from "./PartyCollections.js";
import { makeConnections } from "./PartyConnections.js";
import { makeDirectory } from "./PartyDirectory.js";
import { makeEvidenceWith } from "./PartyEvidence.js";
import { makeLibrary } from "./PartyLibrary.js";
import { makeLinks } from "./PartyLinks.js";
import { makeEdits, makeMedia } from "./PartyMedia.js";
import { makeRecovery } from "./PartyRecovery.js";
import { makeSession } from "./PartySession.js";
import { makeWebsites } from "./PartyWebsites.js";
import type { FriendPort } from "./PartyConnections.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { StorageOwner } from "./PartyRecovery.js";
import type { Store } from "./PartyStore.js";

/**
 * Give all library operations one session and the same store. Recreate the services after a database swap.
 *
 * **Example** (Load the header for a party after opening the store)
 *
 * ```ts
 * import { makePartyServices } from "./PartyServices.js"
 * export const header = (ports: Parameters<typeof makePartyServices>[0]) =>
 *   makePartyServices(ports).directory.get("band")
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makePartyServices = (options: {
  readonly db: Store;
  readonly friend?: FriendPort;
  readonly files: PartyFiles;
  readonly storage: StorageOwner;
  readonly liveTask: (id: string, path: string) => boolean;
}) => {
  const { db } = options;
  const session = makeSession();
  const evidence = makeEvidenceWith({ db, ancestors: options.storage.edits?.ancestors });
  const directory = makeDirectory({ db, evidence, session });
  const websites = makeWebsites({ db, directory, session });
  const library = makeLibrary({ db, directory, evidence, session });
  const edits = makeEdits({ evidence, files: options.files, receipts: options.storage.edits });
  const media = makeMedia({ ...options, edits, evidence, library, session });
  const links = makeLinks({ db, edits, evidence, library, files: options.files, session });
  const recovery = makeRecovery({ ...options, session, evidence, library });
  const collections = makeCollections({ db, evidence, session });
  const connections = makeConnections({
    db,
    session,
    requireParty: directory.requireParty,
    ...(options.friend === undefined ? {} : { port: options.friend }),
  });
  return {
    db,
    originals: options.storage.originals,
    session,
    evidence,
    edits,
    directory,
    websites,
    library,
    links,
    media,
    recovery,
    collections,
    connections,
  };
};
/**
 * Services sharing one open store and one collection of opaque document tokens.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyServices = ReturnType<typeof makePartyServices>;
