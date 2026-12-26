import { useEffect, useRef, useState } from 'react'
import type { TilePicture, TileRequest } from '../../../../shared/Parties.model'
import { toLocalFileSrc } from '../../lib/local-file-src'
import { createMediaQueue } from '../../lib/media-requests'
import { partyClient } from '../../runtime/PartyClient.entry'

// Finding a copy takes a moment only. Making one is work, so the pictures in view take turns.
const queueLookup = createMediaQueue(8)
const queueMake = createMediaQueue(1)
/** Show the original when no answer came after this time, so that no tile stays empty. */
const lookupWait = 500
/** Look for a copy a little before the picture scrolls into view. */
const nearView = '1500px'

const askTile = async (input: TileRequest): Promise<TilePicture> =>
  (await partyClient())['Parties.TilePicture'](input)

/** Load and decode a picture before it replaces another one. False when it cannot be shown. */
const preload = (url: string): Promise<boolean> => {
  const picture = new Image()
  picture.src = url
  return picture.decode().then(
    () => true,
    () => false
  )
}

/** Call back with whether the picture is within `margin` of the visible part of the page. */
const watchView = (picture: Element, margin: string, onChange: (inside: boolean) => void) => {
  const observer = new IntersectionObserver(
    (entries) => onChange(entries.at(-1)?.isIntersecting === true),
    { rootMargin: margin, scrollMargin: margin }
  )
  observer.observe(picture)
  return () => observer.disconnect()
}

/**
 * A saved picture that shows a smaller copy where the copy is sharp enough. Without one it shows the
 * original, and has a copy made while the picture is in view. Give it the path as its key.
 */
export function PartyPicture({ path, onError }: { path: string; onError: () => void }) {
  const original = toLocalFileSrc(path)
  const image = useRef<HTMLImageElement>(null)
  const [src, setSrc] = useState<string>()
  const [near, setNear] = useState(false)
  // Zero stands for the original. The size only grows, so a shrinking tile loads nothing again.
  const [width, setWidth] = useState<TileRequest['width'] | 0>()
  const [missing, setMissing] = useState(false)
  const [visible, setVisible] = useState(false)
  // A picture that replaces another one is decoded already and must not leave an empty frame.
  const replaced = useRef(false)

  useEffect(() => {
    const frame = image.current?.parentElement
    if (!frame) {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      if (!entry?.contentRect.width) {
        return
      }
      const needed = entry.contentRect.width * window.devicePixelRatio
      const next = needed <= 480 ? 480 : needed <= 800 ? 800 : 0
      setWidth((old) => {
        const larger = old === undefined || (old !== 0 && (next === 0 || next > old))
        return larger ? next : old
      })
    })
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!image.current || near) {
      return
    }
    return watchView(image.current, nearView, (inside) => {
      if (inside) {
        setNear(true)
      }
    })
  }, [near])

  useEffect(() => {
    if (!near || width === undefined) {
      return
    }
    setMissing(false)
    let active = true
    let shown: string | undefined
    const show = async (url: string) => {
      shown = url
      if (image.current?.naturalWidth) {
        const ready = await preload(url)
        if (!(active && shown === url && (ready || url === original))) {
          return
        }
        replaced.current = true
      }
      setSrc(url)
    }
    if (width === 0) {
      void show(original)
      return () => {
        active = false
      }
    }
    const late = window.setTimeout(() => void show(original), lookupWait)
    void queueLookup(
      () => askTile({ path, width, make: false }),
      () => active
    )
      .catch(() => undefined)
      .then((answer) => {
        window.clearTimeout(late)
        if (!active) {
          return
        }
        if (answer?.url) {
          void show(answer.url)
          return
        }
        if (!shown) {
          void show(original)
        }
        setMissing(answer?.missing === true)
      })
    return () => {
      active = false
      window.clearTimeout(late)
    }
  }, [near, path, original, width])

  useEffect(() => {
    if (!(missing && image.current)) {
      return
    }
    const stop = watchView(image.current, '0px', setVisible)
    return () => {
      stop()
      setVisible(false)
    }
  }, [missing])

  useEffect(() => {
    if (!(missing && visible && width)) {
      return
    }
    let active = true
    void queueMake(
      () => askTile({ path, width, make: true }),
      () => active
    )
      .then(async (answer) => {
        if (!answer?.url) {
          return
        }
        const ready = await preload(answer.url)
        if (active && ready) {
          replaced.current = true
          setSrc(answer.url)
          setMissing(false)
        }
      })
      // The original is on screen already and stays there.
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [missing, visible, path, width])

  return (
    <img
      alt=""
      decoding={replaced.current ? 'sync' : 'async'}
      loading="lazy"
      onError={() => {
        if (src === original) {
          onError()
        } else {
          // The copy is gone or broken.
          setWidth(0)
          setSrc(original)
        }
      }}
      ref={image}
      src={src}
    />
  )
}
