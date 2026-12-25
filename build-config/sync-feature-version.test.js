const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

for (const role of ['client', 'server']) {
  test(`the sync ${role} feature versions exclude custom sources`, () => {
    const { featureVersion } = loadTsModule(path.join(__dirname, `../src/main/modules/sync/${role}/modules/index.ts`), {
      './list': { sync: {} },
      './listProfile': {},
      './dislike': { sync: {} },
      './party': {},
      './listeningTime': {},
      './userApi': { sync: {} },
    })
    assert.equal(Object.hasOwn(featureVersion, 'userApi'), false)
  })
}
