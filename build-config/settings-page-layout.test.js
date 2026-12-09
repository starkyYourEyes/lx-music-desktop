const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const test = require('node:test')
const babel = require('@babel/core')
const pug = require('pug')
const { parse } = require('@vue/compiler-sfc')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')

const readVue = relativePath => {
  const filename = path.join(root, relativePath)
  const source = fs.readFileSync(filename, 'utf8')
  const parsed = parse(source, { filename })
  assert.deepEqual(parsed.errors, [])
  return { filename, descriptor: parsed.descriptor }
}

const renderPugTemplate = relativePath => {
  const { filename, descriptor } = readVue(relativePath)
  assert(descriptor.template)
  assert.equal(descriptor.template.lang, 'pug')
  return pug.render(descriptor.template.content, { filename, pretty: true })
}

const loadVueComponent = (relativePath, mocks) => {
  const { filename, descriptor } = readVue(relativePath)
  assert(descriptor.script)
  const { code } = babel.transformSync(descriptor.script.content, {
    babelrc: false,
    configFile: false,
    filename: `${filename}.js`,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  const loadedModule = new Module(filename, module)
  loadedModule.filename = filename
  loadedModule.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalLoad = Module._load
  Module._load = (request, parent, isMain) => {
    if (Object.hasOwn(mocks, request)) return mocks[request]
    if (request.endsWith('.vue')) return {}
    return originalLoad(request, parent, isMain)
  }
  try {
    loadedModule._compile(code, filename)
  } finally {
    Module._load = originalLoad
  }
  return loadedModule.exports.default
}

const createComputed = getter => ({
  get value() { return getter() },
})

const getSettingsToc = () => {
  const component = loadVueComponent('src/renderer/views/Setting/index.vue', {
    '@renderer/store/performance': { requestPerformanceLeave: async() => true },
    '@common/utils/vueTools': {
      defineAsyncComponent: vue.defineAsyncComponent,
      computed: createComputed,
      nextTick: callback => callback(),
      ref: value => ({ value }),
      watch() {},
      onBeforeUnmount() {},
    },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@common/utils/vueRouter': { useRoute: () => ({ query: {} }), useRouter: () => ({}), onBeforeRouteLeave() {}, onBeforeRouteUpdate() {} },
  })
  return component.setup().tocList.value
}

const positionOf = (html, fragment) => {
  const position = html.indexOf(fragment)
  assert.notEqual(position, -1, `Expected rendered template to contain ${fragment}`)
  return position
}

const getSettingCardRoots = html => html
  .split(/\r?\n/)
  .flatMap(line => {
    const match = /^<([A-Za-z][\w-]*)\b/.exec(line)
    return match ? [match[1]] : []
  })
  .filter(tagName => tagName == 'dd' || tagName.startsWith('Setting'))

const loadSettingAppearance = (settingStore = {}) => loadVueComponent(
  'src/renderer/views/Setting/components/SettingAppearance.vue',
  {
    '@common/utils/vueTools': vue,
    '@common/utils/playBarLayout': loadTsModule(path.join(root, 'src/common/utils/playBarLayout.ts')),
    '@common/utils/backgroundTransparency': loadTsModule(path.join(root, 'src/common/utils/backgroundTransparency.ts')),
    '@renderer/store': {
      windowSizeList: [],
      userApi: { list: [], status: false, message: '' },
      isFullscreen: vue.ref(false),
      themeId: vue.ref('green'),
    },
    '@root/lang': { langList: [], useI18n: () => key => key },
    '@renderer/utils/ipc': {
      getSystemFonts: async() => [],
      getUserApiList: async() => [],
      sendSyncAction: async() => ({}),
    },
    '@renderer/utils/musicSdk/api-source-info': { __esModule: true, default: [] },
    '@renderer/core/player/timeoutStop': { useTimeout: () => ({ timeLabel: vue.ref('') }) },
    '@renderer/plugins/Dialog': { dialog: Object.assign(() => {}, { confirm: async() => false }) },
    '@renderer/store/setting': {
      appSetting: {
        'common.apiSource': '',
        'common.font': '',
        'common.playBarHeight': 74,
        'common.backgroundTransparency': 40,
        'theme.lightId': 'green',
        'theme.darkId': 'black',
        ...settingStore.appSetting,
      },
      updateSetting() {},
      setApiSource() {},
      ...settingStore,
    },
    '@renderer/store/utils': {
      getThemes() {},
      applyTheme() {},
      findTheme: () => undefined,
      buildBgUrl: value => value,
    },
  },
)

const loadSettingList = (settingStore = {}) => loadVueComponent(
  'src/renderer/views/Setting/components/SettingList.vue',
  {
    '@common/utils/vueTools': vue,
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/store/dislikeList': { dislikeRuleCount: { value: 0 } },
    '@renderer/store/setting': { appSetting: {}, updateSetting() {}, ...settingStore },
  },
)

test('List settings can change a remembered playback choice and restore confirmation', () => {
  const appSetting = vue.reactive({ 'list.isShowPlayListConfirm': false, 'list.isClickPlayList': true })
  const updates = []
  const component = loadSettingList({
    appSetting,
    updateSetting: patch => { updates.push(patch); Object.assign(appSetting, patch) },
  })
  const settings = component.setup()
  assert.equal(settings.doubleClickAction.value, 'switch')
  settings.updateDoubleClickAction('single')
  assert.equal(settings.doubleClickAction.value, 'single')
  assert.deepEqual(updates.at(-1), { 'list.isShowPlayListConfirm': false, 'list.isClickPlayList': false })
  settings.updateDoubleClickAction('ask')
  assert.equal(settings.doubleClickAction.value, 'ask')
  assert.equal(appSetting['list.isShowPlayListConfirm'], true)
  settings.updateDoubleClickAction('switch')
  assert.equal(settings.doubleClickAction.value, 'switch')
  assert.deepEqual(updates.at(-1), { 'list.isShowPlayListConfirm': false, 'list.isClickPlayList': true })

  const html = renderPugTemplate('src/renderer/views/Setting/components/SettingList.vue')
  assert.match(html, /:model-value="doubleClickAction"/)
  assert.match(html, /@update:model-value="updateDoubleClickAction"/)
})

test('search controls live on the Lists & Search page, not a top-level page', () => {
  const toc = getSettingsToc()
  assert.equal(toc.some(item => item.id == 'SettingSearch'), false)

  const searchHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingSearch.vue')
  assert.match(searchHtml, /^\s*<SettingGroup\b[^>]*title-id="search"/)

  const listHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingList.vue')
  assert.equal(Object.hasOwn(loadSettingList().components, 'SettingSearch'), true)
  assert(getSettingCardRoots(listHtml).includes('SettingSearch'))

  const appearanceHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingAppearance.vue')
  assert.equal(Object.hasOwn(loadSettingAppearance().components, 'SettingSearch'), false)
  assert.equal(getSettingCardRoots(appearanceHtml).includes('SettingSearch'), false)
})

test('Appearance settings exposes a bounded localized play bar height control', () => {
  const html = renderPugTemplate('src/renderer/views/Setting/components/SettingAppearance.vue')
  assert.match(html, /id="basic_playbar_height"/)
  assert.match(html, /type="range"/)
  assert.match(html, /step="1"/)
  assert.match(html, /PLAY_BAR_HEIGHT_MIN/)
  assert.match(html, /PLAY_BAR_HEIGHT_MAX/)
  assert.match(html, /type="number"/)
  assert.match(html, />px</)
  assert.equal((html.match(/aria-labelledby="basic_playbar_height"/g) ?? []).length, 2)

  const updates = []
  const component = loadSettingAppearance({ updateSetting: setting => updates.push(setting) })
  const { handlePlayBarHeightChange, playBarHeightInput } = component.setup()
  assert.equal(playBarHeightInput.value, 74)
  handlePlayBarHeightChange('80')
  assert.equal(playBarHeightInput.value, 74)
  handlePlayBarHeightChange({ target: { value: '55' } })
  assert.equal(playBarHeightInput.value, 56)
  handlePlayBarHeightChange('65.6')
  assert.equal(playBarHeightInput.value, 66)
  handlePlayBarHeightChange('invalid')
  assert.equal(playBarHeightInput.value, 74)
  assert.deepEqual(updates, [
    { 'common.playBarHeight': 74 },
    { 'common.playBarHeight': 56 },
    { 'common.playBarHeight': 66 },
    { 'common.playBarHeight': 74 },
  ])

  const labels = {
    'zh-cn.json': '播放栏高度',
    'zh-tw.json': '播放欄高度',
    'en-us.json': 'Playbar Height',
  }
  for (const [file, label] of Object.entries(labels)) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, 'src/lang', file), 'utf8'))
    assert.equal(messages.setting__basic_playbar_height, label)
  }
})

test('Appearance settings applies a pending background transparency only after confirmation', () => {
  const html = renderPugTemplate('src/renderer/views/Setting/components/SettingAppearance.vue')
  const source = fs.readFileSync(path.join(root, 'src/renderer/views/Setting/components/SettingAppearance.vue'), 'utf8')
  assert.match(html, /id="basic_background_transparency"/)
  assert.match(source, /common\.backgroundTransparency/)
  assert.match(html, /BACKGROUND_TRANSPARENCY_MIN/)
  assert.match(html, /BACKGROUND_TRANSPARENCY_MAX/)
  assert.match(html, /type="range"/)
  assert.match(html, /type="number"/)
  assert.match(html, />%</)
  assert.equal((html.match(/aria-labelledby="basic_background_transparency"/g) ?? []).length, 2)
  assert.match(html, /setting__basic_background_transparency_apply/)
  assert.match(html, /disabled="!hasPendingBackgroundTransparency"/)
  assert.match(html, /click="handleApplyBackgroundTransparency"/)

  const appliedSetting = vue.reactive({
    'common.apiSource': '',
    'common.font': '',
    'common.playBarHeight': 74,
    'common.backgroundTransparency': 40,
    'theme.lightId': 'green',
    'theme.darkId': 'black',
  })
  const calls = []
  const component = loadSettingAppearance({
    appSetting: appliedSetting,
    mergeSetting: setting => {
      calls.push(['merge', setting])
      Object.assign(appliedSetting, setting)
    },
    updateSetting: setting => calls.push(['update', setting]),
  })
  const {
    backgroundTransparencyInput,
    hasPendingBackgroundTransparency,
    handleBackgroundTransparencyChange,
    handleApplyBackgroundTransparency,
  } = component.setup()
  assert.equal(backgroundTransparencyInput.value, 40)
  assert.equal(hasPendingBackgroundTransparency.value, false)
  handleBackgroundTransparencyChange('101')
  assert.equal(backgroundTransparencyInput.value, 100)
  handleBackgroundTransparencyChange({ target: { value: '-1' } })
  assert.equal(backgroundTransparencyInput.value, 0)
  handleBackgroundTransparencyChange('42.6')
  assert.equal(backgroundTransparencyInput.value, 43)
  assert.equal(hasPendingBackgroundTransparency.value, true)
  assert.deepEqual(calls, [])

  handleApplyBackgroundTransparency()
  assert.deepEqual(calls, [
    ['merge', { 'common.backgroundTransparency': 43 }],
    ['update', { 'common.backgroundTransparency': 43 }],
  ])
  assert.equal(appliedSetting['common.backgroundTransparency'], 43)
  assert.equal(hasPendingBackgroundTransparency.value, false)

  const labels = {
    'zh-cn.json': ['背景透明度', '应用'],
    'zh-tw.json': ['背景透明度', '套用'],
    'en-us.json': ['Background Transparency', 'Apply'],
  }
  for (const [file, expected] of Object.entries(labels)) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, 'src/lang', file), 'utf8'))
    assert.deepEqual([
      messages.setting__basic_background_transparency,
      messages.setting__basic_background_transparency_apply,
    ], expected)
  }
})

test('Appearance settings exposes persistent sidebar navigation preferences', () => {
  const html = renderPugTemplate('src/renderer/views/Setting/components/SettingAppearance.vue')
  assert.match(html, /id="basic_sidebar"/)
  assert.match(html, /id="setting_basic_sidebar_show_scrollbar"/)
  assert.match(html, /common\.isShowSidebarScrollbar/)
  assert.match(html, /common\.sidebarSettingLocation/)
  assert.match(html, /options="sidebarSettingLocationOptions"/)
  const source = fs.readFileSync(path.join(root, 'src/renderer/views/Setting/components/SettingAppearance.vue'), 'utf8')
  assert.match(source, /value: 'bottom'/)
  assert.match(source, /value: 'accountMenu'/)
  assert.match(html, /name="setting_basic_sidebar_setting_location"/)

  const defaults = loadTsModule(path.join(root, 'src/common/defaultSetting.ts'), {
    './performance/featurePolicy': loadTsModule(path.join(__dirname, '../src/common/performance/featurePolicy.ts')),
    './constants': { RECOMMEND_HOME_SECTION_IDS: [] },
    './projectIdentity': { PROJECT_IDENTITY: { defaultWebdavUrl: '' } },
    './utils/playBarLayout': { PLAY_BAR_HEIGHT_DEFAULT: 74 },
    './utils/backgroundTransparency': { BACKGROUND_TRANSPARENCY_DEFAULT: 40 },
  }).default
  assert.equal(defaults['common.isShowSidebarScrollbar'], true)
  assert.equal(defaults['common.sidebarSettingLocation'], 'bottom')

  const expectedLabels = {
    'zh-cn.json': ['侧栏', '显示侧栏滚动条', '设置入口位置', '侧栏底部', '用户头像菜单'],
    'zh-tw.json': ['側欄', '顯示側欄捲動列', '設定入口位置', '側欄底部', '使用者頭像選單'],
    'en-us.json': ['Sidebar', 'Show sidebar scrollbar', 'Settings entry location', 'Sidebar bottom', 'Account menu'],
  }
  const keys = [
    'setting__basic_sidebar',
    'setting__basic_sidebar_show_scrollbar',
    'setting__basic_sidebar_setting_location',
    'setting__basic_sidebar_setting_location_bottom',
    'setting__basic_sidebar_setting_location_account_menu',
  ]
  for (const [file, labels] of Object.entries(expectedLabels)) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, 'src/lang', file), 'utf8'))
    assert.deepEqual(keys.map(key => messages[key]), labels)
  }
})

const loadSettingStorage = () => loadVueComponent(
  'src/renderer/views/Setting/components/SettingStorage.vue',
  {
    '@common/utils/vueTools': {
      computed: createComputed,
      ref: value => ({ value }),
    },
    '@renderer/utils/ipc': {
      clearAudioCache: async() => {},
      clearCache() {},
      clearLyricEdited() {},
      clearLyricRaw() {},
      clearMusicUrl() {},
      clearOtherSource() {},
      getAudioCacheStats: async() => ({ completeCount: 0, partialCount: 0, storedBytes: 0, maxBytes: 2048 * 1024 * 1024 }),
      getCacheSize: async() => 0,
      getLyricEditedCount: async() => 0,
      getLyricRawCount: async() => 0,
      getMusicUrlCount: async() => 0,
      getOtherSourceCount: async() => 0,
      openDirInExplorer() {},
      getWebDAVCredentialStatus: async() => ({ configured: false, usernameHint: null, persistence: 'missing' }),
      removeWebDAVCredentials: async() => {},
      setWebDAVCredentials: async() => {},
      testWebDAV: async() => {},
    },
    '@common/utils/common': { sizeFormate: () => '0 B' },
    '@renderer/plugins/Dialog': { dialog: Object.assign(() => {}, { confirm: async() => false }) },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
  },
)

test('ODC controls are the final Lists & Search card and list cleanup is not exposed', () => {
  const toc = getSettingsToc()
  assert.equal(toc.some(item => item.id == 'SettingOdc'), false)

  const odcHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingOdc.vue')
  assert.match(odcHtml, /^\s*<SettingGroup\b[^>]*title-id="odc"/)

  const listHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingList.vue')
  assert.equal(Object.hasOwn(loadSettingList().components, 'SettingOdc'), true)
  assert.equal(getSettingCardRoots(listHtml).at(-1), 'SettingOdc')

  const storageHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingStorage.vue')
  assert.doesNotMatch(storageHtml, /setting__other_listdata/)
  assert.equal(Object.hasOwn(loadSettingStorage().setup(), 'handleClearListData'), false)
})

test('Local Music/WebDAV owns the connection card between folders and source settings', () => {
  const toc = getSettingsToc()
  assert.equal(
    toc.find(item => item.id == 'SettingLocalMusic').title,
    'setting__local_music_webdav',
  )

  const localMusicHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingLocalMusic.vue')
  const folderPosition = positionOf(localMusicHtml, 'title-id="local_music_dirs"')
  const connectionPosition = positionOf(localMusicHtml, '<SettingWebDAV>')
  const sourcePosition = positionOf(localMusicHtml, 'title-id="local_music_webdav"')
  assert(folderPosition < connectionPosition && connectionPosition < sourcePosition)

  const webDAVHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingWebDAV.vue')
  assert.match(webDAVHtml, /^\s*<SettingGroup\b[^>]*title="WebDAV 音乐"[^>]*title-id="local_music_webdav_connection"/)
  assert.match(webDAVHtml, /id="setting_webdav_auto_refresh"/)

  const storageHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingStorage.vue')
  assert.doesNotMatch(storageHtml, /other_webdav|setting_webdav_auto_refresh/)

  const locales = [
    ['zh-cn.json', '本地音乐/WebDAV'],
    ['zh-tw.json', '本地音樂/WebDAV'],
    ['en-us.json', 'Local Music/WebDAV'],
  ]
  for (const [file, expected] of locales) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, 'src/lang', file), 'utf8'))
    assert.equal(messages.setting__local_music_webdav, expected)
  }
})

test('Listening Time renders seven horizontal duration rows and a scrollable play-count ranking', () => {
  const { descriptor } = readVue('src/renderer/views/Setting/components/SettingListeningTime.vue')
  const template = descriptor.template.content
  const styles = descriptor.styles.map(style => style.content).join('\n')

  assert.match(template, /v-for="item in weekItems"/)
  assert.match(template, /\$style\.weekRow/)
  assert.match(template, /width:\s*`\$\{item\.width\}%`/)
  assert.match(template, /item\.duration/)
  assert.doesNotMatch(template, /height:\s*item\.height/)
  assert.match(template, /song\.rank/)
  assert.match(template, /播放.*song\.playCount.*次/)
  assert.doesNotMatch(template, /song\.time/)
  assert.match(styles, /\.songList\s*\{[^}]*height:\s*420px;/s)
  assert.match(styles, /\.songList\s*\{[^}]*overflow-y:\s*auto;/s)
})

test('Play and Storage settings expose audio cache controls with localized strings in all locales', () => {
  const playHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingPlay.vue')
  assert.match(playHtml, /id="play_audio_cache"/)
  assert.match(playHtml, /id="setting_player_audio_cache_enable"/)
  assert.match(playHtml, /player\.audioCache\.enable/)
  assert.match(playHtml, /id="setting_player_audio_cache_only_my_lists"/)
  assert.match(playHtml, /player\.audioCache\.onlyMyLists/)
  assert(
    positionOf(playHtml, 'id="setting_player_audio_cache_enable"') <
      positionOf(playHtml, 'id="setting_player_audio_cache_only_my_lists"'),
    'Only-my-lists option must follow the audio cache switch',
  )
  assert.match(playHtml, /player\.audioCache\.dir/)
  assert.match(playHtml, /handleChangeAudioCacheDir/)
  assert.match(playHtml, /handleResetAudioCacheDir/)
  assert.match(playHtml, /player\.audioCache\.maxSizeMb/)
  assert.match(playHtml, /id="setting_player_audio_cache_auto_archive"/)
  assert.match(playHtml, /player\.audioCache\.autoArchiveDownload/)

  const storageHtml = renderPugTemplate('src/renderer/views/Setting/components/SettingStorage.vue')
  assert.match(storageHtml, /id="other_audio_cache"/)
  assert.match(storageHtml, /setting__other_audio_cache_clear_btn/)

  const requiredKeys = [
    'setting__play_audio_cache',
    'setting__play_audio_cache_enable',
    'setting__play_audio_cache_enable_tip',
    'setting__play_audio_cache_only_my_lists',
    'setting__play_audio_cache_only_my_lists_tip',
    'setting__play_audio_cache_dir_label',
    'setting__play_audio_cache_dir_open_label',
    'setting__play_audio_cache_dir_change_btn',
    'setting__play_audio_cache_dir_reset_btn',
    'setting__play_audio_cache_select_dir',
    'setting__play_audio_cache_max_size',
    'setting__play_audio_cache_auto_archive',
    'setting__play_audio_cache_auto_archive_tip',
    'setting__other_audio_cache',
    'setting__other_audio_cache_tip',
    'setting__other_audio_cache_size_label',
    'setting__other_audio_cache_count_label',
    'setting__other_audio_cache_clear_btn',
    'setting__other_audio_cache_clear_tip_confirm',
  ]
  for (const file of ['zh-cn.json', 'zh-tw.json', 'en-us.json']) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, 'src/lang', file), 'utf8'))
    for (const key of requiredKeys) {
      assert.equal(typeof messages[key], 'string', `Missing ${key} in ${file}`)
      assert.ok(messages[key].trim().length > 0, `Empty ${key} in ${file}`)
    }
  }
})

const loadSettingPlaySetup = appSetting => {
  const component = loadVueComponent('src/renderer/views/Setting/components/SettingPlay.vue', {
    '@common/utils/vueTools': { ...vue, onBeforeUnmount() {} },
    '@renderer/plugins/player': { hasInitedAdvancedAudioFeatures: () => false, setMediaDeviceId: async() => {} },
    '@renderer/plugins/Dialog': { dialog: Object.assign(async() => {}, { confirm: async() => false }) },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/store/setting': { appSetting, saveMediaDeviceId() {}, updateSetting() {} },
    '@renderer/core/player/timeoutStop': { useTimeout: () => ({ timeLabel: vue.ref('') }) },
    '@renderer/core/music/utils': { TRY_QUALITYS_LIST: ['320k'] },
    '@renderer/utils/ipc': {
      getAudioCacheStats: async() => null,
      openDirInExplorer: async() => {},
      showSelectDialog: async() => ({ canceled: true, filePaths: [] }),
    },
  })
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { enumerateDevices: async() => [], addEventListener() {}, removeEventListener() {} } },
  })
  try {
    return component.setup()
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor)
    else delete globalThis.navigator
  }
}

test('Play settings keeps showing a saved audio cache size that is no longer offered', () => {
  const appSetting = vue.reactive({
    'player.audioCache.maxSizeMb': 512,
    'player.audioCache.dir': '',
    'player.mediaDeviceId': 'default',
    'player.isMaxOutputChannelCount': false,
  })
  const state = loadSettingPlaySetup(appSetting)
  const sizes = () => vue.unref(state.audioCacheSizeOptions).map(option => [option.value, option.label])

  // 512 MB is no longer offered, but a profile that saved it must still see what it prunes at.
  assert.deepEqual(sizes()[0], [512, '512 MB'])
  assert.equal(vue.unref(state.audioCacheSizeOptions)[0].id, 'setting_play_audio_cache_size_512')

  appSetting['player.audioCache.maxSizeMb'] = 3000
  assert.deepEqual(sizes().slice(0, 3), [[1024, '1 GB'], [2048, '2 GB'], [3000, '3000 MB']])

  appSetting['player.audioCache.maxSizeMb'] = 2048
  assert.deepEqual(sizes(), [
    [1024, '1 GB'], [2048, '2 GB'], [5120, '5 GB'], [10240, '10 GB'], [20480, '20 GB'], [51200, '50 GB'],
  ])
})

test('settings page padding reset leaves group cards alone and path style exists', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/views/Setting/index.vue'), 'utf8')
  assert.match(source, /&:not\(\.setting-group\) > div\s*\{\s*padding:\s*0;?\s*\}/)
  assert(!/^\s*> div\s*\{\s*padding:\s*0/m.test(source), 'unconditional dd > div padding reset must be gone')
  assert.match(source, /\.setting-path\s*\{/)
})
