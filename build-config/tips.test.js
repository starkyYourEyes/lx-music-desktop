const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const element = (attributes = {}, { text = '', textWidth = 0, parent = null } = {}) => ({
  attributes,
  innerText: text,
  clientWidth: 100,
  scrollWidth: Math.max(100, textWidth),
  clientHeight: 20,
  scrollHeight: 20,
  parentElement: parent,
  getAttribute: name => attributes[name] ?? null,
  querySelectorAll: () => [],
})

const loadTips = t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const listeners = {}
  const shown = []
  global.document = { documentElement: element(), body: { addEventListener: (name, listener, isCapture) => { listeners[name] = Object.assign(listener, { isCapture }) } } }
  global.window = { app_event: { on() {} } }
  t.after(() => {
    delete global.document
    delete global.window
  })
  loadTsModule(path.resolve(__dirname, '../src/renderer/plugins/Tips/index.js'), {
    './Tips': (options, { beforeClose }) => {
      const instance = { message: options.message, setTips: message => { instance.message = message }, cancel: () => { beforeClose(instance); shown.splice(shown.indexOf(instance), 1) } }
      shown.push(instance)
      return instance
    },
  })
  t.mock.timers.tick(0)
  let x = 0
  return {
    rest: target => {
      listeners.mousemove({ target, x: ++x, y: 1 })
      t.mock.timers.tick(400)
      return shown.map(instance => instance.message)
    },
    /** `isStopped` for a component that does not let the click through to the page. */
    click: (target, { isStopped = false } = {}) => {
      if (!isStopped || listeners.click.isCapture) listeners.click({ target })
      t.mock.timers.tick(0)
      return shown.map(instance => instance.message)
    },
  }
}

test('a tip names what has no readable name of its own', t => {
  const { rest } = loadTips(t)
  const button = element({ 'aria-label': '下一首' })
  assert.deepEqual(rest(button), ['下一首'])
  assert.deepEqual(rest(element({}, { parent: button })), ['下一首'], 'the icon inside belongs to the button')
  assert.deepEqual(rest(element({ 'aria-label': '下一首', 'ignore-tip': '' })), [])

  assert.deepEqual(rest(element({ 'aria-label': '夜里开车听的歌' }, { text: '夜里开车听的歌' })), [], 'the name is already there')
  assert.deepEqual(rest(element({ 'aria-label': '夜里开车听的歌' }, { text: '夜里开车听的歌', textWidth: 180 })), ['夜里开车听的歌'], 'the name is cut off')
  assert.deepEqual(rest(element({ 'aria-label': '网易云推荐' }, { text: '网易云' })), ['网易云推荐'])

  const region = element({ 'aria-label': '播放栏' })
  assert.deepEqual(rest(element({ 'aria-label': '播放全部' }, { text: '播放全部', parent: region })), [], 'no name of something larger either')
})

test('a click dismisses the tip, unless the label has changed', t => {
  const { rest, click } = loadTips(t)
  const button = element({ 'aria-label': '播放' })
  assert.deepEqual(rest(button), ['播放'])
  button.attributes['aria-label'] = '暂停'
  assert.deepEqual(click(button), ['暂停'])
  assert.deepEqual(click(button), [])
})

test('a click inside a modal, which keeps it from the page, ends the tip as well', t => {
  const { rest, click } = loadTips(t)
  const button = element({ 'aria-label': '新增场景' })
  assert.deepEqual(rest(button), ['新增场景'])
  assert.deepEqual(click(button, { isStopped: true }), [])
})
