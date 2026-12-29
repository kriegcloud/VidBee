import { Button } from '@renderer/components/ui/button'
import { FolderOpen } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { openVideoFolder } from '../../hooks/use-video-actions'

/** A click leaves the focus where it is, so the keys of the page go on working. */
const keepFocus = (event: MouseEvent) => event.preventDefault()

/** Shows the videos of another folder. It lies in the strip that moves the window. */
export const OpenFolderButton = () => {
  const { t } = useTranslation()
  return (
    <Button
      className="no-drag -ms-2 me-2 px-2 text-muted-foreground hover:text-foreground"
      onClick={() => void openVideoFolder(t)}
      onMouseDown={keepFocus}
      size="sm"
      title={t('videos.openFolder')}
      variant="ghost"
    >
      <FolderOpen aria-hidden="true" />
      <span className="max-[720px]:sr-only">{t('videos.openFolder')}</span>
    </Button>
  )
}
