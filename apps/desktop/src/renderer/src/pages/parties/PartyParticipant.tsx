import english from '@vidbee/i18n/locales/en' with { type: 'json' }
import { Button } from '@vidbee/ui/components/ui/button'
import { Input } from '@vidbee/ui/components/ui/input'
import type { TFunction } from 'i18next'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  DiscoveryRun,
  ParticipantPreview,
  ParticipantRow
} from '../../../../shared/PartyDiscovery.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import type { DiscoveryProps } from './PartyDiscovery'
import { usePartyPages, usePartySearchField } from './PartyQueries'
import { PartyError, PartyPageFooter } from './PartyUI'

type Category = ParticipantRow['category']

const fieldNames = Object.entries(english.partyDiscovery.contactFields)

/** Translate the reader's field name. Preserve any label supplied by the contact verbatim. */
export function participantLabel(t: TFunction, source: string, label: string) {
  if (source !== 'contact') {
    return label
  }
  const field = fieldNames.find(([, name]) => label === name || label.startsWith(`${name} (`))
  return field
    ? `${t(`partyDiscovery.contactFields.${field[0]}`)}${label.slice(field[1].length)}`
    : label
}

export function PartyParticipant({
  partyId,
  busy,
  revision,
  run,
  onRun
}: DiscoveryProps & {
  onRun: (source: DiscoveryRun) => void
}) {
  const { t, i18n } = useTranslation()
  const searchId = useId()
  const [preview, setPreview] = useState<ParticipantPreview>()
  const [category, setCategory] = useState<Category>('contact')
  const [positions, setPositions] = useState<number[]>([])
  const available = preview?.categories.filter((item) => item.count > 0) ?? []
  const [search, setSearch] = useState('')
  const filter = usePartySearchField(search.trim())
  const fields = usePartyPages(
    JSON.stringify([partyId, preview?.token, category, filter.search]),
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.ParticipantRows']({
        partyId,
        token: preview?.token ?? '',
        category,
        search: filter.search,
        limit: 25,
        ...(cursor ? { cursor } : {})
      })
    },
    available.some((item) => item.category === category)
  )
  const choose = () =>
    void run(async () => {
      const client = await partyClient()
      const result = await client['Parties.PreviewParticipant']({ partyId })
      setPreview(result)
      setCategory(result.categories.find((item) => item.count > 0)?.category ?? 'contact')
      setPositions([])
      setSearch('')
    })
  const save = () =>
    void run(async () => {
      if (!(preview && positions.length)) {
        return
      }
      const client = await partyClient()
      const result = await client['Parties.ImportParticipant']({
        partyId,
        token: preview.token,
        positions
      })
      setPreview(undefined)
      setPositions([])
      onRun(result)
    })
  const toggle = (index: number) => {
    setPositions((previous) =>
      previous.includes(index) ? previous.filter((item) => item !== index) : [...previous, index]
    )
  }
  return (
    <div className="party-review-inputs">
      <div className="party-row">
        <Button disabled={busy} onClick={choose} size="sm" variant="outline">
          {t('partyDiscovery.chooseFile')}
        </Button>
        <p className="party-muted">{t('partyDiscovery.inputHelp')}</p>
      </div>
      {preview && (
        <>
          <strong>
            {t('partyDiscovery.reviewImport')} · {preview.parser}
          </strong>
          <div className="party-muted" role="status">
            {preview.categories.map((item) => (
              <p key={item.category}>
                {t(`partyDiscovery.${item.category}`)} ·{' '}
                {item.status === 'missing'
                  ? t('partyDiscovery.notIncluded')
                  : item.status === 'empty'
                    ? t('partyDiscovery.status.empty')
                    : item.status === 'partial'
                      ? `${item.count} · ${t('partyDiscovery.status.partial')}`
                      : item.count}
              </p>
            ))}
          </div>
          {available.length === 0 ? (
            <p>{t('partyDiscovery.empty')}</p>
          ) : (
            <>
              <div className="party-segments">
                {available.map((item) => (
                  <Button
                    aria-pressed={category === item.category}
                    disabled={busy}
                    key={item.category}
                    onClick={() => {
                      setCategory(item.category)
                      setSearch('')
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    {t(`partyDiscovery.${item.category}`)} · {item.count}
                  </Button>
                ))}
              </div>
              <label htmlFor={searchId}>{t('partyDiscovery.find')}</label>
              <Input
                id={searchId}
                maxLength={160}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={filter.onKeyDown}
                value={search}
              />
              <PartyError code={fields.error} retry={fields.retry} />
              <ul className="party-account-list party-participant-fields">
                {fields.data?.rows.map((row) => (
                  <li key={row.position}>
                    <label className="party-account-choice">
                      <input
                        checked={positions.includes(row.position)}
                        disabled={
                          busy || (!positions.includes(row.position) && positions.length >= 500)
                        }
                        onChange={() => toggle(row.position)}
                        type="checkbox"
                      />
                      <span>
                        <strong>
                          <bdi>{row.group}</bdi> ·{' '}
                          <bdi>{participantLabel(t, category, row.label)}</bdi>
                        </strong>
                        <bdi className="block">{row.value}</bdi>
                        {row.url && row.url !== row.value && (
                          <bdi className="block" dir="ltr">
                            {row.url}
                          </bdi>
                        )}
                        {row.member && (
                          <small className="block">
                            <bdi>{row.member}</bdi>
                          </small>
                        )}
                        {row.observed !== null && (
                          <small>{new Date(row.observed).toLocaleString(i18n.language)}</small>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <PartyPageFooter {...fields} page={fields.data} />
              {positions.length >= 500 && <p role="status">{t('partyDiscovery.limit')}</p>}
            </>
          )}
          <div className="party-row">
            <Button
              disabled={busy}
              onClick={() => setPreview(undefined)}
              size="sm"
              variant="outline"
            >
              {t('parties.cancel')}
            </Button>
            <Button disabled={busy || !positions.length} onClick={save} size="sm">
              {t('partyDiscovery.importSelected')} · {positions.length}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
