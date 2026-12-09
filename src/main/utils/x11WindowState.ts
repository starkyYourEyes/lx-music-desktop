import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

/**
 * Electron's skipTaskbar does nothing on Linux (NativeWindowViews::SetSkipTaskbar is Windows-only),
 * so a window it creates always gets a taskbar entry. Window managers read it from the EWMH
 * _NET_WM_STATE_SKIP_TASKBAR state, which a mapped window asks for with a _NET_WM_STATE client
 * message to the root window. This speaks just enough of the X11 protocol to send that message.
 */

const AUTH_NAME = 'MIT-MAGIC-COOKIE-1'
const SUBSTRUCTURE_NOTIFY_MASK = 0x80000
const SUBSTRUCTURE_REDIRECT_MASK = 0x100000
const NET_WM_STATE_REMOVE = 0
const NET_WM_STATE_ADD = 1
const SOURCE_APPLICATION = 1
const TIMEOUT_MS = 2000

const pad4 = (length: number) => (4 - (length % 4)) % 4

interface DisplayAddress {
  socketPath: string
  displayNumber: string
}

/** Only local displays (":0", ":1.0", "unix:0") are supported; the app always runs on one. */
export const parseDisplay = (display: string | undefined, socketDir = '/tmp/.X11-unix'): DisplayAddress | null => {
  const match = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(display ?? '')
  if (!match) return null
  return { socketPath: path.join(socketDir, `X${match[1]}`), displayNumber: match[1] }
}

/** Find the MIT-MAGIC-COOKIE-1 for a display in an Xauthority file. */
export const readAuthCookie = (file: Buffer, displayNumber: string, hostname = os.hostname()): Buffer | null => {
  let offset = 0
  let fallback: Buffer | null = null
  const readField = () => {
    const length = file.readUInt16BE(offset)
    const value = file.subarray(offset + 2, offset + 2 + length)
    offset += 2 + length
    return value
  }
  try {
    while (offset < file.length) {
      const family = file.readUInt16BE(offset)
      offset += 2
      const address = readField().toString()
      const number = readField().toString()
      const name = readField().toString()
      const data = readField()
      if (name != AUTH_NAME || (number != '' && number != displayNumber)) continue
      // FamilyLocal (256) entries are keyed by host name; FamilyWild (65535) matches any host.
      if (family == 65535 || (family == 256 && address == hostname)) return data
      fallback ??= data
    }
  } catch {}
  return fallback
}

const loadAuthCookie = (displayNumber: string, file: string): Buffer | null => {
  try {
    return readAuthCookie(fs.readFileSync(file), displayNumber)
  } catch {
    return null
  }
}

const buildSetupRequest = (cookie: Buffer | null) => {
  const name = cookie ? Buffer.from(AUTH_NAME) : Buffer.alloc(0)
  const data = cookie ?? Buffer.alloc(0)
  const header = Buffer.alloc(12)
  header.write('l', 0) // little-endian
  header.writeUInt16LE(11, 2)
  header.writeUInt16LE(0, 4)
  header.writeUInt16LE(name.length, 6)
  header.writeUInt16LE(data.length, 8)
  return Buffer.concat([header, name, Buffer.alloc(pad4(name.length)), data, Buffer.alloc(pad4(data.length))])
}

const buildInternAtom = (name: string) => {
  const bytes = Buffer.from(name)
  const request = Buffer.alloc(8)
  request.writeUInt8(16, 0) // InternAtom
  request.writeUInt8(0, 1) // only-if-exists: false
  request.writeUInt16LE(2 + (bytes.length + pad4(bytes.length)) / 4, 2)
  request.writeUInt16LE(bytes.length, 4)
  return Buffer.concat([request, bytes, Buffer.alloc(pad4(bytes.length))])
}

const buildStateClientMessage = (root: number, window: number, netWmState: number, stateAtom: number, enabled: boolean) => {
  const request = Buffer.alloc(44)
  request.writeUInt8(25, 0) // SendEvent
  request.writeUInt8(0, 1) // propagate: false
  request.writeUInt16LE(11, 2)
  request.writeUInt32LE(root, 4)
  request.writeUInt32LE(SUBSTRUCTURE_NOTIFY_MASK | SUBSTRUCTURE_REDIRECT_MASK, 8)
  // ClientMessage event
  request.writeUInt8(33, 12)
  request.writeUInt8(32, 13)
  request.writeUInt32LE(window, 16)
  request.writeUInt32LE(netWmState, 20)
  request.writeUInt32LE(enabled ? NET_WM_STATE_ADD : NET_WM_STATE_REMOVE, 24)
  request.writeUInt32LE(stateAtom, 28)
  request.writeUInt32LE(0, 32)
  request.writeUInt32LE(SOURCE_APPLICATION, 36)
  return request
}

const ATOM_CARDINAL = 6

/** GetProperty for one 32-bit CARDINAL value, used to read _NET_WM_PID. */
const buildGetCardinal = (window: number, property: number) => {
  const request = Buffer.alloc(24)
  request.writeUInt8(20, 0) // GetProperty
  request.writeUInt8(0, 1) // delete: false
  request.writeUInt16LE(6, 2)
  request.writeUInt32LE(window, 4)
  request.writeUInt32LE(property, 8)
  request.writeUInt32LE(ATOM_CARDINAL, 12)
  request.writeUInt32LE(0, 16)
  request.writeUInt32LE(1, 20)
  return request
}

/** The first screen's root window, from a successful connection setup reply. */
const readRootWindow = (reply: Buffer) => {
  const vendorLength = reply.readUInt16LE(24)
  const formatCount = reply.readUInt8(29)
  return reply.readUInt32LE(40 + vendorLength + pad4(vendorLength) + formatCount * 8)
}

interface X11Options {
  display?: string
  socketDir?: string
  authFile?: string
  /** The process the window must belong to (its _NET_WM_PID); nothing is sent otherwise. */
  pid?: number
}

/**
 * Ask the window manager to add or remove _NET_WM_STATE_SKIP_TASKBAR on a mapped X11 window.
 * Resolves false instead of throwing when there is no reachable local X display, and sends
 * nothing unless the window's _NET_WM_PID is this process: under Wayland, Electron's native
 * handle is not an X11 window id and could otherwise name another application's window.
 */
export const setX11SkipTaskbar = async(window: number, skip: boolean, {
  display = process.env.DISPLAY,
  socketDir,
  authFile = process.env.XAUTHORITY ?? path.join(os.homedir(), '.Xauthority'),
  pid = process.pid,
}: X11Options = {}): Promise<boolean> => {
  const address = parseDisplay(display, socketDir)
  if (!address) return false
  const cookie = loadAuthCookie(address.displayNumber, authFile)

  return new Promise<boolean>(resolve => {
    const socket = net.createConnection(address.socketPath)
    let buffer = Buffer.alloc(0)
    let root: number | null = null
    const replies: Buffer[] = []
    let done = false
    const finish = (result: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (result) socket.end()
      else socket.destroy()
      resolve(result)
    }
    const timer = setTimeout(() => { finish(false) }, TIMEOUT_MS)

    socket.on('connect', () => { socket.write(buildSetupRequest(cookie)) })
    socket.on('error', () => { finish(false) })
    socket.on('close', () => { finish(false) })
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk])
      if (root == null) {
        if (buffer.length < 8) return
        const length = 8 + buffer.readUInt16LE(6) * 4
        if (buffer.length < length) return
        if (buffer.readUInt8(0) != 1) { finish(false); return }
        root = readRootWindow(buffer.subarray(0, length))
        buffer = buffer.subarray(length)
        socket.write(Buffer.concat([
          buildInternAtom('_NET_WM_STATE'),
          buildInternAtom('_NET_WM_STATE_SKIP_TASKBAR'),
          buildInternAtom('_NET_WM_PID'),
        ]))
      }
      while (buffer.length >= 32) {
        // An error (type 0), such as BadWindow for a handle that is not an X11 window, ends it.
        if (buffer.readUInt8(0) != 1) { finish(false); return }
        const length = 32 + buffer.readUInt32LE(4) * 4
        if (buffer.length < length) return
        replies.push(buffer.subarray(0, length))
        buffer = buffer.subarray(length)
        if (replies.length == 3) socket.write(buildGetCardinal(window, replies[2].readUInt32LE(8)))
      }
      if (replies.length < 4) return
      const [netWmState, skipTaskbar] = replies.map(reply => reply.readUInt32LE(8))
      const owner = replies[3]
      // Reply format 32 with one item: the window's _NET_WM_PID.
      if (owner.readUInt8(1) != 32 || owner.readUInt32LE(16) != 1 || owner.readUInt32LE(32) != pid) {
        finish(false)
        return
      }
      socket.write(buildStateClientMessage(root, window, netWmState, skipTaskbar, skip), () => { finish(true) })
    })
  })
}
