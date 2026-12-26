import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import {
  MAPPED_PROFILE_SITE_LABELS,
  type MappedProfilePlatform
} from '@vidbee/downloader-core/mapped-profile-source'
import { Clock, Loader2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { mappingQueueRows } from '../../lib/mapping-queue'
import { Button } from './button'
import { categoryLabelKey } from './social-profile-dialog'

const COLLAPSED_ROWS = 5

const platformLabel = (platform: string): string =>
  platform === 'instagram'
    ? 'Instagram'
    : (MAPPED_PROFILE_SITE_LABELS[platform as MappedProfilePlatform] ?? platform)

export const mappingJobCategoryKey = (job: Pick<MappingJob, 'mapper' | 'platform' | 'category'>) =>
  job.mapper === 'instagram'
    ? `instagramProfile.categories.${job.category}`
    : categoryLabelKey(job.platform, job.category)

interface MappingQueuePanelProps {
  jobs: readonly MappingJob[]
  onCancel: (job: MappingJob) => void
  onOpen?: (job: MappingJob) => void
  className?: string
}

/** Profile-mapping jobs that are running or waiting their turn, pinned above the download list. */
export function MappingQueuePanel({ jobs, onCancel, onOpen, className }: MappingQueuePanelProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  if (jobs.length === 0) {
    return null
  }
  const rows = mappingQueueRows(jobs)
  const running = rows.filter((row) => row.position === undefined).length
  const visible = expanded ? rows : rows.slice(0, COLLAPSED_ROWS)
  const hidden = rows.length - visible.length
  const title = t('download.mappingQueueTitle')
  return (
    <section
      aria-label={title}
      className={['rounded-xl border bg-muted/30', className].filter(Boolean).join(' ')}
      data-testid="mapping-queue"
    >
      <header className="flex items-center justify-between gap-3 px-4 pt-3 pb-1.5">
        <p className="font-bold text-[10px] text-muted-foreground/70 uppercase tracking-wider">
          {title}
        </p>
        <p aria-live="polite" className="text-muted-foreground text-xs">
          {t('download.mappingQueueSummary', { running, queued: rows.length - running })}
        </p>
      </header>
      <ul className="pb-1.5">
        {visible.map(({ job, position }) => {
          const platform = platformLabel(job.platform)
          const category = t(mappingJobCategoryKey(job))
          const label = `${platform} · @${job.owner} · ${category}`
          const text = (
            <>
              {platform} · <bdi dir="ltr">@{job.owner}</bdi> · {category}
            </>
          )
          return (
            <li
              className="flex items-center gap-3 px-4 py-1"
              data-mapping-job={job.id}
              key={job.id}
            >
              {position === undefined ? (
                <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-primary" />
              ) : (
                <Clock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              )}
              {onOpen ? (
                <button
                  className="min-w-0 flex-1 truncate text-start text-sm hover:underline"
                  onClick={() => onOpen(job)}
                  type="button"
                >
                  {text}
                </button>
              ) : (
                <span className="min-w-0 flex-1 truncate text-sm">{text}</span>
              )}
              <span className="shrink-0 text-muted-foreground text-xs">
                {position === undefined
                  ? t('instagramResume.mappingNow')
                  : t('instagramResume.queuedPosition', { position })}
              </span>
              <Button
                aria-label={`${t('instagramResume.cancelJob')}: ${label}`}
                className="size-7 shrink-0"
                onClick={() => onCancel(job)}
                size="icon"
                title={t('instagramResume.cancelJob')}
                variant="ghost"
              >
                <X className="size-3.5" />
              </Button>
            </li>
          )
        })}
      </ul>
      {(hidden > 0 || expanded) && rows.length > COLLAPSED_ROWS && (
        <div className="px-4 pb-2.5">
          <Button
            className="h-7 px-2 text-xs"
            onClick={() => setExpanded((value) => !value)}
            size="sm"
            variant="ghost"
          >
            {expanded
              ? t('download.mappingQueueLess')
              : t('download.mappingQueueMore', { count: hidden })}
          </Button>
        </div>
      )}
    </section>
  )
}
