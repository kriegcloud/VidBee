import type { KeyboardEvent, ReactNode } from 'react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ClearVoiceStrength } from '../../../../shared/ClearVoice.model'
import { Button } from '../../components/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { Progress } from '../../components/ui/progress'
import { Slider } from '../../components/ui/slider'
import { Switch } from '../../components/ui/switch'
import type { ClearVoice } from '../../hooks/use-clear-voice'

interface ClearVoiceControlProps {
  readonly clearVoice: ClearVoice
  /** The element that holds the panel. The page itself is not visible in full screen. */
  readonly container: HTMLElement | null
  readonly onOpenChange: (open: boolean) => void
  readonly onStrength: (strength: ClearVoiceStrength) => void
  readonly open: boolean
  readonly strength: ClearVoiceStrength
  /** The button in the bar. A narrow window hides it, and the panel still opens at its place. */
  readonly trigger: ReactNode
}

const isPress = ({ key }: KeyboardEvent): boolean => key === ' ' || key === 'Enter'

/** The panel of Clear voice: on or off, how strong, and the original for as long as a button is held. */
export const ClearVoiceControl = ({
  clearVoice: { compare, on, problem, progress, toggle },
  container,
  onOpenChange,
  onStrength,
  open,
  strength,
  trigger
}: ClearVoiceControlProps): ReactNode => {
  const { t } = useTranslation()
  const title = useId()
  const hint = useId()
  const percent =
    progress?._tag === 'Fetching' && progress.total
      ? Math.round((progress.received / progress.total) * 100)
      : null
  const isPlaying = progress?._tag === 'On'
  return (
    <Popover
      // Like the menu beside it: a click on the picture closes the panel and does not pause the video.
      modal
      onOpenChange={(next) => {
        // The button may go away while somebody holds it.
        compare(false)
        onOpenChange(next)
      }}
      open={open}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverAnchor asChild>
        <span aria-hidden="true" className="-ms-1 h-8 w-0 shrink-0" />
      </PopoverAnchor>
      <PopoverContent
        align="end"
        aria-labelledby={title}
        className="no-drag flex max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-y-auto motion-reduce:animate-none"
        collisionPadding={8}
        container={container}
        data-interactive
        // Not the button gets the focus back, but the player, which needs it for its keys.
        onCloseAutoFocus={(event) => event.preventDefault()}
        // Keys of the panel are not keys of the player around it.
        onKeyDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-medium text-sm" id={title}>
            {t('videos.clearVoice.title')}
          </h2>
          <Switch aria-describedby={hint} aria-labelledby={title} checked={on} onToggle={toggle} />
        </div>
        <p className="text-muted-foreground text-xs" id={hint}>
          {t('videos.clearVoice.hint')}
        </p>
        <Slider
          formatValue={(value) => t('videos.clearVoice.decibels', { value })}
          label={t('videos.clearVoice.strength')}
          max={30}
          min={6}
          onChange={(value) => {
            if (typeof value === 'number') {
              onStrength(ClearVoiceStrength.make(value))
            }
          }}
          step={1}
          value={strength}
          variant="scrubber"
        />
        <Button
          className="h-auto min-h-8 whitespace-normal py-1"
          disabled={!isPlaying}
          onBlur={() => compare(false)}
          onKeyDown={(event) => {
            if (isPress(event)) {
              event.preventDefault()
              compare(true)
            }
          }}
          onKeyUp={(event) => {
            if (isPress(event)) {
              event.preventDefault()
              compare(false)
            }
          }}
          onLostPointerCapture={() => compare(false)}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            compare(true)
          }}
          size="sm"
          variant="secondary"
        >
          {t('videos.clearVoice.compare')}
        </Button>
        <div className="space-y-2 text-xs empty:hidden" role="status">
          {problem ? <p>{t(`videos.clearVoice.problem.${problem}`)}</p> : null}
          {progress && !isPlaying ? (
            <p className="text-muted-foreground">
              {percent === null
                ? t('videos.clearVoice.starting')
                : t('videos.clearVoice.fetching', { percent })}
            </p>
          ) : null}
        </div>
        {percent === null ? null : (
          <Progress aria-label={t('videos.clearVoice.starting')} value={percent} />
        )}
      </PopoverContent>
    </Popover>
  )
}
