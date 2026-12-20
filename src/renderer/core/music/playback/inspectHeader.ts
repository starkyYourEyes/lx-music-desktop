import { open } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { AudioHeaderProbe, HEADER_BYTES, type AudioHeader } from '@common/utils/audioHeader'
import { getStreamAudioHeader, getWebDAVStreamHeader } from '@renderer/utils/ipc'
import type { PlayerResourceController, ResourceMediaEvent } from '@renderer/plugins/player'

type SourceQuality = LX.Quality | 'unverified' | null
export type PlaybackQuality = SourceQuality | { label: string, detail: string }

const cacheStream = /^http:\/\/127\.0\.0\.1:\d+\/audio-cache\/([a-f0-9]{32})$/
const webdavStream = /^http:\/\/127\.0\.0\.1:\d+\/webdav\/stream\/([a-f0-9]{36})$/
const remote = /^https?:\/\//i

// Only an accepted direct stream with no reported quality needs a separate request.
// Some servers ignore Range. Stop reading and close the body even on 200 or a bad range.
const inspectDirect = async(src: string, playback: AbortSignal): Promise<AudioHeader | null> => {
  const url = new URL(src)
  if (url.username || url.password || playback.aborted) return null
  const signal = AbortSignal.any([playback, AbortSignal.timeout(3000)])
  const probe = new AudioHeaderProbe()
  for (let attempt = 0; attempt < 2 && !probe.finished; attempt++) {
    const start = probe.nextOffset
    const end = start + HEADER_BYTES
    const response = await fetch(url, {
      headers: { Accept: 'audio/*', Range: 'bytes=' + start + '-' + (end - 1) },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal,
    })
    if (!response.body) return null
    const reader = response.body.getReader()
    try {
      if (response.status == 206) {
        const range = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(response.headers.get('content-range') ?? '')
        if (!range || Number(range[1]) != start || Number(range[2]) < start) return null
      } else if (response.status != 200 || start != 0) return null
      let cursor = start
      while (!probe.finished && cursor < end && probe.nextOffset < end) {
        const { done, value } = await reader.read()
        if (done) break
        const bytes = value.subarray(0, end - cursor)
        probe.push(cursor, bytes)
        cursor += bytes.length
      }
      // Skip large ID3 artwork by offset, never by downloading the intervening bytes.
      if (response.status != 206 || probe.nextOffset <= start || (cursor < end && probe.nextOffset <= cursor)) break
    } finally {
      void reader.cancel().catch(() => {})
    }
  }
  return probe.result
}

export const inspectPlaybackHeader = async(src: string, playback?: AbortSignal): Promise<AudioHeader | null> => {
  const token = cacheStream.exec(src)?.[1]
  if (token) return getStreamAudioHeader(token)
  const webdavToken = webdavStream.exec(src)?.[1]
  if (webdavToken) return getWebDAVStreamHeader(webdavToken)
  if (playback && remote.test(src)) return inspectDirect(src, playback)
  if (!src.startsWith('file:///')) return null
  const file = new URL(src)
  if (file.hostname || file.pathname.startsWith('//')) return null
  const handle = await open(fileURLToPath(file), 'r')
  try {
    if (!(await handle.stat()).isFile()) return null
    const probe = new AudioHeaderProbe()
    const chunk = new Uint8Array(HEADER_BYTES)
    // A second positional read is only needed when a tag crosses the first read.
    for (let i = 0; i < 2 && !probe.finished; i++) {
      const offset = probe.nextOffset
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset)
      if (!bytesRead) break
      probe.push(offset, chunk.subarray(0, bytesRead))
    }
    return probe.result
  } finally {
    await handle.close()
  }
}

export const formatAudioHeader = ({ codec, sampleRate, channels, bitDepth, bitrate }: AudioHeader) => {
  const label = codec == 'MP3' ? (bitrate ? bitrate + 'K' : 'VBR')
    : codec == 'FLAC' && bitDepth != null && bitDepth >= 24 ? 'Hi-Res' : codec
  const resolution = bitDepth ? bitDepth + ' bit' : bitrate ? bitrate + ' kbps' : codec == 'MP3' ? 'VBR' : null
  const details = [codec, resolution, sampleRate && sampleRate / 1000 + ' kHz', channels && channels + ' ch']
  return { label, detail: details.filter(Boolean).join(' · ') }
}

// One lookup per accepted resource, including a preloaded element promoted by a
// crossfade. A seek may dispatch canplay repeatedly. Outgoing audio must never
// change the current badge, even if two generations use the same file.
export const createPlaybackQualitySetter = (
  player: Pick<PlayerResourceController, 'isCurrentResourceEvent'>,
  display: (quality: PlaybackQuality) => void,
  inspect = inspectPlaybackHeader,
) => {
  let generation: number | undefined
  let pending: AbortController | undefined
  return (quality: SourceQuality, event?: ResourceMediaEvent) => {
    if (event && event.resource.resourceGeneration === generation) return
    generation = event?.resource.resourceGeneration
    pending?.abort()
    pending = undefined
    display(quality)
    if (!event || quality == 'master' || quality == 'atmos' || quality == 'atmos_plus') return
    const { resource, currentSrc } = event
    if (quality && quality != 'unverified' && remote.test(currentSrc) && !cacheStream.test(currentSrc)) return
    const controller = pending = new AbortController()
    void inspect(currentSrc, controller.signal).then(header => {
      if (header && !controller.signal.aborted && player.isCurrentResourceEvent(resource, currentSrc)) {
        display(formatAudioHeader(header))
      }
    }).catch(() => {}).finally(() => {
      if (pending === controller) pending = undefined
    })
  }
}
