import { mainHandle } from '@common/mainIpc'
import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import { partyConnection } from '@main/modules/sync/party'
import { sendEvent } from '../main'

export default () => {
  mainHandle<LX.Party.ServiceActions, LX.Party.StatePayload>(WIN_MAIN_RENDERER_EVENT_NAME.party_action, async({ params: data }) => {
    switch (data.action) {
      case 'get_state':
        return partyConnection.getState()
      case 'create_room':
        return partyConnection.create(data.data)
      case 'join_room':
        return partyConnection.join(data.data)
      case 'leave_room':
        return partyConnection.leave()
      case 'dismiss_room':
        return partyConnection.dismiss()
      case 'update_room':
        return partyConnection.update(data.data)
      case 'transfer_owner':
        return partyConnection.transferOwner(data.data)
      case 'remove_member':
        return partyConnection.removeMember(data.data)
      case 'sync_playback':
        return partyConnection.syncPlayback(data.data)
      case 'queue_append':
        return partyConnection.appendQueue(data.data)
      case 'queue_remove':
        return partyConnection.removeQueueItems(data.data)
      case 'queue_move':
        return partyConnection.moveQueueItem(data.data)
      case 'ping':
        return partyConnection.ping(data.data)
      default:
        return partyConnection.getState()
    }
  })
}

export const sendPartyAction = (data: LX.Party.MainWindowActions) => {
  sendEvent(WIN_MAIN_RENDERER_EVENT_NAME.party_action, data)
}
