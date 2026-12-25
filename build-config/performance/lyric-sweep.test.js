const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const load = require('../../scripts/test-utils/load-ts-module')

const playerDir = path.resolve(__dirname, '../../src/common/utils/lyric-font-player')
const ROW_HEIGHT = 20
const FRAME = 16
const parse = value => Number.parseFloat(value) || 0

/**
 * Just enough of a page: elements with a style, words with the places the test gives them, and timers, frames and
 * animations that follow a clock of their own.
 */
const createPage = ({ places = {}, left = 100, top = 200 } = {}) => {
  const page = { now: 5000, places, left, top, animations: new Set(), listeners: new Map(), observers: new Set(), frameCount: 0, copyShift: 0 }
  const timers = new Map()
  const frames = new Map()
  // A browser cuts each length down to 1/64 of a pixel of the screen, and tells places as numbers of less precision.
  const unit = () => 64 * page.window.devicePixelRatio
  const createRect = ({ left, top, width, height }) => Object.fromEntries(
    Object.entries({ left, top, right: left + width, bottom: top + height, width, height }).map(([name, value]) => [name, Math.fround(value)]))
  let nextId = 0

  class Style {
    get cssText() { return Object.entries(this).map(([name, value]) => `${name}:${value}`).join(';') }
    set cssText(text) { for (const rule of text.split(';')) { const [name, ...value] = rule.split(':'); if (value.length) this.setProperty(name.trim(), value.join(':').trim()) } }
    setProperty(name, value) { this[name.replace(/^-/, '').replace(/-(\w)/g, (_, letter) => letter.toUpperCase())] = value }
  }
  class Element {
    constructor(tag) {
      Object.assign(this, { tag, children: [], parentElement: null, text: '' })
      const style = new Style()
      Object.defineProperty(this, 'style', { get: () => style, set: text => { style.cssText = text } })
      const names = new Set()
      this.classList = {
        add: name => { names.add(name) },
        remove: name => { names.delete(name) },
        contains: name => names.has(name),
      }
      Object.defineProperty(this, 'className', { get: () => [...names].join(' '), set: value => { names.clear(); for (const name of value.split(' ')) if (name) names.add(name) } })
    }

    get textContent() { return this.text + this.children.map(child => child.textContent).join('') }
    set textContent(text) { for (const child of [...this.children]) child.remove(); this.text = text }
    get isConnected() { return this == page.body || !!this.parentElement?.isConnected }
    appendChild(child) { child.remove(); child.parentElement = this; this.children.push(child); return child }
    append(...children) { for (const child of children) this.appendChild(child) }
    remove() { if (!this.parentElement) return; const { children } = this.parentElement; children.splice(children.indexOf(this), 1); this.parentElement = null }
    contains(node) { for (; node; node = node.parentElement) if (node == this) return true; return false }
    cloneNode() {
      const copy = new Element(this.tag)
      copy.className = this.className
      Object.assign(copy.style, this.style)
      copy.text = this.text
      copy.append(...this.children.map(child => child.cloneNode()))
      return copy
    }

    /** Boxes stand where their style puts them; the block with the words of a line, and what is around it, where the page says. */
    getBox() {
      if (this.style.position != 'absolute') return { left: page.left, top: page.top, width: 400, height: 60 }
      const parent = this.parentElement.getBox()
      const [left, top, width, height] = ['left', 'top', 'width', 'height'].map(name => Math.trunc(parse(this.style[name]) * unit()) / unit())
      return { left: parent.left + left, top: parent.top + top, width, height }
    }

    getBoundingClientRect() {
      if (this.tag == 'span') return this.getClientRects()[0]
      return createRect(this.getBox())
    }

    getClientRects() {
      if (!this.isConnected || page.isHidden) return []
      const rect = (left, top, width) => createRect({ left, top, width, height: ROW_HEIGHT })
      const place = page.places[this.text]
      if (!place.length) return []
      if (!Array.isArray(place[0])) {
        const [x, end, row = 0] = place
        const block = this.parentElement.getBox()
        if (this.parentElement.style.position != 'absolute') return [rect(block.left + x, block.top + row * ROW_HEIGHT, end - x)]
        // A copy of a row: its words follow each other from the left, a little way into the block.
        const [first] = page.places[this.parentElement.children[0].text]
        const isFirst = this == this.parentElement.children[0]
        return [rect(block.left + 3 + x - first + (isFirst ? 0 : page.copyShift), block.top + 2, end - x)]
      }
      return place.map(([x, end, row]) => rect(page.left + x, page.top + row * ROW_HEIGHT, end - x))
    }
  }
  class KeyframeEffect {
    constructor(target, keyframes, options) {
      const offsets = keyframes.map(({ offset }) => offset ?? null).filter(offset => offset != null)
      if (offsets.some((offset, index) => !(offset >= (offsets[index - 1] ?? 0) && offset <= 1))) throw new TypeError(`Offsets must be in order: ${offsets}`)
      Object.assign(this, { target, keyframes, options })
    }
  }
  class Animation {
    constructor(effect) { this.effect = effect; this.startTime = null; page.animations.add(this) }
    get currentTime() { return this.startTime == null ? null : page.now - this.startTime }
    set currentTime(time) { this.startTime = page.now - time }
    play() { this.startTime ??= page.now }
    cancel() { this.startTime = null; page.animations.delete(this) }
    addEventListener(name, listener) { this['on' + name] = listener }
  }

  page.body = new Element('body')
  page.stage = new Element('div')
  page.stage.style = 'position:absolute;left:0px;top:0px;width:1000px;height:600px'
  page.window = {
    performance: { now: () => page.now },
    devicePixelRatio: 1,
    KeyframeEffect,
    Animation,
    ResizeObserver: class {
      constructor(callback) { this.callback = callback }
      // The first call only says what the sizes are, one call for everything that is observed since the last frame.
      observe(element) {
        if (!page.observers.has(this)) page.window.setTimeout(() => { if (page.observers.has(this)) this.callback() }, 0)
        page.observers.add(this)
        ;(this.elements ??= new Set()).add(element)
      }

      disconnect() { page.observers.delete(this) }
    },
    getComputedStyle: element => ({ getPropertyValue: name => element.computed?.[name] ?? `${name} of ${element.tag}` }),
    setTimeout(callback, delay = 0) { timers.set(++nextId, { at: page.now + delay, callback }); return nextId },
    clearTimeout(id) { timers.delete(id) },
    requestAnimationFrame(callback) { frames.set(++nextId, callback); return nextId },
    cancelAnimationFrame(id) { frames.delete(id) },
    addEventListener(name, listener) { page.listeners.set(listener, name) },
    removeEventListener(name, listener) { page.listeners.delete(listener) },
  }
  page.document = { hidden: false, body: page.body, createElement: tag => new Element(tag), timeline: { get currentTime() { return page.now } } }
  /** Something the browser would tell the page. */
  page.emit = (name, target = page.body) => { for (const [listener, wanted] of [...page.listeners]) if (wanted == name) listener({ type: name, target }) }
  page.resize = element => { for (const observer of [...page.observers]) if (observer.elements.has(element)) observer.callback() }
  page.countFrameRequests = () => frames.size
  page.wait = ms => {
    const end = page.now + ms
    for (;;) {
      const finish = animation => animation.startTime + (animation.effect.options.delay ?? 0) + animation.effect.options.duration
      const next = [
        ...[...timers].map(([id, { at, callback }]) => ({ at, run() { timers.delete(id); callback() } })),
        ...[...page.animations].filter(animation => animation.startTime != null && !animation.isFinished)
          .map(animation => ({ at: finish(animation), run() { animation.isFinished = true; animation.onfinish?.() } })),
        ...(frames.size && !page.isHidden ? [{ at: (Math.floor(page.now / FRAME) + 1) * FRAME, run() { page.frameCount++; const all = [...frames.values()]; frames.clear(); for (const callback of all) callback() } }] : []),
      ].sort((a, b) => a.at - b.at)[0]
      if (!next || next.at > end) break
      page.now = Math.max(page.now, next.at)
      next.run()
    }
    page.now = end
  }
  /** The value of a property that an animation gives its element now, as a number. */
  page.valueOf = (animation, property) => {
    const { keyframes, options } = animation.effect
    const progress = Math.min(Math.max((animation.currentTime - (options.delay ?? 0)) / options.duration, 0), 1)
    const points = keyframes.map((frame, index) => [frame.offset ?? index / (keyframes.length - 1), Number.parseFloat(/-?[\d.]+(?:e-?\d+)?/.exec(frame[property])[0])])
    // Where there is no first or last keyframe the browser moves from and to what the element has without the animation.
    if (points[0][0] > 0) points.unshift([0, 0])
    if (points.at(-1)[0] < 1) points.push([1, 0])
    const index = Math.max(points.findIndex(([offset]) => offset > progress), 0) || (progress >= 1 ? points.length : 0)
    if (!index) return points[0][1]
    if (index >= points.length) return points.at(-1)[1]
    const [[from, a], [to, b]] = [points[index - 1], points[index]]
    return a + (b - a) * (progress - from) / (to - from)
  }
  page.animationsOf = element => [...page.animations].filter(animation => animation.startTime != null && animation.effect.target == element)
  /** Where an element that is moved by a transform is moved to. */
  page.shiftOf = element => page.animationsOf(element).reduce((sum, animation) => sum + page.valueOf(animation, 'transform'), 0)
  return page
}

const startPage = (t, options) => {
  const page = createPage(options)
  const original = Object.fromEntries(['window', 'document'].map(name => [name, Object.getOwnPropertyDescriptor(global, name)]))
  global.window = page.window
  global.document = page.document
  t.after(() => { for (const [name, value] of Object.entries(original)) if (value) Object.defineProperty(global, name, value); else delete global[name] })
  const mocks = {}
  for (const name of ['utils', 'sweep', 'font-player', 'line-player']) {
    try { mocks[`./${name}`] = load(path.join(playerDir, `${name}.js`), mocks) } catch (error) { if (error.code != 'ENOENT') throw error }
  }
  page.Lyric = load(path.join(playerDir, 'index.js'), mocks).default
  return page
}
/** A player whose lines stand in the page, unless they are not to be shown. */
const startLyric = (page, text, { isShown = true, ...options } = {}) => {
  let lines = []
  const lyric = new page.Lyric({ onSetLyric(value) { lines = value }, onUpdateLyric(value) { lines = value }, ...options })
  lyric.setLyric(text)
  lyric.show = () => { page.body.textContent = ''; page.body.append(...lines.map(line => line.dom_line), page.stage) }
  if (isShown) lyric.show()
  return lyric
}
/** Far less than the 1/64 of a pixel that a browser counts in. */
const isSame = (a, b) => Math.abs(a - b) < 1e-3
const wordsOf = element => element.tag == 'span' ? [element] : element.children.flatMap(wordsOf)
/** The words of a line that belong to it, without any copies of them. */
const ownWords = line => line.children[0].children.find(child => child.className == 'font-lrc').children
const copiesOf = page => {
  const own = new Set(page.body.children.filter(child => child != page.stage).flatMap(ownWords))
  return wordsOf(page.body).filter(word => !own.has(word))
}
/** How much of each word of a line looks sung, whatever way it is drawn. A word that is not drawn exactly once is a mistake. */
const look = (page, line, isVertical = false) => ownWords(line).filter(word => word.getClientRects()[0]?.width).map(word => {
  const copies = copiesOf(page).filter(copy => copy.text == word.text && copy.style.visibility != 'hidden')
  if (word.style.visibility != 'hidden') {
    assert.equal(copies.length, 0, `"${word.text}" is drawn twice`)
    const [animation] = page.animationsOf(word)
    const size = animation
      ? page.valueOf({ ...animation, currentTime: animation.currentTime, effect: { ...animation.effect, keyframes: animation.effect.keyframes.map(({ backgroundSize }) => ({ size: backgroundSize.split(' ')[isVertical ? 1 : 0] })) } }, 'size')
      : parse(word.style.backgroundSize?.split(' ')[isVertical ? 1 : 0])
    return size / 100
  }
  assert.equal(copies.length, 2, `"${word.text}" has a sung and an unsung copy`)
  const place = word.getBoundingClientRect()
  const [sung, unsung] = ['100% 100%', '0 100%'].map(size => {
    const copy = copies.find(copy => copy.style.backgroundSize == size)
    assert.ok(copy, `a copy with ${size}`)
    let shift = 0
    let window = null
    for (let node = copy.parentElement; node && node != page.body; node = node.parentElement) {
      shift += page.shiftOf(node)
      if (node.style.overflow == 'hidden') window ??= node
    }
    assert.equal(+shift.toFixed(6), 0, 'a copy stays where it is while its window moves')
    const at = copy.getBoundingClientRect()
    for (const side of ['left', 'top', 'right']) assert.ok(isSame(at[side], place[side]), `a copy lies on the word: ${side} ${at[side]} for ${place[side]}`)
    const box = window.getBoundingClientRect()
    const x = page.shiftOf(window)
    assert.ok(box.top <= place.top && box.bottom >= place.bottom, 'the window shows the full height of the row')
    return [box.left + x, box.right + x]
  })
  assert.ok(isSame(sung[1], unsung[0]), `the windows meet: ${sung[1]} and ${unsung[0]}`)
  assert.ok(sung[0] <= place.left && unsung[1] >= place.right, 'the windows show the whole word')
  return Math.min(Math.max((sung[1] - place.left) / (place.right - place.left), 0), 1)
})
const isCopied = page => copiesOf(page).length > 0
const near = (actual, expected, message) => {
  assert.equal(actual.length, expected.length)
  actual.forEach((value, index) => { assert.ok(Math.abs(value - expected[index]) < 1e-4, `${message ?? ''} ${actual} instead of ${expected}`) })
}

const LINE = '[00:00.000]<0,1000>aa<1000,1000>bb<2000,1000>cc\n[00:05.000]<0,1000>dd'
const PLACES = { aa: [0, 40], bb: [40, 90], cc: [90, 100], dd: [0, 30] }
// The words fill a little later than the clock of the lines says, see font-player.js.
const LATE = 60
/** How much of the words of LINE is sung at a time of that clock. */
const sungAt = time => [0, 1000, 2000].map(start => Math.min(Math.max((time - LATE - start) / 1000, 0), 1))

test('the words of a line fill up while they are sung', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  near(look(page, line), [0, 0, 0])
  let time = 0
  for (const step of [30, 30, 440, 300, 200, 1, 599, 500, 700]) {
    page.wait(step)
    time += step
    near(look(page, line), sungAt(time), `after ${time} ms:`)
  }
})

test('the words fill as late as they did when each of them was started by a timer and drawn by the page: the sound is late as well', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  page.wait(60)
  near(look(page, line), [0, 0, 0])
  page.wait(500)
  near(look(page, line), [0.5, 0, 0])
  lyric.pause()
  near(look(page, line), [0.5, 0, 0], 'a pause leaves the words as they look')
})

test('a line that lies still is not drawn again for each frame: windows move over two copies of it', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  page.wait(300)
  assert.ok(isCopied(page))
  const properties = new Set([...page.animations].flatMap(animation => animation.effect.keyframes.flatMap(Object.keys)))
  assert.deepEqual([...properties].filter(name => name != 'offset'), ['transform'])
  for (const animation of page.animations) assert.ok(animation.effect.keyframes.every(({ transform }) => /^translateX\(-?[\d.e-]+px\)$/.test(transform)), 'the compositor can only do pixels')
  const { frameCount } = page
  page.wait(1000)
  assert.equal(page.frameCount, frameCount, 'no script runs for a frame')
  near(look(page, line), sungAt(1300))
})

test('the copies look like the words: they get the computed style of them', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  for (const word of ownWords(page.body.children[0])) word.computed = { 'font-size': '22px', 'letter-spacing': '1px', 'background-color': 'red', 'padding-left': '3px' }
  lyric.play(0)
  page.wait(300)
  const [copy] = copiesOf(page)
  assert.deepEqual([copy.style.fontSize, copy.style.letterSpacing, copy.style.backgroundColor, copy.style.paddingLeft], ['22px', '1px', 'red', '3px'])
  // Their box is no wider than the row, and has to leave it in one piece. The pointer finds the line as before.
  assert.deepEqual([copy.parentElement.style.whiteSpace, copy.parentElement.style.pointerEvents], ['nowrap', 'none'])
})

test('nothing moves while the lines are in no page', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE, { isShown: false })
  lyric.play(0)
  page.wait(2500)
  assert.equal(page.animations.size, 0)
  assert.ok(page.frameCount < 3, `${page.frameCount} frames`)
})

test('a page that opens in the middle of a line shows how far it is', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE, { isShown: false })
  lyric.play(0)
  page.wait(1250)
  lyric.show()
  lyric.refresh()
  near(look(page, page.body.children[0]), sungAt(1250))
  page.wait(500)
  near(look(page, page.body.children[0]), sungAt(1750))
})

test('a page that only gets a line when it is played, like the desktop lyrics', t => {
  const page = startPage(t, { places: PLACES })
  let lines = []
  const lyric = startLyric(page, LINE, {
    isShown: false,
    onSetLyric(value) { lines = value },
    onPlay(num) {
      page.body.textContent = ''
      page.body.append(lines[num].dom_line)
    },
  })
  assert.deepEqual(lines.map(({ text }) => text), ['aabbcc', 'dd'])
  lyric.play(4000)
  page.wait(1050 + LATE)
  near(look(page, page.body.children[0]), [0.05])
  page.wait(250)
  near(look(page, page.body.children[0]), [0.3])
  assert.ok(isCopied(page))
})

test('lines that nobody sees leave nothing behind for the time when frames are drawn again', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE, { isShown: false })
  page.isHidden = true
  lyric.play(0)
  const count = page.countFrameRequests()
  page.wait(5100)
  assert.equal(page.countFrameRequests(), count, 'the second line is sung')
  lyric.pause()
  assert.equal(page.countFrameRequests(), 0)
})

test('a page that opens during a pause shows how far the line was', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE, { isShown: false })
  lyric.play(0)
  page.wait(1250)
  lyric.pause()
  page.wait(4000)
  lyric.show()
  lyric.refresh()
  page.wait(500)
  near(look(page, page.body.children[0]), sungAt(1250))
  assert.equal(page.animations.size, 0)
})

test('a line in two rows: the second one waits for the first', t => {
  const page = startPage(t, { places: { aa: [20, 60], bb: [60, 90], cc: [0, 50, 1], dd: [0, 30] } })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  page.wait(300)
  assert.ok(isCopied(page))
  for (const time of [300, 1000, 1500, 2000, 2400, 2999]) {
    page.wait(time - (page.now - 5000))
    near(look(page, line), sungAt(time), `after ${time} ms:`)
  }
})

test('words whose boxes lie over each other change colour one after the other', t => {
  // The desktop lyrics give each word a margin of -0.11em, so that nothing of a letter that leans out is cut off.
  const page = startPage(t, { places: { aa: [0, 44], bb: [36, 94], cc: [86, 110], dd: [0, 30] } })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  page.wait(1000 + LATE)
  assert.ok(isCopied(page))
  const [word, next] = look(page, line)
  assert.ok(next <= 4 / 58 + 1e-6, `only the empty edge of the next word is reached, not ${next}`)
  assert.ok(word >= 40 / 44 - 1e-6, `the edge does not go back into the word before, to ${word}`)
  page.wait(500)
  near(look(page, line).slice(1), [0.5, 0])
})

test('a pause leaves the words as they are, without copies and without anything that runs', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  for (const time of [40, 1300]) {
    lyric.play(0)
    page.wait(time)
    lyric.pause()
    assert.equal(isCopied(page), false)
    assert.equal(page.animations.size, 0)
    page.wait(3000)
    near(look(page, line), sungAt(time))
  }
  lyric.play(1300)
  assert.equal(page.animations.size, 2, 'the first word is over')
  page.wait(300)
  assert.ok(isCopied(page))
  near(look(page, line), sungAt(1600))
})

test('words that begin a moment before the one before is over, or some time after the line, are copied as well', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, '[00:00.000]<500,500>aa<990,1010>bb<2000,1000>cc\n[00:05.000]<0,1000>dd')
  const [line] = page.body.children
  lyric.play(0)
  page.wait(300)
  assert.ok(isCopied(page))
  near(look(page, line), [0, 0, 0])
  page.wait(460)
  near(look(page, line), [0.4, 0, 0])
  page.wait(735 + LATE)
  const [first, second, third] = look(page, line)
  assert.deepEqual([first, third], [1, 0])
  assert.ok(Math.abs(second - 0.5) < 0.01, `${second}`)
})

test('after its last word a line is complete, and nothing of the copies is left', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  page.wait(2990 + LATE)
  assert.equal(line.classList.contains('played'), false)
  page.wait(20)
  assert.equal(line.classList.contains('played'), true)
  assert.equal(isCopied(page), false)
  assert.equal(page.animations.size, 0)
  assert.equal(page.listeners.size + page.observers.size, 0)
  near(look(page, line), [1, 1, 1])

  lyric.play(1300)
  assert.equal(line.classList.contains('played'), false, 'a jump back into it')
  near(look(page, line), sungAt(1300))
  lyric.play(4000)
  assert.equal(line.classList.contains('played'), true, 'a jump behind its last word')
  near(look(page, line), [1, 1, 1])
  assert.equal(page.animations.size, 0)
})

test('a jump to another line leaves the ones before it complete and the ones after it empty', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [first, second] = page.body.children
  lyric.play(0)
  page.wait(500)
  lyric.play(5500 + LATE)
  near(look(page, first), [1, 1, 1])
  near(look(page, second), [0.5])
  page.wait(300)
  near(look(page, second), [0.8])
  lyric.play(100)
  near(look(page, first), sungAt(100))
  near(look(page, second), [0])
})

for (const [how, move] of [
  ['scrolled', page => { page.top -= 30; page.emit('scroll') }],
  ['given another width', (page, line) => { page.places = { ...page.places, aa: [0, 60], bb: [60, 90] }; page.resize(line) }],
  ['on a stage that gets another size', page => { page.left += 7; page.resize(page.stage) }],
  ['in a window that gets another size', page => { page.left += 7; page.emit('resize') }],
]) {
  test(`a line that is ${how} is drawn again at once, and copied again when it lies still`, t => {
    const page = startPage(t, { places: PLACES })
    const lyric = startLyric(page, LINE)
    lyric.setStage(() => ({ element: page.stage, top: 0, bottom: 600 }))
    const [line] = page.body.children
    lyric.play(0)
    page.wait(300)
    page.emit('scroll', page.stage)
    assert.ok(isCopied(page), 'something beside the lyrics may be scrolled')
    move(page, line)
    assert.equal(isCopied(page), false)
    near(look(page, line), sungAt(300))
    page.wait(400)
    assert.ok(isCopied(page))
    near(look(page, line), sungAt(700))
  })
}

test('a line is not copied while it moves', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  lyric.play(0)
  for (let i = 0; i < 20; i++) {
    page.wait(20)
    page.top--
    assert.equal(isCopied(page), false)
  }
  page.wait(300)
  assert.ok(isCopied(page))
})

for (const [what, { places = PLACES, text = LINE, shift = 0, isVertical = false }] of [
  ['a word that goes on in the next row', { places: { ...PLACES, bb: [[40, 90, 0], [0, 20, 1]] } }],
  ['words that are sung at the same time', { text: LINE.replace('<1000,1000>', '<400,1600>') }],
  ['a word that is sung longer than the last one', { text: LINE.replace('<0,1000>', '<0,3000>').replace('<2000,1000>', '<2000,500>') }],
  ['words from the right to the left', { places: { ...PLACES, aa: [60, 100], bb: [10, 60], cc: [0, 10] } }],
  ['copies that do not lie on the words', { shift: 1 }],
  ['upright lines', { isVertical: true }],
  ['words in a row that is cut off', { places: { ...PLACES, cc: [0, 10, 3] } }],
]) {
  test(`${what} keep their own animation`, t => {
    const page = startPage(t, { places })
    page.copyShift = shift
    const lyric = startLyric(page, text, { isVertical })
    const [line] = page.body.children
    lyric.play(0)
    page.wait(1500)
    assert.equal(isCopied(page), false)
    const { frameCount } = page
    const words = [...text.split('\n')[0].matchAll(/<(\d+),(\d+)>/g)].map(([, start, duration]) => [+start, +duration])
    const check = time => {
      if (Array.isArray(places.bb[0])) return
      near(look(page, line, isVertical), words.map(([start, duration]) => Math.min(Math.max((time - LATE - start) / duration, 0), 1)))
    }
    check(1500)
    page.wait(1200)
    check(2700)
    assert.equal(page.frameCount, frameCount)
    page.wait(400)
    near(look(page, line, isVertical), [1, 1, 1])
    assert.equal(line.classList.contains('played'), true)
  })
}

test('a song that plays faster fills the words faster', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE, { rate: 2 })
  const [line] = page.body.children
  lyric.play(0)
  page.wait(50 + LATE)
  near(look(page, line), [0.1, 0, 0])
  page.wait(550)
  assert.ok(isCopied(page))
  near(look(page, line), [1, 0.2, 0])
  lyric.refresh()
  near(look(page, line), [1, 0.2, 0])
  lyric.pause()
  near(look(page, line), [1, 0.2, 0])
  lyric.play(1500)
  page.wait(100 + LATE)
  near(look(page, line), [1, 0.7, 0])
})

test('the speed can be set before there are any lyrics', t => {
  const page = startPage(t, { places: PLACES })
  let lines
  const lyric = new page.Lyric({ onSetLyric(value) { lines = value } })
  lyric.setPlaybackRate(2)
  lyric.setLyric(LINE)
  page.body.append(...lines.map(line => line.dom_line), page.stage)
  lyric.play(0)
  page.wait(600 + LATE)
  near(look(page, page.body.children[0]), [1, 0.2, 0])
})

test('other lyrics take the copies of the line before with them', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  lyric.play(0)
  page.wait(300)
  assert.ok(isCopied(page))
  lyric.setLyric('[00:00.000]<0,1000>dd')
  assert.equal(isCopied(page), false)
  assert.equal(page.animations.size, 0)
})

test('the page can say where the copies go, and where on it a line shows at full strength', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  let area = { top: 0, bottom: 210 }
  lyric.setStage(() => area && { element: page.stage, ...area })
  lyric.play(0)
  page.wait(500)
  assert.equal(isCopied(page), false, 'a part of the row is outside')
  area = null
  page.wait(500)
  assert.equal(isCopied(page), false, 'there is no place for copies')
  area = { top: 200, bottom: 220 }
  page.wait(500)
  assert.ok(wordsOf(page.stage).length > 0)
  near(look(page, line), sungAt(1500))
  area = null
  lyric.refresh()
  assert.equal(isCopied(page), false, 'the page does not have to wait for the next look')
  near(look(page, line), sungAt(1500))
})

test('copies follow the words when these change without any event', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  page.wait(300)
  page.left += 30
  ownWords(line)[0].computed = { color: 'green' }
  page.wait(900)
  assert.ok(isCopied(page))
  assert.equal(copiesOf(page)[0].style.color, 'green')
  near(look(page, line), sungAt(1200))
})

test('words that take no place are left out of the copies', t => {
  const page = startPage(t, { places: { ...PLACES, ' ': [], '': [100, 100] } })
  const lyric = startLyric(page, '[00:00.000]<0,1000>aa<1000,0> <1000,1000>bb<2000,1000>cc<3000,500> \n[00:05.000]<0,1000>dd')
  const [line] = page.body.children
  lyric.play(0)
  page.wait(1700)
  assert.ok(isCopied(page))
  near(look(page, line), sungAt(1700))
  page.wait(1500)
  near(look(page, line), [1, 1, 1])
  assert.equal(line.classList.contains('played'), false)
  page.wait(400)
  assert.equal(line.classList.contains('played'), true)
})

test('nothing goes on when the page with the line is closed', t => {
  for (const time of [50, 300]) {
    const page = startPage(t, { places: PLACES })
    const lyric = startLyric(page, LINE)
    lyric.play(0)
    page.wait(time)
    assert.equal(isCopied(page), time == 300)
    page.body.textContent = ''
    page.wait(500)
    assert.equal(page.animations.size + page.listeners.size + page.observers.size, 0, `closed after ${time} ms`)
  }
})

test('the last bit of a line is not worth any copies', t => {
  for (const rate of [1, 2]) {
    const page = startPage(t, { places: PLACES })
    const lyric = startLyric(page, LINE, { rate })
    lyric.play(3000 - 300 * rate)
    page.wait(200 + LATE)
    assert.equal(isCopied(page), false)
    near(look(page, page.body.children[0]), [1, 1, 1 - 0.1 * rate])
  }
})

test('a window that cannot be seen gets no copies', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  page.document.hidden = true
  lyric.play(0)
  page.wait(1000)
  assert.equal(isCopied(page), false)
  page.document.hidden = false
  page.wait(300)
  assert.ok(isCopied(page))
  near(look(page, line), sungAt(1300))
})

test('a line that starts again is not ended by a late event of its last animation', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, LINE)
  const [line] = page.body.children
  lyric.play(0)
  page.wait(300)
  const old = [...page.animations]
  lyric.play(0)
  for (const animation of old) animation.onfinish?.()
  assert.equal(line.classList.contains('played'), false)
  page.wait(300)
  near(look(page, line), sungAt(300))
})

test('plain lines have no words to fill', t => {
  const page = startPage(t, { places: PLACES })
  const lyric = startLyric(page, '[00:00.000]aa\n[00:01.000]bb\n[00:02.000]cc')
  const states = () => page.body.children.slice(0, 3).map(({ classList }) => ['line-mode', 'active', 'played'].filter(name => classList.contains(name)).join(' '))
  lyric.play(100)
  assert.deepEqual(states(), ['line-mode active played', 'line-mode', 'line-mode'])
  page.wait(1000)
  assert.deepEqual(states(), ['line-mode', 'line-mode active played', 'line-mode'])
  lyric.pause()
  lyric.refresh()
  lyric.play(2500)
  assert.deepEqual(states(), ['line-mode', 'line-mode', 'line-mode active played'])
  assert.equal(page.animations.size, 0)
})

test('on a screen with a fractional scale the windows are cut at whole pixels, and the copies are exactly where the words are', t => {
  const units = value => value / 64 / 1.59375
  for (let i = 0; i < 64; i++) {
    const page = startPage(t, {
      places: { aa: [units(31), units(4100)], bb: [units(4100), units(9203)], cc: [units(9203), units(10271)], dd: [0, 30] },
      left: units(93154 + i),
      top: units(48256 + i),
    })
    page.window.devicePixelRatio = 1.59375
    const lyric = startLyric(page, LINE)
    const [line] = page.body.children
    lyric.play(0)
    page.wait(300)
    assert.ok(isCopied(page))
    near(look(page, line), sungAt(300))
    const windows = []
    const visit = node => { if (node.style.overflow == 'hidden') windows.push(node.getBoundingClientRect()); node.children.forEach(visit) }
    page.body.children.forEach(visit)
    assert.ok(windows.length)
    for (const { left, top, right, bottom } of windows) {
      for (const value of [left, top, right, bottom]) assert.ok(Math.abs(value * 1.59375 - Math.round(value * 1.59375)) < 1e-3, `${value * 1.59375}`)
    }
  }
})
