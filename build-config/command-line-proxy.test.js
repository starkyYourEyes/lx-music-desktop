const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const test = require('node:test')
const undici = require('undici')
const load = require('../scripts/test-utils/load-ts-module')

/** The main process, started with these arguments and settings. */
const start = (t, args, appSetting = {}) => {
  const previous = { envParams: global.envParams, lx: global.lx }
  t.after(() => { Object.assign(global, previous) })
  const commandLine = load('src/main/utils/commandLine.ts', { electron: {}, '@common/constants': { URL_SCHEME_RXP: /^lxmusic:/ } })
  global.envParams = commandLine.parseEnvParams(['/usr/bin/app', ...args])
  global.lx = { appSetting, event_app: new EventEmitter() }
  return load('src/main/utils/index.ts', {
    electron: {},
    './commandLine': commandLine,
    './migrate': {},
    '@common/constants': {},
    '@common/defaultHotKey': {},
    '@common/defaultSetting': {},
    '@common/storage/stateContracts': {},
    '@common/theme/index.json': [],
    '@common/utils': { throttle: callback => callback },
    '@common/utils/migrateSetting': {},
    '@common/utils/nodejs': {},
    '@common/utils/webdavUrl': {},
    '@main/storage/settings/document': {},
    '@main/utils/store': {},
  })
}

/** What the session of the main window is told about proxies. */
const askWindow = async({ getProxy }) => {
  const { configureSessionProxy } = load('src/main/utils/sessionProxy.ts')
  const told = []
  const session = { async setProxy(config) { told.push(config) } }
  // The first answer is kept for the next time
  await configureSessionProxy(session, getProxy())
  await configureSessionProxy(session, getProxy())
  assert.deepEqual(told[0], told[1])
  return told[0]
}
const through = (host, bypass) => ({ mode: 'fixed_servers', proxyRules: `http://${host}`, proxyBypassRules: bypass })
const inSettings = port => ({ 'network.proxy.enable': true, 'network.proxy.host': '127.0.0.1', 'network.proxy.port': String(port) })

test('the window goes around the proxy of the command line for the hosts of -proxy-bypass-list', async t => {
  const list = '<local>;*.google.com;*foo.com;1.2.3.4:5678'
  const main = start(t, ['-proxy-server=127.0.0.1:1081', `-proxy-bypass-list=${list}`])
  assert.deepEqual(await askWindow(main), through('127.0.0.1:1081', list))
})

test('without a list it goes around the proxy for local names only', async t => {
  for (const args of [[], ['-proxy-bypass-list']]) {
    assert.deepEqual(await askWindow(start(t, ['-proxy-server=127.0.0.1:1081', ...args])), through('127.0.0.1:1081', '<local>'))
  }
})

test('the list belongs to -proxy-server: it changes neither the proxy of the settings nor a direct connection', async t => {
  const list = '-proxy-bypass-list=*.google.com'
  assert.deepEqual(await askWindow(start(t, ['-proxy-server=127.0.0.1:1081', list], inSettings(3128))), through('127.0.0.1:3128', '<local>'))
  assert.deepEqual(await askWindow(start(t, [list])), { mode: 'direct' })
})

/** A server that writes down what it is asked for. As a proxy it answers for every address, with or without a tunnel. */
const serve = async(t, name, asked) => {
  const server = http.createServer((request, response) => {
    const { hostname, port, pathname } = new URL(request.url, `http://${request.headers.host}`)
    asked.push(`${name} ${hostname}${pathname}`)
    if (pathname == '/moved') response.writeHead(302, { location: `http://localhost:${port}/new` })
    response.end()
  })
  server.on('connect', (_request, socket) => {
    socket.write('HTTP/1.1 200 OK\r\n\r\n')
    server.emit('connection', socket)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return server.address().port
}

test('the main process, which loads the songs, goes around the proxy for the same hosts', async t => {
  const before = undici.getGlobalDispatcher()
  t.after(() => { undici.setGlobalDispatcher(before) })
  const asked = []
  const port = await serve(t, 'direct', asked)
  const proxyPort = await serve(t, 'command line', asked)
  const settingsPort = await serve(t, 'settings', asked)
  // `fetch` follows a redirect by itself, `request` leaves that to the dispatcher
  const ask = async(...urls) => {
    const full = urls.map(url => `http://${url.replace('/', `:${port}/`)}`)
    for (const url of full) await undici.fetch(url)
    const byFetch = asked.splice(0)
    for (const url of full) await (await undici.request(url)).body.dump()
    assert.deepEqual(asked.splice(0), byFetch)
    return byFetch
  }
  const open = list => {
    const utils = start(t, [`-proxy-server=127.0.0.1:${proxyPort}`, ...list ? [`-proxy-bypass-list=${list}`] : []])
    const emitter = Object.assign(new EventEmitter(), { addListener() {}, whenReady: () => new Promise(() => {}) })
    // Chromium knows the list from the command line
    const defaultSession = { resolveProxy: async url => list?.includes(new URL(url).hostname) ? 'DIRECT' : `PROXY 127.0.0.1:${proxyPort}` }
    const other = new Proxy(() => other, { get: (_target, key) => key == '__esModule' ? false : other })
    const known = {
      electron: { app: emitter, nativeTheme: emitter, screen: emitter, session: { defaultSession }, shell: {} },
      './utils': utils,
      '@common/utils/request': load('src/common/utils/request.ts'),
    }
    load('src/main/app.ts', new Proxy(known, {
      get: (_target, request) => known[request] ?? other,
      getOwnPropertyDescriptor: (_target, request) => request.startsWith('node:') ? undefined : { value: other, configurable: true },
    })).listenerAppEvent(() => {})
    global.lx.event_app.emit('app_inited')
  }
  const change = setting => {
    Object.assign(global.lx.appSetting, setting)
    global.lx.event_app.emit('updated_config', Object.keys(setting), setting)
  }

  open('localhost')
  const byTheList = ['direct localhost/a', 'command line 127.0.0.1/moved', 'direct localhost/new']
  assert.deepEqual(await ask('localhost/a', '127.0.0.1/moved'), byTheList)
  change(inSettings(settingsPort))
  assert.deepEqual(await ask('localhost/a', '127.0.0.1/b'), ['settings localhost/a', 'settings 127.0.0.1/b'])
  change({ 'network.proxy.enable': false })
  assert.deepEqual(await ask('localhost/a', '127.0.0.1/moved'), byTheList)

  open()
  assert.deepEqual(await ask('localhost/a', '127.0.0.1/b'), ['command line localhost/a', 'command line 127.0.0.1/b'])
})

test('a file that turns out to be unreadable while the list is asked fails its upload and nothing else', async t => {
  const before = undici.getGlobalDispatcher()
  t.after(() => { undici.setGlobalDispatcher(before) })
  const port = await serve(t, 'direct', [])
  const proxyPort = await serve(t, 'command line', [])
  for (const bypassed of [true, false]) {
    const body = fs.createReadStream(path.join(__dirname, 'missing.mp3'))
    const failed = new Promise(resolve => { body.once('close', resolve) })
    load('src/common/utils/request.ts').setProxy(`http://127.0.0.1:${proxyPort}`, async() => { await failed; return bypassed })
    await assert.rejects(undici.request(`http://127.0.0.1:${port}/`, { method: 'PUT', body }), { code: 'ENOENT' })
  }
})
