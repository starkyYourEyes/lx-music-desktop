// Adapted from fssdyql/LX-music-BLive-desktop playButtonEvents.js.
// Opt-in previous/next gestures report the seek origin to playback history.
import { getCurrentTime, getDuration } from '@renderer/plugins/player'
import { lyric } from '@renderer/store/player/lyric'
import { appSetting } from '@renderer/store/setting'

const seek = (direction: -1 | 1, byLine: boolean) => {
  const now = getCurrentTime()
  const duration = getDuration()
  if (!Number.isFinite(now) || !Number.isFinite(duration) || duration <= 0) return
  let target = now + direction * 5
  if (byLine) {
    // The highlighted line may lag behind a seek, especially while paused.
    const offset = lyric.offset + lyric.tempOffset
    const current = Math.round(now * 1000) + offset
    let previous, active, next
    for (const line of lyric.lines) {
      if (!Number.isFinite(line.time) || !line.text?.trim() || line.time === active) continue
      if (line.time > current) {
        next = line.time
        break
      }
      previous = active
      active = line.time
    }
    const time = direction < 0 ? previous : next
    if (time == null) return
    target = (time - offset) / 1000
    if (target > duration) return
  }
  target = Math.max(0, Math.min(duration, target))
  if (Number.isFinite(target) && target !== now) window.app_event.setProgress(target, byLine ? 'lyric' : 'bar')
}

const mouseEvents = (direction: -1 | 1) => ({
  mousedown(event: MouseEvent) {
    if (event.button === 1 && appSetting['player.playButtonSeek']) event.preventDefault()
  },
  contextmenu(event: MouseEvent) {
    if (event.button !== 2 || !appSetting['player.playButtonSeek']) return
    event.preventDefault()
    event.stopPropagation()
    seek(direction, false)
  },
  auxclick(event: MouseEvent) {
    if (event.button !== 1 || !appSetting['player.playButtonSeek']) return
    event.preventDefault()
    event.stopPropagation()
    seek(direction, true)
  },
})

export const playButtonEvents = {
  prev: mouseEvents(-1),
  next: mouseEvents(1),
}
