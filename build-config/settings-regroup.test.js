const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const test = require('node:test')
const babel = require('@babel/core')
const pug = require('pug')
const vue = require('vue')
const { parse } = require('@vue/compiler-sfc')

const root = path.resolve(__dirname, '..')
const componentsDir = path.join(root, 'src/renderer/views/Setting/components')

const readSfc = file => {
  const filename = path.join(componentsDir, file)
  const source = fs.readFileSync(filename, 'utf8')
  const parsed = parse(source, { filename })
  assert.deepEqual(parsed.errors, [], `${file} should parse`)
  return { filename, source, descriptor: parsed.descriptor }
}

const renderTemplate = file => {
  const { filename, descriptor } = readSfc(file)
  assert(descriptor.template, `${file} should have a template`)
  return descriptor.template.lang == 'pug'
    ? pug.render(descriptor.template.content, { filename, pretty: true })
    : descriptor.template.content
}

const listSettingComponents = (dir = componentsDir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) return listSettingComponents(fullPath)
    return entry.name.endsWith('.vue') ? [path.relative(componentsDir, fullPath)] : []
  })

// Every setting moved by the regroup must be bound in exactly one settings component.
const SETTING_KEY_OWNERS = [
  ['common.langId', 'SettingGeneral.vue'],
  ['common.startInFullscreen', 'SettingGeneral.vue'],
  ['tray.enable', 'SettingGeneral.vue'],
  ['tray.themeId', 'SettingGeneral.vue'],
  ['player.powerSaveBlocker', 'SettingGeneral.vue'],
  ['player.isShowTaskProgess', 'SettingGeneral.vue'],
  ['player.isShowStatusBarLyric', 'SettingGeneral.vue'],
  ['common.isShowAnimation', 'SettingAppearance.vue'],
  ['common.randomAnimate', 'SettingAppearance.vue'],
  ['common.transparentWindow', 'SettingAppearance.vue'],
  ['list.myListSidebarScale', 'SettingAppearance.vue'],
  ['list.playlistProfileScale', 'SettingAppearance.vue'],
  ['common.sourceNameType', 'SettingList.vue'],
  ['player.isShowLyricTranslation', 'SettingLyric.vue'],
  ['player.isShowLyricRoma', 'SettingLyric.vue'],
  ['player.isSwapLyricTranslationAndRoma', 'SettingLyric.vue'],
  ['player.isS2t', 'SettingLyric.vue'],
  ['player.isPlayLxlrc', 'SettingLyric.vue'],
]

// Components rendered together on one settings page; ids must not repeat across them.
const SETTING_PAGE_FILES = {
  SettingGeneral: ['SettingGeneral.vue'],
  SettingAppearance: ['SettingAppearance.vue', 'SidebarFontSettings.vue'],
  SettingLyric: ['SettingLyric.vue', 'SettingPlayDetail.vue', 'SettingDesktopLyric.vue'],
  SettingList: ['SettingList.vue', 'SettingSearch.vue', 'SettingOdc.vue'],
  SettingStorage: ['SettingStorage.vue'],
  SettingNetwork: ['SettingNetwork.vue', 'SettingOpenAPI.vue'],
}

const positionOf = (html, fragment) => {
  const position = html.indexOf(fragment)
  assert.notEqual(position, -1, `Expected rendered template to contain ${fragment}`)
  return position
}

const getCardRoots = html => html
  .split(/\r?\n/)
  .flatMap(line => {
    const match = /^<([A-Za-z][\w-]*)\b/.exec(line)
    return match ? [match[1]] : []
  })
  .filter(tagName => tagName == 'dd' || tagName.startsWith('Setting'))

const collectIds = html => [...html.matchAll(/\s(:?id|title-id|label-id)="([^"]+)"/g)].map(match => `${match[1]}=${match[2]}`)

const assertUniqueIdsPerPage = pages => {
  for (const [page, files] of Object.entries(pages)) {
    const ids = files.flatMap(file => collectIds(renderTemplate(file)))
    const duplicates = ids.filter((id, index) => ids.indexOf(id) != index)
    assert.deepEqual(duplicates, [], `${page} repeats element ids`)
  }
}

test('moved settings have exactly one owning settings component', () => {
  const files = listSettingComponents()
  for (const [key, owner] of SETTING_KEY_OWNERS) {
    const needle = `appSetting['${key}']`
    const holders = files.filter(file => fs.readFileSync(path.join(componentsDir, file), 'utf8').includes(needle))
    assert.deepEqual(holders, [owner], `${key} should only be bound in ${owner}`)
  }
})

test('status bar lyric stays macOS-only on the General page', () => {
  const html = renderTemplate('SettingGeneral.vue')
  assert.match(html, /<SettingRow\b[^>]*v-if="isMac"[^>]*label-for="setting_player_showStatusBarLyric"/)
  assert.match(readSfc('SettingGeneral.vue').source, /import \{[^}]*\bisMac\b[^}]*\} from '@common\/utils'/)
})

test('no settings page repeats an element id', () => {
  assertUniqueIdsPerPage(SETTING_PAGE_FILES)
})

test('Lyric page stacks content, play detail and desktop lyric sections in order', () => {
  const html = renderTemplate('SettingLyric.vue')
  const order = ['id="lyric_content"', 'id="other_lyric_edited"', '<SettingPlayDetail>', '<SettingDesktopLyric>']
    .map(fragment => positionOf(html, fragment))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  for (const file of ['SettingPlayDetail.vue', 'SettingDesktopLyric.vue']) {
    assert.match(renderTemplate(file), /^\s*<dt[^>]*class="section-title"/, `${file} should open with a section title`)
  }
  assert.doesNotMatch(renderTemplate('SettingPlayDetail.vue'), /SettingPerformance/)
})

test('Play page keeps timed pause and audio output but drops lyric toggles', () => {
  const { source } = readSfc('SettingPlay.vue')
  const html = renderTemplate('SettingPlay.vue')
  assert.match(source, /PlayTimeoutModal/)
  assert.doesNotMatch(source, /player\.isShowLyricTranslation/)
  assert.match(html, /id="play_behavior"/)
  assert(positionOf(html, 'id="setting_player_isMaxOutputChannelCount"') > positionOf(html, 'id="play_mediaDevice"'))
  assert(positionOf(html, 'id="setting_player_isMediaDeviceRemovedStopPlay"') > positionOf(html, 'id="play_mediaDevice"'))
})

test('Lists & Search ends with search then ODC cards', () => {
  const html = renderTemplate('SettingList.vue')
  assert.deepEqual(getCardRoots(html).slice(-2), ['SettingSearch', 'SettingOdc'])
  assert(positionOf(html, 'title-id="list_platform_playlists"') < positionOf(html, '<SettingSearch>'))
  assert(positionOf(html, 'title-id="other_dislike_list"') < positionOf(html, '<SettingSearch>'))
  assert.match(html, /<DislikeListModal/)
})

test('Storage page only holds cache cards', () => {
  const html = renderTemplate('SettingStorage.vue')
  for (const id of ['other_resource_cache', 'other_other_source', 'other_audio_cache']) assert.match(html, new RegExp(`id="${id}"`))
  for (const fragment of ['SettingOdc', 'DislikeListModal', 'other_tray_theme', 'setting_transparent_window', 'other_lyric_edited', 'other_dislike_list']) {
    assert.equal(html.includes(fragment), false, `Storage page should not contain ${fragment}`)
  }
})

test('Network page embeds Open API as a card', () => {
  assert.match(renderTemplate('SettingNetwork.vue'), /<SettingOpenAPI>/)
  const openApiHtml = renderTemplate('SettingOpenAPI.vue')
  assert.match(openApiHtml, /^\s*<SettingGroup\b[^>]*\btitle-id="open_api"/)
  assert.doesNotMatch(openApiHtml, /<dt/)
})

const loadSettingIndex = (query = {}) => {
  const filename = path.join(root, 'src/renderer/views/Setting/index.vue')
  const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  const { code } = babel.transformSync(descriptor.script.content, {
    babelrc: false,
    configFile: false,
    filename: `${filename}.js`,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  const mocks = {
    '@common/utils/vueTools': { ...vue, watch() {}, onBeforeUnmount() {} },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@common/utils/vueRouter': { useRoute: () => ({ query }), useRouter: () => ({}), onBeforeRouteLeave() {}, onBeforeRouteUpdate() {} },
    '@renderer/store/performance': { requestPerformanceLeave: async() => true },
  }
  const loadedModule = new Module(filename, module)
  loadedModule.filename = filename
  loadedModule.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalLoad = Module._load
  Module._load = (request, parent, isMain) => Object.hasOwn(mocks, request) ? mocks[request] : originalLoad(request, parent, isMain)
  try {
    loadedModule._compile(code, filename)
  } finally {
    Module._load = originalLoad
  }
  const component = loadedModule.exports.default
  return { component, state: component.setup() }
}

test('settings navigation is grouped in the agreed order', () => {
  const { component, state } = loadSettingIndex()
  const groups = state.tocGroups.value.map(group => [group.id, group.title, group.items.map(item => item.id)])
  assert.deepEqual(groups, [
    ['common', 'setting__group_common', ['SettingGeneral', 'SettingAppearance', 'SettingPlay', 'SettingLyric']],
    ['content', 'setting__group_content', ['SettingSource', 'SettingList', 'SettingRecommend', 'SettingLocalMusic', 'SettingDownload']],
    ['connect', 'setting__group_connect', ['SettingHotKey', 'SettingSync', 'SettingNetwork']],
    ['system', 'setting__group_system', ['SettingPerformance', 'SettingStorage', 'SettingBackup']],
    ['misc', '', ['SettingListeningTime', 'SettingAbout']],
  ])
  assert.deepEqual(state.tocList.value.map(item => item.id), groups.flatMap(([, , ids]) => ids))
  assert.equal(state.tocList.value.find(item => item.id == 'SettingListeningTime').title, 'setting__listening_time')
  for (const item of state.tocList.value) assert(component.components[item.id], `${item.id} must be registered`)
  assert.equal(state.avtiveComponentName.value, 'SettingGeneral')
})

test('retired settings page names open their new page', () => {
  const aliases = {
    SettingBasic: 'SettingAppearance',
    SettingOther: 'SettingStorage',
    SettingPlayDetail: 'SettingLyric',
    SettingDesktopLyric: 'SettingLyric',
    SettingOpenAPI: 'SettingNetwork',
  }
  for (const [retired, current] of Object.entries(aliases)) {
    assert.equal(loadSettingIndex({ name: retired }).state.avtiveComponentName.value, current, retired)
  }
  assert.equal(loadSettingIndex({ name: 'SettingNope' }).state.avtiveComponentName.value, 'SettingGeneral')
})

test('navigation clicks still go through the router leave guard', () => {
  const source = fs.readFileSync(path.join(root, 'src/renderer/views/Setting/index.vue'), 'utf8')
  assert.match(source, /@click="toggleTab\(item\.id\)"/)
  assert.match(source, /const toggleTab = async id => \{\s*await router\.replace\(/)
  assert.match(source, /onBeforeRouteUpdate\(canLeave\)/)
})

test('new settings labels exist in every locale', () => {
  const expected = {
    setting__group_common: ['常用', '常用', 'Essentials'],
    setting__group_content: ['音乐与内容', '音樂與內容', 'Music & Content'],
    setting__group_connect: ['连接', '連線', 'Connections'],
    setting__group_system: ['系统', '系統', 'System'],
    setting__general: ['通用', '一般', 'General'],
    setting__general_startup: ['启动与窗口', '啟動與視窗', 'Startup & Window'],
    setting__general_system_integration: ['系统集成', '系統整合', 'System Integration'],
    setting__appearance: ['外观', '外觀', 'Appearance'],
    setting__appearance_effects: ['界面效果', '介面效果', 'Interface Effects'],
    setting__play_behavior: ['播放行为', '播放行為', 'Playback Behavior'],
    setting__lyric: ['歌词', '歌詞', 'Lyrics'],
    setting__lyric_content: ['歌词内容', '歌詞內容', 'Lyric Content'],
    setting__list_and_search: ['列表与搜索', '清單與搜尋', 'Lists & Search'],
    setting__network_and_open_api: ['网络与开放 API', '網路與開放 API', 'Network & Open API'],
    setting__storage: ['存储与缓存', '儲存與快取', 'Storage & Cache'],
    setting__listening_time: ['听歌时间', '聽歌時間', 'Listening Time'],
    setting__play: ['播放', '播放', 'Playback'],
    setting__source: ['音源', '音源', 'Music Sources'],
    setting__recommend: ['推荐', '推薦', 'Recommendations'],
    setting__download: ['下载', '下載', 'Download'],
    setting__hot_key: ['快捷键', '快速鍵', 'Shortcuts'],
    setting__play_detail: ['播放详情页', '播放詳情頁', 'Playback Detail Page'],
    setting__desktop_lyric: ['桌面歌词', '桌面歌詞', 'Desktop Lyric'],
  }
  const locales = ['zh-cn', 'zh-tw', 'en-us'].map(locale => JSON.parse(fs.readFileSync(path.join(root, `src/lang/${locale}.json`), 'utf8')))
  for (const [key, values] of Object.entries(expected)) {
    assert.deepEqual(locales.map(messages => messages[key]), values, key)
  }
})

test('settings help text only points at settings pages that still exist', () => {
  const retired = {
    'zh-cn': ['基本设置', '下载设置', '播放设置', '列表设置', '网络设置', '推荐设置', '快捷键设置', '音源设置', '播放详情页设置', '桌面歌词设置'],
    'zh-tw': ['基本設定', '下載設定', '播放設定', '清單設定', '網路設定', '推薦設定', '快速鍵設定', '音源設定', '播放詳情頁設定', '桌面歌詞設定'],
  }
  for (const [locale, names] of Object.entries(retired)) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, `src/lang/${locale}.json`), 'utf8'))
    const pattern = new RegExp(`「(?:[^」]*→ *)?(?:${names.join('|')})」`)
    const stale = Object.entries(messages).filter(([, value]) => pattern.test(value)).map(([key]) => key)
    assert.deepEqual(stale, [], `${locale} strings still name a retired settings page`)
  }
  const tips = ['zh-cn', 'zh-tw', 'en-us'].map(locale => JSON.parse(fs.readFileSync(path.join(root, `src/lang/${locale}.json`), 'utf8')).setting__play_statusbar_lyric_tip)
  assert.deepEqual(tips.map((tip, index) => tip.includes(['启动与窗口', '啟動與視窗', 'Startup & Window'][index])), [true, true, true])
})
