const assert = require('node:assert/strict')
const test = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const loadBrowserAuth = () => load('src/main/modules/qqMusic/browserAuth.ts', {
  electron: {
    BrowserWindow: class {},
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
    session: { fromPartition: () => ({}) },
  },
  '@main/utils/sessionProxy': { configureSessionProxy: () => {} },
  '@main/utils/webContentsNavigationGuard': { registerWebContentsNavigationGuard: () => {} },
  '@common/platform-api/qq/auth': { getQQMusicAccountUin: () => null },
})

// A hidden login window can yield a uniform capture before the QR image is
// composited. Returning that frame painted an empty box instead of a QR code.
test('uniform captures are rejected as unscannable while real QR pixels are kept', () => {
  const { isBlankBitmap } = loadBrowserAuth()

  const blankRgb = Buffer.alloc(87 * 87 * 4, 0xff)
  assert.equal(isBlankBitmap(blankRgb), true, 'an all-white frame must be treated as blank')

  const blankTransparent = Buffer.alloc(174 * 174 * 4)
  assert.equal(isBlankBitmap(blankTransparent), true, 'an all-transparent frame must be treated as blank')

  assert.equal(isBlankBitmap(Buffer.alloc(0)), true)
  assert.equal(isBlankBitmap(Buffer.alloc(2)), true)

  const qrLike = Buffer.alloc(87 * 87 * 4, 0xff)
  qrLike[4 * 100] = 0
  qrLike[4 * 100 + 1] = 0
  qrLike[4 * 100 + 2] = 0
  assert.equal(isBlankBitmap(qrLike), false, 'a frame containing dark QR modules must be kept')
})
