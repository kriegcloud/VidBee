import { Button } from '@vidbee/ui/components/ui/button'
import { Input } from '@vidbee/ui/components/ui/input'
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

const websiteName = ({ label, url }: PartyWebsite) => label ?? websiteHost(url)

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
      {websites.rows.map((website) => (
        <li key={website.id}>
          <button onClick={() => void openWebsite(website.url)} title={website.url} type="button">
            <bdi>{websiteName(website)}</bdi>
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
        {websites.data.rows.map((website) => (
          <WebsiteRow
            busy={busy}
            change={change}
            key={website.id}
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
  onRemoved,
  website
}: {
  busy: boolean
  change: Change
  onRemoved: () => void
  website: PartyWebsite
}) {
  const { t } = useTranslation()
  const openWebsite = useOpenWebsite()
  const [name, setName] = useState<string>()
  const editing = name !== undefined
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
      (client) => client['Parties.RenameWebsite']({ partyId, id, label: name ?? '' }),
      t('partyAccounts.websiteRenamed')
    )
    if (saved) {
      setName(undefined)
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
          <bdi>{websiteName(website)}</bdi>
        </span>
        <span className="party-break party-muted">
          <bdi dir="ltr">{url}</bdi>
        </span>
      </span>
      {editing ? (
        <form className="party-form" onSubmit={(event) => void rename(event)}>
          <label className="font-medium text-sm">
            {t('partyAccounts.websiteName')}
            <Input
              disabled={busy}
              maxLength={textLimits.label}
              onChange={(event) => setName(event.target.value)}
              placeholder={websiteHost(url)}
              ref={field}
              value={name}
            />
          </label>
          <div className="party-actions">
            <Button
              disabled={busy}
              onClick={() => setName(undefined)}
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
          <Button onClick={() => void openWebsite(url)} size="sm" variant="ghost">
            {t('partyAccounts.websiteOpen')}
          </Button>
          <Button
            disabled={busy}
            onClick={() => setName(website.label ?? '')}
            ref={renameButton}
            size="sm"
            variant="ghost"
          >
            {t('partyAccounts.websiteRename')}
          </Button>
          <Button disabled={busy} onClick={() => void remove()} size="sm" variant="outline">
            {t('partyAccounts.websiteRemove')}
          </Button>
        </div>
      )}
    </li>
  )
}
