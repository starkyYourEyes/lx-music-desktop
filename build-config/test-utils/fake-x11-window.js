/** Between units and pixels Electron takes the smallest whole rectangle around the exact one. */
const convert = ({ x, y, width, height }, from, to) => {
  const left = Math.floor(x * to / from)
  const top = Math.floor(y * to / from)
  return {
    x: left,
    y: top,
    width: Math.ceil((x + width) * to / from) - left,
    height: Math.ceil((y + height) * to / from) - top,
  }
}

/**
 * The place and size of an Electron window on Linux, where Electron and the window manager each have
 * their own idea of them. Written after the source of Electron 37 and what KWin was seen to do: a real
 * window gets the same numbers. `getScreen` returns the screen that a rectangle is on.
 */
module.exports = class FakeX11Window {
  constructor({ opened, scale, getScreen, isLinux = true }) {
    this.scale = scale
    this.getScreen = pixels => this.toPixels(getScreen(this.toUnits(pixels)))
    this.isLinux = isLinux
    this.visible = false
    this.resizable = true
    this.fullscreen = false
    /** In units: the size that Electron allows, or null for any. */
    this.fixedSize = null
    /** In pixels: the size that the window manager was told, and where it has the window now and had it before full screen. */
    this.limits = null
    this.pixels = this.toPixels(opened)
    this.pixelsBefore = null
    /** In pixels: the same two places as far as Electron knows. */
    this.known = this.pixels
    this.knownBefore = null
    /** In pixels: every place and size that the window had on the screen. */
    this.seen = []
  }

  toPixels(rect) { return convert(rect, 1, this.scale) }
  toUnits(rect) { return convert(rect, this.scale, 1) }

  /** The window manager puts the window somewhere, and Electron hears of it a little later. */
  put(pixels) {
    this.pixels = { ...pixels, ...this.limits }
    if (this.visible) this.seen.push(this.pixels)
    this.tell()
  }

  tell() { setImmediate(() => { this.known = this.pixels }) }

  /** Limits have no effect on a window in full screen, nor on one that the window manager does not know. */
  sendLimits() {
    const limits = this.fixedSize && this.toPixels({ x: 0, y: 0, ...this.fixedSize })
    this.limits = limits && { width: limits.width, height: limits.height }
    if (this.visible && !this.fullscreen) this.put(this.pixels)
  }

  isVisible() { return this.visible }
  isResizable() { return this.resizable }
  isFullScreen() { return this.fullscreen }
  getBounds() { return this.toUnits(this.known) }
  getNormalBounds() { return this.toUnits(this.knownBefore ?? this.known) }
  getMinimumSize() { return this.fixedSize ? [this.fixedSize.width, this.fixedSize.height] : [0, 0] }

  setBounds(bounds) {
    const { x, y, width, height } = { ...this.getBounds(), ...bounds }
    if (!this.resizable) this.fixedSize = { width, height }
    const wanted = this.toPixels({ x, y, width, height })
    const isMoved = wanted.x != this.known.x || wanted.y != this.known.y
    const isResized = wanted.width != this.known.width || wanted.height != this.known.height
    // New limits only reach the window manager together with a new size.
    if (isResized) {
      this.sendLimits()
      Object.assign(wanted, this.limits)
    }
    this.known = wanted
    // Only what has changed is asked for. In full screen a window cannot be moved.
    const { x: left, y: top, ...size } = wanted
    if ((isMoved || isResized) && (!this.visible || !this.fullscreen)) this.put({ ...this.pixels, ...isMoved && { x: left, y: top }, ...isResized && size })
  }

  setPosition(x, y) { this.setBounds({ x, y }) }

  /** There is no such property on Linux: the size that Electron reads becomes the only one allowed. */
  setResizable(isResizable) {
    if (isResizable == this.resizable) return
    const { width, height } = this.getBounds()
    this.resizable = isResizable
    this.fixedSize = isResizable ? null : { width, height }
    if (this.isLinux) this.sendLimits()
  }

  setFullScreen(isFullscreen) {
    if (isFullscreen == this.fullscreen) return
    if (this.isLinux) {
      // Only a window that can be resized gets into full screen. A hidden one is shown, but cannot leave.
      if (isFullscreen ? !this.resizable : !this.visible) return
      this.visible = true
    }
    this.fullscreen = isFullscreen
    if (isFullscreen) this.cover()
    else {
      this.known = this.knownBefore
      this.knownBefore = null
      this.put(this.pixelsBefore)
    }
  }

  /** Into full screen: leaving it takes the window back to where it is now. */
  cover() {
    this.knownBefore = this.known
    this.pixelsBefore = this.pixels
    this.put(this.getScreen(this.pixels))
    this.known = this.pixels
  }

  show() {
    if (this.visible) return
    this.visible = true
    if (!this.fullscreen) this.put(this.pixels)
    // To the window manager a window that was hidden is a new one.
    else if (this.isLinux) this.cover()
  }

  hide() { this.visible = false }
}
