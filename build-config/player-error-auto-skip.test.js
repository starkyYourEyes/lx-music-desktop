const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, it } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const { createValidationAwarePlayEventHandlers } = loadTsModule(
  path.resolve(__dirname, '../src/renderer/core/useApp/usePlayer/usePlayEvent.ts'),
  {
    '@common/utils/vueTools': { onBeforeUnmount() {} },
    '@renderer/plugins/i18n': { useI18n: () => value => value },
    '@renderer/store/player/state': { musicInfo: {}, playMusicInfo: {} },
    '@renderer/plugins/player': { setStop() {}, isEmpty: () => false },
    '@renderer/core/player': { playNext() {}, setMusicUrl() {} },
    '@renderer/store/player/action': { setAllStatus() {} },
    '@renderer/store/party': { partyPlayer: {} },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/core/music/playback': { playbackResolutionCoordinator: {} },
  },
)

// Runs timers in due-time order and, for equal due times, in the order they were queued,
// like the browser task queue that delivers media element events and timers.
const createTaskClock = () => {
  let now = 0
  let seq = 0
  const tasks = []
  return {
    now: () => now,
    setTimeout(callback, delay = 0) {
      const task = { due: now + delay, seq: seq++, callback, cleared: false }
      tasks.push(task)
      return task
    },
    clearTimeout(task) {
      if (task) task.cleared = true
    },
    advance(ms) {
      const target = now + ms
      for (;;) {
        const next = tasks
          .filter(task => !task.cleared && task.due <= target)
          .sort((a, b) => a.due - b.due || a.seq - b.seq)[0]
        if (!next) break
        next.cleared = true
        now = next.due
        next.callback()
      }
      now = target
    },
  }
}

const createHarness = ({ isRoomListening = false, isAutoSkip = true } = {}) => {
  const clock = createTaskClock()
  const advances = []
  const statuses = []
  let musicId = 'song-1'
  let isWaitingForOthers = false
  let handlers
  handlers = createValidationAwarePlayEventHandlers({
    coordinator: { isForegroundValidating: () => false },
    isPlayedStop: () => false,
    currentMusicId: () => musicId,
    currentMusicInfo: () => ({ id: musicId }),
    autoSkipOnError: () => isAutoSkip,
    isDocumentHidden: () => false,
    isPlayerEmpty: () => false,
    // HTMLMediaElement.load() queues the 'emptied' event as a task instead of firing it synchronously.
    setStop: () => { clock.setTimeout(() => handlers.emptied(), 0) },
    setMusicUrl() {},
    getPlaybackIntent: () => true,
    reportPlaybackError() { isWaitingForOthers = isRoomListening },
    isWaitingForOthers: () => isWaitingForOthers,
    playNext: async reason => { advances.push(reason) },
    setAllStatus: value => { statuses.push(value) },
    translate: key => key,
    clock,
  })
  return {
    clock,
    advances,
    statuses,
    get handlers() { return handlers },
    switchTo(id) { musicId = id },
  }
}

describe('auto skip after an unrecoverable player error', () => {
  it('still advances when the stop it triggers empties the player afterwards', () => {
    const h = createHarness()

    h.handlers.error(1)
    h.clock.advance(5_000)

    assert.deepEqual(h.advances, ['error'])
  })

  it('does not advance once the user has switched to another track', () => {
    const h = createHarness()

    h.handlers.error(1)
    h.switchTo('song-2')
    h.handlers.musicToggled()
    h.clock.advance(10_000)

    assert.deepEqual(h.advances, [])
  })

  it('promises to skip only when nobody else in the room still listens to the song', () => {
    for (const isAutoSkip of [true, false]) {
      const h = createHarness({ isRoomListening: true, isAutoSkip })
      h.handlers.error(1)
      assert.deepEqual(h.statuses, [''])
      h.clock.advance(5_000)
      assert.deepEqual(h.advances, isAutoSkip ? ['error'] : [], 'the room decides whether to change the song')
    }

    const alone = createHarness()
    alone.handlers.error(1)
    assert.deepEqual(alone.statuses, ['player__error'])
  })
})
