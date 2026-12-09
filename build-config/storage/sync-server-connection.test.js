const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, it } = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const serverPath = path.resolve(__dirname, '../../src/main/modules/sync/server/server/server.ts')
const syncPath = path.resolve(__dirname, '../../src/main/modules/sync/server/server/sync/sync.ts')
const FAILED = 4100

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const flush = () => new Promise(resolve => setImmediate(resolve))

// Mirrors ws with clientTracking: a socket joins wss.clients before 'connection' is emitted.
const createRuntime = () => {
  let webSocketServer
  let requestHandler
  class WebSocketServer {
    clients = new Set()
    handlers = new Map()
    constructor() { webSocketServer = this }
    on(event, handler) { this.handlers.set(event, handler) }
    emit(event, ...args) { this.handlers.get(event)?.(...args) }
    close() { this.emit('close') }
  }
  return {
    http: {
      createServer(handler) {
        requestHandler = handler
        const handlers = new Map()
        return {
          on(event, listener) { handlers.set(event, listener) },
          listen() { handlers.get('listening')?.() },
          address: () => ({ port: 9527 }),
          close(callback) { callback() },
        }
      },
    },
    WebSocketServer,
    connect(socket, request) {
      webSocketServer.clients.add(socket)
      webSocketServer.emit('connection', socket, request)
    },
    request(req, res) { requestHandler(req, res) },
  }
}

const createSocket = () => {
  const socket = {
    closeCodes: [],
    on() {},
    addEventListener() {},
    send() {},
    ping() {},
    terminate() {},
    close(code) { socket.closeCodes.push(code) },
  }
  return socket
}

const loadServer = ({
  runtime,
  dataManage,
  synced = [],
  sync = async socket => { synced.push(socket) },
  remote = {},
  authCode = async() => {},
  removeDevice = async() => {},
}) => loadTsModule(serverPath, {
  'node:http': runtime.http,
  ws: { WebSocketServer: runtime.WebSocketServer },
  './sync': { registerLocalSyncEvent() {}, unregisterLocalSyncEvent() {}, callObj: {}, sync },
  './auth': { authCode, authConnect: async() => {} },
  '@common/constants_sync': {
    SYNC_CLOSE_CODE: { normal: 1000, failed: FAILED },
    SYNC_CODE: { helloMsg: 'hello', idPrefix: 'id:', msgAuthFailed: 'failed' },
  },
  '../user': {
    getUserSpace: () => ({ dataManage, removeDevice }),
    releaseUserSpace() {},
    getServerId: () => 'server',
    initServerInfo: async() => {},
    toPublicDevice: ({ key: _key, ...device }) => device,
  },
  '@common/utils/syncRpc': { createSyncRpc: () => ({ remote, createQueueRemote: () => ({}), message() {}, destroy() {} }) },
  '../../log': { info() {}, warn() {}, error() {} },
  '@main/modules/winMain': { sendServerStatus() {} },
  '../utils/tools': { decryptMsg: async(_keyInfo, value) => value, encryptMsg: async(_keyInfo, value) => value, generateCode: () => 'code' },
  '../../migrate': { __esModule: true, default: async() => {} },
  'node:net': {},
  '@common/utils/nodejs': { getAddress: () => [] },
  '@common/utils/common': { arrRemove() {} },
  '@common/syncProtocol': { getSyncProtocol: () => ({ id: 'current' }) },
})

const keyInfo = clientId => ({ clientId, key: 'k', deviceName: clientId, isMobile: false, lastConnectDate: 1 })

// Always stops the server so its heartbeat interval cannot keep the test process alive.
const withServer = async(service, run) => {
  const original = console.log
  console.log = () => {}
  try {
    await service.startServer(9527)
    await run()
  } finally {
    await service.stopServer()
    console.log = original
  }
}

describe('sync server connections', () => {
  it('accepts a device that connects while another device is still being saved', async() => {
    const runtime = createRuntime()
    const firstSave = deferred()
    const synced = []
    const service = loadServer({
      runtime,
      synced,
      dataManage: {
        getClientKeyInfo: async clientId => keyInfo(clientId),
        saveClientKeyInfo: async info => { if (info.clientId == 'device_a') await firstSave.promise },
      },
    })
    const a = createSocket()
    const b = createSocket()
    let bCloseCodes

    await withServer(service, async() => {
      runtime.connect(a, { url: '/?i=device_a' })
      await flush()
      runtime.connect(b, { url: '/?i=device_b' })
      await flush()
      firstSave.resolve()
      await flush()
      bCloseCodes = [...b.closeCodes]
    })

    assert.deepEqual(synced, [b, a])
    assert.deepEqual(bCloseCodes, [])
  })

  it('leaves clients whose device record is still loading out of broadcasts and device removal', async() => {
    const runtime = createRuntime()
    const secondSave = deferred()
    const removed = []
    const service = loadServer({
      runtime,
      dataManage: {
        getClientKeyInfo: async clientId => keyInfo(clientId),
        saveClientKeyInfo: async info => { if (info.clientId == 'device_b') await secondSave.promise },
      },
      removeDevice: async clientId => { removed.push(clientId) },
    })
    const a = createSocket()
    const b = createSocket()
    const visited = []
    let aCloseCodes

    await withServer(service, async() => {
      runtime.connect(a, { url: '/?i=device_a' })
      await flush()
      runtime.connect(b, { url: '/?i=device_b' })
      await flush()
      a.broadcast(client => { visited.push(client) })
      await service.removeDevice('device_a')
      aCloseCodes = [...a.closeCodes]
      secondSave.resolve()
      await flush()
    })

    assert.deepEqual(visited, [a])
    assert.deepEqual(aCloseCodes, [1000])
    assert.deepEqual(removed, ['device_a'])
  })

  it('closes a connection whose device record cannot be saved', async() => {
    const runtime = createRuntime()
    const service = loadServer({
      runtime,
      dataManage: {
        getClientKeyInfo: async clientId => keyInfo(clientId),
        saveClientKeyInfo: async() => { throw new Error('keyring unavailable') },
      },
    })
    const socket = createSocket()
    let closeCodes

    await withServer(service, async() => {
      runtime.connect(socket, { url: '/?i=device_a' })
      await flush()
      closeCodes = [...socket.closeCodes]
    })

    assert.deepEqual(closeCodes, [FAILED])
  })

  it('closes a connection whose playlist profile sync fails after the client was told sync finished', async() => {
    const runtime = createRuntime()
    const steps = []
    const { sync } = loadTsModule(syncPath, {
      '../../modules': {
        featureVersion: { list: 1, dislike: 1, userApi: 2, listProfile: 1 },
        modules: {
          list: { sync: async socket => { steps.push('list'); socket.moduleReadys.list = true } },
          dislike: { sync: async() => { steps.push('dislike') } },
          userApi: { sync: async() => { steps.push('userApi') } },
          listProfile: { sync: async() => { steps.push('listProfile'); throw new Error('profile store unavailable') } },
        },
      },
    })
    const service = loadServer({
      runtime,
      sync,
      remote: {
        getEnabledFeatures: async() => ({ list: 1, listProfile: 1 }),
        finished: async() => { steps.push('finished') },
      },
      dataManage: {
        getClientKeyInfo: async clientId => keyInfo(clientId),
        saveClientKeyInfo: async() => {},
      },
    })
    const socket = createSocket()
    let closeCodes
    let devices

    await withServer(service, async() => {
      runtime.connect(socket, { url: '/?i=device_a' })
      await flush()
      closeCodes = [...socket.closeCodes]
      devices = service.getStatus().devices
    })

    assert.deepEqual(steps, ['list', 'finished', 'listProfile'])
    assert.equal(socket.isReady, false)
    assert.deepEqual(devices, [])
    assert.deepEqual(closeCodes, [FAILED])
  })

  it('answers a pairing request even when completing it throws', async() => {
    const runtime = createRuntime()
    const service = loadServer({
      runtime,
      dataManage: {},
      authCode: async() => { throw new Error('keyring unavailable') },
    })
    const res = {
      statusCode: null,
      ended: false,
      headersSent: false,
      writeHead(code) { res.statusCode = code; res.headersSent = true },
      end() { res.ended = true },
    }

    await withServer(service, async() => {
      runtime.request({ url: '/ah', headers: {} }, res)
      await flush()
    })

    assert.equal(res.ended, true)
    assert.equal(res.statusCode, 500)
  })
})
