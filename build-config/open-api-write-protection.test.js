const assert = require('node:assert/strict')
const test = require('node:test')
const { EventEmitter } = require('node:events')
const load = require('../scripts/test-utils/load-ts-module')

const routes = [
  ['/play', ['play']], ['/pause', ['pause']], ['/skip-next', ['next']], ['/skip-prev', ['prev']],
  ['/seek?offset=12.3456', ['seek', 12.346]], ['/collect', ['collect']], ['/uncollect', ['unCollect']],
  ['/volume?volume=35', ['volume', 0.35]], ['/mute?mute=true', ['mute', true]],
]
const readRoutes = ['/status', '/lyric', '/lyric-all', '/subscribe-player-status']
const localHosts = ['127.0.0.1:12345', 'localhost:12345', '192.168.1.25:12345']
const WRITE_HEADER = 'x-lx-open-api'
const corsResponseHeaders = ['Access-Control-Allow-Origin', 'Access-Control-Allow-Headers', 'Access-Control-Allow-Methods']

// `reportAddress` lets a test make the fake server report a bound address other than the one requested.
const harness = async({ bindLan = true, reportAddress } = {}) => {
  let handler
  let boundIp
  const effects = []
  const previous = global.lx
  global.lx = { player_status: { duration: 100, lyric: 'lyrics', status: 'playing' }, event_app: new EventEmitter() }
  const server = new EventEmitter()
  server.listen = (port, ip) => { boundIp = ip; server.emit('listening') }
  server.address = () => ({ address: reportAddress ?? boundIp, family: 'IPv4', port: 12345 })
  server.close = cb => cb()
  const api = load('src/main/modules/openApi/index.ts', {
    'node:http': { createServer: cb => { handler = cb; return server } },
    '@common/utils/nodejs': { getAddress: () => ['192.168.1.25'] },
    '@main/modules/winMain': { sendTaskbarButtonClick: (...args) => effects.push(args) },
  })
  await api.startServer(12345, bindLan)
  return {
    effects,
    boundIp: () => boundIp,
    request(url, headers = { host: 'localhost:12345' }, method = 'GET') {
      const req = new EventEmitter()
      req.url = url
      req.method = method
      req.headers = headers
      req.socket = { setTimeout() {} }
      const res = { headers: {}, writeHead(code, headers) { this.code = code; Object.assign(this.headers, headers) }, write() {}, end(body) { this.body = body } }
      handler(req, res)
      req.emit('close')
      return res
    },
    async dispose() { await api.stopServer(); global.lx = previous },
  }
}

const withHarness = async(options, run) => {
  const h = await harness(options)
  try { await run(h) } finally { await h.dispose() }
}

// Headers a trusted client sends in each mode: LAN mode needs the custom header, localhost mode does not.
const trusted = (bindLan, headers) => bindLan ? { ...headers, [WRITE_HEADER]: '1' } : headers

const assertNoCors = (res, label) => {
  for (const name of corsResponseHeaders) assert.equal(res.headers[name], undefined, `${label}: ${name}`)
}

test('the bind address follows the LAN switch', async() => {
  await withHarness({ bindLan: false }, async h => { assert.equal(h.boundIp(), '127.0.0.1') })
  await withHarness({ bindLan: true }, async h => { assert.equal(h.boundIp(), '0.0.0.0') })
})

test('all write routes and existing path aliases reject cross-site requests without effects or CORS', async() => {
  for (const bindLan of [false, true]) {
    await withHarness({ bindLan }, async h => {
      for (const [route] of routes) {
        for (const prefix of ['', '/api']) {
          const res = h.request(prefix + route, trusted(bindLan, { host: 'localhost:12345', 'sec-fetch-site': 'cross-site' }))
          assert.equal(res.code, 403, route)
          assertNoCors(res, route)
        }
      }
      assert.deepEqual(h.effects, [])
    })
  }
})

test('native clients and permitted fetch sites execute every write with local Host and no CORS', async() => {
  for (const bindLan of [false, true]) {
    await withHarness({ bindLan }, async h => {
      for (const host of localHosts) {
        for (const site of [undefined, 'same-origin', 'none']) {
          for (const [route, effect] of routes) {
            const headers = trusted(bindLan, { host })
            if (site !== undefined) headers['sec-fetch-site'] = site
            const res = h.request(route, headers)
            assert.equal(res.code, 200, `${bindLan} ${host} ${route}`)
            assertNoCors(res, route)
            assert.deepEqual(h.effects.pop(), effect)
          }
        }
      }
    })
  }
})

test('localhost binding does not require the custom header', async() => {
  await withHarness({ bindLan: false }, async h => {
    for (const [route, effect] of routes) {
      assert.equal(h.request(route, { host: 'localhost:12345' }).code, 200, route)
      assert.deepEqual(h.effects.pop(), effect)
    }
  })
})

test('LAN binding rejects every write without a non-empty X-LX-Open-API header, before any effect', async() => {
  await withHarness({ bindLan: true }, async h => {
    for (const host of localHosts) {
      for (const site of [undefined, 'same-origin', 'none']) {
        for (const value of [undefined, '', '   ', ['1']]) {
          for (const [route] of routes) {
            for (const prefix of ['', '/api']) {
              const headers = { host }
              if (site !== undefined) headers['sec-fetch-site'] = site
              if (value !== undefined) headers[WRITE_HEADER] = value
              const res = h.request(prefix + route, headers)
              assert.equal(res.code, 403, `${host} ${String(site)} ${JSON.stringify(value)} ${route}`)
              assertNoCors(res, route)
            }
          }
        }
      }
    }
    assert.deepEqual(h.effects, [])
  })
})

test('LAN binding accepts any non-empty header value', async() => {
  await withHarness({ bindLan: true }, async h => {
    for (const value of ['1', 'true', 'my-remote']) {
      assert.equal(h.request('/pause', { host: '192.168.1.25:12345', [WRITE_HEADER]: value }).code, 200, value)
      assert.deepEqual(h.effects.pop(), ['pause'])
    }
  })
})

test('LAN mode is decided by the address the server reports, not by the requested one', async() => {
  for (const reportAddress of ['0.0.0.0', '::', '192.168.1.25']) {
    await withHarness({ bindLan: false, reportAddress }, async h => {
      assert.equal(h.request('/pause', { host: 'localhost:12345' }).code, 403, reportAddress)
      assert.deepEqual(h.effects, [])
    })
  }
  for (const reportAddress of ['127.0.0.1', '::1']) {
    await withHarness({ bindLan: true, reportAddress }, async h => {
      assert.equal(h.request('/pause', { host: 'localhost:12345' }).code, 200, reportAddress)
      assert.deepEqual(h.effects, [['pause']])
    })
  }
})

test('CORS preflights for the custom header are never approved', async() => {
  for (const bindLan of [false, true]) {
    await withHarness({ bindLan }, async h => {
      const preflight = {
        host: '192.168.1.25:12345',
        origin: 'http://evil.example',
        'access-control-request-method': 'GET',
        'access-control-request-headers': WRITE_HEADER,
      }
      for (const [route] of routes) {
        const res = h.request(route, bindLan ? preflight : { ...preflight, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' }, 'OPTIONS')
        assert.equal(res.code, 403, route)
        assertNoCors(res, route)
      }
      for (const route of readRoutes) {
        const res = h.request(route, preflight, 'OPTIONS')
        assert.equal(res.headers['Access-Control-Allow-Headers'], undefined, route)
        assert.equal(res.headers['Access-Control-Allow-Methods'], undefined, route)
      }
      assert.deepEqual(h.effects, [])
    })
  }
})

test('untrusted fetch sites and invalid, missing or malformed Hosts are denied before writes', async() => {
  for (const bindLan of [false, true]) {
    await withHarness({ bindLan }, async h => {
      for (const site of ['same-site', '', 'SAME-ORIGIN', 'unknown', ['none', 'cross-site']]) {
        assert.equal(h.request('/pause', trusted(bindLan, { host: 'localhost:12345', 'sec-fetch-site': site })).code, 403)
      }
      for (const host of [undefined, '', 'evil.example:12345', '192.168.1.26:12345', 'localhost', 'localhost:', 'localhost:0', 'localhost:65536', 'localhost:abc', 'localhost:12345/path', 'user@localhost:12345', 'localhost.evil:12345', '127.1:12345', ['localhost:12345']]) {
        const res = h.request('/pause', trusted(bindLan, { host }))
        assert.equal(res.code, 403, String(host))
        assertNoCors(res, String(host))
      }
      assert.deepEqual(h.effects, [])
    })
  }
})

test('invalid write parameters have no effects or CORS while reads and SSE retain CORS', async() => {
  for (const bindLan of [false, true]) {
    await withHarness({ bindLan }, async h => {
      for (const route of ['/seek', '/seek?offset=-1', '/seek?offset=101', '/volume', '/volume?volume=101', '/mute', '/mute?mute=invalid']) {
        const res = h.request(route, trusted(bindLan, { host: 'localhost:12345' }))
        assert.equal(res.code, 400)
        assertNoCors(res, route)
      }
      assert.deepEqual(h.effects, [])
      // Reads need neither a trusted Host nor the custom header in either mode.
      for (const route of readRoutes) {
        const res = h.request(route, { host: 'evil.example:12345', 'sec-fetch-site': 'cross-site' })
        assert.equal(res.code, 200)
        assert.equal(res.headers['Access-Control-Allow-Origin'], '*')
      }
    })
  }
})

test('the LAN switch tells users that writes need the header, in every language', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const root = path.resolve(__dirname, '..')
  const page = fs.readFileSync(path.join(root, 'src/renderer/views/Setting/components/SettingOpenAPI.vue'), 'utf8')
  const row = page.split('\n').find(line => line.includes("$t('setting__open_api_bind_lan')"))
  assert.match(row, /:description="\$t\('setting__open_api_bind_lan_tip'\)"/)
  for (const locale of ['zh-cn', 'zh-tw', 'en-us']) {
    const tip = JSON.parse(fs.readFileSync(path.join(root, `src/lang/${locale}.json`), 'utf8')).setting__open_api_bind_lan_tip
    assert.equal(typeof tip, 'string', locale)
    assert.match(tip, /X-LX-Open-API/, locale)
  }
})
