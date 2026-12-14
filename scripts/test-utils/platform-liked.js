const path = require('node:path')
const loadTsModule = require('./load-ts-module')

const likedDir = path.resolve(__dirname, '../../src/common/platform-api/liked')
const keys = loadTsModule(path.join(likedDir, 'keys.ts'))
const errorMessage = loadTsModule(path.join(likedDir, 'errorMessage.ts'))
const deps = { './keys': keys, './errorMessage': errorMessage }

module.exports = {
  '@common/platform-api/liked/errorMessage': errorMessage,
  '@common/platform-api/liked/keys': keys,
  '@common/platform-api/liked/netease': loadTsModule(path.join(likedDir, 'netease.ts'), deps),
  '@common/platform-api/liked/qq': loadTsModule(path.join(likedDir, 'qq.ts'), deps),
  '@common/platform-api/liked/sync': loadTsModule(path.join(likedDir, 'sync.ts'), deps),
  './accountRun': loadTsModule(path.resolve(__dirname, '../../src/main/modules/platformLiked/accountRun.ts')),
}
