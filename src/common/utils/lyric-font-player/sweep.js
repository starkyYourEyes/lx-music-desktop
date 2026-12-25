// A line gets its copies once it was found at the same place twice, so long apart.
const LOOK_TIME = 100
// The copies are compared with it from time to time: it can get other colours or another place without any event.
const CHECK_TIME = 500
// For the last bit of a line it is not worth it.
const MIN_TIME = 300
// How far words may be sung at the same time (ms), and how far a copy may be from its word (px).
const TIME_TOLERANCE = 20
const PLACE_TOLERANCE = 0.02

// What a word looks like. The copies are at another place of the page, where the rules for the words do not reach them.
const STYLES = [
  'font-family', 'font-size', 'font-style', 'font-weight', 'letter-spacing', 'word-spacing',
  'color', '-webkit-text-fill-color',
  'background-color', 'background-image', 'background-repeat', 'background-clip',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
]
const getLook = dom => {
  const style = window.getComputedStyle(dom)
  return STYLES.map(name => `${name}:${style.getPropertyValue(name)};`).join('')
}

/** The words of a line that can be seen, row by row, or null if the colour does not simply run through them. */
const getRows = (fonts, block) => {
  const rows = []
  for (const font of fonts) {
    const [box, more] = font.dom.getClientRects()
    if (!box?.width) continue
    const { left, top, right, bottom } = box
    // It goes on in the next row, or it is in a row that is cut off.
    if (more || (top + bottom) / 2 > block.bottom) return null
    const word = { font, left, top, right, bottom }
    const previous = rows.at(-1)?.at(-1)
    if (previous && Math.abs(top - previous.top) < 1) {
      if (left < previous.left || right < previous.right) return null
      rows.at(-1).push(word)
    } else {
      rows.push([word])
    }
  }
  return rows
}

/** When the edge of the colour is where in a row. Where the boxes of two words overlap it changes from one to the other in the middle. */
const getPoints = row => {
  const points = []
  row.forEach(({ font, left, right }, index) => {
    const from = index ? Math.max(left, (row[index - 1].right + left) / 2) : left
    const to = index < row.length - 1 ? Math.min(right, (right + row[index + 1].left) / 2) : right
    for (const x of [from, to]) {
      const time = font.startTime + font.time * (x - left) / (right - left)
      points.push({ time: Math.max(time, points.at(-1)?.time ?? 0), x })
    }
  })
  return points
}

/** The browser cuts a length down to 1/64 of a pixel of the screen. With a quarter of that more it is still the one that is meant. */
const toLength = value => `${value + Math.sign(value) / 256 / window.devicePixelRatio}px`

/** A box in the corner of its parent. With a size it is a window: nothing shows outside of it. */
const createBox = (parent, size) => {
  const box = document.createElement('div')
  const clip = size ? `width:${toLength(size.width)};height:${toLength(size.height)};overflow:hidden;` : ''
  box.style = `position:absolute;left:0px;top:0px;${clip}white-space:nowrap;pointer-events:none;`
  parent.appendChild(box)
  return box
}

/** Moves a box that is in the corner of its parent, so that a part of it is at a place of the window. */
const moveTo = (box, part, { left, top }) => {
  const at = part.getBoundingClientRect()
  box.style.left = toLength(left - at.left)
  box.style.top = toLength(top - at.top)
}

/** Copies the words of a row, and puts them where these are. False if they do not lie on them. */
const copyWords = (parent, row, look) => {
  const text = createBox(parent)
  for (const { font } of row) {
    const word = font.dom.cloneNode(true)
    word.style = look
    text.appendChild(word)
  }
  moveTo(text, text.children[0], row[0])
  return row.every((word, index) => {
    const copy = text.children[index].getBoundingClientRect()
    return ['left', 'top', 'right'].every(side => Math.abs(copy[side] - word[side]) < PLACE_TOLERANCE)
  })
}

/**
 * A word that fills with colour is drawn again for each frame. That keeps the main thread busy, and each time it takes
 * new memory from a buffer it shares with the graphics process, which grows to 16 MiB that way.
 *
 * So when a line lies still, two copies of each of its rows take the place of its words, a sung one and an unsung one.
 * They are seen through two windows that meet at the edge of the colour. Only these move, and the copies against them,
 * so that they stay where they are: the compositor does that without drawing anything.
 *
 * @param player the player of the line, see font-player.js
 * @returns a function that ends it and shows the words again
 */
export default player => {
  const { fonts, line, lineContent, endTime } = player
  let timer = null
  let boxes = []
  let observer = null
  let lastState = null

  const refresh = () => { player.refresh() }
  const handleScroll = ({ target }) => { if (target.contains(lineContent)) refresh() }

  const hide = () => {
    for (const box of boxes) box.remove()
    boxes = []
  }
  const show = (stage, rows, look) => {
    // At whole pixels of the screen, or the letters would not look quite the same.
    const ratio = window.devicePixelRatio
    const floor = value => Math.floor(value * ratio) / ratio
    const ceil = value => Math.ceil(value * ratio) / ratio
    const moves = []
    for (const row of rows) {
      const left = floor(row[0].left)
      const top = floor(row[0].top)
      const right = ceil(row.at(-1).right)
      const size = { width: right - left, height: ceil(row[0].bottom) - top }
      // This one does not move, so everything outside of it can stay in one picture.
      const box = createBox(stage.element, size)
      boxes.push(box)
      moveTo(box, box, { left, top })
      const points = getPoints(row)
      points.unshift({ time: 0, x: points[0].x })
      points.push({ time: endTime, x: points.at(-1).x })
      for (const [backgroundSize, edge] of [['100% 100%', right], ['0 100%', left]]) {
        const pane = createBox(box, size)
        const content = createBox(pane)
        if (!copyWords(content, row, `${look}background-size:${backgroundSize};`)) return false
        for (const [dom, direction] of [[pane, 1], [content, -1]]) {
          moves.push([dom, points.map(({ time, x }) => ({
            offset: time / endTime,
            transform: `translateX(${(x - edge) * direction}px)`,
          }))])
        }
      }
    }
    player.startSweep(moves)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', refresh)
    let isFirst = true
    observer = new window.ResizeObserver(() => {
      // The first time it only tells the sizes.
      if (isFirst) isFirst = false
      else refresh()
    })
    observer.observe(lineContent)
    observer.observe(stage.element)
    return true
  }

  const run = () => {
    if (!lineContent.isConnected) return refresh()
    const stage = document.hidden ? null : player.getStage(line)
    const rows = stage && getRows(fonts, player.lrcContent.getBoundingClientRect())
    let state = null
    if (rows?.length && rows.every(row => row[0].top >= stage.top && row[0].bottom <= stage.bottom)) {
      const look = getLook(fonts[0].dom)
      const { left, top } = stage.element.getBoundingClientRect()
      state = [left, top, ...rows.flat().flatMap(({ left, top, right }) => [left, top, right]), look].join()
      if (!boxes.length && state == lastState && player.getTimeLeft() > MIN_TIME) {
        if (!show(stage, rows, look)) return hide()
      }
    }
    if (boxes.length && state != lastState) return refresh()
    lastState = state
    timer = window.setTimeout(run, boxes.length ? CHECK_TIME : LOOK_TIME)
  }

  const isInOrder = fonts.every(({ startTime }, index) => !index || startTime > fonts[index - 1].startTime + fonts[index - 1].time - TIME_TOLERANCE)
  if (isInOrder && !player.isVertical) run()

  return () => {
    window.clearTimeout(timer)
    if (!boxes.length) return
    hide()
    window.removeEventListener('scroll', handleScroll, true)
    window.removeEventListener('resize', refresh)
    observer?.disconnect()
  }
}
