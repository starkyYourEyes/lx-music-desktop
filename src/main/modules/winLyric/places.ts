import { screen } from 'electron'
import { STORE_NAMES } from '@common/constants'
import getStore from '@main/utils/store'

/** The screens as they are arranged now, in whatever order Electron lists them. */
const getScreens = () => screen.getAllDisplays()
  .map(({ bounds: { x, y, width, height } }) => [x, y, width, height].join())
  .sort()
  .join(' ')

/**
 * The settings have one place for the lyrics. While a screen is missing, the window manager has them on another one,
 * and that must not cost them their place. So every arrangement of screens has a place of its own: the one in the
 * settings belongs to `screens`, those of the other arrangements are in `places`.
 *
 * To be called whenever the screens may have changed. If so, it puts the place in the settings away, and returns the
 * one that lyrics of this width have on the present screens, unless they were never there before.
 */
export const switchPlace = (width: number): Electron.Rectangle | null => {
  const store = getStore(STORE_NAMES.DESKTOP_LYRIC)
  const screens = getScreens()
  const lastScreens = store.get<string | undefined>('screens')
  if (screens == lastScreens) return null

  const { [screens]: place, ...places } = store.get<Record<string, Electron.Rectangle | undefined> | undefined>('places') ?? {}
  const x = global.lx.appSetting['desktopLyric.x']
  const y = global.lx.appSetting['desktopLyric.y']
  if (lastScreens != null && x != null && y != null) {
    places[lastScreens] = {
      x,
      y,
      width: global.lx.appSetting['desktopLyric.width'],
      height: global.lx.appSetting['desktopLyric.height'],
    }
  }
  store.override({ screens, places })

  // Lyrics that have another width by now get the same middle. Its halves are rounded down, as they are for another height.
  return place ? { ...place, x: place.x + Math.floor(place.width / 2) - Math.floor(width / 2), width } : null
}
