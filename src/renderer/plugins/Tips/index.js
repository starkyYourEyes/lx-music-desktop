import tips from './Tips'

let instance
let showTimer = null
let prevTips
let prevX = 0
let prevY = 0
let isDraging = false

// A label that can be read in full on the element itself, such as the name of a playlist in the sidebar.
const isLabelReadable = (el, label) => {
  if (el.innerText?.trim() != label.trim()) return false
  return ![el, ...el.querySelectorAll('*')].some(node => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)
}

const getTips = el => {
  if (!el || el === document.documentElement) return null
  const label = el.getAttribute('ignore-tip') == null && el.getAttribute('aria-label')
  if (!label) return getTips(el.parentElement)
  return isLabelReadable(el, label) ? null : label
}

const showTips = event => {
  let msg = getTips(event.target)?.trim()
  if (!msg) return
  prevTips = msg
  instance = tips({
    message: msg,
    autoCloseTime: 10000,
    position: {
      top: event.y + 12,
      left: event.x + 8,
    },
  }, {
    beforeClose(closeInstance) {
      if (instance !== closeInstance) return
      prevTips = null
      instance = null
    },
  })
}
const delayShowTips = event => {
  clearTimeout(showTimer)
  showTimer = setTimeout(showTips, 400, event)
}

const hideTips = () => {
  clearTimeout(showTimer)
  if (!instance) return
  instance.cancel()
}

const setTips = tips => {
  if (!instance) return
  instance.setTips(tips)
}

// After a click the tip follows a label that has changed. Otherwise it has been read, and would only
// cover what the click has opened.
const updateTips = event => {
  if (!instance) return hideTips()
  setTimeout(() => {
    let msg = getTips(event.target)
    if (!msg || prevTips === msg) return hideTips()
    setTips(msg)
    prevTips = msg
  })
}

setTimeout(() => {
  document.body.addEventListener('mousemove', event => {
    if ((event.x == prevX && event.y == prevY) || isDraging) return
    prevX = event.x
    prevY = event.y
    hideTips()
    delayShowTips(event)
  })

  // On the way down, because some components keep a click for themselves.
  document.body.addEventListener('click', updateTips, true)
  document.body.addEventListener('contextmenu', updateTips, true)

  window.app_event.on('focus', () => {
    hideTips()
  })
  window.app_event.on('dragStart', () => {
    isDraging = true
    hideTips()
  })
  window.app_event.on('dragEnd', () => {
    isDraging = false
  })
})
