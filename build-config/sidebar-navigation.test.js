const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { compileStyleAsync, parse } = require('@vue/compiler-sfc')
const vue = require('vue')
const { createRenderer, createSSRApp, h, nextTick, reactive, ref } = vue
const { renderToString } = require('@vue/server-renderer')
const less = require('less')
const postcss = require('postcss')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const navBarPath = path.join(root, 'src/renderer/components/layout/Aside/NavBar.vue')
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })
const createNode = type => ({ type, props: {}, children: [], parent: null })
const renderer = createRenderer({
  createElement: createNode,
  createText: text => ({ type: '#text', text, parent: null }),
  createComment: text => ({ type: '#comment', text, parent: null }),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.children = [{ type: '#text', text, parent: node }] },
  patchProp: (node, key, previous, value) => { node.props[key] = value },
  insert: (node, parent, anchor) => {
    node.parent = parent
    if (anchor) parent.children.splice(parent.children.indexOf(anchor), 0, node)
    else parent.children.push(node)
  },
  remove: node => node.parent?.children.splice(node.parent.children.indexOf(node), 1),
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1],
})

const findNode = (node, predicate) => {
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const match = findNode(child, predicate)
    if (match) return match
  }
  return null
}

class RendererAliasFileManager extends less.FileManager {
  supports(filename) {
    return filename.startsWith('@renderer/')
  }

  loadFile(filename, currentDirectory, options, environment) {
    return super.loadFile(
      path.join(root, 'src/renderer', filename.slice('@renderer/'.length)),
      '',
      options,
      environment,
    )
  }
}

const compileNavBarStyle = async() => {
  const source = fs.readFileSync(navBarPath, 'utf8')
  const { descriptor, errors } = parse(source, { filename: navBarPath })
  assert.deepEqual(errors, [])
  const style = descriptor.styles.find(block => block.module)
  assert.ok(style)
  const result = await compileStyleAsync({
    filename: navBarPath,
    source: style.content,
    id: 'data-v-sidebar-navigation',
    modules: true,
    preprocessLang: style.lang,
    preprocessOptions: {
      plugins: [{ install(_, manager) { manager.addFileManager(new RendererAliasFileManager()) } }],
    },
  })
  assert.deepEqual(result.errors, [])
  return { modules: result.modules, stylesheet: postcss.parse(result.code) }
}

const renderNavBar = async(settingOverrides = {}, route = { path: '/recommend', meta: { name: 'Recommend' }, query: {} }) => {
  const appSetting = reactive({
    'download.enable': true,
    'common.isShowSidebarScrollbar': true,
    'common.sidebarSettingLocation': 'bottom',
    ...settingOverrides,
  })
  const NavBar = loadVueSfc(navBarPath, {
    '@common/performance/featurePolicy': loadTsModule(path.join(root, 'src/common/performance/featurePolicy.ts')),
    '@renderer/store/setting': { appSetting },
    '@root/lang': { useI18n: () => key => key },
    '@common/utils/vueTools': require('vue'),
    '@common/utils/vueRouter': { useRoute: () => route },
    '@common/constants': { LIST_IDS: { LOVE: 'love' } },
    '@renderer/assets/images/providers/netease-music.svg': 'netease.svg',
    '@renderer/assets/images/providers/qq-music.svg': 'qq.svg',
    '@renderer/assets/images/providers/kugou-music.svg': 'kugou.svg',
    '@renderer/views/List/MyList/index.vue': {
      props: ['listId'],
      setup: props => () => h('div', { 'data-active-playlist': props.listId }),
    },
  }).default
  const RouterLink = {
    props: ['to'],
    setup: (props, { slots }) => () => h('a', { href: props.to }, slots.default?.()),
  }
  const app = createSSRApp({ render: () => h(NavBar) })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$route = route
  app.component('RouterLink', RouterLink)
  return renderToString(app)
}

test('main navigation scrolls while the bottom Settings region stays fixed', async() => {
  const { modules, stylesheet } = await compileNavBarStyle()
  const declarationsFor = className => {
    const declarations = {}
    stylesheet.walkRules(`.${modules[className]}`, rule => {
      rule.walkDecls(declaration => { declarations[declaration.prop] = declaration.value })
    })
    return declarations
  }

  assert.deepEqual(declarationsFor('mainMenus'), {
    flex: '0 1 auto',
    'min-height': '0',
    'overflow-y': 'auto',
  })
  assert.equal(declarationsFor('bottomMenus').flex, 'none')

  const hiddenRule = stylesheet.nodes.find(node =>
    node.type == 'rule' && node.selector.endsWith(`.${modules.scrollbarHidden}::-webkit-scrollbar`))
  assert.ok(hiddenRule)
  assert.equal(
    hiddenRule.selector,
    `.${modules.mainMenus}.${modules.scrollbarHidden}::-webkit-scrollbar`,
    'the hidden rule must outrank the later global .scroll scrollbar rule',
  )
  assert.equal(
    Object.fromEntries(hiddenRule.nodes.map(node => [node.prop, node.value])).width,
    '0',
  )
})

test('navigation renders one Settings entry and toggles only scrollbar visuals', async() => {
  const bottom = await renderNavBar()
  assert.match(bottom, /class="scroll mainMenus"/)
  assert.match(bottom, /href="\/setting"/)

  const accountMenu = await renderNavBar({ 'common.sidebarSettingLocation': 'accountMenu' })
  assert.doesNotMatch(accountMenu, /href="\/setting"/)

  const invalid = await renderNavBar({ 'common.sidebarSettingLocation': 'invalid' })
  assert.match(invalid, /href="\/setting"/)

  const hidden = await renderNavBar({ 'common.isShowSidebarScrollbar': false })
  assert.match(hidden, /class="scroll mainMenus scrollbarHidden"/)
})

test('navigation delegates playlist selection without duplicating the fixed Favorites entry', async() => {
  const favorites = await renderNavBar({}, { path: '/list', meta: { name: 'List' }, query: { id: 'love' } })
  assert.doesNotMatch(favorites, /href="\/list\?id=love"/)
  assert.doesNotMatch(favorites, />sidebar_favorites<\/span>/)
  assert.match(favorites, /data-active-playlist="love"/)
  const custom = await renderNavBar({}, { path: '/list', meta: { name: 'List' }, query: { id: 'custom' } })
  assert.doesNotMatch(custom, /href="\/list\?id=love"[^>]*class="[^"]*active[^"]*"/)
  assert.match(custom, /data-active-playlist="custom"/)
  const otherPage = await renderNavBar({}, { path: '/recommend', meta: { name: 'Recommend' }, query: { id: 'remote-list' } })
  assert.match(otherPage, /data-active-playlist(?:="")?>/)
})

test('left window controls keep the avatar and account-menu Settings action navigates', async() => {
  const asidePath = path.join(root, 'src/renderer/components/layout/Aside/index.vue')
  const pushes = []
  const listeners = new Map()
  global.window = {
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: name => listeners.delete(name),
    dispatchEvent() {},
  }
  const appSetting = reactive({
    'common.controlBtnPosition': 'left',
    'common.sidebarSettingLocation': 'accountMenu',
  })
  const ControlBtns = { render: () => h('div', { 'data-test': 'window-controls' }) }
  const NavBar = { render: () => h('div', { 'data-test': 'navigation' }) }
  const Transition = {
    inheritAttrs: false,
    props: ['enterActiveClass', 'leaveActiveClass'],
    setup: (props, { slots }) => () => slots.default?.(),
  }
  const Aside = loadVueSfc(asidePath, {
    '@common/performance/featurePolicy': loadTsModule(path.join(root, 'src/common/performance/featurePolicy.ts')),
    '@common/utils/sidebarFontSize': loadTsModule(path.join(root, 'src/common/utils/sidebarFontSize.ts')),
    '@renderer/store/platformPlaylists/action': { refreshPlatformUserPlaylists: async() => {} },
    vue: { ...vue, Transition },
    '@common/utils/vueTools': vue,
    '@common/utils/vueRouter': {
      useRoute: () => ({ path: '/recommend' }),
      useRouter: () => ({ push: route => { pushes.push(route); return Promise.resolve() } }),
    },
    '@renderer/store': { isFullscreen: ref(false) },
    '@renderer/store/setting': { appSetting },
    '@renderer/store/netease': {
      initNeteaseAccount: async() => {},
      isLoggedIn: ref(false),
      logoutNeteaseAccount: async() => {},
      profile: ref(null),
    },
    '@renderer/store/qqMusic': {
      initQQMusicAccount: async() => {},
      isLoggedIn: ref(false),
      logoutQQMusicAccount: async() => {},
      profile: ref(null),
    },
    '@renderer/store/kugouMusic': {
      initKugouMusicAccount: async() => {},
      isLoggedIn: ref(false),
      logoutKugouMusicAccount: async() => {},
      profile: ref(null),
    },
    './ControlBtns.vue': ControlBtns,
    './NavBar.vue': NavBar,
  }).default
  const app = renderer.createApp({ render: () => h(Aside) })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = key => key
  const container = createNode('#root')
  app.mount(container)

  const aside = findNode(container, node => node.props?.style?.['--sidebar-scale'])
  assert.equal(aside.props.style['--sidebar-navigation-font-size'], '13px')
  appSetting['common.sidebarNavigationFontSize'] = 18
  appSetting['common.sidebarTitleFontSize'] = 16
  appSetting['common.sidebarPlaylistFontSize'] = 20
  appSetting['list.myListSidebarScale'] = 130
  await nextTick()
  assert.equal(aside.props.style['--sidebar-navigation-font-size'], '18px')
  assert.equal(aside.props.style['--sidebar-title-font-size'], '16px')
  assert.equal(aside.props.style['--sidebar-playlist-font-size'], '20px')

  assert.ok(findNode(container, node => node.props?.['data-test'] == 'window-controls'))
  const avatar = findNode(container, node =>
    node.type == 'button' && node.props?.['aria-label'] == 'LX Music')
  assert.ok(avatar)
  avatar.props.onClick()
  await nextTick()

  let settingsAction = findNode(container, node =>
    String(node.props?.class ?? '').split(' ').includes('settingsAction'))
  assert.ok(settingsAction)
  appSetting['common.sidebarSettingLocation'] = 'bottom'
  await nextTick()
  assert.equal(findNode(container, node =>
    String(node.props?.class ?? '').split(' ').includes('settingsAction')), null)

  appSetting['common.sidebarSettingLocation'] = 'accountMenu'
  await nextTick()
  settingsAction = findNode(container, node =>
    String(node.props?.class ?? '').split(' ').includes('settingsAction'))
  assert.ok(settingsAction)
  settingsAction.props.onClick()
  await nextTick()
  assert.deepEqual(pushes, ['/setting'])
  assert.equal(findNode(container, node =>
    String(node.props?.class ?? '').split(' ').includes('settingsAction')), null)

  app.unmount()
  assert.equal(listeners.size, 0)
})

test('account avatar displays the first logged-in enabled platform in menu order and falls back on error', async() => {
  const asidePath = path.join(root, 'src/renderer/components/layout/Aside/index.vue')
  const listeners = new Map()
  global.window = {
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: name => listeners.delete(name),
    dispatchEvent() {},
  }
  const appSetting = reactive({
    'common.controlBtnPosition': 'right',
    'common.sidebarSettingLocation': 'bottom',
  })
  const qqIsLoggedIn = ref(false)
  const qqProfile = ref(null)
  const neteaseIsLoggedIn = ref(false)
  const neteaseProfile = ref(null)
  const kugouIsLoggedIn = ref(false)
  const kugouProfile = ref(null)
  const ControlBtns = { render: () => h('div') }
  const NavBar = { render: () => h('div') }
  const Transition = {
    inheritAttrs: false,
    props: ['enterActiveClass', 'leaveActiveClass'],
    setup: (props, { slots }) => () => slots.default?.(),
  }
  const Aside = loadVueSfc(asidePath, {
    '@common/performance/featurePolicy': loadTsModule(path.join(root, 'src/common/performance/featurePolicy.ts')),
    '@common/utils/sidebarFontSize': loadTsModule(path.join(root, 'src/common/utils/sidebarFontSize.ts')),
    '@renderer/store/platformPlaylists/action': { refreshPlatformUserPlaylists: async() => {} },
    vue: { ...vue, Transition },
    '@common/utils/vueTools': vue,
    '@common/utils/vueRouter': {
      useRoute: () => ({ path: '/recommend' }),
      useRouter: () => ({ push: () => Promise.resolve() }),
    },
    '@renderer/store': { isFullscreen: ref(false) },
    '@renderer/store/setting': { appSetting },
    '@renderer/store/netease': {
      initNeteaseAccount: async() => {},
      isLoggedIn: neteaseIsLoggedIn,
      logoutNeteaseAccount: async() => {},
      profile: neteaseProfile,
      accountStatus: ref({ isLoggedIn: false, profile: null }),
    },
    '@renderer/store/qqMusic': {
      initQQMusicAccount: async() => {},
      isLoggedIn: qqIsLoggedIn,
      logoutQQMusicAccount: async() => {},
      profile: qqProfile,
      accountStatus: ref({ isLoggedIn: false, profile: null }),
    },
    '@renderer/store/kugouMusic': {
      initKugouMusicAccount: async() => {},
      isLoggedIn: kugouIsLoggedIn,
      logoutKugouMusicAccount: async() => {},
      profile: kugouProfile,
      accountStatus: ref({ isLoggedIn: false, profile: null }),
    },
    './ControlBtns.vue': ControlBtns,
    './NavBar.vue': NavBar,
  }).default

  const app = renderer.createApp({ render: () => h(Aside) })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = key => key
  const container = createNode('#root')
  app.mount(container)

  const getLogoButton = () => findNode(container, node =>
    node.type == 'button' && String(node.props?.class ?? '').split(' ').includes('logo'))
  const getAvatarImg = () => findNode(getLogoButton(), node => node.type == 'img')

  // Logged out -> L X
  assert.equal(getLogoButton().props['aria-label'], 'LX Music')
  assert.equal(getAvatarImg(), null)

  // Only KuGou logged in -> KuGou avatar (with {size} normalized)
  kugouIsLoggedIn.value = true
  kugouProfile.value = { userId: '3', nickname: 'KugouUser', avatarUrl: 'https://img.kugou.com/{size}/kg.jpg' }
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'KugouUser')
  assert.equal(getAvatarImg().props.src, 'https://img.kugou.com/240/kg.jpg')

  // NetEase + KuGou logged in -> NetEase comes before KuGou
  neteaseIsLoggedIn.value = true
  neteaseProfile.value = { userId: 2, nickname: 'NeteaseUser', avatarUrl: 'https://p1.music.126.net/wy.jpg' }
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'NeteaseUser')
  assert.equal(getAvatarImg().props.src, 'https://p1.music.126.net/wy.jpg')

  // QQ + NetEase + KuGou logged in -> QQ comes first
  qqIsLoggedIn.value = true
  qqProfile.value = { uin: 'o00123456', nickname: 'QQ 音乐账号' }
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'QQ 音乐账号')
  assert.equal(getAvatarImg().props.src, 'https://q.qlogo.cn/g?b=qq&nk=123456&s=640')

  // Disabling QQ feature hides it from avatar priority -> NetEase
  appSetting['performance.features.qqRecommend'] = 'off'
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'NeteaseUser')
  assert.equal(getAvatarImg().props.src, 'https://p1.music.126.net/wy.jpg')

  // Re-enabling QQ restores QQ as first
  appSetting['performance.features.qqRecommend'] = 'onDemand'
  await nextTick()
  assert.equal(getAvatarImg().props.src, 'https://q.qlogo.cn/g?b=qq&nk=123456&s=640')

  // Avatar load error cascades through remaining logged-in platforms, then L X
  getAvatarImg().props.onError()
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'NeteaseUser')
  assert.equal(getAvatarImg().props.src, 'https://p1.music.126.net/wy.jpg')

  getAvatarImg().props.onError()
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'KugouUser')
  assert.equal(getAvatarImg().props.src, 'https://img.kugou.com/240/kg.jpg')

  getAvatarImg().props.onError()
  await nextTick()
  assert.equal(getAvatarImg(), null)
  assert.equal(getLogoButton().props['aria-label'], 'QQ 音乐账号')

  // Logging out of QQ and logging back in resets the failed avatar state
  qqIsLoggedIn.value = false
  qqProfile.value = null
  await nextTick()
  assert.equal(getAvatarImg().props.src, 'https://p1.music.126.net/wy.jpg')

  qqIsLoggedIn.value = true
  qqProfile.value = { uin: 'o00123456', nickname: 'QQ 音乐账号' }
  await nextTick()
  assert.equal(getAvatarImg().props.src, 'https://q.qlogo.cn/g?b=qq&nk=123456&s=640')

  // Logging out of QQ and NetEase leaves only KuGou
  qqIsLoggedIn.value = false
  qqProfile.value = null
  neteaseIsLoggedIn.value = false
  neteaseProfile.value = null
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'KugouUser')
  assert.equal(getAvatarImg().props.src, 'https://img.kugou.com/240/kg.jpg')

  // Logging out of all platforms restores L X
  kugouIsLoggedIn.value = false
  kugouProfile.value = null
  await nextTick()
  assert.equal(getLogoButton().props['aria-label'], 'LX Music')
  assert.equal(getAvatarImg(), null)

  // Online status dots reflect active logged-in platforms and hide when all providers are disabled
  const hasClass = (node, name) => String(node.props?.class ?? '').split(' ').includes(name)
  const getText = node => (node.children ?? []).map(child => child.type == '#text' ? child.text : getText(child)).join('')
  assert.equal(getText(findNode(getLogoButton(), node => hasClass(node, 'accountName'))), 'LX Music')
  assert.equal(getText(findNode(getLogoButton(), node => hasClass(node, 'statusText'))).trim(), 'kugou_account_logged_out')

  qqIsLoggedIn.value = true
  qqProfile.value = { uin: 'o00123456', nickname: 'QQUser' }
  neteaseIsLoggedIn.value = true
  neteaseProfile.value = { userId: 2, nickname: 'NeteaseUser', avatarUrl: 'https://p1.music.126.net/wy.jpg' }
  await nextTick()
  assert.equal(getText(findNode(getLogoButton(), node => hasClass(node, 'accountName'))), 'QQUser')
  assert.ok(findNode(getLogoButton(), node => hasClass(node, 'dot_qq')))
  assert.ok(findNode(getLogoButton(), node => hasClass(node, 'dot_netease')))
  assert.equal(findNode(getLogoButton(), node => hasClass(node, 'dot_kugou')), null)
  assert.equal(getText(findNode(getLogoButton(), node => hasClass(node, 'statusText'))).trim(), 'kugou_account_logged_in 2')

  appSetting['performance.features.qqRecommend'] = 'off'
  appSetting['performance.features.neteaseRecommend'] = 'off'
  appSetting['performance.features.kugouRecommend'] = 'off'
  await nextTick()
  assert.equal(findNode(getLogoButton(), node => hasClass(node, 'accountStatus')), null)

  const asideSource = fs.readFileSync(asidePath, 'utf8')
  assert.doesNotMatch(asideSource, /backdrop-filter/, 'profile bar should avoid extra GPU backdrop-filter layers')

  app.unmount()
  assert.equal(listeners.size, 0)
})

test('provider segmented capsule adapts columns to 3, 2, 1, and 0 enabled providers', async() => {
  const three = await renderNavBar()
  assert.match(three, /--provider-cols:3/)
  assert.doesNotMatch(three, /class="providerLabel"/)

  const two = await renderNavBar({ 'performance.features.kugouRecommend': 'off' })
  assert.match(two, /--provider-cols:2/)
  assert.match(two, /class="providerLabel">platform_playlist__provider_netease<\/span>/)
  assert.match(two, /class="providerLabel">platform_playlist__provider_qq_music<\/span>/)

  const one = await renderNavBar({
    'performance.features.qqRecommend': 'off',
    'performance.features.kugouRecommend': 'off',
  })
  assert.match(one, /--provider-cols:1/)
  assert.match(one, /class="providerLabel">platform_playlist__provider_netease<\/span>/)

  const zero = await renderNavBar({
    'performance.features.neteaseRecommend': 'off',
    'performance.features.qqRecommend': 'off',
    'performance.features.kugouRecommend': 'off',
  })
  assert.doesNotMatch(zero, /class="list providers"/)
})
