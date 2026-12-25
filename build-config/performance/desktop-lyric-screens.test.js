const assert = require('node:assert/strict')
const test = require('node:test')
const openLyrics = require('../test-utils/lyric-window')

// A 4K screen at 200% beside a laptop at 160%, and the laptop alone, as X11 apps see them. KWin has one scale for all of them.
const both = { scale: 2, screens: [[0, 0, 3840, 2160], [3840, 54, 3600, 2250]] }
const laptop = { scale: 1.59375, screens: [[0, 0, 2880, 1800]] }

/** What KWin did to lyrics at 1382,403 on the 4K screen when it was unplugged. */
const unplug = async lyrics => {
  await lyrics.put([2524, 840, 1076, 77])
  await lyrics.changeScreens(laptop, [2019, 672, 861, 61])
}
/** It takes a window that is new since then along with the laptop. Any other it puts back where it was. */
const plugIn = async(lyrics, isNew = true) => {
  const [x, y, width, height] = lyrics.pixels
  if (isNew) await lyrics.put([x + 3072, y + 43, width, height])
  await lyrics.changeScreens(both, isNew ? [(x + 3072) * 1.25, (y + 43) * 1.25, width * 1.25, height * 1.25].map(Math.round) : [2764, 806, 1076, 76])
}
const assertOnLaptop = ({ pixels: [x, y, width, height] }) => {
  assert.ok(x >= 0 && y >= 0 && x + width <= 2880 && y + height <= 1800, `${[x, y, width, height]} is not on the laptop`)
}

const bounds = [1382, 403, 538, 38]
const pixels = [2764, 806, 1076, 76]

test('lyrics come back to a screen that was missing at the start, once the app starts with it again', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  const seen = []
  for (let i = 0; i < 3; i++) {
    lyrics.quit()
    await lyrics.start(laptop)
    assertOnLaptop(lyrics)
    seen.push(lyrics.saved)
    lyrics.quit()
    await lyrics.start(both)
    assert.deepEqual(lyrics.saved, bounds)
    assert.deepEqual(lyrics.pixels, pixels)
  }
  assert.deepEqual(seen, Array(3).fill([1269, 403, 538, 38]))
})

test('lyrics come back to a screen that was missing at the start as soon as it is plugged in', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  lyrics.quit()
  await lyrics.start(laptop)
  await plugIn(lyrics)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, bounds)
  assert.deepEqual(lyrics.pixels, pixels)
})

test('lyrics come back to a screen that was unplugged before the app was closed', async() => {
  // Closed at once, after what it has to save was saved, and after the window manager was done.
  for (const time of [0, 600, 5000]) {
    const lyrics = await openLyrics({ ...both, bounds })
    await unplug(lyrics)
    await lyrics.pass(time)
    lyrics.quit()
    await lyrics.start(both)
    assert.deepEqual(lyrics.saved, bounds, `closed after ${time} ms`)
    assert.deepEqual(lyrics.pixels, pixels)
  }
})

test('lyrics come back to a screen that was missing also from a place that the laptop has as well', async() => {
  const lyrics = await openLyrics({ ...both, bounds: [300, 300, 538, 38] })
  lyrics.quit()
  await lyrics.start(laptop)
  assert.deepEqual(lyrics.saved, [300, 300, 538, 38])
  await plugIn(lyrics)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, [300, 300, 538, 38])
  assert.deepEqual(lyrics.pixels, [600, 600, 1076, 76])
})

test('lyrics have a place of their own with and without the screen', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  lyrics.quit()
  await lyrics.start(laptop)
  await lyrics.drag('lyrics', [-900, 700])
  const placeOnLaptop = { saved: lyrics.saved, pixels: lyrics.pixels }
  assert.notDeepEqual(placeOnLaptop.saved, [1269, 403, 538, 38])
  for (let i = 0; i < 3; i++) {
    await plugIn(lyrics, i == 0)
    await lyrics.settle()
    assert.deepEqual(lyrics.saved, bounds)
    assert.deepEqual(lyrics.pixels, pixels)
    await unplug(lyrics)
    await lyrics.settle()
    assert.deepEqual({ saved: lyrics.saved, pixels: lyrics.pixels }, placeOnLaptop)
  }
})

test('lyrics at the edge of a screen, where not every pixel can be reached, stay there', async() => {
  // The screen has 1807.06 units, so that it takes two pixels less than they ask for to have them on it.
  const lyrics = await openLyrics({ ...laptop, bounds: [1270, 403, 538, 38] })
  const onLaptop = [2022, 642, 858, 61]
  assert.deepEqual(lyrics.pixels, onLaptop)
  await plugIn(lyrics)
  await lyrics.settle()
  await lyrics.changeScreens(laptop, onLaptop)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, [1270, 403, 538, 38])
  assert.deepEqual(lyrics.pixels.slice(1), onLaptop.slice(1))
  assertOnLaptop(lyrics)
})

test('lyrics at the lower edge of a screen are back there to the pixel', async() => {
  // The laptop is closed: beside it there is some room below the 4K screen.
  const closed = { ...both, screens: [both.screens[0]] }
  const lyrics = await openLyrics({ ...closed, bounds: [1382, 1080 - 38, 538, 38] })
  await unplug(lyrics)
  await lyrics.settle()
  await lyrics.changeScreens(closed, [2000, 1000, 1076, 76])
  await lyrics.settle()
  assert.deepEqual(lyrics.pixels, [2764, 2160 - 76, 1076, 76])
})

test('lyrics that the window manager has put back near their place already get there with their new size', async() => {
  // At 160% one unit less is not always fewer pixels, it depends on the height and the place.
  for (let y = 1041; y <= 1061; y++) {
    const lyrics = await openLyrics({ ...laptop, bounds: [1270, y + 15, 538, 38] })
    lyrics.showLine(69)
    await lyrics.settle()
    const { saved, pixels } = lyrics
    assert.deepEqual(pixels.slice(0, 3), [2022, Math.floor(y * laptop.scale), 858])
    await plugIn(lyrics)
    await lyrics.settle()
    await lyrics.changeScreens(laptop, pixels)
    await lyrics.settle()
    assert.deepEqual(lyrics.pixels, pixels)
    assert.deepEqual(lyrics.saved, saved)
  }
})

test('lyrics that were turned on again on the laptop have their size on the screen that is plugged in', async() => {
  const lyrics = await openLyrics({ ...both, bounds: [700, 300, 300, 420], isUpright: true })
  await lyrics.drag('lyrics', [100, 100])
  const { pixels } = lyrics
  await lyrics.set({ 'desktopLyric.enable': false })
  await lyrics.changeScreens(laptop)
  await lyrics.set({ 'desktopLyric.enable': true })
  await lyrics.changeScreens(both, [5000, 700, 600, 840])
  await lyrics.settle()
  assert.deepEqual(pixels.slice(2), [600, 840])
  assert.deepEqual(lyrics.pixels, pixels)
})

test('lyrics are in their place the next time, also if the app is closed as soon as they are there again', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  lyrics.quit()
  await lyrics.start(laptop)
  await lyrics.drag('lyrics', [-900, 700])
  const { saved } = lyrics
  await plugIn(lyrics)
  await lyrics.settle()
  await unplug(lyrics)
  await lyrics.pass(1000)
  lyrics.quit()
  await lyrics.start(laptop)
  assert.deepEqual(lyrics.saved, saved)
})

test('it does not matter in which order the screens are listed', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  lyrics.quit()
  await lyrics.start(laptop)
  lyrics.quit()
  await lyrics.start({ ...both, screens: [...both.screens].reverse() })
  assert.deepEqual(lyrics.saved, bounds)
})

test('lyrics that are turned off while the screens change find their place on each of them', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  for (let i = 0; i < 2; i++) {
    for (const [screens, place] of [[laptop, [1269, 403, 538, 38]], [both, bounds]]) {
      await lyrics.set({ 'desktopLyric.enable': false })
      await lyrics.changeScreens(screens)
      await lyrics.set({ 'desktopLyric.enable': true })
      assert.deepEqual(lyrics.saved, place)
    }
  }
})

test('lyrics that are turned off right after a screen was unplugged come back to it', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  await unplug(lyrics)
  await lyrics.turnOffAndOn()
  assertOnLaptop(lyrics)
  await plugIn(lyrics)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, bounds)
})

test('lyrics that were reset while they were turned off have no old place to come back to', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  await unplug(lyrics)
  await lyrics.settle()
  await plugIn(lyrics)
  await lyrics.settle()
  await lyrics.set({ 'desktopLyric.enable': false })
  await lyrics.set({ 'desktopLyric.x': null, 'desktopLyric.y': null })
  await lyrics.changeScreens(laptop)
  await lyrics.set({ 'desktopLyric.enable': true })
  assertOnLaptop(lyrics)
  await plugIn(lyrics)
  await lyrics.settle()
  assert.ok(lyrics.saved[0] > 1920, `${lyrics.saved}`)
})

test('a line with two rows while the screens change does not move the lyrics up or down', async() => {
  for (const isUnplugged of [true, false]) {
    const lyrics = await openLyrics({ ...both, bounds })
    for (let i = 0; i < 3; i++) {
      if (isUnplugged) lyrics.showLine(69)
      await lyrics.settle()
      lyrics.quit()
      await lyrics.start(laptop)
      lyrics.showLine(isUnplugged ? 38 : 69)
      await lyrics.settle()
      await plugIn(lyrics)
      await lyrics.settle()
      lyrics.showLine(38)
      await lyrics.settle()
      assert.deepEqual(lyrics.saved, bounds)
      assert.deepEqual(lyrics.pixels, pixels)
    }
  }
})

test('a line with two rows while the screens change does not move lyrics at the edge of a screen either', async() => {
  for (const y of [1080 - 38, 0]) {
    const bounds = [1382, y, 538, 38]
    for (const isRestarted of [false, true]) {
      for (const [rowsBefore, rowsAfter] of [[69, 69], [38, 69], [69, 38]]) {
        const lyrics = await openLyrics({ ...both, bounds })
        for (let i = 0; i < 2; i++) {
          lyrics.showLine(rowsBefore)
          await lyrics.settle()
          if (isRestarted) {
            lyrics.quit()
            await lyrics.start(laptop)
          } else await unplug(lyrics)
          await lyrics.settle()
          lyrics.showLine(rowsAfter)
          await lyrics.settle()
          if (isRestarted) {
            lyrics.quit()
            await lyrics.start(both)
          } else await plugIn(lyrics)
          await lyrics.settle()
          const [, top, , height] = lyrics.pixels
          assert.equal(height, rowsAfter * 2)
          assert.ok(top >= 0 && top + height <= 2160, `${top} to ${top + height}`)
          lyrics.showLine(38)
          await lyrics.settle()
          assert.deepEqual(lyrics.saved, bounds)
          assert.deepEqual(lyrics.pixels, [2764, y * 2, 1076, 76])
        }
      }
    }
  }
})

test('lyrics with two rows that are dragged from the edge of a screen onto another one get a new middle there', async() => {
  // From the lower edge of the 4K screen, and from the upper edge of the laptop. Neither is one of the other screen.
  for (const [bounds, by, x, top] of [[[1000, 1042, 538, 38], 3000, 2500, 1011], [[2500, 27, 538, 38], -3000, 1000, 27]]) {
    const lyrics = await openLyrics({ ...both, bounds })
    lyrics.showLine(69)
    await lyrics.settle()
    await lyrics.drag('lyrics', [by, 0])
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(lyrics.saved, [x, top, 538, 69])
      assert.deepEqual(lyrics.pixels, [x * 2, top * 2, 1076, 138])
      await lyrics.restart()
    }
    lyrics.showLine(38)
    await lyrics.settle()
    assert.deepEqual(lyrics.saved, [x, top + 15, 538, 38])
  }
})

test('lyrics with two rows at the edge of a screen do not take their middle along to the same height on another one', async() => {
  const lyrics = await openLyrics({ ...laptop, bounds: [600, 1026, 538, 38] })
  lyrics.showLine(69)
  await lyrics.settle()
  const { saved, pixels } = lyrics
  assert.equal(saved[1], 1011)
  lyrics.quit()
  await lyrics.start(both)
  await lyrics.drag('lyrics', [0, 400])
  for (let i = 0; i < 2; i++) {
    lyrics.showLine(38)
    await lyrics.settle()
    await lyrics.drag('lyrics', [0, 2160 - 76 - lyrics.pixels[1]])
    lyrics.showLine(69)
    await lyrics.settle()
    assert.equal(lyrics.pixels[1], 2022)
    await unplug(lyrics)
    await lyrics.settle()
    assert.deepEqual(lyrics.saved, saved)
    assert.deepEqual(lyrics.pixels, pixels)
    await plugIn(lyrics)
    await lyrics.settle()
  }
})

test('lyrics with two rows at the edge of a screen have the middle that they got there with the present screens', async() => {
  const lyrics = await openLyrics({ ...both, screens: both.screens.slice(0, 1), bounds: [1000, 1042, 538, 38] })
  lyrics.showLine(69)
  await lyrics.settle()
  await lyrics.changeScreens(both)
  await lyrics.settle()
  // Here it is the user who puts them at the edge with two rows.
  await lyrics.drag('lyrics', [0, -400])
  lyrics.showLine(38)
  await lyrics.settle()
  lyrics.showLine(69)
  await lyrics.settle()
  await lyrics.drag('lyrics', [0, 2160 - 138 - lyrics.pixels[1]])
  assert.deepEqual(lyrics.saved, [1000, 1011, 538, 69])
  await lyrics.changeScreens({ screens: both.screens.slice(0, 1) })
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, [1000, 1042, 538, 38])
  await lyrics.changeScreens(both)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, [1000, 1011, 538, 69])
  lyrics.showLine(38)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, [1000, 1026, 538, 38])
})

// A little below the 4K screen, and a little above the laptop beside it.
for (const [bounds, y] of [[[1382, 1046, 538, 38], 1042], [[2500, 23, 538, 38], 27]]) {
  const [x] = bounds
  test(`lyrics that were put a little beyond the edge of a screen, at ${bounds[1]}, are back there to the pixel`, async() => {
    for (const isRestarted of [false, true]) {
      const lyrics = await openLyrics({ ...both, bounds })
      const { pixels } = lyrics
      assert.deepEqual(pixels, [x * 2, bounds[1] * 2, 1076, 76])
      for (let i = 0; i < 2; i++) {
        if (isRestarted) {
          lyrics.quit()
          await lyrics.start(laptop)
          lyrics.quit()
          await lyrics.start(both)
        } else {
          await unplug(lyrics)
          await lyrics.settle()
          await plugIn(lyrics)
          await lyrics.settle()
        }
        assert.deepEqual(lyrics.saved, bounds)
        assert.deepEqual(lyrics.pixels, pixels)
      }
    }
  })

  test(`lyrics that a second row has brought back from beyond the edge of a screen, at ${bounds[1]}, stay there`, async() => {
    const lyrics = await openLyrics({ ...both, bounds })
    for (let i = 0; i < 2; i++) {
      for (const height of [69, 38]) {
        lyrics.showLine(height)
        await lyrics.settle()
        const { pixels } = lyrics
        await lyrics.restart()
        assert.deepEqual(lyrics.pixels, pixels)
        await lyrics.turnOffAndOn()
        assert.deepEqual(lyrics.pixels, pixels)
        assert.deepEqual(lyrics.saved, [x, y, 538, 38])
      }
    }
    // Unless they are put there again.
    for (let i = 0; i < 2; i++) {
      for (const height of [69, 38]) {
        lyrics.showLine(height)
        await lyrics.settle()
      }
      await lyrics.drag('lyrics', [0, (bounds[1] - y) * 2])
      assert.deepEqual(lyrics.saved, bounds)
    }
  })
}

test('upright lyrics that got higher without the screen are all on it, and keep their height', async() => {
  for (const isRestarted of [false, true]) {
    const lyrics = await openLyrics({ ...both, bounds: [700, 1080 - 420, 300, 420], isUpright: true })
    lyrics.quit()
    await lyrics.start(laptop)
    await lyrics.drag('top', [0, -160])
    const [, , ...size] = lyrics.saved
    assert.ok(size[1] > 500, `${size}`)
    if (isRestarted) {
      lyrics.quit()
      await lyrics.start(both)
    } else await plugIn(lyrics)
    await lyrics.settle()
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(lyrics.saved, [700, 1080 - size[1], ...size])
      assert.deepEqual(lyrics.pixels, [1400, 2160 - size[1] * 2, 600, size[1] * 2])
      await lyrics.restart()
    }
  }
})

test('lyrics that got another size without the screen have it there around the same middle', async() => {
  const lyrics = await openLyrics({ ...both, bounds: [700, 300, 300, 420], isUpright: true })
  lyrics.quit()
  await lyrics.start(laptop)
  await lyrics.drag('bottom-right', [160, 80])
  const [, , width, height] = lyrics.saved
  assert.ok(width > 390 && height > 460, `${width} x ${height}`)
  await plugIn(lyrics)
  await lyrics.settle()
  const [x, y, ...size] = lyrics.saved
  assert.deepEqual(size, [width, height])
  assert.ok(Math.abs(x + width / 2 - 850) <= 1 && Math.abs(y + height / 2 - 510) <= 1, `${x},${y}`)
})

test('lyrics that get wider without the screen, and narrower again, are back there to the unit', async() => {
  const bounds = [700, 300, 301, 420]
  const lyrics = await openLyrics({ ...both, bounds, isUpright: true })
  for (const [width, x] of [[400, 650], [301, 700]]) {
    lyrics.quit()
    await lyrics.start(laptop)
    lyrics.quit()
    global.lx.appSetting['desktopLyric.width'] = width
    await lyrics.start(both)
    assert.deepEqual(lyrics.saved, [x, 300, width, 420])
  }
})

test('on screens that are new, lyrics stay where the window manager puts them', async() => {
  // Upright lyrics do not ask for a height when something changes.
  for (const isUpright of [false, true]) {
    const lyrics = await openLyrics({ ...laptop, bounds: [1269, 403, 538, 38], isUpright })
    await plugIn(lyrics)
    await lyrics.settle()
    const { saved } = lyrics
    assert.deepEqual(saved, [3184, 428, 538, 38])
    lyrics.quit()
    await lyrics.start(both)
    assert.deepEqual(lyrics.saved, saved)
    lyrics.quit()
    await lyrics.start(laptop)
    assert.deepEqual(lyrics.saved, [1269, 403, 538, 38])
  }
})

test('the same screens the other way round are another arrangement', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  lyrics.quit()
  await lyrics.start({ scale: 2, screens: [[3600, 0, 3840, 2160], [0, 54, 3600, 2250]] })
  await lyrics.drag('lyrics', [3600, 100])
  lyrics.quit()
  await lyrics.start(both)
  assert.deepEqual(lyrics.saved, bounds)
})

test('a screen that comes or goes without moving the lyrics counts as well', async() => {
  // Beside the laptop, at the same scale: then there is no other sign of it.
  const wide = { screens: [[0, 0, 2880, 1800], [2880, 0, 2880, 1800]] }
  const lyrics = await openLyrics({ ...laptop, ...wide, bounds: [500, 500, 538, 38] })
  await lyrics.changeScreens({ screens: laptop.screens })
  await lyrics.settle()
  await lyrics.drag('lyrics', [320, 160])
  const { saved } = lyrics
  assert.notDeepEqual(saved, [500, 500, 538, 38])
  await lyrics.changeScreens(wide)
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, [500, 500, 538, 38])
  await lyrics.changeScreens({ screens: laptop.screens })
  await lyrics.settle()
  assert.deepEqual(lyrics.saved, saved)
})

test('lyrics that are kept on the first screen come back to their place on a larger one', async() => {
  const lyrics = await openLyrics({ ...both, bounds })
  await lyrics.set({ 'desktopLyric.isLockScreen': true })
  lyrics.quit()
  await lyrics.start(laptop)
  assertOnLaptop(lyrics)
  lyrics.quit()
  await lyrics.start(both)
  assert.deepEqual(lyrics.saved, bounds)
})

test('lyrics that are kept on the first screen meanwhile do not go back to another one', async() => {
  // The others have two rows when the screen is back, and were lower on the laptop than it reaches.
  for (const [bounds, isUpright, height, y] of [[[2500, 600, 300, 420], true, 420, 600], [[2100, 1100, 538, 38], false, 69, 1080 - 69]]) {
    const lyrics = await openLyrics({ ...both, bounds, isUpright })
    lyrics.quit()
    await lyrics.start(laptop)
    await lyrics.set({ 'desktopLyric.isLockScreen': true })
    lyrics.showLine(height)
    await lyrics.settle()
    await plugIn(lyrics)
    await lyrics.settle()
    const x = 1920 - bounds[2]
    assert.deepEqual(lyrics.pixels, [x * 2, y * 2, bounds[2] * 2, height * 2])
    assert.deepEqual(lyrics.saved, [x, y + height - bounds[3], bounds[2], bounds[3]])
  }
})
