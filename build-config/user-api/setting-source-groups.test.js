const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const test = require('node:test')
const babel = require('@babel/core')
const { parse } = require('@vue/compiler-sfc')
const vue = require('vue')

const PDONE = 'pdone/lx-music-source'
const IKUN = 'Macrohard0001/lx-ikun-music-sources'
const GUOYUE = 'guoyue2010/lxmusic-'
const filename = path.join(__dirname, '../../src/renderer/views/Setting/components/SettingSource.vue')
const source = fs.readFileSync(filename, 'utf8')
const remoteOf = (repository, group = 'g') => ({ provider: 'github', repository, version: 'v1', group })

const fixtureList = () => [
  { id: 'p1', name: '长青SVIP音源', version: '1.3.0', remote: remoteOf(PDONE) },
  { id: 'p2', name: '非常刀', version: 'v5', remote: remoteOf(PDONE) },
  { id: 'i1', name: 'ikun 公益', version: 'V260817', remote: remoteOf(IKUN) },
  { id: 'g1', name: 'aya `https://t.me/aya_app_tool`', version: 'v1.0.2', remote: remoteOf(GUOYUE, '一般') },
  { id: 'g2', name: 'fish_music', version: 'v1.9.0', remote: remoteOf(GUOYUE, '一般') },
  { id: 'g3', name: '星海音乐源', version: 'v3.2.23', remote: remoteOf(GUOYUE, '优质') },
  { id: 'l1', name: '本地脚本', version: '' },
  { id: 'x1', name: '别处同步来的', version: '', remote: remoteOf('someone/else') },
]

const loadSetup = () => {
  const parsed = parse(source, { filename })
  assert.deepEqual(parsed.errors, [])
  const { code } = babel.transformSync(parsed.descriptor.script.content, {
    babelrc: false,
    configFile: false,
    filename: `${filename}.js`,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  return mocks => {
    const loadedModule = new Module(filename, module)
    loadedModule.filename = filename
    loadedModule.paths = Module._nodeModulePaths(path.dirname(filename))
    const originalLoad = Module._load
    Module._load = (request, parent, isMain) => {
      if (Object.hasOwn(mocks, request)) return mocks[request]
      return originalLoad(request, parent, isMain)
    }
    try {
      loadedModule._compile(code, filename)
    } finally {
      Module._load = originalLoad
    }
    return loadedModule.exports.default.setup()
  }
}
const instantiate = loadSetup()

const createHarness = ({ list = fixtureList(), primary = 'p1', listLoaded = true } = {}) => {
  const userApi = vue.reactive({ list, listLoaded, status: true, message: '', capabilities: {} })
  const appSetting = vue.reactive({
    'common.apiSource': primary,
    'common.apiFallbackSources': [],
    'common.apiSourceByPlatform': {},
  })
  const setApiSource = id => { appSetting['common.apiSource'] = id }
  const vm = instantiate({
    '@common/utils/vueTools': vue,
    '@common/utils/githubUserApi': require('../../src/common/utils/githubUserApi'),
    '@common/utils/playbackSourceSetting': { PLAYBACK_PLATFORMS: ['kw', 'kg', 'tx', 'wy', 'mg'] },
    '@renderer/store': { sourceNames: {}, userApi },
    '@renderer/store/setting': { appSetting, updateSetting() {}, setApiSource },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/utils/ipc': { getUserApiList: async() => [], sendSyncAction: async() => ({}) },
    '@renderer/utils/musicSdk/api-source-info': {
      __esModule: true,
      default: [{ id: 'gdstudio', name: 'GD 音乐台', disabled: false, supportQualitys: { kw: ['128k'] } }],
    },
    '@renderer/plugins/Dialog': { dialog() {} },
    './UserApiModal.vue': {},
    './ApiFallbackSources.vue': {},
    './common/SettingGroup.vue': {},
    './common/SettingRow.vue': {},
    './common/SettingSegmented.vue': {},
  })
  return { vm, userApi, appSetting, setApiSource }
}

const visibleIds = vm => vm.visibleApiSources.value.map(item => item.id)
const groupOf = (vm, id) => vm.sourceGroups.value.find(group => group.id == id)

test('groups are pdone, ikun, guoyue, other with the current one ticked', () => {
  const { vm } = createHarness()
  assert.deepEqual(vm.sourceGroups.value.map(group => [group.id, group.label]), [
    ['pdone', 'pdone ✓'],
    ['ikun', 'ikun'],
    ['guoyue', 'guoyue'],
    ['other', 'setting__basic_source_group_other'],
  ])
})

test('the primary list shows only the active group, without the suffix', () => {
  const { vm } = createHarness()
  assert.equal(vm.activeSourceGroup.value, 'pdone')
  assert.deepEqual(visibleIds(vm), ['p1', 'p2'])
  assert.equal(vm.visibleApiSources.value[0].shortName, '长青SVIP音源')
})

test('other holds the built-in, local and unknown-repository sources', () => {
  const { vm } = createHarness()
  vm.selectSourceGroup('other')
  assert.deepEqual(visibleIds(vm), ['gdstudio', 'l1', 'x1'])
  const unknown = vm.apiSources.value.find(item => item.id == 'x1')
  assert(!unknown.label.includes(' · '), unknown.label)
})

test('fallback and platform pickers still get every source with the suffix', () => {
  const { vm } = createHarness()
  vm.selectSourceGroup('ikun')
  assert.equal(vm.apiSources.value.length, 9)
  const pdoneSource = vm.apiSources.value.find(item => item.id == 'p1')
  assert(pdoneSource.label.startsWith('长青SVIP音源 · pdone'), pdoneSource.label)
  assert.deepEqual(vm.platformOptions('kw').map(item => item.id).sort(), ['gdstudio', 'i1', 'g1', 'g2', 'g3', 'l1', 'p1', 'p2', 'x1'].sort())
})

test('an empty repository group lists nothing', () => {
  const { vm } = createHarness({ list: fixtureList().filter(item => item.id != 'i1') })
  vm.selectSourceGroup('ikun')
  assert.deepEqual(visibleIds(vm), [])
})

test('the shown group follows a list that loads after mount', async() => {
  const { vm, userApi } = createHarness({ list: [], primary: 'i1', listLoaded: false })
  assert.equal(vm.activeSourceGroup.value, 'other')
  // Same as useInitUserApi: the list is replaced, then marked loaded.
  userApi.list = fixtureList()
  userApi.listLoaded = true
  await vue.nextTick()
  assert.equal(vm.activeSourceGroup.value, 'ikun')
  assert.deepEqual(visibleIds(vm), ['i1'])
})

test('an unclicked group stays put when the primary source disappears', async() => {
  const { vm, userApi, setApiSource } = createHarness()
  assert.equal(vm.activeSourceGroup.value, 'pdone')
  // An update removed p1; the source manager falls back to the built-in source.
  userApi.list = fixtureList().filter(item => item.id != 'p1')
  setApiSource('gdstudio')
  await vue.nextTick()
  assert.equal(vm.activeSourceGroup.value, 'pdone')
  assert.deepEqual(visibleIds(vm), ['p2'])
  assert.equal(groupOf(vm, 'other').current, true)
})

test('the button row is spaced from the list below it', () => {
  // .gap-top adds its margin only to a .gap-top that follows another one.
  assert(source.includes('div.gap-top(:class="$style.sourceGroups"'))
})

test('choosing a source never switches the group; the tick moves', () => {
  const { vm, setApiSource } = createHarness()
  vm.selectSourceGroup('ikun')
  setApiSource('gdstudio')
  assert.equal(vm.activeSourceGroup.value, 'ikun')
  assert.equal(groupOf(vm, 'other').current, true)
  assert.equal(groupOf(vm, 'pdone').current, false)
  assert.equal(groupOf(vm, 'pdone').label, 'pdone')
})

test('the group labels and the empty hint exist in every language', () => {
  const expected = {
    'zh-cn': ['其他', '该仓库还没有音源，可在「自定义源管理」中更新'],
    'zh-tw': ['其他', '此倉庫還沒有音源，可在「自訂來源 API 管理」中更新'],
    'en-us': ['Other', 'No sources from this repository yet. Update it in Music API Management.'],
  }
  for (const [lang, [other, empty]] of Object.entries(expected)) {
    const messages = JSON.parse(fs.readFileSync(path.join(__dirname, `../../src/lang/${lang}.json`), 'utf8'))
    assert.equal(messages.setting__basic_source_group_other, other, lang)
    assert.equal(messages.setting__basic_source_group_empty, empty, lang)
  }
})

const sectionsOf = vm => vm.visibleSourceSections.value.map(section => [section.name, section.items.map(item => item.id), section.current])

test('a versioned repository is split into its folders, in archive order', () => {
  const { vm, setApiSource } = createHarness()
  vm.selectSourceGroup('guoyue')
  assert.deepEqual(sectionsOf(vm), [['一般', ['g1', 'g2'], false], ['优质', ['g3'], false]])
  setApiSource('g3')
  assert.deepEqual(sectionsOf(vm).map(section => section[2]), [false, true])
})

test('a latest-layout repository and other stay one flat, unnamed section', () => {
  const { vm } = createHarness()
  assert.deepEqual(sectionsOf(vm), [['', ['p1', 'p2'], true]])
  vm.selectSourceGroup('other')
  assert.deepEqual(sectionsOf(vm), [['', ['gdstudio', 'l1', 'x1'], false]])
})

test('folders collapse and expand per repository', () => {
  const { vm } = createHarness()
  vm.selectSourceGroup('guoyue')
  const [general] = vm.visibleSourceSections.value
  vm.toggleSourceSection(general.key)
  assert.deepEqual([...vm.collapsedSourceSections.value], ['guoyue:一般'])
  vm.selectSourceGroup('ikun')
  assert.deepEqual(vm.visibleSourceSections.value.map(section => section.key), ['ikun:g'])
  vm.toggleSourceSection('guoyue:一般')
  assert.deepEqual([...vm.collapsedSourceSections.value], [])
  assert(source.includes('template(v-if="!section.name || !collapsedSourceSections.has(section.key)")'))
  assert(source.includes(':aria-expanded="!collapsedSourceSections.has(section.key)"'))
})

test('backtick-quoted links are left out of shown names', () => {
  const { vm } = createHarness()
  const aya = vm.apiSources.value.find(item => item.id == 'g1')
  assert.equal(aya.shortName, 'aya')
  assert.equal(aya.name, 'aya · guoyue')
  assert(aya.label.startsWith('aya · guoyue'), aya.label)
})

test('the template renders the filtered list and feeds pickers the full list', () => {
  assert(source.includes('v-for="section in visibleSourceSections"'))
  assert(source.includes('v-for="item in section.items"'))
  assert(source.includes('{{ item.shortName }}'))
  assert(source.includes(':sources="apiSources"'))
  assert.equal(source.split('base-checkbox').length - 1, 1)
})
