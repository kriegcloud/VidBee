import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import * as Effect from 'effect/Effect'
import { atom, useAtom, useSetAtom, useStore } from 'jotai'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { planDownloadHistoryFileDeletion } from '../../../../shared/DownloadFileDeletion.model.js'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { PartyHistoryNotice } from '../../pages/parties/PartyShortcuts'
import {
  type DownloadRecord,
  downloadsArrayAtom,
  removeDownloadAtom,
  removeHistoryRecordAtom
} from '../../store/downloads'

/** The file waiting for an answer. Every row opens the one dialog of the list through this value. */
export const deleteFileRequestAtom = atom<{ download: DownloadRecord; filePath: string } | null>(
  null
)

/** Ask before the file of one download is deleted from disk. */
export function DeleteFileDialog() {
  const { t } = useTranslation()
  const store = useStore()
  const [request, setRequest] = useAtom(deleteFileRequestAtom)
  const removeDownload = useSetAtom(removeDownloadAtom)
  const removeHistory = useSetAtom(removeHistoryRecordAtom)
  // undefined while the other downloads are checked.
  const [usage, setUsage] = useState<'free' | 'shared' | 'unknown'>()
  const [deleting, setDeleting] = useState(false)

  // A question that was still open must not return with the next visit to the list.
  useEffect(() => () => setRequest(null), [setRequest])

  useEffect(() => {
    setUsage(undefined)
    if (!request) {
      return
    }
    const { download, filePath } = request
    let active = true
    const check = async () => {
      try {
        const plan = await Effect.runPromise(
          planDownloadHistoryFileDeletion({
            selected: [download],
            remaining: store.get(downloadsArrayAtom).filter((record) => record.id !== download.id),
            read: (id) =>
              Effect.tryPromise({
                try: async () => (await ipcServices.history.getHistoryById(id))?.memberPaths,
                catch: (error) => error
              }).pipe(Effect.orDie)
          })
        )
        return plan.keeps(download, filePath) ? 'shared' : 'free'
      } catch (error) {
        logger.error('Failed to check which downloads use a file:', error)
        return 'unknown'
      }
    }
    void check().then((result) => {
      if (active) {
        setUsage(result)
      }
    })
    return () => {
      active = false
    }
  }, [request, store])

  const handleDelete = async () => {
    if (!request) {
      return
    }
    const { download, filePath } = request
    setDeleting(true)
    try {
      if (!(await ipcServices.fs.deleteFile(filePath, true))) {
        toast.error(t('notifications.removeFailed'))
        return
      }
      if (
        download.entryType === 'history' ||
        download.status === 'completed' ||
        download.status === 'error' ||
        download.status === 'cancelled'
      ) {
        await ipcServices.history.removeHistoryItem(download.id)
      }
      removeHistory(download.id)
      removeDownload(download.id)
      setRequest(null)
    } catch (error) {
      logger.error('Failed to delete file:', error)
      toast.error(t('notifications.removeFailed'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!(open || deleting)) {
          setRequest(null)
        }
      }}
      open={request !== null}
    >
      {request && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('history.confirmDeleteFileTitle')}</DialogTitle>
            <DialogDescription className="break-words">
              {t('history.confirmDeleteFileDescription', {
                name: request.filePath.split(/[\\/]/).at(-1)
              })}
            </DialogDescription>
            {usage === 'shared' || usage === 'unknown' ? (
              <p className="font-medium text-destructive text-sm" role="alert">
                {t(
                  usage === 'shared' ? 'history.deleteFileShared' : 'history.deleteFileUsageUnknown'
                )}
              </p>
            ) : null}
            <PartyHistoryNotice />
          </DialogHeader>
          <DialogFooter>
            <Button disabled={deleting} onClick={() => setRequest(null)} variant="outline">
              {t('download.cancel')}
            </Button>
            <Button
              disabled={deleting || usage === undefined}
              onClick={() => void handleDelete()}
              variant="destructive"
            >
              {t('history.deleteFile')}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}
