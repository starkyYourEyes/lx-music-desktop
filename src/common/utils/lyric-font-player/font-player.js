import { animate, getNow } from './utils'
import sweep from './sweep'

// const fontFormateRxp = /(?=<\d+,\d+>).*?/g
const fontSplitRxp = /(?=<\d+,\d+>).*?/g
const timeRxpAll = /<(\d+),(\d+)>/g
const timeRxp = /<(\d+),(\d+)>/

// How much later than the clock of the lines the words fill (ms). A song is heard 150 to 200 ms later than that clock says.
// With a timer that started each word, and a page that drew it, about 60 of them went by. Without both they are waited for.
const LATE_TIME = 60

/** The size of the colour of a word that is sung up to a part of it. */
const getSize = (part, isVertical) => isVertical ? `100% ${part * 100}%` : `${part * 100}% 100%`


// https://jsfiddle.net/ceqpnbky/
// https://jsfiddle.net/ceqpnbky/1/

export default class FontPlayer {
  constructor({
    time = 0,
    rate = 1,
    lyric = '',
    lineContentClassName = 'line-content',
    lineClassName = 'line',
    shadowClassName = 'shadow',
    fontModeClassName = 'font-mode',
    lineModeClassName = 'line-mode',
    fontLrcClassName = 'font-lrc',
    extendedLrcClassName = 'extended',
    shadowContent = false,
    extendedLyrics = [],
    isVertical = false,
    getStage,
  }) {
    this.time = time
    this.lyric = lyric

    this._rate = rate

    this.isVertical = isVertical

    this.lineContentClassName = lineContentClassName
    this.lineClassName = lineClassName

    this.shadowContent = shadowContent
    this.shadowClassName = shadowClassName

    this.extendedLyrics = extendedLyrics
    this.fontModeClassName = fontModeClassName
    this.fontLrcClassName = fontLrcClassName
    this.extendedLrcClassName = extendedLrcClassName
    this.lineModeClassName = lineModeClassName

    this.getStage = getStage

    this.isPlay = false
    this._performanceTime = 0
    this._startTime = 0

    this.lineContent = null

    this._animations = []
    this._frame = null
    this._stopSweep = null

    this._init()
  }

  _init() {
    if (this.lyric == null) this.lyric = ''

    this.isLineMode = false

    this.lineContent = document.createElement('div')
    this.lineContent.time = this.time
    this.lineContent.className = this.lineContentClassName

    this.line = document.createElement('div')
    this.line.style = 'position:relative;display:inline-block;'
    this.line.className = this.lineClassName
    this.lineContent.appendChild(this.line)

    this.lrcContent = document.createElement('div')
    this.lrcContent.className = this.fontLrcClassName
    // if (this.shadowContent) {
    //   this.lrcShadowContent = document.createElement('div')
    //   this.lrcShadowContent.style = 'position:absolute;top:0;left:0;width:100%;z-index:-1;'
    //   this.lrcShadowContent.className = this.shadowClassName
    //   this.line.appendChild(this.lrcShadowContent)
    // }
    this.line.appendChild(this.lrcContent)

    for (const lrc of this.extendedLyrics) {
      const extendedLrcContent = document.createElement('div')
      extendedLrcContent.style = 'position:relative;display:inline-block;'
      extendedLrcContent.className = this.extendedLrcClassName
      this.lineContent.appendChild(document.createElement('br'))
      this.lineContent.appendChild(extendedLrcContent)


      // if (this.shadowContent) {
      //   const extendedLrcShadowContent = document.createElement('div')
      //   extendedLrcShadowContent.style = 'position:absolute;top:0;left:0;width:100%;z-index:-1;'
      //   extendedLrcShadowContent.className = this.shadowClassName
      //   extendedLrcShadowContent.textContent = lrc
      //   extendedLrcContent.appendChild(extendedLrcShadowContent)
      // }

      const lineContent = document.createElement('div')
      lineContent.className = this.fontLrcClassName
      lineContent.textContent = lrc.replace(timeRxpAll, '')
      extendedLrcContent.appendChild(lineContent)
    }
    this._parseLyric()
  }

  _parseLyric() {
    const fonts = this.lyric.split(fontSplitRxp)
    // console.log(fonts)

    this.fonts = []
    let text
    // let lineText = ''
    let lrcShadowContent
    for (const font of fonts) {
      if (!timeRxp.test(font)) return this._handleLineParse()
      text = font.replace(timeRxp, '')
      const time = parseInt(RegExp.$2)

      const dom = document.createElement('span')
      dom.textContent = text
      this.lrcContent.appendChild(dom)
      // lineText += text

      if (this.shadowContent) {
        lrcShadowContent ??= document.createElement('div')
        const shadowDom = document.createElement('span')
        shadowDom.textContent = text
        lrcShadowContent.appendChild(shadowDom)
      }
      // dom.style = shadowDom.style = this.fontStyle
      // dom.className = shadowDom.className = this.fontClassName

      this.fonts.push({
        text,
        startTime: parseInt(RegExp.$1),
        time,
        dom,
      })
    }

    if (this.shadowContent && lrcShadowContent) {
      lrcShadowContent.style = 'position:absolute;top:0;left:0;right:0;z-index:-1;'
      lrcShadowContent.className = this.shadowClassName
      this.line.appendChild(lrcShadowContent)
    }

    this.line.appendChild(this.lrcContent)
    this.endTime = Math.max(...this.fonts.map(({ startTime, time }) => startTime + time))
    this.lineContent.classList.add(this.fontModeClassName)
    // if (this.shadowContent) this.lrcShadowContent.textContent = lineText
    // console.log(this.fonts)
  }

  _handleLineParse() {
    this.isLineMode = true
    this.lineContent.classList.add(this.lineModeClassName)
    this.lrcContent.textContent = this.lyric

    // if (this.shadowContent) this.lrcShadowContent.textContent = this.lyric
  }

  _currentTime() {
    return this.isPlay ? (getNow() - this._performanceTime) * this._rate + this._startTime : this._startTime
  }

  /** How long the line is still sung, in real time. */
  getTimeLeft() {
    return (this.endTime - this._currentTime()) / this._rate
  }

  /** Starts an animation that goes from one time of the line to another one. */
  _animate(dom, keyframes, from, to) {
    const animation = animate(dom, keyframes, (to - from) / this._rate, this._performanceTime + (from - this._startTime) / this._rate)
    this._animations.push(animation)
    if (to == this.endTime) animation.onfinish = () => { this.finish() }
  }

  _cancelAnimations() {
    for (const animation of this._animations) {
      // Its end may be on the way already.
      animation.onfinish = null
      animation.cancel()
    }
    this._animations = []
  }

  /** Colours the words as they are at a time. Nothing moves any more. */
  _paint(time) {
    window.cancelAnimationFrame(this._frame)
    this._stopSweep?.()
    this._stopSweep = null
    this._cancelAnimations()
    for (const { dom, startTime, time: duration } of this.fonts) {
      const part = time >= startTime + duration ? 1 : time <= startTime ? 0 : (time - startTime) / duration
      dom.style.backgroundSize = getSize(part, this.isVertical)
      dom.style.visibility = ''
    }
  }

  /** Stands still at a time of the line. */
  _stop(time) {
    this.isPlay = false
    this._startTime = time
    if (this.isLineMode ? time > 0 : time >= this.endTime) this.lineContent.classList.add('played')
    else this.lineContent.classList.remove('played')
    this._paint(time)
  }

  /** For a line that a page shows now, or shows in another way: it goes on from where it is. */
  refresh() {
    if (!this.isPlay) return
    const time = this._currentTime()
    if (time >= this.endTime) return this.finish()
    this._paint(time)
    // There may be no page for it. No need to keep the browser busy with it then.
    if (!this.lineContent.isConnected) return
    for (const { dom, startTime, time: duration } of this.fonts) {
      if (time >= startTime + duration) continue
      this._animate(dom, [0, 1].map(part => ({ backgroundSize: getSize(part, this.isVertical) })), startTime, startTime + duration)
    }
    this._stopSweep = sweep(this)
  }

  /** Moves what a sweep shows in place of the words, from the start of the line to its end. */
  startSweep(moves) {
    this._cancelAnimations()
    for (const { dom } of this.fonts) dom.style.visibility = 'hidden'
    for (const [dom, keyframes] of moves) this._animate(dom, keyframes, 0, this.endTime)
  }

  play(curTime = 0) {
    // console.log('play', curTime)
    if (this.isLineMode) return this.finish()
    this.lineContent.classList.remove('played')
    this.isPlay = true
    this._performanceTime = getNow() + LATE_TIME
    this._startTime = curTime
    this.refresh()
    // The desktop lyrics only get a line into their page after they were told that it plays.
    if (this.isPlay && !this.lineContent.isConnected) this._frame = window.requestAnimationFrame(() => { this.refresh() })
  }

  pause() {
    if (this.isPlay) this._stop(this._currentTime())
  }

  finish() {
    this._stop(Infinity)
  }

  reset() {
    this._stop(-Infinity)
  }
}
