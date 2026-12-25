const assert = require('node:assert/strict')
const test = require('node:test')
const openLyrics = require('../test-utils/lyric-window')

/** The pixels that belong to bounds: enough for all of the size, and the place without a remainder. */
const toPixels = ([x, y, width, height], scale) => [
  Math.floor(x * scale), Math.floor(y * scale), Math.ceil(width * scale), Math.ceil(height * scale),
]
const getSides = ([x, y, width, height]) => ({ left: x, top: y, right: x + width, bottom: y + height })
const assertNear = (actual, expected, distance) => {
  assert.ok(expected.every((value, i) => Math.abs(value - actual[i]) <= distance), `${actual} instead of ${expected}`)
}

// X11 apps get 1.59375 on a screen at 160%.
for (const scale of [1, 1.25, 1.5, 1.59375, 1.75, 2]) {
  test(`at scale ${scale} lyrics stay as they are each time their window is made again`, async() => {
    for (const bounds of [[480, 405, 544, 38], [303, 302, 451, 61], [1, 0, 600, 44]]) {
      const lyrics = await openLyrics({ scale, bounds })
      assert.deepEqual(lyrics.pixels, toPixels(bounds, scale))
      for (const again of ['turnOffAndOn', 'restart', 'turnOffAndOn', 'turnOffAndOn']) {
        await lyrics[again]()
        assert.deepEqual(lyrics.saved, bounds)
        assert.deepEqual(lyrics.pixels, toPixels(bounds, scale))
      }
    }
  })

  test(`at scale ${scale} a line with two rows leaves no trace, nor does making the window again meanwhile`, async() => {
    for (const [bounds, twoRows] of [[[480, 405, 544, 38], 69], [[481, 406, 545, 39], 70], [[303, 302, 450, 61], 92]]) {
      const lyrics = await openLyrics({ scale, bounds })
      for (const again of ['settle', 'turnOffAndOn', 'settle', 'restart']) {
        lyrics.showLine(twoRows)
        await lyrics.settle()
        assert.equal(lyrics.saved[3], twoRows)
        await lyrics[again]()
        lyrics.showLine(bounds[3])
        await lyrics.settle()
        assert.deepEqual(lyrics.saved, bounds)
        assert.deepEqual(lyrics.pixels, toPixels(bounds, scale))
      }
    }
  })

  test(`at scale ${scale} a line with two rows leaves no trace at the edge of the screen either, where there is no room for it around the middle`, async() => {
    const bottom = Math.ceil(1800 / scale)
    for (const [y, height, twoRows] of [
      // At the very edge, a little off it, where only one unit is missing, and pressed against it.
      [bottom - 38, 38, 69], [bottom - 50, 45, 76], [bottom - 53, 38, 69], [bottom - 33, 38, 69],
      [0, 38, 69], [5, 45, 76], [14, 38, 69], [-5, 38, 69],
    ]) {
      const lyrics = await openLyrics({ scale, bounds: [480, y, 544, height] })
      const { pixels } = lyrics
      // The second row brings pressed ones back from beyond the edge, where they were not seen anyway.
      const bounds = [480, Math.min(Math.max(y, 0), bottom - height), 544, height]
      for (const again of ['settle', 'turnOffAndOn', 'restart', 'moveAwayAndBack', 'turnOffAndOn', 'restart']) {
        lyrics.showLine(twoRows)
        await lyrics.settle()
        const [, top, , size] = lyrics.pixels
        assert.equal(size, Math.ceil(twoRows * scale))
        assert.ok(top >= 0 && top + size <= 1800, `${top} to ${top + size}`)
        await lyrics[again]()
        lyrics.showLine(height)
        await lyrics.settle()
        assert.deepEqual(lyrics.saved, bounds, again)
        assert.deepEqual(lyrics.pixels, pixels, again)
      }
    }
  })

  test(`at scale ${scale} lyrics with two rows that are pressed against the edge of the screen, or dragged along it, keep their centre`, async() => {
    const bottom = Math.ceil(1800 / scale)
    for (const [y, down] of [[bottom - 38, 1], [0, -1]]) {
      for (const by of [[0, 40], [0, 3], [160, 9], [-160, 0], [320, 21]]) {
        const lyrics = await openLyrics({ scale, bounds: [480, y, 544, 38] })
        const { pixels } = lyrics
        lyrics.showLine(69)
        await lyrics.settle()
        await lyrics.drag('lyrics', [by[0], by[1] * down])
        const [, top, , height] = lyrics.saved
        assert.ok(top >= 0 && top + height <= bottom, `the next window gets ${top} to ${top + height}`)
        lyrics.showLine(38)
        await lyrics.settle()
        assertNear(lyrics.pixels, [pixels[0] + by[0], ...pixels.slice(1)], 2 * scale)
        await lyrics.restart()
        assertNear(lyrics.pixels, [pixels[0] + by[0], ...pixels.slice(1)], 2 * scale)
      }
    }
  })

  test(`at scale ${scale} lyrics go where the pointer takes them and keep their size`, async t => {
    t.mock.method(console, 'log', () => {})
    for (const [part, isUpright] of [['lyrics', false], ['bar', false], ['lyrics', true]]) {
      const lyrics = await openLyrics({ scale, bounds: [480, 405, 544, 38], isUpright })
      const [left, top, ...size] = lyrics.pixels
      for (const [by, place] of [[[320, -160], [left + 320, top - 160]], [[-323, 157], [left - 3, top - 3]]]) {
        await lyrics.drag(part, by)
        assert.deepEqual(lyrics.saved.slice(2), [544, 38])
        assert.deepEqual(lyrics.pixels.slice(2), size)
        assertNear(lyrics.pixels, place, 2 * scale)
      }
    }
  })

  test(`at scale ${scale} pulling an edge or a corner leaves the other edges where they are`, async() => {
    for (const [part, by] of Object.entries({
      left: [-96, 0],
      right: [96, 0],
      top: [0, -96],
      bottom: [0, 96],
      'top-left': [-96, -64],
      'top-right': [96, -64],
      'bottom-left': [-96, 64],
      'bottom-right': [96, 64],
    })) {
      const lyrics = await openLyrics({ scale, bounds: [480, 405, 300, 200], isUpright: true })
      for (const [x, y] of [by, by.map(value => -value)]) {
        const before = getSides(lyrics.saved)
        await lyrics.drag(part, [x, y])
        const after = getSides(lyrics.saved)
        for (const [side, distance] of Object.entries({ left: x, right: x, top: y, bottom: y })) {
          const moved = after[side] - before[side]
          if (part.includes(side)) assert.ok(Math.abs(moved - distance / scale) <= 1, `${part}: the ${side} moved by ${moved}`)
          else assert.equal(moved, 0, `${part}: the ${side} moved`)
        }
      }
    }
  })
}

test('lyrics that the window manager puts somewhere else stay there and keep their size', async() => {
  const lyrics = await openLyrics({ scale: 1.59375, bounds: [480, 405, 544, 38] })
  const [left, top, ...size] = lyrics.pixels
  // The second step is a small one, but it is not a matter of rounding.
  await lyrics.put([left + 152, top - 3, ...size])
  await lyrics.put([left + 160, top + 5, ...size])
  await lyrics.settle()
  assertNear(lyrics.saved, [480 + 160 / 1.59375, 405 + 5 / 1.59375, 544, 38], 1)
  for (const lineHeight of [69, 38, 69, 38]) {
    lyrics.showLine(lineHeight)
    // It is over, so nothing has to wait any more.
    await lyrics.wait(40)
    assert.equal(lyrics.pixels[3], Math.ceil(lineHeight * 1.59375))
  }
  await lyrics.settle()
  assertNear(lyrics.pixels, [left + 160, top + 5], 2)
  assert.deepEqual(lyrics.pixels.slice(2), size)
  assert.deepEqual(lyrics.saved.slice(2), [544, 38])
})

test('lyrics that are turned off right after the window manager moved them come back there', async() => {
  const lyrics = await openLyrics({ scale: 1.59375, bounds: [480, 405, 544, 38] })
  const [left, top, ...size] = lyrics.pixels
  await lyrics.put([left + 160, top, ...size])
  await lyrics.turnOffAndOn()
  assertNear(lyrics.pixels, [left + 160, top, ...size], 1)
})

test('a line with two rows that is gone again before the window manager is done leaves no trace', async() => {
  const lyrics = await openLyrics({ scale: 1.59375, bounds: [480, 405, 544, 38] })
  const [left, top, ...size] = lyrics.pixels
  await lyrics.put([left + 160, top + 5, ...size])
  for (const lineHeight of [69, 38]) {
    lyrics.showLine(lineHeight)
    await lyrics.wait(20)
  }
  await lyrics.settle()
  assertNear(lyrics.pixels, [left + 160, top + 5], 2)
  assert.deepEqual(lyrics.pixels.slice(2), size)
  assert.deepEqual(lyrics.saved.slice(2), [544, 38])
})

test('a height that had to wait for the window manager is not set again the next time', async() => {
  const lyrics = await openLyrics({ scale: 1.59375, bounds: [480, 405, 544, 38] })
  const [left, top, width, height] = lyrics.pixels
  await lyrics.put([left + 160, top, width, height])
  for (const lineHeight of [69, 38]) {
    lyrics.showLine(lineHeight)
    await lyrics.settle()
    assert.equal(lyrics.saved[3], lineHeight)
  }
  const { length } = lyrics.seen
  await lyrics.put([left, top, width + 20, height])
  await lyrics.settle()
  assert.deepEqual(lyrics.seen.slice(length), [[left, top, width + 20, height]])
})

test('a height that has to wait is forgotten when the window is closed', async() => {
  const lyrics = await openLyrics({ scale: 1.59375, bounds: [480, 405, 544, 38] })
  const [left, top, width, height] = lyrics.pixels
  await lyrics.put([left + 160, top, width, height])
  for (const lineHeight of [69, 38]) {
    lyrics.showLine(lineHeight)
    await lyrics.wait(20)
  }
  for (const isEnabled of [false, true]) global.lx.event_app.update_config({ 'desktopLyric.enable': isEnabled })
  await lyrics.settle()
  assert.deepEqual(new Set(lyrics.seen.map(pixels => pixels[3])), new Set([height]))
})

// What KWin did to lyrics on a 4K screen at 200% when it was unplugged from a laptop at 160%, and plugged in again.
const unplugged = {
  false: { bounds: [1382, 403, 538, 38], away: [[2524, 840, 1076, 77], [2019, 672, 861, 61]], back: [[5089, 717, 861, 61], [2211, 645, 861, 61]] },
  true: { bounds: [700, 300, 300, 420], away: [[1294, 642, 600, 841], [1035, 514, 480, 672]], back: [[4106, 556, 480, 672], [1120, 480, 480, 672]] },
}
const laptop = [0, 0, 2880, 1800]
const both = [[0, 0, 3840, 2160], [3840, 54, 3600, 2250]]
for (const isUpright of [false, true]) {
  const { bounds, away, back } = unplugged[isUpright]
  const pixels = toPixels(bounds, 2)
  // X11 apps hear of the screens themselves before KWin's last step, and of the new scale at about the time of it, much later, or never.
  for (const scale of ['before', 'together with', 'after', 'much later than', 'without']) {
    test(`${isUpright ? 'upright lyrics' : 'lyrics'} survive a screen that is unplugged for a while, with the scale told ${scale} the last step`, async() => {
      const lyrics = await openLyrics({ scale: 2, bounds, isUpright, screens: both })
      const takeLastStep = async(place, value) => {
        if (scale == 'before') await lyrics.setScale(value)
        const isPut = lyrics.put(place)
        if (scale == 'together with') await lyrics.setScale(value)
        await isPut
        if (scale == 'much later than') await lyrics.settle()
        if (scale == 'after' || scale == 'much later than') await lyrics.setScale(value)
        await lyrics.settle()
        const { saved } = lyrics
        for (const lineHeight of [69, bounds[3]]) {
          lyrics.showLine(lineHeight)
          await lyrics.settle()
        }
        assert.deepEqual(lyrics.saved, saved)
        assert.deepEqual(saved.slice(2), bounds.slice(2))
      }
      for (let i = 0; i < 3; i++) {
        await lyrics.put(away[0])
        await lyrics.changeScreens({ screens: [laptop] })
        await takeLastStep(away[1], 1.59375)
        for (const place of back) await lyrics.put(place)
        await lyrics.changeScreens({ screens: both })
        // KWin works out the last step from the one before, unless the app has moved the window meanwhile.
        assert.deepEqual(lyrics.pixels, back[1])
        await takeLastStep(pixels, 2)
        assert.deepEqual(lyrics.saved, bounds)
        assert.deepEqual(lyrics.pixels, toPixels(lyrics.saved, 2))
      }
    })
  }
}

test('lyrics keep their size when they are dragged after the scale has changed', async() => {
  for (const isUpright of [false, true]) {
    const lyrics = await openLyrics({ scale: 1.59375, bounds: [600, 300, 300, 420], isUpright, screens: [laptop] })
    // The window manager has them in their exact size already, so that nothing but the place has to change.
    await lyrics.put([4800, 654, 600, 840])
    await lyrics.changeScreens({ screens: both, scale: 2 })
    await lyrics.settle()
    const { length } = lyrics.seen
    await lyrics.drag('lyrics', [-320, 160])
    assertNear(lyrics.pixels, [4800 - 320, 654 + 160, 600, 840], 4)
    assert.deepEqual(new Set(lyrics.seen.slice(length).map(([, , width]) => width)), new Set([600]))
  }
})

test('lyrics with two rows at the edge of the screen are there again if the app is closed after the screens changed', async() => {
  const bounds = [480, 1092, 544, 38]
  for (const isTurnedOff of [false, true]) {
    const lyrics = await openLyrics({ scale: 1.59375, bounds })
    lyrics.showLine(69)
    await lyrics.settle()
    await lyrics.setScale(1.59375)
    if (isTurnedOff) global.lx.event_app.update_config({ 'desktopLyric.enable': false })
    await lyrics.settle()
    lyrics.quit()
    global.lx.appSetting['desktopLyric.enable'] = true
    await lyrics.start()
    lyrics.showLine(38)
    await lyrics.settle()
    assert.deepEqual(lyrics.saved, bounds)
  }
})

test('lyrics that were on a screen that is gone are brought onto this one once, with their size', async() => {
  const lyrics = await openLyrics({ scale: 1.59375, bounds: [1382, 405, 544, 38] })
  const seen = []
  for (let i = 0; i < 4; i++) {
    lyrics.showLine(69)
    await lyrics.settle()
    lyrics.showLine(38)
    await lyrics.settle()
    seen.push(lyrics.saved)
    await lyrics.turnOffAndOn()
  }
  assert.deepEqual(seen.map(([, ...rest]) => rest), Array(4).fill([405, 544, 38]))
  assert.deepEqual(new Set(seen.map(([x]) => x)).size, 1)
})

test('lines that change faster than the window manager answers leave no trace', async() => {
  const bounds = [480, 405, 544, 38]
  const lyrics = await openLyrics({ scale: 1.59375, bounds, delay: 12 })
  for (let i = 0; i < 5; i++) {
    for (const lineHeight of [69, 38]) {
      lyrics.showLine(lineHeight)
      await lyrics.wait(8)
    }
    await lyrics.settle()
    assert.deepEqual(lyrics.saved, bounds)
  }
})

test('keeping lyrics on the screen does not move those that are on it', async() => {
  const bounds = [481, 406, 545, 45]
  const lyrics = await openLyrics({ scale: 1.59375, bounds })
  for (let i = 0; i < 3; i++) {
    await lyrics.set({ 'desktopLyric.isLockScreen': true })
    await lyrics.set({ 'desktopLyric.isLockScreen': false })
    assert.deepEqual(lyrics.saved, bounds)
  }
})

test('keeping lyrics on the screen while they have two rows at the edge of it does not move them either', async() => {
  const bounds = [480, 1092, 544, 38]
  const lyrics = await openLyrics({ scale: 1.59375, bounds })
  lyrics.showLine(69)
  await lyrics.settle()
  const { pixels, seen: { length } } = lyrics
  await lyrics.set({ 'desktopLyric.isLockScreen': true })
  assert.deepEqual(lyrics.seen.slice(length).filter(place => `${place}` != `${pixels}`), [])
  lyrics.showLine(38)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, bounds)
})

test('lyrics that are kept on the screen do not get higher than it', async() => {
  const lyrics = await openLyrics({ scale: 2, bounds: [480, 400, 544, 38] })
  await lyrics.set({ 'desktopLyric.isLockScreen': true })
  lyrics.showLine(1000)
  await lyrics.settle()
  assert.deepEqual(lyrics.pixels, [960, 0, 1088, 1800])
  lyrics.showLine(38)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, [480, 400, 544, 38])
})
