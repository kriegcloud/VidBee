import { partyClient } from '../../runtime/PartyClient.entry'
import { partyProfileLink } from './PartyShortcuts.model'

/** Open the existing mapper from an explicit profile action in any desktop page. */
export function openPartyProfile(url: string): void {
  const profileUrl = partyProfileLink(url)
  if (profileUrl) {
    window.dispatchEvent(new CustomEvent('vidbee:open-profile-mapper', { detail: profileUrl }))
  }
}

/** Read the same account and party choices used by the queue. Never save an inherited path as an override. */
export async function profileFolder(url: string, partyId?: string) {
  const profile = partyProfileLink(url)
  if (!profile) {
    return undefined
  }
  const client = await partyClient()
  const [account] = await client['Parties.ResolveAccounts']({ urls: [profile] })
  if (
    !account?.owner ||
    account.state !== 'claimed' ||
    account.standing !== 'live' ||
    !account.accountId ||
    (partyId && partyId !== account.owner.id)
  ) {
    return undefined
  }
  const folders = await client['Parties.Folders']({ partyId: account.owner.id })
  if (folders.partyId !== account.owner.id) {
    return undefined
  }
  const own = folders.accounts.find((row) => row.accountId === account.accountId)
  return own?.directory ?? folders.directory ?? folders.general
}
