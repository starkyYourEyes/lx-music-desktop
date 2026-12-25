const path = require('node:path')
const vue = require('vue')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const src = file => path.resolve(__dirname, '../../src', file)
const room = loadTsModule(src('common/party/room.ts'))
const player = loadTsModule(src('common/party/player.ts'), { './room': room })

/** The real '@renderer/store/party'. Until a player is bound to its controller it leaves playback alone. */
module.exports = () => loadTsModule(src('renderer/store/party.ts'), {
  '@common/utils/vueTools': vue, '@common/party/room': room, '@common/party/player': player,
})
