import log from '@main/modules/sync/log'
import { partyConnection } from '@main/modules/sync/party'

const logInfo = (eventName: string) => {
  log.info(`[${eventName}] party sync action`)
}

const handler: LX.Sync.ClientSyncHandlerPartyActions<LX.Sync.Client.Socket> = {
  async onPartySyncAction(_socket, action) {
    logInfo(`party:${action.data.reason}`)
    partyConnection.handleAction(action.data)
  },

  async party_sync_set_room_state(_socket, room) {
    logInfo('party:set_room_state')
    partyConnection.handleRoomState(room)
  },

  async party_sync_finished(socket) {
    logInfo('party:finished')
    socket.moduleReadys.party = true
    partyConnection.handleReady(socket)
  },
}

export default handler
