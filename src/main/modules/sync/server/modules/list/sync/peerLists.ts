import { isDeepStrictEqual } from 'node:util'
import { isPlatformList, syncListData } from '@common/utils/listSyncScope'

interface Peer { remoteQueueList: LX.Sync.ClientSyncListActions }
const legacy = new WeakSet<Peer>()
const earlyReady = new WeakSet<Peer>()

// Old clients replace their entire database on a full write. Remember only that
// a peer needs incremental writes, never its account lists or their contents.
export const readPeerLists = (peer: Peer, data: LX.Sync.List.ListData) => {
  if (data.userList.some(list => isPlatformList(list.id))) legacy.add(peer)
  return syncListData(data)
}

export const observePeerAction = (peer: Peer, message: LX.Sync.List.ActionList) => {
  if (message.action == 'list_create' && message.data.listInfos.some(list => isPlatformList(list.id))) legacy.add(peer)
  if (message.action == 'list_data_overwrite' && message.data.userList.some(list => isPlatformList(list.id))) legacy.add(peer)
}

export const finishPeerLists = async(peer: Peer) => {
  if (!earlyReady.delete(peer)) await peer.remoteQueueList.list_sync_finished()
}

const applySharedChanges = async(peer: Peer, target: LX.Sync.List.ListData, initial: boolean) => {
  const rpc = peer.remoteQueueList
  const current = syncListData(await rpc.list_sync_get_list_data())
  if (JSON.stringify(current) == JSON.stringify(target)) return
  // v1 clients ignore incremental actions until list_sync_finished.
  if (initial) {
    await rpc.list_sync_finished()
    earlyReady.add(peer)
  }
  const overwrite = async(listId: string, musicInfos: LX.Music.MusicInfo[]) => {
    await rpc.onListSyncAction({ action: 'list_music_overwrite', data: { listId, musicInfos } })
  }
  if (!isDeepStrictEqual(current.defaultList, target.defaultList)) await overwrite('default', target.defaultList)
  if (!isDeepStrictEqual(current.loveList, target.loveList)) await overwrite('love', target.loveList)

  const byId = new Map(current.userList.map(item => [item.id, item]))
  const desired = new Set(target.userList.map(item => item.id))
  const removed = [...byId.keys()].filter(id => !desired.has(id))
  if (removed.length) await rpc.onListSyncAction({ action: 'list_remove', data: removed })
  const order = [...byId.keys()].filter(id => desired.has(id))
  const updates: LX.List.UserListInfo[] = []
  for (const [position, { list, ...info }] of target.userList.entries()) {
    const old = byId.get(info.id)
    if (!old) {
      await rpc.onListSyncAction({ action: 'list_create', data: { position, listInfos: [info] } })
    } else {
      const { list: oldSongs, ...oldInfo } = old
      if (!isDeepStrictEqual(oldInfo, info)) updates.push(info)
    }
    if (!isDeepStrictEqual(old?.list, list)) await overwrite(info.id, list)
  }
  // Moving single rows to the front also works when local-only rows are interleaved.
  if (!isDeepStrictEqual(order, [...desired])) {
    for (const id of [...desired].reverse()) {
      await rpc.onListSyncAction({ action: 'list_update_position', data: { position: 0, ids: [id] } })
    }
    await rpc.onListSyncAction({ action: 'list_update', data: target.userList.map(({ list, ...info }) => info) })
  } else if (updates.length) await rpc.onListSyncAction({ action: 'list_update', data: updates })
}

export const setPeerLists = async(peer: Peer, data: LX.Sync.List.ListData) => {
  if (legacy.has(peer)) return applySharedChanges(peer, data, true)
  await peer.remoteQueueList.list_sync_set_list_data(data)
}

// Keep an overwrite's read and its incremental writes together. The RPC queue
// alone serializes individual calls but could interleave a later edit.
const pending = new WeakMap<Peer, Promise<void>>()
export const sendPeerAction = async(peer: Peer, message: LX.Sync.List.ActionList) => {
  const previous = pending.get(peer)
  const patch = message.action == 'list_data_overwrite' && legacy.has(peer)
  if (!previous && !patch) return peer.remoteQueueList.onListSyncAction(message)
  const task = (previous ?? Promise.resolve()).then(async() => {
    if (patch) await applySharedChanges(peer, message.data, false)
    else await peer.remoteQueueList.onListSyncAction(message)
  })
  pending.set(peer, task)
  try { await task } finally {
    if (pending.get(peer) === task) pending.delete(peer)
  }
}
