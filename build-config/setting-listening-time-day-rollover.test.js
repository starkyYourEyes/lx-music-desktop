const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const vue = require('vue')
const { parse } = require('@vue/compiler-sfc')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const componentFile = path.join(root, 'src/renderer/views/Setting/components/SettingListeningTime.vue')
const listeningTime = loadTsModule(path.join(root, 'src/common/utils/listeningTime.ts'))

const emptyBucket = () => ({ baselinePlayedMs: 0, livePlayedMs: 0, baselineActiveMs: 0, liveActiveMs: 0, playedMs: 0, activeMs: 0 })

// Runs the component's setup() against real Vue reactivity, capturing unmount hooks.
const mountListeningTime = daily => {
  const { descriptor } = parse(fs.readFileSync(componentFile, 'utf8'), { filename: componentFile })
  const { code } = babel.transformSync(descriptor.script.content, {
    babelrc: false,
    configFile: false,
    filename: `${componentFile}.js`,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  const unmountHooks = []
  const stats = vue.reactive({ version: 1, total: emptyBucket(), daily, tracks: [], updatedAtMs: 0 })
  const mocks = {
    '@common/utils/vueTools': {
      ...vue,
      onBeforeUnmount: hook => { unmountHooks.push(hook) },
      onUnmounted: hook => { unmountHooks.push(hook) },
    },
    '@common/utils/listeningTime': listeningTime,
    '@renderer/store/listeningTime/state': { listeningTimeStats: stats },
  }
  const loadedModule = new Module(componentFile, module)
  loadedModule.filename = componentFile
  loadedModule.paths = Module._nodeModulePaths(path.dirname(componentFile))
  const originalLoad = Module._load
  Module._load = (request, parent, isMain) => Object.hasOwn(mocks, request) ? mocks[request] : originalLoad(request, parent, isMain)
  try {
    loadedModule._compile(code, componentFile)
  } finally {
    Module._load = originalLoad
  }
  const state = loadedModule.exports.default.setup()
  return { state, stats, unmount: () => { for (const hook of unmountHooks) hook() } }
}

const HOUR_MS = 60 * 60 * 1000

test('"today" rolls over at local midnight while the listening-time page stays open', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 23, 59, 30) })
  const { state, unmount } = mountListeningTime([{ localDay: '2026-12-04', playedMs: HOUR_MS }])
  t.after(unmount)

  assert.equal(state.todayLabel.value, '1小时0分钟')
  assert.equal(state.todayPercent.value, 50)
  assert.equal(state.weekItems.value.at(-1).key, '2026-12-04')

  t.mock.timers.tick(60 * 1000)

  assert.equal(state.todayLabel.value, '0秒', 'yesterday\'s total must not be shown as today after midnight')
  assert.equal(state.todayPercent.value, 0)
  assert.equal(state.weekItems.value.at(-1).key, '2026-12-05')
  assert.equal(state.weekItems.value.at(-1).label, '今天 12/5')
  assert.equal(state.weekItems.value.at(-2).duration, '1小时0分钟')
})

test('"today" follows the clock when stats refresh after a missed midnight', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 22, 0) })
  const { state, stats, unmount } = mountListeningTime([{ localDay: '2026-12-04', playedMs: HOUR_MS }])
  t.after(unmount)
  assert.equal(state.todayLabel.value, '1小时0分钟')

  // The clock moves on without the midnight timer firing (e.g. the machine was asleep).
  t.mock.timers.setTime(new Date(2026, 11, 5, 8, 0).getTime())
  stats.daily = [
    { localDay: '2026-12-04', playedMs: HOUR_MS },
    { localDay: '2026-12-05', playedMs: 2 * 60 * 1000 },
  ]
  await vue.nextTick()

  assert.equal(state.todayLabel.value, '2分钟0秒')
  assert.equal(state.weekItems.value.at(-1).key, '2026-12-05')
})

test('unmounting stops the midnight timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 23, 59, 30) })
  const { state, unmount } = mountListeningTime([])
  assert.equal(state.weekItems.value.at(-1).key, '2026-12-04')

  t.mock.timers.tick(60 * 1000)
  assert.equal(state.weekItems.value.at(-1).key, '2026-12-05')

  unmount()
  t.mock.timers.tick(24 * HOUR_MS)
  assert.equal(state.weekItems.value.at(-1).key, '2026-12-05', 'no timer may keep updating an unmounted page')
})
