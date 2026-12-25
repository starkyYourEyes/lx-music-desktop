// import fs from 'fs'
import path from 'node:path'
import { type WindowSize, windowSizeList } from '@common/config'
import { nativeImage, screen } from 'electron'

/**
 * The size to open the window with: the chosen one, or the largest that fits when the screen is too
 * small for it. Electron centres that; a window that is made smaller later stays in the top left corner.
 * The setting is left as it is, so a screen that is large enough gets the chosen size again.
 */
export const getWindowSizeInfo = (windowSizeId: number | string, isWorkAreaOutdated: boolean): WindowSize => {
  const chosen = windowSizeList.find(i => i.id == windowSizeId) ?? windowSizeList[0]
  // Electron opens a window on the screen that has most of it when it is placed at 0,0.
  const { bounds, workArea } = screen.getDisplayMatching({ x: 0, y: 0, width: chosen.width, height: chosen.height })
  const area = isWorkAreaOutdated ? bounds : workArea
  // The page leaves 8 px on each side for its shadow, which may stick out.
  const margin = global.envParams.cmdParams.dt ? 0 : 16
  if (chosen.width - margin <= area.width && chosen.height - margin <= area.height) return chosen
  return windowSizeList.filter(size => size.width <= area.width && size.height <= area.height).at(-1) ?? windowSizeList[0]
}

const getIconPath = (name: string): Electron.NativeImage => {
  return nativeImage.createFromPath(path.join(global.staticPath, 'images/taskbar', name + '.png'))
}

export const createTaskBarButtons = ({
  empty = false,
  collect = false,
  play = false,
  next = true,
  prev = true,
}: LX.TaskBarButtonFlags, onClick: (action: LX.Player.StatusButtonActions) => void): Electron.ThumbarButton[] => {
  const buttons: Electron.ThumbarButton[] = [
    collect
      ? {
          icon: getIconPath('collected'),
          click() {
            onClick('unCollect')
          },
          tooltip: '取消收藏',
          flags: ['nobackground'],
        }
      : {
          icon: getIconPath('collect'),
          click() {
            onClick('collect')
          },
          tooltip: '收藏',
          flags: ['nobackground'],
        },
    {
      icon: getIconPath('prev'),
      click() {
        onClick('prev')
      },
      tooltip: '上一曲',
      flags: prev ? ['nobackground'] : ['nobackground', 'disabled'],
    },
    play
      ? {
          icon: getIconPath('pause'),
          click() {
            onClick('pause')
          },
          tooltip: '暂停',
          flags: ['nobackground'],
        }
      : {
          icon: getIconPath('play'),
          click() {
            onClick('play')
          },
          tooltip: '播放',
          flags: ['nobackground'],
        },
    {
      icon: getIconPath('next'),
      click() {
        onClick('next')
      },
      tooltip: '下一曲',
      flags: next ? ['nobackground'] : ['nobackground', 'disabled'],
    },
  ]
  if (empty) {
    // All but the next button: songs can still wait to be played later
    for (const button of buttons.slice(0, -1)) {
      button.flags = ['nobackground', 'disabled']
    }
  }
  return buttons
}
