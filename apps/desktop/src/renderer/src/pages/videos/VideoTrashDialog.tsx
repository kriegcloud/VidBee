import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { GalleryVideo } from '../../lib/VideoGallery.model'

export interface VideoTrashDialogProps {
  /** True while the files are on their way. The question can no longer be taken back then. */
  readonly busy: boolean
  readonly onCancel: () => void
  /** Decides where the focus goes afterwards. Without it, it goes back to where it was. */
  readonly onCloseAutoFocus?: ComponentProps<typeof DialogContent>['onCloseAutoFocus']
  readonly onConfirm: () => void
  readonly open: boolean
  readonly videos: readonly GalleryVideo[]
}

/** The question before videos go to the trash. */
export const VideoTrashDialog = ({
  busy,
  onCancel,
  onCloseAutoFocus,
  onConfirm,
  open,
  videos
}: VideoTrashDialogProps) => {
  const { t } = useTranslation()
  const inLibrary = videos.filter((video) => video.library !== null).length

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!(next || busy)) {
          onCancel()
        }
      }}
      open={open}
    >
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        onMouseDown={(event) => {
          // The second press of a double click would take the focus back while the question fades out.
          if (!open) {
            event.preventDefault()
          }
        }}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{t('videos.trash.title', { count: videos.length })}</DialogTitle>
          <DialogDescription>
            {videos.length === 1 ? (
              <span className="mb-1 block break-words text-foreground">
                <bdi>{videos[0].name}</bdi>
              </span>
            ) : null}
            {t('videos.trash.description')}
            {inLibrary > 0 ? (
              <span className="mt-2 block">{t('videos.trash.library', { count: inLibrary })}</span>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button disabled={busy} onClick={onCancel} variant="outline">
            {t('videos.trash.cancel')}
          </Button>
          <Button disabled={busy} onClick={onConfirm} variant="destructive">
            {t('videos.trash.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
