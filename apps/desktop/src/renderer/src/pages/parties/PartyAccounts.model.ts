import * as A from 'effect/Array'
import type { AccountDraft, AccountPreview, Profile } from '../../../../shared/Parties.model'

export const isLiveProfile = (profile: Pick<Profile, 'standing'>) => profile.standing === 'live'

export const partyAccountBatchLimit = 100

export const accountDraftUrls = (input: string): string[] =>
  A.dedupe(input.split(/\s+/u).filter(Boolean))

export const canPreviewAccountUrls = (urls: readonly string[]): boolean =>
  urls.length > 0 &&
  urls.length <= partyAccountBatchLimit &&
  urls.every((url) => url.length <= 2048)

/** Link never grants authority to replace another party's claim. */
export function canApplyAccountPreview(
  draft: AccountDraft,
  preview: AccountPreview,
  revision: number
): boolean {
  return (
    // A preview can be newer than the last status poll in this window.
    preview.revision >= revision &&
    preview.token !== null &&
    (draft.action !== 'link' ||
      preview.rows.every(
        (row) =>
          (row.owner === null || row.owner.id === draft.partyId) &&
          (row.state === 'unclaimed' ||
            row.state === 'duplicate' ||
            (row.state === 'claimed' && row.owner !== null))
      ))
  )
}
