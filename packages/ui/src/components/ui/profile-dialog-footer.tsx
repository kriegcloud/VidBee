import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from './input'

interface ProfileDialogFooterProps {
  children: ReactNode
  directory: string
  inputId: string
  onDirectoryChange: (directory: string) => void
}

/**
 * Download folder and actions at the lower edge of a profile dialog.
 *
 * On a short window the whole dialog scrolls, so this part stays in view. The negative offsets
 * undo the padding of `DialogContent`.
 */
export const ProfileDialogFooter = ({
  children,
  directory,
  inputId,
  onDirectoryChange
}: ProfileDialogFooterProps) => {
  const { t } = useTranslation()
  return (
    <div className="sticky -bottom-6 -mx-6 -mb-6 shrink-0 space-y-3 border-t bg-background px-6 pt-3 pb-6">
      <label className="grid gap-1 text-sm" htmlFor={inputId}>
        {t('settings.downloadPath')}
        <Input
          dir="ltr"
          id={inputId}
          onChange={(event) => onDirectoryChange(event.target.value)}
          value={directory}
        />
      </label>
      {children}
    </div>
  )
}
