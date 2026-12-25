import { onBeforeUnmount, ref } from '@common/utils/vueTools'
import { isMac } from '@common/utils'
import { getHotKeyConfig, onUpdateHotkey } from '@renderer/utils/ipc'

const arrows: Record<string, string> = { left: '←', right: '→', up: '↑', down: '↓' }

/** `mod+arrowleft` as people read it: `Ctrl + ←` */
export const formatHotKeyName = (key: string) => key
  .replace(/arrow(left|right|up|down)/, (_, direction: string) => arrows[direction])
  .replace('mod', isMac ? 'Command' : 'Ctrl')
  .replace(/(\+|^)[a-z]/g, letter => letter.toUpperCase())
  .replace(/(?<=.)\+/g, ' + ')

/** The key inside the app that starts an action, empty when the user has none for it. */
export default (action: string) => {
  const name = ref('')
  const update = ({ local }: LX.HotKeyConfigAll) => {
    const key = local.enable && Object.keys(local.keys).find(key => local.keys[key].action == action)
    name.value = key ? formatHotKeyName(key) : ''
  }

  void getHotKeyConfig().then(update)
  onBeforeUnmount(onUpdateHotkey(({ params }) => { update(params) }))

  return name
}
