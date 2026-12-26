import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { logger } from '@renderer/lib/logger'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** Ask before an action that cannot be undone. A failed action keeps the question open. */
export function ConfirmDialog({
  actionLabel,
  description,
  onConfirm,
  onOpenChange,
  open,
  title
}: {
  /** Say what the button does, not only "OK". */
  actionLabel: string
  description: string
  /** Reject when the action failed. */
  onConfirm: () => Promise<void>
  onOpenChange: (open: boolean) => void
  open: boolean
  title: string
}) {
  const { t } = useTranslation()
  const [working, setWorking] = useState(false)
  const [failed, setFailed] = useState(false)
  const cancelButton = useRef<HTMLButtonElement>(null)

  const close = (): void => {
    setFailed(false)
    onOpenChange(false)
  }

  const confirm = async (): Promise<void> => {
    setWorking(true)
    setFailed(false)
    try {
      await onConfirm()
      close()
    } catch (error) {
      logger.error('Confirmed settings action failed', error)
      setFailed(true)
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!(next || working)) {
          close()
        }
      }}
      open={open}
    >
      <DialogContent initialFocus={cancelButton} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          <DialogDescription className="break-words">{description}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <p className="text-destructive text-sm" role="alert">
            {t('settings.confirmFailed')}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            disabled={working}
            onClick={close}
            ref={cancelButton}
            type="button"
            variant="outline"
          >
            {t('settings.ai.cancel')}
          </Button>
          <Button
            disabled={working}
            onClick={() => void confirm()}
            type="button"
            variant="destructive"
          >
            {actionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
