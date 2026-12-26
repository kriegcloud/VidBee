import path from 'node:path'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure, type Request, requests } from '../../shared/Parties.model'
import { type PartyMethod, partyOperations } from '../lib/parties/PartyOperations'
import { defineMcpSchemaTool } from './tool'

/**
 * Cursor and preview-token scope shared by every MCP session. Renderer documents use positive
 * transport client IDs, so a negative ID never collides with a window.
 */
export const MCP_PARTY_CLIENT = -1

type FailureCode = PartyFailure['code']
/** Texts for the codes that mean something more exact in one tool. */
export type FailureHints = Partial<Record<FailureCode, string>>

/** Explain each recoverable failure in terms of the next call an agent should make. */
export const failureHints: Record<FailureCode, string> = {
  invalid: 'The request does not match the current record; re-read it and retry with fresh values.',
  claimed: 'The account is already linked to another party; preview a transfer instead.',
  stalePreview: 'The preview token expired or the library changed; run the preview tool again.',
  staleCursor:
    'The cursor expired, belongs to other filters or was dropped by a restore or forget; restart paging without a cursor.',
  conflict: 'Another change won the race; re-read the record and retry.',
  changed: 'The library changed since it was read; re-read and retry.',
  missing:
    'The party, account, item or file no longer exists; read find_parties or list_party_library for current ids.',
  pending:
    'The file of this item is not verified yet. Call verify_party_item with its partyId, itemId and version, then repeat this call with the id and version it returns. If verify_party_item itself answers pending, wait a few seconds and call it again.',
  partial: 'Only part of the library could be read; retry after the scan finishes.',
  unavailable:
    'A file, its drive or the party library cannot be read right now. Read get_party_status. If the library is fine, check that the file exists and that its drive is connected, then retry.',
  cleanup:
    'An earlier forget or restore did not finish its cleanup. Call run_party_recovery with action=retry, then repeat this call.',
  newer: 'The library was written by a newer VidBeep version; the user has to update VidBeep.',
  recovery:
    'The party library cannot be opened. Call run_party_recovery with action=retry. If that fails too, ask the user whether to restore the last backup with action=restore.',
  oversize: 'The selection is too large; narrow it.',
  cancelled: 'The operation was cancelled.',
  folder:
    'The folder cannot be used. Give an absolute path to a folder that exists or can be created, on a connected drive that VidBeep may write to. A folder that the library already used and that is gone now is not created again: connect its drive, or create the folder first.',
  collecting:
    'One of these lists of the account is already queued or running, so nothing new was started. Read list_party_collections, then wait for that collection or stop it with cancel_party_collection.',
  queueFull:
    'The collection queue is full, so nothing new was started. Read list_party_collections, and retry after some of them have finished.',
  backup:
    'The backup of the library is missing, damaged or belongs to another state of the library. The current library file was not changed. Tell the user.',
  kept: 'The recovery folder still holds an earlier copy of the library (damaged.db or previous.db), and a restore would replace it. The user has to quit VidBeep and move that copy out of the party-recovery folder, then restore again.',
  unsaved:
    'The library file is damaged and a file next to it (parties.db-wal or parties.db-journal) may hold changes that are not in the backup. Nothing was changed. The user has to quit VidBeep, move parties.db and every file whose name starts with parties.db- to a safe folder, then restore again.',
  space:
    "The drive with VidBeep's data folder is full, so the library could not be written. Ask the user to free some space, then retry.",
  unwritten:
    "The backup of the library could not be written; the library itself is unchanged. Ask the user to check that the drive with VidBeep's data folder is connected, has free space and lets VidBeep write to it, then retry.",
  nameInUse:
    'Another account already has this name, so nothing was changed. Unlink that account first (list_party_profiles with the name as search shows it). If it has files of its own, this change is not possible.'
}

/** A failed Party tool call whose code stays readable for tools that combine several operations. */
export class PartyToolError extends Error {
  readonly code: FailureCode

  constructor(code: FailureCode, hint = failureHints[code]) {
    super(`Party ${code}: ${hint}`)
    this.name = 'PartyToolError'
    this.code = code
  }
}

/** Run one shared Parties operation as the MCP client, turning PartyFailure into actionable text. */
export async function run<A>(
  effect: Effect.Effect<A, PartyFailure>,
  signal: AbortSignal,
  hints: FailureHints = {}
): Promise<A> {
  const exit = await Effect.runPromiseExit(effect, { signal })
  if (Exit.isSuccess(exit)) {
    return exit.value
  }
  const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause))
  if (failure instanceof PartyFailure) {
    const hint = hints[failure.code] ?? failureHints[failure.code]
    const label = failure.code === 'conflict' ? 'Present name' : 'Holder'
    const holder = failure.holder ? ` ${label}: ${failure.holder.name} (${failure.holder.id}).` : ''
    throw new PartyToolError(failure.code, `${hint}${holder}`)
  }
  throw new Error(signal.aborted ? 'Party operation cancelled' : 'Party operation failed')
}

export type Success<K extends PartyMethod> = Effect.Success<ReturnType<(typeof partyOperations)[K]>>

export const call = <K extends PartyMethod>(
  method: K,
  input: Request<K>,
  signal: AbortSignal,
  hints: FailureHints = {}
) =>
  run(
    (
      partyOperations[method] as (
        value: Request<K>,
        client: number
      ) => Effect.Effect<Success<K>, PartyFailure>
    )(input, MCP_PARTY_CLIENT),
    signal,
    hints
  )

/** Expose one Parties RPC procedure as a tool with the identical payload schema. */
export const procedure = <K extends PartyMethod>(
  name: string,
  method: K,
  description: string,
  annotations: Parameters<typeof defineMcpSchemaTool>[4] = {},
  hints: FailureHints = {}
) =>
  defineMcpSchemaTool(
    name,
    description,
    requests[method] as unknown as S.Codec<Request<K>, unknown>,
    (input, signal) => call(method, input, signal, hints),
    annotations
  )

export const read = { readOnlyHint: true, idempotentHint: true }
export const paging =
  'Pages hold up to `limit` rows (default 48, max 100); pass `next` back as `cursor` until it is null. changed=true means that the library changed between two pages; start again if you need every row.'

/** Bytes of rows in one answer, as in the shared lists. */
export const answerBytes = 252 * 1024
/** A page of rows that also fits the answer size, or what another list left of it. */
export function boundedRows<Row>(
  rows: readonly Row[],
  offset: number,
  limit: number,
  bytes = answerBytes
) {
  let remaining = bytes
  const page: Row[] = []
  for (const row of rows.slice(offset, offset + limit)) {
    remaining -= Buffer.byteLength(JSON.stringify(row)) + 1
    // One oversized row still has to be readable, or paging could never pass it.
    if (remaining < 0 && page.length > 0) {
      break
    }
    page.push(row)
  }
  const end = offset + page.length
  return { rows: page, total: rows.length, nextOffset: end < rows.length ? end : null }
}

export const absolute = S.String.check(
  S.isMaxLength(4096),
  S.makeFilter((value) => path.isAbsolute(value) || 'Give an absolute path')
).annotate({
  description: 'An absolute path on this computer.'
})
