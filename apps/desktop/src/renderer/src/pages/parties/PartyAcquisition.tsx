import { Button } from '@vidbee/ui/components/ui/button'
import { Input } from '@vidbee/ui/components/ui/input'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Request } from '../../../../shared/Parties.model'
import {
  type DiscoveryRun,
  type DiscoveryTools,
  discordClientIdPattern
} from '../../../../shared/PartyDiscovery.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import type { DiscoveryProps } from './PartyDiscovery'
import { usePartyPoll, usePartyQuery } from './PartyQueries'
import { PartyError, partySite } from './PartyUI'

type Job = Request<'StartDiscoveryJob'>
type Site = DiscoveryTools['sites'][number]
const sources = ['discord', 'github', 'maigret', 'profile', 'socid'] as const
export const isAcquisition = (source: DiscoveryRun['source']) =>
  sources.some((item) => item === source)

export function PartyAcquisition({
  partyId,
  busy,
  run,
  onRun
}: DiscoveryProps & { onRun: (run: DiscoveryRun) => void }) {
  const { t } = useTranslation()
  const id = useId()
  const [source, select] = useState<Job['source']>('discord')
  const [opened, setOpened] = useState(false)
  const [clientId, setClientId] = useState('')
  const [handle, setHandle] = useState('')
  const [url, setUrl] = useState('')
  const [sites, setSites] = useState<Site[]>([])
  const request = useRef<{ key: string; id: string } | undefined>(undefined)
  const tools = usePartyQuery(
    partyId,
    0,
    async () => (await partyClient())['Parties.DiscoveryTools']({ partyId }),
    opened
  )
  const local = source === 'socid' || source === 'profile'
  const python = source === 'maigret' || source === 'socid'
  const hasHandle = source === 'maigret' || source === 'github'
  const names = {
    discord: 'Discord',
    github: 'GitHub',
    maigret: 'Maigret',
    socid: 'socid-extractor',
    profile: t('partyDiscovery.page')
  }
  const instructions = {
    discord: t('partyDiscovery.discordHelp'),
    github: t('partyDiscovery.githubHelp'),
    maigret: t('partyDiscovery.maigretHelp'),
    socid: t('partyDiscovery.socidHelp'),
    profile: t('partyDiscovery.linkHelp')
  }
  const enabled =
    !busy &&
    tools.data &&
    (!python || tools.data.sidecars) &&
    (!hasHandle || /^[A-Za-z0-9._-]{1,64}$/.test(handle.trim())) &&
    (source !== 'discord' ||
      (!clientId && tools.data.discord) ||
      discordClientIdPattern.test(clientId)) &&
    (source !== 'maigret' || sites.length > 0) &&
    (!local || /^https?:\/\/[^/?#@\s]+(?:\/[^?#\s]*)?$/i.test(url.trim()))
  const start = () =>
    void run(async () => {
      const job = {
        partyId,
        source,
        ...(source === 'discord' && clientId ? { clientId } : {}),
        ...(hasHandle ? { handle: handle.trim() } : {}),
        ...(source === 'maigret' ? { sites } : {}),
        ...(local ? { url: url.trim() } : {})
      }
      const key = JSON.stringify(job)
      if (request.current?.key !== key) {
        request.current = { key, id: crypto.randomUUID() }
      }
      const client = await partyClient()
      onRun(await client['Parties.StartDiscoveryJob']({ ...job, requestId: request.current.id }))
    })
  return (
    <details
      className="party-review-inputs"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary>{t('partyDiscovery.moreSources')}</summary>
      <div className="party-row">
        {sources.map((item) => (
          <Button
            aria-pressed={source === item}
            disabled={busy}
            key={item}
            onClick={() => select(item)}
            size="sm"
            variant={source === item ? 'secondary' : 'ghost'}
          >
            {names[item]}
          </Button>
        ))}
      </div>
      <PartyError code={tools.error} retry={tools.retry} />
      <p>{instructions[source]}</p>
      {source === 'discord' && !tools.data?.discord && (
        <>
          <label htmlFor={id}>{t('partyDiscovery.clientId')}</label>
          <Input
            dir="ltr"
            id={id}
            inputMode="numeric"
            maxLength={24}
            onChange={(event) => setClientId(event.target.value.trim())}
            value={clientId}
          />
          <small>
            {t('partyDiscovery.callback')}{' '}
            <code dir="ltr">http://127.0.0.1:42819/parties/discord</code>
          </small>
        </>
      )}
      {hasHandle && (
        <>
          <label htmlFor={id}>{t('partyDiscovery.handle')}</label>
          <Input
            dir="ltr"
            id={id}
            maxLength={64}
            onChange={(event) => setHandle(event.target.value.replace(/^@/, ''))}
            value={handle}
          />
        </>
      )}
      {source === 'maigret' && (
        <fieldset>
          <legend>{t('partyDiscovery.sites')}</legend>
          <div className="party-row">
            {tools.data?.sites.map((site) => (
              <label className="party-account-choice" key={site}>
                <input
                  checked={sites.includes(site)}
                  onChange={() =>
                    setSites((current) =>
                      current.includes(site)
                        ? current.filter((item) => item !== site)
                        : [...current, site]
                    )
                  }
                  type="checkbox"
                />
                {partySite(site)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {local && (
        <>
          <label htmlFor={id}>{t('partyDiscovery.pageUrl')}</label>
          <Input
            dir="ltr"
            id={id}
            maxLength={2048}
            onChange={(event) => setUrl(event.target.value)}
            type="url"
            value={url}
          />
        </>
      )}
      {python && tools.data && !tools.data.sidecars && (
        <p role="status">{t('partyDiscovery.noPython')}</p>
      )}
      <div className="party-actions">
        <Button disabled={!enabled} onClick={start}>
          {local
            ? t('partyDiscovery.choosePage')
            : source === 'discord'
              ? t('partyDiscovery.connectDiscord')
              : t('partyDiscovery.runSource')}
        </Button>
      </div>
    </details>
  )
}

export function PartyJobProgress({
  partyId,
  revision,
  job,
  run,
  busy,
  onChanged
}: DiscoveryProps & { job: DiscoveryRun }) {
  const { t } = useTranslation()
  const input = { partyId, runId: job.id }
  const status = usePartyQuery(job.id, revision, async () =>
    (await partyClient())['Parties.DiscoveryCoverage'](input)
  )
  const result = status.data?.run ?? job
  const active = result.status === 'running' || result.status === 'queued'
  const seen = useRef(job.revision)
  usePartyPoll(status, active, 1000)
  useEffect(() => {
    if (seen.current !== result.revision) {
      seen.current = result.revision
      onChanged(result.revision)
    }
  }, [onChanged, result.revision])
  const cancel = () =>
    void run(async () => {
      const client = await partyClient()
      const cancelled = await client['Parties.CancelDiscoveryJob'](input)
      status.retry()
      onChanged(cancelled.revision)
    })
  return (
    <div className="party-review-evidence">
      <div className="party-row">
        <strong role="status">
          {result.parser} · {t(`partyDiscovery.status.${result.status}`)}
        </strong>
        {active && (
          <Button disabled={busy} onClick={cancel} size="sm" variant="outline">
            {t('parties.cancel')}
          </Button>
        )}
      </div>
      <PartyError code={status.error} retry={status.retry} />
      {status.data?.rows.map((row) => (
        <small key={row.site}>
          {partySite(row.site)} · {t(`partyDiscovery.status.${row.status}`)} ·{' '}
          {t('partyDiscovery.coverage', {
            requests: row.requests,
            bytes: row.bytes,
            results: row.results
          })}
        </small>
      ))}
    </div>
  )
}
