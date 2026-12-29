import type { KeyboardEvent, ReactNode } from 'react'
import { useEffect, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ClearVoiceStrength } from '../../../../shared/ClearVoice.model'
import { Button } from '../../components/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { Progress } from '../../components/ui/progress'
import { Separator } from '../../components/ui/separator'
import { Slider } from '../../components/ui/slider'
import { Switch } from '../../components/ui/switch'
import type { PlayerSound, PlayerSoundMode } from '../../hooks/use-player-sound'

interface PlayerSoundControlProps {
  /** The element that holds the panel. The page itself is not visible in full screen. */
  readonly container: HTMLElement | null
  readonly onOpenChange: (open: boolean) => void
  readonly onStrength: (strength: ClearVoiceStrength) => void
  readonly open: boolean
  readonly sound: PlayerSound
  readonly strength: ClearVoiceStrength
  /** The button in the bar. A narrow window hides it, and the panel still opens at its place. */
  readonly trigger: ReactNode
}

const isPress = ({ key }: KeyboardEvent): boolean => key === ' ' || key === 'Enter'

interface SoundChoiceProps {
  /** What can be set for it. */
  readonly children?: ReactNode
  readonly mode: PlayerSoundMode
  readonly sound: PlayerSound
}

/** One way to change the sound. Switching it on switches the other one off. */
const SoundChoice = ({ children, mode, sound }: SoundChoiceProps): ReactNode => {
  const { t } = useTranslation()
  const title = useId()
  const hint = useId()
  return (
    <fieldset aria-labelledby={title} className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-medium text-sm" id={title}>
          {t(`videos.${mode}.title`)}
        </h2>
        <Switch
          aria-describedby={hint}
          aria-labelledby={title}
          checked={sound.mode === mode}
          onToggle={() => sound.toggle(mode)}
        />
      </div>
      <p className="text-muted-foreground text-xs" id={hint}>
        {t(`videos.${mode}.hint`)}
      </p>
      {children}
    </fieldset>
  )
}

/** The panel for the sound: two ways to change it, and the original for as long as a button is held. */
export const PlayerSoundControl = ({
  container,
  onOpenChange,
  onStrength,
  open,
  sound,
  strength,
  trigger
}: PlayerSoundControlProps): ReactNode => {
  const { t } = useTranslation()
  const download = useId()
  const { compare, problem, progress } = sound
  const percent =
    progress?._tag === 'Fetching' && progress.total
      ? Math.round((progress.received / progress.total) * 100)
      : null
  const isPlaying = progress?._tag === 'On'
  // A video without sound takes this control away, and then nothing says that the button was let go.
  useEffect(() => () => compare(false), [compare])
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
        aria-label={t('videos.closeUp.both')}
        className="no-drag flex max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-y-auto overscroll-contain motion-reduce:animate-none"
        collisionPadding={8}
        container={container}
        data-interactive
        // Not the button gets the focus back, but the player, which needs it for its keys.
        onCloseAutoFocus={(event) => event.preventDefault()}
        // Keys of the panel are not keys of the player around it.
        onKeyDown={(event) => event.stopPropagation()}
        // The panel gets the focus and not its switch, which would take the end of the key press that opened it.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
      >
        <SoundChoice mode="clearVoice" sound={sound}>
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
        </SoundChoice>
        <Separator />
        <SoundChoice mode="closeUp" sound={sound} />
        <Separator />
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
        {/* It stays in the page while it is empty, because a screen reader reads only what changes in it. */}
        <div className="text-xs empty:-mt-3 has-[>.sr-only]:-mt-3" role="status">
          {problem ? <p>{t(`videos.clearVoice.problem.${problem}`)}</p> : null}
          {progress && !isPlaying && percent === null ? (
            <p className="text-muted-foreground">{t('videos.clearVoice.starting')}</p>
          ) : null}
          {/* The text above the bar changes too often to be read out. */}
          {percent === null ? null : (
            <p className="sr-only">
              {t('videos.clearVoice.fetching', { percent: percent - (percent % 25) })}
            </p>
          )}
        </div>
        {percent === null ? null : (
          <div className="space-y-2">
            <p className="text-muted-foreground text-xs" id={download}>
              {t('videos.clearVoice.fetching', { percent })}
            </p>
            <Progress aria-labelledby={download} value={percent} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
