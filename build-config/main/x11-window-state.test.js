const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const load = require('../../scripts/test-utils/load-ts-module')
const { createTestStorageRoot } = require('../storage/helpers/test-storage-root')

const { isX11WorkAreaOutdated, openX11TaskbarState, shrinkX11Window, readAuthCookie, parseDisplay } = load('src/main/utils/x11WindowState.ts')

const realSetTimeout = setTimeout
const delay = ms => new Promise(resolve => realSetTimeout(resolve, ms))

const authEntry = (family, address, number, name, data) => {
  const field = value => {
    const bytes = Buffer.from(value)
    const length = Buffer.alloc(2)
    length.writeUInt16BE(bytes.length)
    return Buffer.concat([length, bytes])
  }
  const head = Buffer.alloc(2)
  head.writeUInt16BE(family)
  return Buffer.concat([head, field(address), field(number), field(name), field(data)])
}

// A fake X server: checks the setup request, answers the queries, records the events and applies
// size and override-redirect changes to `state`. With `mute` it stops answering once it changed something.
const fakeXServer = async(dir, { root = 0x7af, atoms = [301, 302, 303, 304], refuse = false, windowPid = 4242, badWindow = false, state = {}, mute = false, screens = [0, 0], workArea = null } = {}) => {
  const seen = { setup: null, atomNames: [], pidQuery: null, events: [] }
  const sockets = new Set()
  let changed = false
  let silent = false
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.on('close', () => { sockets.delete(socket) })
    let buffer = Buffer.alloc(0)
    let stage = 'setup'
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk])
      if (stage == 'setup') {
        if (buffer.length < 12) return
        const nameLength = buffer.readUInt16LE(6)
        const dataLength = buffer.readUInt16LE(8)
        const pad = n => (4 - (n % 4)) % 4
        const total = 12 + nameLength + pad(nameLength) + dataLength + pad(dataLength)
        if (buffer.length < total) return
        seen.setup = {
          byteOrder: String.fromCharCode(buffer[0]),
          major: buffer.readUInt16LE(2),
          name: buffer.subarray(12, 12 + nameLength).toString(),
          data: buffer.subarray(12 + nameLength + pad(nameLength), 12 + nameLength + pad(nameLength) + dataLength).toString('hex'),
        }
        buffer = buffer.subarray(total)
        stage = 'requests'
        if (refuse) {
          const failed = Buffer.alloc(8)
          failed.writeUInt8(0, 0)
          socket.end(failed)
          return
        }
        // Setup reply: fixed 40 bytes, a 5-byte vendor (padded to 8), one 8-byte format, then the screen.
        const body = Buffer.alloc(32 + 8 + 8 + 40)
        body.writeUInt16LE(5, 16) // vendor length (offset 24 in the full reply)
        body.writeUInt8(1, 21) // number of formats (offset 29)
        body.write('Fake!', 32)
        body.writeUInt32LE(root, 48) // first screen's root (offset 56)
        const header = Buffer.alloc(8)
        header.writeUInt8(1, 0)
        header.writeUInt16LE(11, 2)
        header.writeUInt16LE(body.length / 4, 6)
        socket.write(Buffer.concat([header, body]))
      }
      if (stage != 'requests') return
      while (buffer.length >= 4) {
        const length = buffer.readUInt16LE(2) * 4
        if (buffer.length < length) return
        const request = buffer.subarray(0, length)
        buffer = buffer.subarray(length)
        if (request[0] == 16) {
          seen.atomNames.push(request.subarray(8, 8 + request.readUInt16LE(4)).toString())
          const reply = Buffer.alloc(32)
          reply.writeUInt8(1, 0)
          reply.writeUInt32LE(atoms[seen.atomNames.length - 1], 8)
          socket.write(reply)
        } else if (request[0] == 20 && request.readUInt32LE(4) == root) { // GetProperty of the root window
          assert.deepEqual([atoms.indexOf(request.readUInt32LE(8)), request.readUInt32LE(12)], [seen.atomNames.indexOf('_NET_WORKAREA'), 6])
          const values = workArea?.slice(0, request.readUInt32LE(20)) ?? []
          const reply = Buffer.alloc(32 + values.length * 4)
          reply.writeUInt8(1, 0)
          reply.writeUInt8(workArea ? 32 : 0, 1) // format, 0 for a property that does not exist
          reply.writeUInt32LE(values.length, 4)
          reply.writeUInt32LE(workArea ? 6 : 0, 8) // CARDINAL
          reply.writeUInt32LE(values.length, 16)
          values.forEach((value, i) => { reply.writeUInt32LE(value, 32 + i * 4) })
          socket.write(reply)
        } else if (request[0] == 20) {
          seen.pidQuery = { window: request.readUInt32LE(4), property: request.readUInt32LE(8), type: request.readUInt32LE(12) }
          const reply = Buffer.alloc(36)
          if (badWindow) {
            reply.writeUInt8(0, 0)
            reply.writeUInt8(3, 1) // BadWindow
            socket.write(reply.subarray(0, 32))
            continue
          }
          reply.writeUInt8(1, 0)
          reply.writeUInt8(32, 1) // format
          reply.writeUInt32LE(1, 4) // one extra 4-byte unit
          reply.writeUInt32LE(6, 8) // CARDINAL
          reply.writeUInt32LE(1, 16) // one item
          reply.writeUInt32LE(windowPid, 32)
          socket.write(reply)
        } else if (request[0] == 2) { // ChangeWindowAttributes
          assert.equal(request.readUInt32LE(8), 0x200, 'only override-redirect is changed')
          state.overrideRedirect = request.readUInt32LE(12) == 1
          changed = true
        } else if (request[0] == 12) { // ConfigureWindow
          assert.equal(request.readUInt16LE(8), 4 | 8, 'only width and height are changed')
          state.width = request.readUInt32LE(12)
          state.height = request.readUInt32LE(16)
          changed = true
        } else if (request[0] == 25) { // SendEvent
          seen.events.push({
            destination: request.readUInt32LE(4),
            mask: request.readUInt32LE(8),
            code: request[12],
            format: request[13],
            window: request.readUInt32LE(16),
            type: request.readUInt32LE(20),
            data: [0, 1, 2, 3, 4].map(i => request.readUInt32LE(24 + i * 4)),
          })
        } else if (silent || (mute && changed)) {
          continue
        } else if (request[0] == 3) { // GetWindowAttributes
          const reply = Buffer.alloc(44)
          reply.writeUInt8(1, 0)
          reply.writeUInt32LE(3, 4) // three extra 4-byte units
          reply.writeUInt8(state.mapped ? 2 : 0, 26) // map state: viewable or unmapped
          reply.writeUInt8(state.overrideRedirect ? 1 : 0, 27)
          socket.write(reply)
        } else if (request[0] == 14) { // GetGeometry
          const reply = Buffer.alloc(32)
          reply.writeUInt8(1, 0)
          const [width, height] = request.readUInt32LE(4) == root ? screens : [state.width, state.height]
          reply.writeUInt16LE(width, 16)
          reply.writeUInt16LE(height, 18)
          socket.write(reply)
        }
      }
    })
  })
  await new Promise(resolve => server.listen(path.join(dir, 'X7'), resolve))
  const drop = () => { for (const socket of sockets) socket.destroy() }
  return {
    seen,
    connections: () => sockets.size,
    drop,
    fallSilent: () => { silent = true },
    // A test that failed half-way leaves its connection open, and the server would wait for it forever.
    close: () => new Promise(resolve => { server.close(resolve); drop() }),
  }
}

const fixtures = []
const tempDir = () => {
  const fixture = createTestStorageRoot('lx-x11')
  fixtures.push(fixture)
  return fixture.path
}
test.after(() => { for (const fixture of fixtures) fixture.cleanup() })

const openTaskbarState = (dir, options) => openX11TaskbarState(0x1e00013, { display: ':7', socketDir: dir, authFile: path.join(dir, 'missing'), pid: 4242, ...options })

test('asks the window manager to leave a window out of the taskbar, authenticated with the display cookie', async() => {
  const dir = tempDir()
  const authFile = path.join(dir, 'Xauthority')
  fs.writeFileSync(authFile, Buffer.concat([
    authEntry(256, os.hostname(), '0', 'MIT-MAGIC-COOKIE-1', Buffer.from('00112233', 'hex')),
    authEntry(256, os.hostname(), '7', 'MIT-MAGIC-COOKIE-1', Buffer.from('a1b2c3d4e5f60718', 'hex')),
  ]))
  const x = await fakeXServer(dir)
  try {
    const taskbar = await openTaskbarState(dir, { authFile })
    assert.deepEqual(x.seen.setup, { byteOrder: 'l', major: 11, name: 'MIT-MAGIC-COOKIE-1', data: 'a1b2c3d4e5f60718' })
    assert.deepEqual(x.seen.atomNames, ['_NET_WM_STATE', '_NET_WM_STATE_SKIP_TASKBAR', '_NET_WM_STATE_DEMANDS_ATTENTION', '_NET_WM_PID'])
    assert.deepEqual(x.seen.pidQuery, { window: 0x1e00013, property: 304, type: 6 })
    assert.deepEqual(x.seen.events, [], 'nothing changes before the window is shown')

    await taskbar.apply(true)
    await delay(20)
    const event = data => ({ destination: 0x7af, mask: 0x80000 | 0x100000, code: 33, format: 32, window: 0x1e00013, type: 301, data })
    assert.deepEqual(x.seen.events.slice(0, 2), [event([1, 302, 0, 1, 0]), event([0, 303, 0, 1, 0])], 'no entry, and no call for attention')

    taskbar.close()
    await delay(20)
    assert.equal(x.connections(), 0)
  } finally {
    await x.close()
  }
})

test('a window that may have a taskbar entry still does not call for attention', async() => {
  const dir = tempDir()
  const x = await fakeXServer(dir)
  try {
    const taskbar = await openTaskbarState(dir, { display: ':7.0' })
    assert.equal(x.seen.setup.name, '')
    await taskbar.apply(false)
    await delay(20)
    assert.deepEqual(x.seen.events.slice(0, 2).map(event => event.data.slice(0, 2)), [[0, 302], [0, 303]])
    taskbar.close()
  } finally {
    await x.close()
  }
})

test('the taskbar state is sent without waiting for the X server, which may be slower than the taskbar', async() => {
  const dir = tempDir()
  const x = await fakeXServer(dir)
  try {
    const taskbar = await openTaskbarState(dir)
    x.fallSilent()
    const applied = taskbar.apply(true)
    await delay(20)
    assert.equal(x.seen.events.length, 2)
    x.drop()
    await applied
  } finally {
    await x.close()
  }
})

test('the taskbar state is sent again, because a window manager ignores it for a window it does not have yet', async() => {
  const dir = tempDir()
  const x = await fakeXServer(dir)
  try {
    const taskbar = await openTaskbarState(dir)
    await taskbar.apply(true)
    await delay(20)
    assert.equal(x.seen.events.length, 4)
    assert.deepEqual(x.seen.events.slice(2), x.seen.events.slice(0, 2))
    taskbar.close()
  } finally {
    await x.close()
  }
})

test('a window owned by another process, or no X11 window at all, is left untouched', async() => {
  for (const options of [{ windowPid: 999 }, { badWindow: true }]) {
    const dir = tempDir()
    const x = await fakeXServer(dir, options)
    try {
      assert.equal(await openTaskbarState(dir), null)
      await delay(20)
      assert.deepEqual(x.seen.events, [])
      assert.equal(x.connections(), 0)
    } finally {
      await x.close()
    }
  }
})

test('without an X server there is no taskbar state to change, and losing it later does no harm', async() => {
  const dir = tempDir()
  const refusing = await fakeXServer(dir, { refuse: true })
  try {
    assert.equal(await openTaskbarState(dir), null)
  } finally {
    await refusing.close()
  }
  for (const display of [':8', '', 'remote.host:0']) assert.equal(await openTaskbarState(dir, { display }), null)

  const x = await fakeXServer(dir)
  try {
    const taskbar = await openTaskbarState(dir)
    x.drop()
    await delay(20)
    await taskbar.apply(true)
    taskbar.close()
    await taskbar.apply(true)
  } finally {
    await x.close()
  }
})

const hiddenWindow = () => ({ mapped: false, overrideRedirect: false, width: 3120, height: 1880 })
const shrink = (dir, options) => shrinkX11Window(0x1e00013, { display: ':7', socketDir: dir, authFile: path.join(dir, 'missing'), pid: 4242, ...options })

test('a hidden window shrinks to one unmanaged pixel and is put back only after it left the screen', async() => {
  const dir = tempDir()
  const state = hiddenWindow()
  const x = await fakeXServer(dir, { state })
  try {
    const restore = await shrink(dir)
    assert.deepEqual(state, { mapped: false, overrideRedirect: true, width: 1, height: 1 })

    state.mapped = true
    const restoring = restore()
    await delay(100)
    assert.deepEqual(state, { mapped: true, overrideRedirect: true, width: 1, height: 1 }, 'a full-size window the window manager ignores must never be on screen')

    state.mapped = false
    assert.equal(await restoring, true)
    assert.deepEqual(state, hiddenWindow())
    await delay(20)
    assert.equal(x.connections(), 0)
  } finally {
    await x.close()
  }
})

test('a window that is on screen, unmanaged already or of another process is not shrunk', async() => {
  for (const [change, options] of [
    [{ mapped: true }, {}],
    [{ overrideRedirect: true }, {}],
    [{}, { windowPid: 999 }],
    [{}, { badWindow: true }],
  ]) {
    const dir = tempDir()
    const state = { ...hiddenWindow(), ...change }
    const x = await fakeXServer(dir, { state, ...options })
    try {
      assert.equal(await shrink(dir), null)
      await delay(20)
      assert.deepEqual(state, { ...hiddenWindow(), ...change })
      assert.equal(x.connections(), 0)
    } finally {
      await x.close()
    }
  }
  assert.equal(await shrink(tempDir()), null, 'no X server')
})

test('a window is put back when the X server is too slow to confirm that it shrank', async t => {
  const dir = tempDir()
  const state = hiddenWindow()
  const x = await fakeXServer(dir, { state, mute: true })
  try {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const shrinking = shrink(dir)
    while (state.width != 1) await delay(5)
    t.mock.timers.tick(10_000)
    assert.equal(await shrinking, null)
    await delay(20)
    assert.deepEqual(state, hiddenWindow())
  } finally {
    await x.close()
  }
})

test('a window that never leaves the screen is put back all the same', async t => {
  const dir = tempDir()
  const state = hiddenWindow()
  const x = await fakeXServer(dir, { state })
  try {
    const restore = await shrink(dir)
    state.mapped = true
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const clock = setInterval(() => { t.mock.timers.tick(10) }, 1)
    const restored = await restore()
    clearInterval(clock)
    assert.equal(restored, true)
    assert.deepEqual(state, { ...hiddenWindow(), mapped: true })
  } finally {
    await x.close()
  }
})

test('restoring resolves false when the connection to the X server is gone', async() => {
  const dir = tempDir()
  const x = await fakeXServer(dir, { state: hiddenWindow() })
  try {
    const restore = await shrink(dir)
    x.drop()
    await delay(20)
    assert.equal(await restore(), false)
  } finally {
    await x.close()
  }
})

const isOutdated = async options => {
  const dir = tempDir()
  const x = await fakeXServer(dir, options)
  try {
    const outdated = await isX11WorkAreaOutdated({ display: ':7', socketDir: dir, authFile: path.join(dir, 'missing') })
    await delay(20)
    assert.equal(x.connections(), 0)
    return outdated
  } finally {
    await x.close()
  }
}

test('a work area still at the scale from before a screen was connected is recognised', async() => {
  // Read from KWin with a laptop at scale 1.6 and a 4K screen at scale 2, where nothing reserves
  // space, then with a panel on the laptop, then on one screen whose scale went from 1.25 to 1.6.
  // The property has the same four numbers for every virtual desktop.
  assert.equal(await isOutdated({ screens: [7440, 2304], workArea: [0, 0, 5952, 1843, 0, 0, 5952, 1843] }), true)
  assert.equal(await isOutdated({ screens: [7440, 2304], workArea: [0, 0, 5952, 1773] }), true)
  assert.equal(await isOutdated({ screens: [2880, 1800], workArea: [0, 0, 2250, 1406] }), true)
  // The smallest step in the display settings: 100 % to 105 %.
  assert.equal(await isOutdated({ screens: [4032, 2268], workArea: [0, 0, 3840, 2160] }), true)
})

test('panels do not make a work area outdated, and neither does one larger than the screens', async() => {
  const screens = [3840, 2160]
  for (const [name, workArea] of [
    ['no panel', [0, 0, 3840, 2160]],
    ['at the bottom', [0, 0, 3840, 2072]],
    ['at the top', [0, 88, 3840, 2072]],
    ['on the right', [0, 0, 3640, 2160]],
    ['on the left and at the bottom', [200, 0, 3640, 2072]],
    ['on the right and at the bottom', [0, 0, 3740, 2072]],
    ['left from a screen that was disconnected', [0, 0, 7440, 2304]],
  ]) assert.equal(await isOutdated({ screens, workArea }), false, name)
})

test('without a work area or an X server there is none that could be outdated', async() => {
  assert.equal(await isOutdated({ screens: [3840, 2160] }), false)
  assert.equal(await isOutdated({ refuse: true }), false)
  assert.equal(await isX11WorkAreaOutdated({ display: ':8', socketDir: tempDir() }), false)
})

test('parses local displays and prefers the cookie for this host', () => {
  assert.equal(parseDisplay(':0').socketPath, '/tmp/.X11-unix/X0')
  assert.equal(parseDisplay('unix:1.0').displayNumber, '1')
  assert.equal(parseDisplay('wayland-1'), null)
  const file = Buffer.concat([
    authEntry(256, 'other-host', '0', 'MIT-MAGIC-COOKIE-1', Buffer.from('aa', 'hex')),
    authEntry(256, 'this-host', '0', 'MIT-MAGIC-COOKIE-1', Buffer.from('bb', 'hex')),
  ])
  assert.equal(readAuthCookie(file, '0', 'this-host').toString('hex'), 'bb')
  assert.equal(readAuthCookie(file, '0', 'unknown-host').toString('hex'), 'aa')
  assert.equal(readAuthCookie(file, '3', 'this-host'), null)
})
