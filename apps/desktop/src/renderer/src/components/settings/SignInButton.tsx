import { Button } from '@renderer/components/ui/button'
import { type ComponentProps, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * Start the GitHub sign-in in the system browser.
 *
 * Nothing reports that the browser page was closed. So the button works again as soon as the page
 * has opened. Every request has its own state, which makes a second one safe.
 */
export function SignInButton({
  onFailure,
  onStart,
  size
}: {
  onFailure: (error: unknown) => void
  onStart?: () => void
  size?: ComponentProps<typeof Button>['size']
}) {
  const { t } = useTranslation()
  const [step, setStep] = useState<'idle' | 'opening' | 'waiting'>('idle')

  useEffect(() => {
    if (typeof window.onAuthError !== 'function') {
      return
    }
    return window.onAuthError(() => setStep('idle'))
  }, [])

  const signIn = async (): Promise<void> => {
    onStart?.()
    setStep('opening')
    try {
      await window.requestAuth()
      setStep((current) => (current === 'opening' ? 'waiting' : current))
    } catch (error) {
      setStep('idle')
      onFailure(error)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button disabled={step === 'opening'} onClick={() => void signIn()} size={size}>
        {step === 'opening'
          ? t('settings.account.signingIn')
          : step === 'waiting'
            ? t('settings.account.openAgain')
            : t('settings.account.signIn')}
      </Button>
      {step === 'waiting' ? (
        <p className="text-muted-foreground text-xs" role="status">
          {t('settings.account.continueInBrowser')}
        </p>
      ) : null}
    </div>
  )
}
