import { Pencil } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { FailureCode, Party } from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
import { textLimits } from '../../../../shared/PartyCuration.model'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { partyClient } from '../../runtime/PartyClient.entry'
import { PartyDialog } from './PartyMaintenance'
import { UNDO_DURATION } from './PartyMediaLinks.model'
import { failureCode } from './PartyQueries'
import { PartyError, TooLong } from './PartyUI'

type Named = Pick<Party, 'id' | 'name'>

/** The pencil beside a party's name. Renaming changes only the name, and the toast can undo it. */
export function RenameParty({ party, onRenamed }: { party: Named; onRenamed: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const undo = async (former: string, renamed: Named) => {
    try {
      await (await partyClient())['Parties.Rename']({
        partyId: renamed.id,
        name: former,
        expectedName: renamed.name
      })
      onRenamed()
      toast.success(t('parties.renameUndone', { name: former }))
    } catch (error) {
      toast.error(t(`parties.error_${failureCode(error)}`))
    }
  }
  const finish = (former: string, renamed: Named) => {
    setOpen(false)
    onRenamed()
    toast.success(t('parties.renamed', { name: renamed.name }), {
      duration: UNDO_DURATION,
      action: { label: t('partyMedia.undo'), onClick: () => void undo(former, renamed) }
    })
  }
  return (
    <>
      <Button
        aria-label={t('parties.rename')}
        className="shrink-0"
        onClick={() => setOpen(true)}
        size="icon"
        title={t('parties.rename')}
        variant="ghost"
      >
        <Pencil aria-hidden="true" />
      </Button>
      {open && <RenameForm close={() => setOpen(false)} party={party} renamed={finish} />}
    </>
  )
}

function RenameForm({
  close,
  party,
  renamed
}: {
  close: () => void
  party: Named
  renamed: (former: string, party: Party) => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(party.name)
  // The name that the user has seen. The live prop would overwrite a change made elsewhere unnoticed.
  const [expected, setExpected] = useState(party.name)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const [busy, setBusy] = useState(false)
  const errorId = useId()
  const lengthId = useId()
  const trimmed = name.trim()
  const tooLong = trimmed.length > textLimits.label
  const blocked = tooLong || !trimmed || trimmed === expected
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (blocked || busy) {
      return
    }
    setBusy(true)
    setConflict(false)
    setError(undefined)
    try {
      const saved = await (await partyClient())['Parties.Rename']({
        partyId: party.id,
        name: trimmed,
        expectedName: expected
      })
      renamed(expected, saved)
    } catch (reason) {
      if (reason instanceof PartyFailure && reason.code === 'conflict' && reason.holder) {
        setExpected(reason.holder.name)
        setConflict(true)
      } else {
        setError(failureCode(reason))
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <PartyDialog
      close={() => {
        if (!busy) {
          close()
        }
      }}
      description={t('parties.renameHelp')}
      title={t('parties.rename')}
    >
      <form className="party-form" onSubmit={(event) => void save(event)}>
        <label>
          {t('parties.name')}
          <Input
            aria-describedby={tooLong ? lengthId : conflict || error ? errorId : undefined}
            aria-invalid={tooLong || conflict || error !== undefined}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.target.select()}
            readOnly={busy}
            required
            value={name}
          />
          <TooLong id={lengthId} limit={textLimits.label} value={trimmed} />
        </label>
        <div id={errorId}>
          {conflict && (
            <p className="party-notice" role="alert">
              {t('parties.renameConflict', { name: expected })}
            </p>
          )}
          <PartyError code={error} />
        </div>
        <div className="party-actions">
          <Button disabled={busy} onClick={close} type="button" variant="outline">
            {t('parties.cancel')}
          </Button>
          <Button
            aria-describedby={tooLong ? lengthId : undefined}
            disabled={busy || blocked}
            type="submit"
          >
            {t('parties.renameSave')}
          </Button>
        </div>
      </form>
    </PartyDialog>
  )
}
