import { Button } from '@vidbee/ui/components/ui/button'
import { Input } from '@vidbee/ui/components/ui/input'
import * as HashMap from 'effect/HashMap'
import * as Option from 'effect/Option'
import { ExternalLink } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Page, PartyWebsite } from '../../../../shared/Parties.model'
import { websiteHost } from '../../../../shared/PartyAddresses.model'
import { textLimits } from '../../../../shared/PartyCuration.model'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import type { partyClient } from '../../runtime/PartyClient.entry'
import { websiteNames } from './PartyAccounts.model'

/** Every website with a name that no other website in the list has. */
const named = (websites: readonly PartyWebsite[]) => {
  const names = websiteNames(websites)
  return websites.map((website) => ({
    name: Option.getOrElse(HashMap.get(names, website.id), () => website.url),
    website
  }))
}

/** Opens a website in the browser of the system. The bridge refuses every address that is not a web page. */
const useOpenWebsite = () => {
  const { t } = useTranslation()
  return async (url: string) => {
    try {
      if (await ipcServices.fs.openExternal(url)) {
        return
      }
    } catch (error) {
      logger.error('Failed to open a website of a party:', error)
    }
    toast.error(t('notifications.openInBrowserFailed'))
  }
}

/** The first websites below the name of a party. The others are one click away, in the account dialog. */
export function PartyWebsiteLinks({
  onMore,
  websites
}: {
  onMore: () => void
  websites?: Page<PartyWebsite>
}) {
  const { t } = useTranslation()
  const openWebsite = useOpenWebsite()
  if (!websites?.rows.length) {
    return null
  }
  const others = websites.total - websites.rows.length
  return (
    <ul aria-label={t('partyAccounts.websites')} className="party-parts party-websites">
      {named(websites.rows).map(({ name, website }) => (
        <li key={website.id}>
          <button onClick={() => void openWebsite(website.url)} title={website.url} type="button">
            <bdi>{name}</bdi>
            <ExternalLink aria-hidden="true" size={12} />
          </button>
        </li>
      ))}
      {others > 0 && (
        <li>
          <button onClick={onMore} type="button">
            {t('parties.gapMore', { count: others })}
          </button>
        </li>
      )}
    </ul>
  )
}

type Client = Awaited<ReturnType<typeof partyClient>>
/** Saves one change and tells whether that worked. */
type Change = (save: (client: Client) => Promise<unknown>, notice: string) => Promise<boolean>

/** The websites of a party in the account dialog. */
export function PartyWebsiteList({
  busy,
  change,
  websites
}: {
  busy: boolean
  change: Change
  websites: { data?: Page<PartyWebsite>; loading: boolean; more: () => void }
}) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  if (!websites.data?.rows.length) {
    return null
  }
  return (
    <section className="party-account-blocks">
      <div>
        <h3 className="font-semibold text-sm" ref={heading} tabIndex={-1}>
          {t('partyAccounts.websites')}
        </h3>
        <p className="party-muted">{t('partyAccounts.websitesHelp')}</p>
      </div>
      <ul className="party-account-list">
        {named(websites.data.rows).map(({ name, website }) => (
          <WebsiteRow
            busy={busy}
            change={change}
            key={website.id}
            name={name}
            onRemoved={() => heading.current?.focus()}
            website={website}
          />
        ))}
      </ul>
      {websites.data.next && (
        <Button
          disabled={busy || websites.loading}
          onClick={websites.more}
          size="sm"
          variant="outline"
        >
          {t('partyAccounts.moreWebsites')}
        </Button>
      )}
    </section>
  )
}

function WebsiteRow({
  busy,
  change,
  name,
  onRemoved,
  website
}: {
  busy: boolean
  change: Change
  /** Tells this website apart from the others in the list. */
  name: string
  onRemoved: () => void
  website: PartyWebsite
}) {
  const { t } = useTranslation()
  const openWebsite = useOpenWebsite()
  const [draft, setDraft] = useState<string>()
  const editing = draft !== undefined
  const field = useRef<HTMLInputElement>(null)
  const renameButton = useRef<HTMLButtonElement>(null)
  const edited = useRef(false)
  useEffect(() => {
    if (editing) {
      field.current?.select()
    } else if (edited.current) {
      renameButton.current?.focus()
    }
    edited.current = editing
  }, [editing])
  const { id, partyId, url } = website
  const rename = async (event: FormEvent) => {
    event.preventDefault()
    const saved = await change(
      (client) => client['Parties.RenameWebsite']({ partyId, id, label: draft ?? '' }),
      t('partyAccounts.websiteRenamed')
    )
    if (saved) {
      setDraft(undefined)
    }
  }
  const remove = async () => {
    // The notice holds the address, so a wrong click can be taken back with a paste.
    if (
      await change(
        (client) => client['Parties.RemoveWebsite']({ partyId, id }),
        t('partyAccounts.websiteRemoved', { url })
      )
    ) {
      onRemoved()
    }
  }
  return (
    <li className="space-y-4">
      <span className="grid min-w-0 gap-1">
        <span className="party-break font-medium text-sm">
          <bdi>{name}</bdi>
        </span>
        <span className="party-break party-muted">
          <bdi dir="ltr">{url}</bdi>
        </span>
      </span>
      {editing ? (
        <form
          aria-label={`${t('partyAccounts.websiteRename')} · ${name}`}
          className="party-form"
          onSubmit={(event) => void rename(event)}
        >
          <label className="font-medium text-sm">
            {t('partyAccounts.websiteName')}
            <Input
              disabled={busy}
              maxLength={textLimits.label}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={websiteHost(url)}
              ref={field}
              value={draft}
            />
          </label>
          <div className="party-actions">
            <Button
              disabled={busy}
              onClick={() => setDraft(undefined)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t('parties.cancel')}
            </Button>
            <Button disabled={busy} size="sm" type="submit">
              {t('parties.renameSave')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="party-account-actions">
          <Button
            aria-label={`${t('partyAccounts.websiteOpen')} · ${name}`}
            onClick={() => void openWebsite(url)}
            size="sm"
            variant="ghost"
          >
            {t('partyAccounts.websiteOpen')}
          </Button>
          <Button
            aria-label={`${t('partyAccounts.websiteRename')} · ${name}`}
            disabled={busy}
            onClick={() => setDraft(website.label ?? '')}
            ref={renameButton}
            size="sm"
            variant="ghost"
          >
            {t('partyAccounts.websiteRename')}
          </Button>
          <Button
            aria-label={`${t('partyAccounts.websiteRemove')} · ${name}`}
            disabled={busy}
            onClick={() => void remove()}
            size="sm"
            variant="outline"
          >
            {t('partyAccounts.websiteRemove')}
          </Button>
        </div>
      )}
    </li>
  )
}
