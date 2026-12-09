const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const load = require('../../scripts/test-utils/load-ts-module')
const { createTestStorageRoot } = require('../storage/helpers/test-storage-root')

const { setX11SkipTaskbar, readAuthCookie, parseDisplay } = load('src/main/utils/x11WindowState.ts')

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

// A fake X server: checks the setup request, answers two InternAtom requests and records the event.
const fakeXServer = async(dir, { root = 0x7af, atoms = [301, 302, 303], refuse = false, windowPid = 4242, badWindow = false } = {}) => {
  const seen = { setup: null, atomNames: [], pidQuery: null, event: null }
  const server = net.createServer(socket => {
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
        } else if (request[0] == 25) {
          seen.event = {
            destination: request.readUInt32LE(4),
            mask: request.readUInt32LE(8),
            code: request[12],
            format: request[13],
            window: request.readUInt32LE(16),
            type: request.readUInt32LE(20),
            data: [0, 1, 2, 3, 4].map(i => request.readUInt32LE(24 + i * 4)),
          }
        }
      }
    })
  })
  await new Promise(resolve => server.listen(path.join(dir, 'X7'), resolve))
  return { seen, close: () => new Promise(resolve => server.close(resolve)) }
}

const fixtures = []
const tempDir = () => {
  const fixture = createTestStorageRoot('lx-x11')
  fixtures.push(fixture)
  return fixture.path
}
test.after(() => { for (const fixture of fixtures) fixture.cleanup() })

test('sends the EWMH skip-taskbar request for a window, authenticated with the display cookie', async() => {
  const dir = tempDir()
  const authFile = path.join(dir, 'Xauthority')
  fs.writeFileSync(authFile, Buffer.concat([
    authEntry(256, os.hostname(), '0', 'MIT-MAGIC-COOKIE-1', Buffer.from('00112233', 'hex')),
    authEntry(256, os.hostname(), '7', 'MIT-MAGIC-COOKIE-1', Buffer.from('a1b2c3d4e5f60718', 'hex')),
  ]))
  const x = await fakeXServer(dir)
  try {
    assert.equal(await setX11SkipTaskbar(0x1e00013, true, { display: ':7', socketDir: dir, authFile, pid: 4242 }), true)
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.deepEqual(x.seen.setup, { byteOrder: 'l', major: 11, name: 'MIT-MAGIC-COOKIE-1', data: 'a1b2c3d4e5f60718' })
    assert.deepEqual(x.seen.atomNames, ['_NET_WM_STATE', '_NET_WM_STATE_SKIP_TASKBAR', '_NET_WM_PID'])
    assert.deepEqual(x.seen.pidQuery, { window: 0x1e00013, property: 303, type: 6 })
    assert.deepEqual(x.seen.event, {
      destination: 0x7af,
      mask: 0x80000 | 0x100000,
      code: 33,
      format: 32,
      window: 0x1e00013,
      type: 301,
      data: [1, 302, 0, 1, 0],
    })
  } finally {
    await x.close()
  }
})

test('removing the state sends the remove action', async() => {
  const dir = tempDir()
  const x = await fakeXServer(dir)
  try {
    assert.equal(await setX11SkipTaskbar(42, false, { display: ':7.0', socketDir: dir, authFile: path.join(dir, 'missing'), pid: 4242 }), true)
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(x.seen.setup.name, '')
    assert.equal(x.seen.event.data[0], 0)
  } finally {
    await x.close()
  }
})

test('a window owned by another process, or no X11 window at all, is left untouched', async() => {
  for (const options of [{ windowPid: 999 }, { badWindow: true }]) {
    const dir = tempDir()
    const x = await fakeXServer(dir, options)
    try {
      assert.equal(await setX11SkipTaskbar(1, true, { display: ':7', socketDir: dir, authFile: path.join(dir, 'missing'), pid: 4242 }), false)
      await new Promise(resolve => setTimeout(resolve, 50))
      assert.equal(x.seen.event, null)
    } finally {
      await x.close()
    }
  }
})

test('a refused connection or a missing display resolves false instead of throwing', async() => {
  const dir = tempDir()
  const x = await fakeXServer(dir, { refuse: true })
  try {
    assert.equal(await setX11SkipTaskbar(42, true, { display: ':7', socketDir: dir, authFile: path.join(dir, 'missing') }), false)
  } finally {
    await x.close()
  }
  assert.equal(await setX11SkipTaskbar(42, true, { display: ':8', socketDir: dir }), false)
  assert.equal(await setX11SkipTaskbar(42, true, { display: '' }), false)
  assert.equal(await setX11SkipTaskbar(42, true, { display: 'remote.host:0' }), false)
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
