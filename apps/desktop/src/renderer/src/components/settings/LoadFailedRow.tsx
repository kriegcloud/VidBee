import { Button } from '@renderer/components/ui/button'
import { Item, ItemActions, ItemContent, ItemDescription } from '@renderer/components/ui/item'
import { useTranslation } from 'react-i18next'

/** Shown in place of settings that could not be loaded. */
export function LoadFailedRow({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <Item rounded="both" variant="muted">
      <ItemContent>
        <ItemDescription className="text-destructive" role="alert">
          {message}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button onClick={onRetry} size="sm" type="button" variant="outline">
          {t('transcript.retry')}
        </Button>
      </ItemActions>
    </Item>
  )
}
