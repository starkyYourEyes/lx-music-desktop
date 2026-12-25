const path = require('node:path')
const vue = require('vue')
const loadTsModule = require('./load-ts-module')
const { loadVueSfc } = require('./load-vue-sfc')

const components = path.resolve(__dirname, '../../src/renderer/components')
const songTag = loadTsModule(path.join(components, 'material/songTag.ts'), {
  './musicQualityBadge': loadTsModule(path.join(components, 'material/musicQualityBadge.ts')),
})
const useI18n = () => key => key

/**
 * Registers what every song list is made of: the row, its buttons, the column headings, the two kinds of
 * header and the message of an empty list. The components are the real ones, only the player and the
 * favorites behind them are not. The title cell of a row is left to the test.
 */
const registerSongList = (app, { isPlay = vue.ref(false), togglePlay = () => {}, favorites = {} } = {}) => {
  const load = (file, mocks = {}) => loadVueSfc(path.join(components, file), {
    '@common/utils/vueTools': vue,
    '@renderer/plugins/i18n': { useI18n },
    '@renderer/store/player/state': { isPlay },
    '@renderer/store/setting': { appSetting: { 'list.playlistProfileScale': 85 } },
    ...mocks,
  }).default
  app.component('MaterialSongRow', load('material/SongRow.vue', {
    '@renderer/core/player': { togglePlay },
    '@renderer/store/list/favorite': {
      isFavoriteSong: () => false,
      lookUpFavoriteSong() {},
      toggleFavoriteSong: async() => {},
      ...favorites,
    },
    './songTag': songTag,
  }))
  app.component('MaterialSongListHead', load('material/SongListHead.vue'))
  app.component('MaterialRowButtons', load('material/RowButtons.vue'))
  app.component('MaterialPlayingBars', load('material/PlayingBars.vue'))
  app.component('CommonEmptyState', load('common/EmptyState.vue'))
  app.component('CommonListStatus', load('common/ListStatus.vue'))
  app.component('CommonRecordSleeve', load('common/RecordSleeve.vue'))
  app.component('CommonSleeveHeader', load('common/SleeveHeader.vue'))
  app.component('CommonPageHeader', load('common/PageHeader.vue'))
  app.component('CommonPlayAllButton', load('common/PlayAllButton.vue'))
  return app
}

/** The player as far as a page asks about its list. `play(listId)` or `play('temp', id)` puts it on a list. */
const createPlayer = () => {
  const player = { isPlay: vue.ref(false), playInfo: vue.reactive({ playerListId: null }), tempListMeta: vue.reactive({ id: '' }) }
  return {
    ...player,
    play(listId, tempId = '') {
      player.playInfo.playerListId = listId
      player.tempListMeta.id = tempId
      player.isPlay.value = true
    },
    listState: loadTsModule(path.resolve(components, '../store/player/listState.ts'), {
      '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
      '@renderer/store/list/state': { tempListMeta: player.tempListMeta },
      './state': player,
    }),
  }
}

module.exports = { registerSongList, createPlayer, songTag, useI18n }
