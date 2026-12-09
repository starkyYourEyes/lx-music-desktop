const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const horizontalLyric = fs.readFileSync(
  path.join(root, 'src/renderer-lyric/components/layout/LyricHorizontal/useLyric.js'),
  'utf8',
)

assert(
  /const\s+getAutoHeightBounds\s*=\s*\(\s*windowWidth\s*,\s*targetHeight\s*\)/.test(horizontalLyric),
  'Horizontal desktop lyric should centralize automatic height bounds calculation',
)

assert(
  /anchor:\s*'center'/.test(horizontalLyric),
  'Automatic desktop lyric height changes should keep the vertical centre anchored',
)

assert(
  /setWindowBounds\(\s*getAutoHeightBounds\(\s*window\.innerWidth\s*,\s*targetHeight\s*\)\s*\)/s.test(horizontalLyric),
  'Horizontal desktop lyric should use centre-anchored bounds when syncing height',
)

console.log('desktop lyric center anchor tests passed')
