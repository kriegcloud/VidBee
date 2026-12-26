import { useAppInfo } from '@renderer/components/feedback/FeedbackLinks'
import { DownloadEngineRow } from '@renderer/components/kernel/DownloadEngineRow'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle
} from '@renderer/components/ui/item'
import { FeedbackLinkButtons } from '@vidbee/ui/components/ui/feedback-link-buttons'
import { OTHER_PRODUCTS, OtherProductCard } from '@vidbee/ui/components/ui/other-product-card'
import { useAtomValue } from 'jotai'
import type { LucideIcon } from 'lucide-react'
import { Facebook, Github, Link as LinkIcon, Mail, MessageSquare, Twitter } from 'lucide-react'
import { Fragment, type ReactNode, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { logger } from '../lib/logger'
import { buildLocalizedVidBeeUrl, withDesktopCampaignUtm, withDesktopUtm } from '../lib/url'
import { ytdlpKernelStatusAtom } from '../store/ytdlp-kernel'

interface AboutResource {
  icon: LucideIcon
  label: string
  description: string
  actionLabel: string
  href: string
  external?: boolean
}

const SUPPORT_EMAIL = 'team@vidbee.org'

/** One row in the style of the settings pages. Wide actions move below the text in a narrow window. */
function AboutRow({
  children,
  description,
  icon: Icon,
  title
}: {
  children: ReactNode
  description: string
  icon?: LucideIcon
  title?: string
}) {
  return (
    <Item variant="muted">
      {Icon ? (
        <ItemMedia variant="icon">
          <Icon aria-hidden />
        </ItemMedia>
      ) : null}
      <ItemContent className="min-w-0 basis-64">
        {title ? <ItemTitle>{title}</ItemTitle> : null}
        <ItemDescription>{description}</ItemDescription>
      </ItemContent>
      <ItemActions className="max-w-full flex-wrap">{children}</ItemActions>
    </Item>
  )
}

/** Display application information for the current build. */
export function About() {
  const { t, i18n } = useTranslation()
  const kernelStatus = useAtomValue(ytdlpKernelStatusAtom)
  const appInfo = useAppInfo()
  const { appVersion } = appInfo
  const appVersionLabel = appVersion || '—'
  const websiteUrl = buildLocalizedVidBeeUrl('/', i18n.language)
  const changelogUrl = buildLocalizedVidBeeUrl('/changelog/', i18n.language)
  const shareTargetUrl = websiteUrl

  const shareLinks = useMemo(() => {
    const encodedUrl = encodeURIComponent(shareTargetUrl)
    const encodedText = encodeURIComponent(`${t('about.description')} @nexmoe`)

    return {
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      twitter: `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedText}`
    }
  }, [shareTargetUrl, t])

  const openShareUrl = useCallback((url: string) => {
    if (typeof window === 'undefined') {
      return
    }

    window.open(url, '_blank', 'noopener,noreferrer')
  }, [])

  const handleShareTwitter = () => {
    openShareUrl(shareLinks.twitter)
  }

  const handleShareFacebook = () => {
    openShareUrl(shareLinks.facebook)
  }

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareTargetUrl)
      toast.success(t('notifications.urlCopied'))
    } catch (error) {
      logger.error('Failed to copy share link:', error)
      toast.error(t('notifications.copyFailed'))
    }
  }

  const aboutResources = useMemo<AboutResource[]>(
    () => [
      {
        icon: Mail,
        label: t('about.resources.contact'),
        description: t('about.resources.contactDescription'),
        actionLabel: SUPPORT_EMAIL,
        href: `mailto:${SUPPORT_EMAIL}`
      },
      {
        icon: LinkIcon,
        label: t('about.resources.website'),
        description: t('about.resources.websiteDescription'),
        actionLabel: t('about.actions.visit'),
        href: withDesktopUtm(websiteUrl),
        external: true
      }
    ],
    [t, websiteUrl]
  )

  return (
    <div className="h-full bg-background">
      <div className="mx-auto max-w-3xl space-y-6 p-6">
        <ItemGroup>
          <Item variant="muted">
            <img alt="VidBeep" className="h-18 w-18 rounded-2xl" src="./app-icon.png" />
            <ItemContent className="min-w-0 gap-2">
              <div className="flex items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-semibold text-2xl leading-tight">{t('about.appName')}</h2>
                  <Badge variant="secondary">
                    {t('about.versionLabel', { version: appVersionLabel })}
                  </Badge>
                </div>
                <Button asChild size="sm" variant="outline">
                  <a
                    aria-label={t('about.actions.openRepo')}
                    href="https://github.com/nexmoe/vidbee"
                    rel="noreferrer"
                    target="_blank"
                  >
                    <Github className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </div>
              <ItemDescription>{t('about.description')}</ItemDescription>
            </ItemContent>
          </Item>
          <ItemSeparator />
          <DownloadEngineRow
            actions={
              <Button asChild size="sm" variant="outline">
                <a href={withDesktopUtm(changelogUrl)} rel="noreferrer" target="_blank">
                  {t('about.resources.changelog')}
                </a>
              </Button>
            }
            status={kernelStatus}
          />
        </ItemGroup>

        <div className="grid gap-4 sm:grid-cols-2">
          {OTHER_PRODUCTS.map((product) => (
            <OtherProductCard
              description={t(`about.otherProducts.${product.id}.description`)}
              domain={product.domain}
              href={withDesktopCampaignUtm(product.url)}
              key={product.id}
              name={t(`about.otherProducts.${product.id}.name`)}
              visitLabel={t('about.actions.visit')}
            />
          ))}
        </div>

        <section className="space-y-2">
          <h3 className="px-1 font-medium text-sm">{t('about.shareTitle')}</h3>
          <ItemGroup>
            <AboutRow description={t('about.shareSupport')}>
              <Button onClick={handleShareTwitter} size="sm" variant="outline">
                <Twitter />
                {t('about.shareActions.twitter')}
              </Button>
              <Button onClick={handleShareFacebook} size="sm" variant="outline">
                <Facebook />
                {t('about.shareActions.facebook')}
              </Button>
              <Button onClick={handleCopyShareLink} size="sm" variant="secondary">
                <LinkIcon />
                {t('about.shareActions.copy')}
              </Button>
            </AboutRow>
            <ItemSeparator />
            <AboutRow description={t('about.followAuthorSupport')}>
              <Button
                onClick={() => openShareUrl('https://x.com/nexmoe')}
                size="sm"
                variant="outline"
              >
                <Twitter />
                {t('about.followAuthorActions.follow')}
              </Button>
            </AboutRow>
          </ItemGroup>
        </section>

        <ItemGroup>
          <AboutRow
            description={t('about.resources.feedbackDescription')}
            icon={MessageSquare}
            title={t('about.resources.feedback')}
          >
            <FeedbackLinkButtons
              appInfo={appInfo}
              buttonClassName="gap-2"
              iconClassName="h-4 w-4"
              useSimpleGithubUrl={true}
            />
          </AboutRow>
          {aboutResources.map((resource) => (
            <Fragment key={resource.label}>
              <ItemSeparator />
              <AboutRow
                description={resource.description}
                icon={resource.icon}
                title={resource.label}
              >
                <Button asChild size="sm" variant="outline">
                  <a
                    href={resource.href}
                    rel={resource.external ? 'noreferrer' : undefined}
                    target={resource.external ? '_blank' : undefined}
                  >
                    {resource.actionLabel}
                  </a>
                </Button>
              </AboutRow>
            </Fragment>
          ))}
        </ItemGroup>
      </div>
    </div>
  )
}
