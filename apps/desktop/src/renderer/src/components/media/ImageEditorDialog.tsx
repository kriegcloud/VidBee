import { Loader2 } from 'lucide-react'
import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FilerobotImageEditorConfig } from 'react-filerobot-image-editor'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  EDITED_JPEG_QUALITY,
  editedImageFormat,
  editorImageType
} from '../../lib/ImageEditor.model'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'

const FilerobotImageEditor = lazy(() => import('react-filerobot-image-editor'))

// Filerobot rebuilds its config whenever its element re-renders, and its crop effect then
// saves the crop again: an endless update loop. Keep every prop object stable.
const EDITOR_TABS: FilerobotImageEditorConfig['tabsIds'] = [
  'Adjust',
  'Finetune',
  'Filters',
  'Resize'
]
const CROP_CONFIG: FilerobotImageEditorConfig['Crop'] = { noPresets: true }
const ROTATE_CONFIG: FilerobotImageEditorConfig['Rotate'] = { angle: 90, componentType: 'buttons' }
const skipSaveDialog = () => false

const mix = (variable: string, percent: number): string =>
  `color-mix(in oklab, var(${variable}) ${percent}%, transparent)`

/** Scaleflex palette tokens mapped onto the app theme, so light and dark both follow it. */
const buildEditorTheme = () => {
  const palette: Record<string, string> = {}
  const assign = (keys: string[], color: string) => {
    for (const key of keys) {
      palette[key] = color
    }
  }
  assign(['txt-primary'], 'var(--foreground)')
  assign(
    [
      'txt-secondary',
      'txt-secondary-invert',
      'txt-placeholder',
      'icon-primary',
      'icons-primary',
      'icons-primary-opacity-0-6',
      'icons-secondary',
      'icons-placeholder',
      'icons-invert',
      'icons-muted',
      'icons-primary-hover',
      'icons-secondary-hover',
      'btn-disabled-text',
      'btn-secondary-text'
    ],
    'var(--muted-foreground)'
  )
  assign(
    [
      'borders-primary',
      'borders-primary-hover',
      'borders-secondary',
      'borders-strong',
      'borders-invert',
      'border-hover-bottom',
      'border-primary-stateless',
      'borders-disabled',
      'borders-button',
      'borders-item',
      'borders-base-light',
      'borders-base-medium'
    ],
    'var(--border)'
  )
  assign(
    [
      'accent-primary',
      'accent-primary-hover',
      'accent-primary-active',
      'accent-stateless',
      'border-active-bottom',
      'link-primary',
      'link-stateless',
      'link-hover',
      'link-active',
      'link-pressed',
      'active-secondary',
      'active-secondary-hover',
      'modified',
      'link',
      'access-primary'
    ],
    'var(--primary)'
  )
  assign(['txt-error', 'error', 'error-hover', 'error-active', 'red'], 'var(--destructive)')
  assign(
    [
      'accent-primary-disabled',
      'accent-secondary-disabled',
      'bg-grey',
      'bg-stateless',
      'bg-base-light',
      'bg-base-medium',
      'bg-primary-light',
      'bg-primary-stateless',
      'bg-secondary',
      'bg-tooltip'
    ],
    'var(--card)'
  )
  assign(['bg-primary-hover', 'bg-hover'], 'var(--hover)')
  assign(['bg-primary-active', 'bg-active'], mix('--primary', 18))
  assign(['bg-primary', 'canvas'], 'var(--background)')
  assign(['bg-primary-0-5-opacity'], mix('--card', 50))
  assign(
    ['btn-primary-text', 'btn-primary-text-0-6', 'btn-primary-text-0-4'],
    'var(--primary-foreground)'
  )
  assign(['accent-stateless_0_4_opacity', 'accent_4_0_opacity'], mix('--primary', 40))
  assign(['accent_0_5_opacity'], mix('--primary', 5))
  assign(['accent_1_2_opacity'], mix('--primary', 12))
  assign(['accent_1_8_opacity'], mix('--primary', 18))
  assign(['accent_2_8_opacity'], mix('--primary', 28))
  assign(['extra-0-3-overlay'], mix('--background', 30))
  assign(['extra-0-5-overlay'], mix('--background', 50))
  assign(['extra-0-7-overlay'], mix('--background', 70))
  assign(['extra-0-9-overlay'], mix('--background', 90))
  assign(['light-shadow', 'medium-shadow', 'large-shadow', 'x-large-shadow'], 'var(--shadow-md)')
  return { palette, typography: { fontFamily: 'var(--font-sans)' } }
}

/** Decode the editor's data URL into the bytes the save procedure writes. */
const dataUrlBytes = (dataUrl: string): ArrayBuffer => {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

const baseName = (filePath: string): string => filePath.split(/[\\/]/).at(-1) ?? filePath

interface ImageEditorDialogProps {
  /** Saved image to edit; the edited copy is written beside it. */
  filePath: string
  /** Address the image loads from. */
  src: string
  title: string
  onClose: () => void
}

/**
 * Full-window image editor (crop, rotate, flip, finetune, filters, resize).
 * Saving writes a new `-edited` copy next to the source; the source is never changed.
 */
export function ImageEditorDialog({ filePath, src, title, onClose }: ImageEditorDialogProps) {
  const { t } = useTranslation()
  const [theme] = useState(buildEditorTheme)
  const savingRef = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const format = editedImageFormat(filePath)

  // A pending save keeps the editor open, so its completion cannot close a later session.
  const requestClose = useCallback(() => {
    if (!savingRef.current) {
      onClose()
    }
  }, [onClose])

  // Modal focus: the app behind the editor leaves the tab order and focus returns on close.
  useEffect(() => {
    const previous = document.activeElement
    const root = document.getElementById('root')
    if (root) {
      root.inert = true
    }
    dialogRef.current?.focus()
    return () => {
      if (root) {
        root.inert = false
      }
      if (previous instanceof HTMLElement) {
        previous.focus()
      }
    }
  }, [])

  const handleSave = useCallback(
    async (imageBase64: string | undefined) => {
      if (savingRef.current) {
        return
      }
      savingRef.current = true
      try {
        if (!imageBase64) {
          throw new Error('The editor produced no image data')
        }
        const saved = await ipcServices.fs.saveImageCopy({
          data: dataUrlBytes(imageBase64),
          extension: format,
          sourcePath: filePath
        })
        if (!saved) {
          throw new Error('The edited copy was not written')
        }
        toast.success(t('imageDetail.editedSaved', { name: baseName(saved.path) }), {
          action: {
            label: t('history.openFileLocation'),
            onClick: () => void ipcServices.fs.openFileLocation(saved.path)
          }
        })
        onClose()
      } catch (error) {
        logger.error('Saving the edited image failed:', error)
        toast.error(t('imageDetail.editSaveFailed'))
      } finally {
        savingRef.current = false
      }
    },
    [filePath, format, onClose, t]
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        requestClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [requestClose])

  const handleEditorSave = useCallback<NonNullable<FilerobotImageEditorConfig['onSave']>>(
    (imageData) => handleSave(imageData.imageBase64),
    [handleSave]
  )

  return createPortal(
    <div
      aria-label={t('imageDetail.editorLabel', { title })}
      aria-modal="true"
      className="fixed inset-0 z-50 flex flex-col bg-background text-foreground outline-none [&_.FIE_tools-bar-wrapper_input]:text-foreground"
      ref={dialogRef}
      role="dialog"
      tabIndex={-1}
    >
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center gap-2 text-muted-foreground text-sm">
            <Loader2 aria-hidden className="size-4 animate-spin" />
            <span role="status">{t('imageDetail.editorLoading')}</span>
          </div>
        }
      >
        <EditorCanvas
          imageType={editorImageType(format)}
          name={`${baseName(filePath).replace(/\.[^.]+$/, '')}-edited`}
          onClose={requestClose}
          onSave={handleEditorSave}
          source={src}
          theme={theme}
        />
      </Suspense>
    </div>,
    document.body
  )
}

/** The editor itself, memoized so parent renders never hand it new props. */
const EditorCanvas = memo(function EditorCanvas({
  imageType,
  name,
  onClose,
  onSave,
  source,
  theme
}: {
  imageType: 'jpeg' | 'png'
  name: string
  onClose: () => void
  onSave: NonNullable<FilerobotImageEditorConfig['onSave']>
  source: string
  theme: FilerobotImageEditorConfig['theme']
}) {
  return (
    <FilerobotImageEditor
      Crop={CROP_CONFIG}
      defaultSavedImageName={name}
      defaultSavedImageQuality={EDITED_JPEG_QUALITY}
      defaultSavedImageType={imageType}
      defaultTabId="Adjust"
      defaultToolId="Crop"
      disableSaveIfNoChanges
      observePluginContainerSize
      onBeforeSave={skipSaveDialog}
      onClose={onClose}
      onSave={onSave}
      previewPixelRatio={1}
      Rotate={ROTATE_CONFIG}
      savingPixelRatio={1}
      source={source}
      tabsIds={EDITOR_TABS}
      theme={theme}
      useBackendTranslations={false}
    />
  )
})
