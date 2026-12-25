import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

/**
 * Speaks just enough of the X11 protocol for what Electron cannot do on Linux: keep a window from
 * showing up in the taskbar (openX11TaskbarState), take a hidden window out of the window manager's
 * hands for a moment (shrinkX11Window) and tell whether the work area can be relied on
 * (isX11WorkAreaOutdated).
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

/** GetWindowAttributes (3) and GetGeometry (14) only take the window. */
const buildQuery = (opcode: 3 | 14, window: number) => {
  const request = Buffer.alloc(8)
  request.writeUInt8(opcode, 0)
  request.writeUInt16LE(2, 2)
  request.writeUInt32LE(window, 4)
  return request
}

const buildSetOverrideRedirect = (window: number, enabled: boolean) => {
  const request = Buffer.alloc(16)
  request.writeUInt8(2, 0) // ChangeWindowAttributes
  request.writeUInt16LE(4, 2)
  request.writeUInt32LE(window, 4)
  request.writeUInt32LE(0x200, 8) // override-redirect
  request.writeUInt32LE(enabled ? 1 : 0, 12)
  return request
}

const buildResize = (window: number, width: number, height: number) => {
  const request = Buffer.alloc(20)
  request.writeUInt8(12, 0) // ConfigureWindow
  request.writeUInt16LE(5, 2)
  request.writeUInt32LE(window, 4)
  request.writeUInt16LE(4 | 8, 8) // width and height
  request.writeUInt32LE(width, 12)
  request.writeUInt32LE(height, 16)
  return request
}

const ATOM_CARDINAL = 6

/** GetProperty for 32-bit CARDINAL values, such as _NET_WM_PID. */
const buildGetCardinals = (window: number, property: number, count: number) => {
  const request = Buffer.alloc(24)
  request.writeUInt8(20, 0) // GetProperty
  request.writeUInt8(0, 1) // delete: false
  request.writeUInt16LE(6, 2)
  request.writeUInt32LE(window, 4)
  request.writeUInt32LE(property, 8)
  request.writeUInt32LE(ATOM_CARDINAL, 12)
  request.writeUInt32LE(0, 16)
  request.writeUInt32LE(count, 20)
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
  /** The process the window must belong to (its _NET_WM_PID); nothing is changed otherwise. */
  pid?: number
}

interface X11Session {
  root: number
  /** Requests that have no reply. An X11 error in one of them ends the session. */
  send: (...requests: Buffer[]) => void
  /** A request with a reply. Rejects without one after TIMEOUT_MS, or when the session has ended. */
  request: (request: Buffer) => Promise<Buffer>
  /** What was sent before still reaches the server. */
  close: () => void
}

/** Rejects when there is no reachable local X display. */
const openSession = async({
  display = process.env.DISPLAY,
  socketDir,
  authFile = process.env.XAUTHORITY ?? path.join(os.homedir(), '.Xauthority'),
}: X11Options): Promise<X11Session> => {
  const address = parseDisplay(display, socketDir)
  if (!address) throw new Error('x11_display_unsupported')
  const cookie = loadAuthCookie(address.displayNumber, authFile)
  const socket = net.createConnection(address.socketPath)
  const waiting: Array<{ resolve: (reply: Buffer) => void, reject: (error: Error) => void }> = []
  let buffer = Buffer.alloc(0)
  let isSetUp = false
  let ended: Error | null = null

  const end = (error: Error) => {
    ended ??= error
    socket.destroy()
    for (const { reject } of waiting.splice(0)) reject(ended)
  }
  socket.on('error', end)
  socket.on('close', () => { end(new Error('x11_connection_closed')) })
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk])
    while (buffer.length >= (isSetUp ? 32 : 8)) {
      const type = buffer.readUInt8(0)
      const length = isSetUp
        ? 32 + (type == 1 ? buffer.readUInt32LE(4) * 4 : 0)
        : 8 + buffer.readUInt16LE(6) * 4
      if (buffer.length < length) return
      const packet = buffer.subarray(0, length)
      buffer = buffer.subarray(length)
      if (type == 1) {
        isSetUp = true
        waiting.shift()?.resolve(packet)
      } else if (type == 0 || !isSetUp) { // such as BadWindow for a handle that is not an X11 window
        end(new Error('x11_request_failed'))
        return
      } // else an event that every client gets
    }
  })

  const request = async(data: Buffer) => new Promise<Buffer>((resolve, reject) => {
    if (ended) {
      reject(ended)
      return
    }
    // A late reply still takes its place in the queue.
    const timer = setTimeout(() => { reject(new Error('x11_timeout')) }, TIMEOUT_MS)
    waiting.push({
      resolve: reply => { clearTimeout(timer); resolve(reply) },
      reject: error => { clearTimeout(timer); reject(error) },
    })
    socket.write(data)
  })
  try {
    return {
      root: readRootWindow(await request(buildSetupRequest(cookie))),
      send: (...requests) => { socket.write(Buffer.concat(requests)) },
      request,
      close: () => { socket.end() },
    }
  } catch (error) {
    socket.destroy()
    throw error
  }
}

const internAtom = async(session: X11Session, name: string) => (await session.request(buildInternAtom(name))).readUInt32LE(8)

/** The values of a CARDINAL property, null when the window does not have all of them. */
const getCardinals = async(session: X11Session, window: number, property: string, count: number) => {
  const reply = await session.request(buildGetCardinals(window, await internAtom(session, property), count))
  if (reply.readUInt8(1) != 32 || reply.readUInt32LE(16) != count) return null
  return Array.from({ length: count }, (_, i) => reply.readUInt32LE(32 + i * 4))
}

/**
 * Whether the window's _NET_WM_PID is this process: under Wayland, Electron's native handle is
 * not an X11 window id and could otherwise name another application's window.
 */
const ownsWindow = async(session: X11Session, window: number, pid: number) => (
  (await getCardinals(session, window, '_NET_WM_PID', 1))?.[0] == pid
)

/**
 * Whether the work area is left over from a smaller scale. KWin does not correct _NET_WORKAREA when
 * the scale goes up, for example because a 4K screen was connected, until a panel changes. Chromium
 * then takes the primary screen to end far above its lower edge.
 *
 * Such a work area ends short of both the right and the lower edge of all screens together, by about
 * the same share. A panel takes space at one edge only, so just panels at both of these edges look
 * alike: 4 % leaves room for thin ones and still notices the step from 100 % to 105 %.
 */
export const isX11WorkAreaOutdated = async(options: X11Options = {}): Promise<boolean> => {
  let session: X11Session | null = null
  try {
    session = await openSession(options)
    const [workArea, screens] = await Promise.all([
      getCardinals(session, session.root, '_NET_WORKAREA', 4),
      session.request(buildQuery(14, session.root)),
    ])
    if (!workArea) return false
    const [x, y, width, height] = workArea
    return (x + width) / screens.readUInt16LE(16) < 0.96 && (y + height) / screens.readUInt16LE(18) < 0.96
  } catch {
    return false
  } finally {
    session?.close()
  }
}

export interface X11TaskbarState {
  /** Call it each time the window is shown: a window manager drops these states when it is hidden. */
  apply: (skip: boolean) => Promise<void>
  close: () => void
}

/**
 * Electron's skipTaskbar does nothing on Linux (NativeWindowViews::SetSkipTaskbar is Windows-only),
 * so a window it creates always gets a taskbar entry. KWin also marks a window that is shown without
 * focus as calling for attention, which highlights that entry and brings up an auto-hidden panel.
 * Window managers keep both in the EWMH _NET_WM_STATE, which a client message to the root window
 * changes, but only while the window is shown. A taskbar notices a new window within milliseconds,
 * so open this before showing the window. Resolves null when the window is not an X11 window of this
 * process, or there is no local X display.
 */
export const openX11TaskbarState = async(window: number, { pid = process.pid, ...options }: X11Options = {}): Promise<X11TaskbarState | null> => {
  let session: X11Session | null = null
  try {
    session = await openSession(options)
    const [netWmState, skipTaskbar, demandsAttention] = await Promise.all([
      internAtom(session, '_NET_WM_STATE'),
      internAtom(session, '_NET_WM_STATE_SKIP_TASKBAR'),
      internAtom(session, '_NET_WM_STATE_DEMANDS_ATTENTION'),
    ])
    if (!await ownsWindow(session, window, pid)) throw new Error('x11_foreign_window')

    const { root, send, request, close } = session
    return {
      apply: async skip => {
        const messages = [
          buildStateClientMessage(root, window, netWmState, skipTaskbar, skip),
          buildStateClientMessage(root, window, netWmState, demandsAttention, false),
        ]
        send(...messages)
        try {
          // The server may have handled these before Electron's request to show the window, and a
          // window manager ignores them for a window it does not have yet. After a reply it cannot.
          await request(buildQuery(3, window))
          send(...messages)
        } catch {}
      },
      close,
    }
  } catch {
    session?.close()
    return null
  }
}

const isMapped = (attributes: Buffer) => attributes.readUInt8(26) != 0
const isOverrideRedirect = (attributes: Buffer) => attributes.readUInt8(27) != 0

/**
 * Make a hidden window one pixel large and override-redirect, so that showing it for a moment gives
 * no taskbar entry, focus change or animation. Resolves a function that undoes both; call it after
 * hiding the window again, it waits until the window has left the screen. Resolves null when the
 * window was not changed: it is not a hidden window of this process, or there is no local X display.
 */
export const shrinkX11Window = async(window: number, { pid = process.pid, ...options }: X11Options = {}): Promise<(() => Promise<boolean>) | null> => {
  let session: X11Session | null = null
  let undo: Buffer[] = []
  const query = buildQuery(3, window)
  try {
    session = await openSession(options)
    if (!await ownsWindow(session, window, pid)) throw new Error('x11_foreign_window')
    const attributes = await session.request(query)
    if (isMapped(attributes) || isOverrideRedirect(attributes)) throw new Error('x11_window_in_use')
    const geometry = await session.request(buildQuery(14, window))
    undo = [
      buildResize(window, geometry.readUInt16LE(16), geometry.readUInt16LE(18)),
      buildSetOverrideRedirect(window, false),
    ]
    session.send(buildSetOverrideRedirect(window, true), buildResize(window, 1, 1))
    await session.request(query) // answered only after both were carried out
  } catch {
    if (undo.length) session?.send(...undo)
    session?.close()
    return null
  }

  const { request, send, close } = session
  return async() => {
    try {
      // Undone while on screen, the full-size window would stay there without a window manager.
      for (let i = 0; i < 100 && isMapped(await request(query)); i++) await new Promise(resolve => setTimeout(resolve, 10))
    } catch {}
    send(...undo)
    try {
      await request(query)
      return true
    } catch {
      return false
    } finally {
      close()
    }
  }
}
