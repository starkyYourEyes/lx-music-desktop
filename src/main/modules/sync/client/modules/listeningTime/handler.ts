import { listeningSync } from '@main/modules/sync/listeningTime'

const handler: LX.Sync.ClientSyncHandlerListeningTimeActions<LX.Sync.Client.Socket> = {
  async listening_sync_get_state() {
    return listeningSync.getState()
  },
  async listening_sync_apply(_socket, state) {
    return listeningSync.apply(state)
  },
  async listening_sync_finished(socket, revisions) {
    if (!socket.moduleReadys.listeningTime) {
      socket.moduleReadys.listeningTime = true
      socket.onClose(() => { listeningSync.disconnect(socket.remoteQueueListeningTime) })
    }
    listeningSync.finish(socket.remoteQueueListeningTime, revisions)
  },
  async onListeningSyncUpdate(_socket, updates) {
    await listeningSync.receive(updates)
  },
}

export default handler
