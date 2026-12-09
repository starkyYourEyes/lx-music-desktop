const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { renderToString } = require('@vue/server-renderer')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const playQueuePath = path.resolve(__dirname, '../src/renderer/components/layout/PlayQueue.vue')
const song = id => ({ id, name: `Song ${id}`, singer: 'Artist', source: 'kw', interval: null, meta: { songId: id, albumName: '' } })

const loadPlayQueue = list => {
  let listReads = 0
  const PlayQueue = loadVueSfc(playQueuePath, {
    '@common/utils/vueTools': vue,
    '@common/constants': { LIST_IDS: { PLAY_LATER: 'play_later' } },
    '@renderer/components/material/useMusicRowMetrics': {
      useMusicRowMetrics: () => ({ listItemHeight: vue.ref(60), artworkSize: vue.ref(44) }),
    },
    '@renderer/core/player': { playList() {}, playMusicByInfo() {} },
    '@renderer/store/player/action': {
      getList: () => {
        listReads++
        return list
      },
    },
    '@renderer/store/player/state': {
      playInfo: { playerListId: 'queue-list', playIndex: 0, playerPlayIndex: 0 },
      playMusicInfo: { musicInfo: list[0], listId: 'queue-list', isTempPlay: false },
      tempPlayList: [],
    },
  }).default
  return { PlayQueue, get listReads() { return listReads } }
}

const withWindow = async run => {
  const previousWindow = global.window
  global.window = { i18n: { t: (key, params) => params ? `${key}:${params.num}` : key } }
  try {
    return await run()
  } finally {
    global.window = previousWindow
  }
}

test('a closed play queue keeps the remaining songs out of the page', async() => {
  await withWindow(async() => {
    const list = Array.from({ length: 200 }, (_, index) => song(`s${index}`))
    const queue = loadPlayQueue(list)
    const app = vue.createSSRApp({ render: () => vue.h(queue.PlayQueue, { show: false }) })
    app.config.globalProperties.$style = new Proxy({}, { get: (_, property) => String(property) })
    app.config.globalProperties.$t = key => key
    app.component('CommonTrackArtwork', vue.defineComponent({ render: () => vue.h('span') }))
    const context = {}
    const shell = await renderToString(app, context)
    const html = context.teleports?.['#root'] ?? shell
    assert.equal(html.includes('Song s199'), false, 'hidden queue rendered every remaining song')
    assert.equal(queue.listReads, 0)
  })
})

test('opening the play queue shows songs added to the list while it was closed', async() => {
  await withWindow(async() => {
    const list = [song('a'), song('b')]
    const queue = loadPlayQueue(list)
    const props = vue.reactive({ show: false })
    const bindings = queue.PlayQueue.setup(props, { emit() {}, expose() {} })
    assert.deepEqual(bindings.pendingQueueItems.value, [])

    list.push(song('c'))
    props.show = true
    assert.deepEqual(bindings.pendingQueueItems.value.map(item => item.musicInfo.id), ['b', 'c'])

    // The list stays rendered while the panel fades out, then is released.
    props.show = false
    assert.equal(bindings.pendingQueueItems.value.length, 2)
    bindings.handleAfterLeave()
    assert.deepEqual(bindings.pendingQueueItems.value, [])
  })
})
