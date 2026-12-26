import { useRouter } from '@tanstack/react-router'
import { AppSidebar, type AppSidebarItem } from '@vidbee/ui/components/ui/app-sidebar'
import { appSidebarIcons } from '@vidbee/ui/components/ui/app-sidebar-icons'
import { useAtomValue } from 'jotai'
import { FolderOpen, UsersRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import '../../assets/title-bar.css'
import { openVideoFolder } from '@renderer/hooks/use-video-actions'
import { agentApprovalPendingAtom } from '@renderer/store/agent-tasks'
import { homeAttentionAtom } from '@renderer/store/download-notices'

type Page = 'about' | 'chat' | 'home' | 'parties' | 'settings' | 'subscriptions'

interface SidebarProps {
  currentPage: Page
  onPageChange: (page: Page) => void
  onOpenTools: () => void
  transcriptsActive?: boolean
}

/**
 * Render the desktop navigation sidebar.
 */
export function Sidebar({
  currentPage,
  onPageChange,
  onOpenTools,
  transcriptsActive = false
}: SidebarProps) {
  const { t } = useTranslation()
  const approvalPending = useAtomValue(agentApprovalPendingAtom)
  const needsAttention = useAtomValue(homeAttentionAtom)
  const router = useRouter()

  /**
   * Load a page's code while the button is still down. The click that opens it follows. Subscriptions goes without:
   * its first view then draws in one step, and the fade-in ends later.
   */
  const preload = (page: Exclude<Page, 'home' | 'subscriptions'>) => (): void => {
    void router.preloadRoute({ to: `/${page}` })
  }

  const items: AppSidebarItem[] = [
    {
      id: 'home',
      active: currentPage === 'home',
      icon: appSidebarIcons.home,
      indicator: transcriptsActive || needsAttention,
      indicatorLabel: needsAttention ? t('downloadNotice.attention') : undefined,
      label: t('menu.home'),
      onClick: () => onPageChange('home')
    },
    {
      id: 'chat',
      active: currentPage === 'chat',
      icon: appSidebarIcons.chat,
      indicator: approvalPending,
      label: t('transcript.promptHistoryChat'),
      onClick: () => onPageChange('chat'),
      onPress: preload('chat')
    },
    {
      id: 'subscriptions',
      active: currentPage === 'subscriptions',
      icon: appSidebarIcons.subscriptions,
      label: t('menu.rss'),
      onClick: () => onPageChange('subscriptions')
    },
    {
      id: 'parties',
      active: currentPage === 'parties',
      icon: { active: UsersRound, inactive: UsersRound },
      label: t('partyAccounts.nav'),
      onClick: () => onPageChange('parties'),
      onPress: preload('parties')
    },
    {
      // The videos open in a window of their own, so this entry is never the current page.
      id: 'videos',
      icon: { active: FolderOpen, inactive: FolderOpen },
      label: t('videos.openFolder'),
      onClick: () => void openVideoFolder(t)
    },
    {
      id: 'tools',
      icon: appSidebarIcons.tools,
      label: t('menu.tools'),
      onClick: onOpenTools
    }
  ]

  const bottomItems: AppSidebarItem[] = [
    {
      id: 'settings',
      active: currentPage === 'settings',
      icon: appSidebarIcons.settings,
      label: t('settings.title'),
      onClick: () => onPageChange('settings'),
      onPress: preload('settings'),
      showLabel: false,
      showTooltip: true
    },
    {
      id: 'about',
      active: currentPage === 'about',
      icon: appSidebarIcons.about,
      label: t('menu.about'),
      onClick: () => onPageChange('about'),
      onPress: preload('about'),
      showLabel: false,
      showTooltip: true
    }
  ]

  return <AppSidebar appName="VidBeep" bottomItems={bottomItems} items={items} logoAlt="VidBeep" />
}
