import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import { createPartyConnection } from '@common/party/connection'
import { sendEvent } from '@main/modules/winMain/main'
import log from './log'

export const partyConnection = createPartyConnection({
  onState(state) {
    sendEvent(WIN_MAIN_RENDERER_EVENT_NAME.party_action, {
      action: 'state',
      data: state,
    } satisfies LX.Party.MainWindowActions)
  },
  onError(message, error) {
    log.r_error(message, error)
  },
  repeat(callback, ms) {
    const timer = setInterval(() => { callback() }, ms)
    return () => { clearInterval(timer) }
  },
})
