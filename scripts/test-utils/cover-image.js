const path = require('node:path')
const vue = require('vue')
const { loadVueSfc } = require('./load-vue-sfc')

/** The cover of the app. Without a browser, `target` is where it hears that the connection is back. */
const loadCoverImage = (target = new EventTarget()) => {
  const { window } = global
  global.window = target
  try {
    return loadVueSfc(path.resolve(__dirname, '../../src/renderer/components/common/CoverImage.vue'), { '@common/utils/vueTools': vue }).default
  } finally {
    if (window) global.window = window
    else delete global.window
  }
}

module.exports = { loadCoverImage }
