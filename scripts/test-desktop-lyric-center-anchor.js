const assert = require('node:assert')
const openLyrics = require('../build-config/test-utils/lyric-window')

const test = async() => {
  const lyrics = await openLyrics({ scale: 1, bounds: [480, 405, 544, 38] })
  lyrics.showLine(69)
  await lyrics.settle()
  assert.deepStrictEqual(lyrics.saved, [480, 390, 544, 69], 'Desktop lyrics should grow around their vertical centre')

  lyrics.showLine(38)
  await lyrics.settle()
  assert.deepStrictEqual(lyrics.saved, [480, 405, 544, 38], 'Desktop lyrics should return to where they were')

  console.log('desktop lyric center anchor tests passed')
}

test()
