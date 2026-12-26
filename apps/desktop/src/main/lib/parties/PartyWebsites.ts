import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as S from "effect/Schema";
import * as Struct from "effect/Struct";
import * as M from "../../../shared/Parties.model.js";
import { classifyPartyAddress } from "../../../shared/PartyAddresses.model.js";
import { key } from "./PartyStore.js";
import type { Directory } from "./PartyDirectory.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

const columns = "id,party_id partyId,url,label";
const Row = S.Struct({ ...M.PartyWebsite.fields, rank: S.Int });

/**
 * Keep web pages with a party, in the order in which they were added. They are bookmarks: nothing here reads a page, and
 * any number of parties may save the same one.
 *
 * **Example** (Save a portfolio with a party)
 *
 * ```ts
 * import { makeWebsites } from "./PartyWebsites.js"
 * export const save = (ports: Parameters<typeof makeWebsites>[0]) =>
 *   makeWebsites(ports).add({ partyId: "party-quartz", urls: ["quartz-demo.example/work"] })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeWebsites = ({
  db,
  directory,
  session,
}: {
  readonly db: Store;
  readonly directory: Directory;
  readonly session: Session;
}) => {
  const load = ({ partyId, id }: M.Request<"RemoveWebsite">) =>
    db.one(M.PartyWebsite, `SELECT ${columns} FROM party_website WHERE party_id=? AND id=?`, partyId, id);
  const list = (client: number, input: M.Request<"Websites">) =>
    db.read(
      Effect.gen(function* () {
        const { partyId } = input;
        yield* directory.requireParty(partyId);
        const total = yield* db.number("SELECT count(*) n FROM party_website WHERE party_id=?", partyId);
        const library = yield* db.metadata;
        // Only the user adds websites, so this list is complete whatever the last scan could not read.
        const meta = { ...library, partial: 0 };
        const page = yield* session.page(
          client,
          "websites",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              Row,
              `SELECT ${columns},rowid rank FROM party_website WHERE party_id=? AND rowid>? ORDER BY rowid LIMIT ?`,
              partyId,
              after?.rank ?? 0,
              limit
            ),
          ({ id, rank }) => ({ id, rank })
        );
        return { ...page, rows: A.map(page.rows, Struct.omit(["rank"])) };
      })
    );
  const add = ({ partyId, urls }: M.Request<"AddWebsites">) =>
    db.write(
      Effect.gen(function* () {
        yield* directory.requireParty(partyId);
        const added: M.PartyWebsite[] = [];
        const existing: M.PartyWebsite[] = [];
        const refused: M.AddWebsitesResult["refused"][number][] = [];
        let seen = HashSet.empty<string>();
        for (const url of urls) {
          const address = classifyPartyAddress(url);
          if (address.kind !== "website") {
            refused.push({ url, reason: address.kind === "account" ? "account" : address.reason });
            continue;
          }
          if (HashSet.has(seen, address.key)) continue;
          seen = HashSet.add(seen, address.key);
          const id = key();
          yield* db.exec(
            "INSERT INTO party_website(id,party_id,url,key) VALUES(?,?,?,?) ON CONFLICT(party_id,key) DO NOTHING",
            id,
            partyId,
            address.url,
            address.key
          );
          const website = yield* db.one(
            M.PartyWebsite,
            `SELECT ${columns} FROM party_website WHERE party_id=? AND key=?`,
            partyId,
            address.key
          );
          (website.id === id ? added : existing).push(website);
        }
        if (added.length > 0) yield* db.advance();
        return { added, existing, refused } satisfies M.AddWebsitesResult;
      })
    );
  const rename = (input: M.Request<"RenameWebsite">) =>
    db.write(
      Effect.gen(function* () {
        const current = yield* load(input);
        const label = input.label === "" ? null : input.label;
        if (current.label === label) return current;
        yield* db.exec("UPDATE party_website SET label=? WHERE id=?", label, current.id);
        yield* db.advance();
        return { ...current, label };
      })
    );
  const remove = (input: M.Request<"RemoveWebsite">) =>
    db.write(
      Effect.gen(function* () {
        const { id } = yield* load(input);
        yield* db.exec("DELETE FROM party_website WHERE id=?", id);
        return yield* db.advance();
      })
    );
  return { list, add, rename, remove };
};
