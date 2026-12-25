const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { compileStyleAsync, parse } = require('@vue/compiler-sfc')
const { createRenderer, createSSRApp, h, nextTick, ref } = require('vue')
const { renderToString } = require('@vue/server-renderer')
const less = require('less')
const postcss = require('postcss')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const root = path.resolve(__dirname, '..')
const modernBarPath = path.join(root, 'src/renderer/components/layout/PlayBar/ModernBar.vue')
const globalStylePath = path.join(root, 'src/renderer/assets/styles/index.less')
const styleProxy = new Proxy({}, { get: (_, property) => String(property) })
const emptyComponent = { render: () => null }
const loadPlayBarLayout = () => loadTsModule(path.join(root, 'src/common/utils/playBarLayout.ts'))

const createState = ({ quality = null, notice = '', status = '' } = {}) => ({
  musicInfo: ref({ name: 'Copyable Song', singer: 'Copyable Singer', pic: null }),
  currentPlaybackQuality: ref(quality),
  playbackNotice: ref(notice),
  status: ref(status),
  isShowPlayerDetail: ref(false),
  isShowPlayQueue: ref(false),
  playMusicInfo: { listId: null, musicInfo: null },
})

const loadModernBar = (state, clipboardCalls) => loadVueSfc(modernBarPath, {
  '@common/utils/vueTools': require('vue'),
  '@common/utils/vueRouter': { useRouter: () => ({ push() {} }) },
  '@common/utils/electron': { clipboardWriteText: value => clipboardCalls.push(value) },
  './ControlBtns.vue': { render: () => h('control-btns') },
  './PartyBtn.vue': emptyComponent,
  './PlayProgress.vue': emptyComponent,
  './SeekLine.vue': { props: ['inline'], render: () => h('seek-line') },
  './TransportControls.vue': (_, { slots }) => h('transport-controls', [slots.before(), slots.after()]),
  '@renderer/utils/compositions/useLocatePlaying': { __esModule: true, default: () => ({ locatePlaying() {} }) },
  '@renderer/utils/compositions/usePlayProgress': () => ({
    nowPlayTimeStr: ref('00:00'),
    maxPlayTimeStr: ref('00:00'),
  }),
  '@renderer/store/player/state': state,
  '@renderer/store/setting': { appSetting: { 'common.playBarHeight': 74 } },
  '@renderer/store/player/action': { setMusicInfo() {}, setShowPlayerDetail() {}, setShowPlayQueue() {} },
  '@renderer/core/player': { playNext() {} },
  '@renderer/store/privateFm/state': { isPrivateFmMode: ref(false) },
  '@renderer/utils/ipc': { trashNeteasePrivateFmMusic: async() => {} },
  '@common/utils/playBarLayout': loadPlayBarLayout(),
}).default

const configureApp = app => {
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = key => key
  app.component('SvgIcon', emptyComponent)
  app.component('CommonPlayTime', emptyComponent)
  return app
}

const renderPlayBar = async({ quality, progressStyle }) => {
  const clipboardCalls = []
  const state = createState({ quality })
  const ModernBar = loadModernBar(state, clipboardCalls)
  const app = configureApp(createSSRApp({ render: () => h(ModernBar, { progressStyle }) }))
  return { html: await renderToString(app), clipboardCalls, ModernBar, state }
}

const createNode = type => ({ type, props: {}, children: [], parent: null })
const createPlayBarMount = ({ quality = 'flac', notice, status, progressStyle = 'full' } = {}) => {
  const clipboardCalls = []
  const state = createState({ quality, notice, status })
  const ModernBar = loadModernBar(state, clipboardCalls)
  const renderer = createRenderer({
    createElement: createNode,
    createText: text => ({ type: '#text', text, parent: null }),
    createComment: text => ({ type: '#comment', text, parent: null }),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.children = [{ type: '#text', text, parent: node }] },
    patchProp: (node, key, _, value) => { node.props[key] = value },
    insert: (node, parent, anchor) => {
      node.parent = parent
      if (anchor) parent.children.splice(parent.children.indexOf(anchor), 0, node)
      else parent.children.push(node)
    },
    remove: node => node.parent?.children.splice(node.parent.children.indexOf(node), 1),
    parentNode: node => node.parent,
    nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1],
  })
  const app = configureApp(renderer.createApp({ render: () => h(ModernBar, { progressStyle }) }))
  const container = createNode('#root')
  app.mount(container)
  return { app, clipboardCalls, container, state }
}

const textOf = node => node.type == '#comment' ? '' : node.text ?? (node.children ?? []).map(textOf).join('')
const findNode = (node, predicate) => {
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const found = findNode(child, predicate)
    if (found) return found
  }
  return null
}

const compilePlayBarStyle = async() => {
  class RendererAliasFileManager extends less.FileManager {
    supports(filename) { return filename.startsWith('@renderer/') }

    loadFile(filename, currentDirectory, options, environment) {
      return super.loadFile(path.join(root, 'src/renderer', filename.slice('@renderer/'.length)), '', options, environment)
    }
  }
  const source = fs.readFileSync(modernBarPath, 'utf8')
  const { descriptor, errors } = parse(source, { filename: modernBarPath })
  assert.deepEqual(errors, [])
  const style = descriptor.styles.find(styleBlock => styleBlock.module)
  assert.ok(style, 'ModernBar must expose a CSS Modules style block')
  const result = await compileStyleAsync({
    filename: modernBarPath,
    source: style.content,
    id: 'data-v-play-bar-quality-contract',
    modules: true,
    preprocessLang: style.lang,
    preprocessOptions: {
      plugins: [{ install(_, manager) { manager.addFileManager(new RendererAliasFileManager()) } }],
    },
  })
  assert.deepEqual(result.errors, [])
  return { modules: result.modules, stylesheet: postcss.parse(result.code) }
}

const compileGlobalStyles = async() => {
  const source = fs.readFileSync(globalStylePath, 'utf8')
  const result = await less.render(source, { filename: globalStylePath })
  return postcss.parse(result.css)
}

const assertDeclarations = (stylesheet, selector, expected) => {
  const rule = stylesheet.nodes.find(node => node.type == 'rule' && node.selector == selector)
  assert.ok(rule, `missing ${selector} rule`)
  const declarations = Object.fromEntries(rule.nodes.map(node => [node.prop, node.value]))
  for (const [property, value] of Object.entries(expected)) assert.equal(declarations[property], value, `${selector} ${property}`)
  return declarations
}

const qualities = ['128k', '192k', '320k', 'flac', 'flac24bit', 'ape', 'wav', 'master', 'atmos_plus', 'atmos']

for (const quality of qualities) {
  test(`play bar renders raw quality ${quality}`, async() => {
    const { html } = await renderPlayBar({ quality, progressStyle: 'full' })
    assert.match(html, new RegExp(`class="badge badge-theme-primary quality"[^>]*>${quality}</span>`))
  })
}

test('play bar hides an empty quality and all progress styles share ModernBar markup', async() => {
  const empty = await renderPlayBar({ quality: null, progressStyle: 'full' })
  assert.doesNotMatch(empty.html, /class="quality"/)
  for (const progressStyle of ['full', 'middle', 'mini']) {
    const { html } = await renderPlayBar({ quality: 'flac', progressStyle })
    assert.match(html, /class="titleRow"/)
    assert.match(html, /class="badge badge-theme-primary quality"[^>]*>flac</)
  }
})

test('unverified quality is identified without showing the requested tier as actual', async() => {
  const { html } = await renderPlayBar({ quality: 'unverified', progressStyle: 'full' })
  assert.match(html, /title="quality__unverified"[^>]*>\?<\/span>/)
})

test('only the title copies the song name while the quality remains passive metadata', () => {
  const mounted = createPlayBarMount()
  const title = findNode(mounted.container, node => node.props?.class == 'title')
  const quality = findNode(mounted.container, node => node.props?.class?.split(/\s+/).includes('quality'))
  assert.ok(title)
  assert.ok(quality)
  assert.equal(title.parent.props.class, 'titleRow')
  assert.equal(quality.parent.props.class, 'singerRow')
  assert.equal(quality.parent.children.indexOf(quality) < quality.parent.children.findIndex(node => node.props?.class == 'singer'), true)
  assert.equal(typeof title.props.onClick, 'function')
  assert.equal(quality.props.onClick, undefined)
  title.props.onClick()
  assert.deepEqual(mounted.clipboardCalls, ['Copyable Song'])
  assert.equal(quality.props.onClick, undefined)
  mounted.app.unmount()
})

test('play bar compiles flex title and passive quality label styling', async() => {
  const { modules, stylesheet } = await compilePlayBarStyle()
  assertDeclarations(stylesheet, `.${modules.titleRow}`, {
    display: 'flex',
    'align-items': 'center',
    gap: '2px',
    width: '100%',
    'min-width': '0',
  })
  assertDeclarations(stylesheet, `.${modules.title}`, {
    flex: '0 1 auto',
    'min-width': '0',
    overflow: 'hidden',
    'text-overflow': 'ellipsis',
    'white-space': 'nowrap',
  })
  const quality = assertDeclarations(stylesheet, `.${modules.quality}`, {
    flex: 'none',
    'font-size': '0.8em',
    opacity: '0.75',
  })
  for (const property of ['padding', 'color', 'white-space', 'background', 'background-color', 'border', 'border-radius']) {
    assert.equal(quality[property], undefined)
  }

  const globalStylesheet = await compileGlobalStyles()
  assertDeclarations(globalStylesheet, '.badge', {
    display: 'inline-block',
    padding: '0.05em 0.25em',
    'line-height': '1.05',
    'white-space': 'nowrap',
    'background-color': 'transparent',
    border: '1Px solid currentColor',
    'border-radius': '3px',
  })

  stylesheet.walkAtRules('media', mediaRule => {
    mediaRule.walkRules(rule => assert.equal(rule.selector.includes(`.${modules.quality}`), false, 'media queries must not hide quality'))
  })
  const player = assertDeclarations(stylesheet, `.${modules.player}`, { height: 'var(--play-bar-height)' })
  assert.equal(player.height, 'var(--play-bar-height)', 'quality styling must preserve configurable player height')
})

test('the favourite heart sits right after the title at the song title size', async() => {
  const mounted = createPlayBarMount()
  const titleRow = findNode(mounted.container, node => node.props?.class == 'titleRow')
  assert.deepEqual(titleRow.children.map(node => node.props.class), ['title', 'favoriteControls'])
  mounted.app.unmount()

  const { modules, stylesheet } = await compilePlayBarStyle()
  assertDeclarations(stylesheet, `.${modules.favoriteControls}`, { 'align-self': 'center' })
  // The heart fills 15.6 of the 24 units of its icon.
  const title = assertDeclarations(stylesheet, `.${modules.title}`, {})
  const icon = assertDeclarations(await compileGlobalStyles(), '.icon-btn .svg-icon', {})
  const heart = parseFloat(icon.height) * 15.6 / 24
  assert.ok(Math.abs(heart - parseFloat(title['font-size'])) < 2, `heart ${heart}px, title ${title['font-size']}`)
})

test('a playback notice shows above the bar until it is closed, and the singer stays', async() => {
  const notice = '连续 5 首无法播放，请检查音源；当前歌曲结束后停止续播'
  const mounted = createPlayBarMount({ notice })
  const area = findNode(mounted.container, node => node.props?.class == 'noticeArea')
  assert.equal(area.props['aria-live'], 'polite')
  assert.match(textOf(area), new RegExp(notice))
  assert.equal(textOf(findNode(mounted.container, node => node.props?.class == 'singer')).trim(), 'Copyable Singer')

  findNode(area, node => node.type == 'button').props.onClick()
  await nextTick()
  assert.equal(mounted.state.playbackNotice.value, '')
  assert.equal(textOf(area), '')
  mounted.app.unmount()
})

test('the loading status takes the place of the singer and is not copied', () => {
  const mounted = createPlayBarMount({ status: 'Loading' })
  const singer = findNode(mounted.container, node => node.props?.class == 'singer')
  assert.equal(textOf(singer).trim(), 'Loading')
  singer.props.onClick()
  assert.deepEqual(mounted.clipboardCalls, [])
  mounted.app.unmount()
})

test('every progress style shows one seek line at most, and always the time', () => {
  for (const [progressStyle, lines, inline] of [['full', 1, false], ['middle', 1, true], ['mini', 0]]) {
    const mounted = createPlayBarMount({ progressStyle })
    const seekLines = []
    findNode(mounted.container, node => { if (node.type == 'seek-line') seekLines.push(node); return false })
    assert.equal(seekLines.length, lines, progressStyle)
    if (lines) assert.equal(seekLines[0].parent.props.class == 'middleProgress', inline, progressStyle)
    const time = findNode(mounted.container, node => node.type == 'span' && node.props.class?.split(' ').includes('time'))
    assert.equal(!!time, progressStyle != 'mini', progressStyle)
    mounted.app.unmount()
  }
})

test('measured playback shows a compact label with the actual stream details on hover', async() => {
  const quality = { label: 'FLAC', detail: 'FLAC · 16 bit · 44.1 kHz · 2 ch' }
  const { html } = await renderPlayBar({ quality, progressStyle: 'full' })
  assert.match(html, /title="FLAC · 16 bit · 44\.1 kHz · 2 ch"[^>]*>FLAC<\/span>/)
})
