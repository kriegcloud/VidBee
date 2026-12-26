import path from 'node:path'
import { ffmpegManager } from './ffmpeg-manager'
import { runKernelCommand } from './ytdlp-kernel-command'

export interface LocalMediaProbe {
  format?: { duration?: string; size?: string; format_name?: string }
  streams: Array<{
    index?: number
    codec_type?: string
    codec_name?: string
    width?: number
    height?: number
    sample_rate?: string
    channels?: number
    duration?: string
  }>
}

/** Runs the ffprobe that lies next to the ffmpeg of the app and returns what it printed. */
const runProbe = async (entries: string, input: string, signal?: AbortSignal): Promise<string> => {
  const ffmpeg = await ffmpegManager.ensureInitialized()
  const executable = path.join(
    path.dirname(ffmpeg),
    process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  )
  const result = await runKernelCommand(
    executable,
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-show_entries',
      entries,
      '-of',
      'json',
      input
    ],
    { signal, timeoutMs: 30_000 }
  )
  return result.stdout
}

/** Probe local stream facts without exposing filenames, tags, headers or remote protocols. */
export async function probeLocalMedia(
  file: string,
  signal?: AbortSignal
): Promise<LocalMediaProbe> {
  const text = await runProbe(
    'format=duration,size,format_name:stream=index,codec_type,codec_name,width,height,sample_rate,channels,duration',
    file,
    signal
  )
  return JSON.parse(text) as LocalMediaProbe
}

/**
 * The JSON text with the facts a video tile shows: length, codecs, size, pixel shape, rotation and
 * whether a picture stream is only the cover. The `file:` prefix keeps a colon or a leading dash in
 * the name from being read as a protocol or an option.
 */
export const probeVideoText = (file: string, signal?: AbortSignal): Promise<string> =>
  runProbe(
    [
      'format=duration',
      'stream=codec_type,codec_name,width,height,sample_aspect_ratio,duration',
      'stream_disposition=attached_pic',
      'stream_side_data=rotation',
      'stream_tags=rotate'
    ].join(':'),
    `file:${file}`,
    signal
  )
