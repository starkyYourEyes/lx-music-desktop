import { clipboardWriteText } from '@common/utils/electron'
import { party, partyPlayer, setPartyState } from '@renderer/store/party'
import { playbackNotice } from '@renderer/store/player/state'
import { getErrorMessage } from '@renderer/utils/errorMessage'
import { sendPartyAction } from '@renderer/utils/ipc'

const BRIEF_NOTICE_TIME = 6_000

const errorMessageMap: Record<string, string> = {
  'room not found': '房间不存在',
  'invalid room password': '房间密码错误',
  'room is full': '房间已满',
  'member is not in any room': '你当前不在任何房间内',
  'only host can do this operation': '仅房主可执行此操作',
  'target member not found': '目标成员不存在',
  'target member is offline': '对方不在线，不能把房主交给他',
  'host can not remove itself': '房主不能移除自己',
  'currentIndex out of range': '当前播放索引超出范围',
  'queue item not found': '这首歌已经不在队列里了',
  'queue is full': '一起听队列最多 500 首，放不下这么多',
  'invalid music info': '这首歌不能加入一起听',
  'maxMembers can not be smaller than current member count': '人数上限不能小于现在的成员数',
  'roomCode must be 4-12 chars of A-Z or 0-9': '房间号需为 4 到 12 位大写字母或数字',
  'roomCode already exists': '该房间号已被使用',
  'sync server is outdated': '同步服务的版本太旧，需要先更新同步服务才能一起听',
  'Sync service is not connected': '还没有连上支持一起听的同步服务',
  disconnected: '和同步服务的连接断开了',
  'Sync RPC destroyed': '和同步服务的连接断开了',
}

export const getPartyErrorMessage = (error: unknown) => {
  const message = getErrorMessage(error)
  if (message.startsWith('Sync RPC timeout')) return '同步服务没有响应，请稍后再试'
  return errorMessageMap[message] ?? message
}

/** 说明现在状态的提示 */
let statusNotice = ''
const hideNotice = (text: string) => {
  if (playbackNotice.value == text) playbackNotice.value = ''
}
/** 显示在播放栏里。isBrief 为 false 时说明的是现在的状态，留到 clearPartyNotice */
export const showPartyNotice = (text: string, isBrief = true) => {
  playbackNotice.value = text
  if (isBrief) setTimeout(() => { hideNotice(text) }, BRIEF_NOTICE_TIME)
  else statusNotice = text
}
export const clearPartyNotice = () => { hideNotice(statusNotice) }

export const applyPartyState = (state: LX.Party.StatePayload) => {
  if (party.room && !state.room) clearPartyNotice()
  setPartyState(state)
  partyPlayer.update(state)
}

const request = async(action: LX.Party.ServiceActions) => {
  applyPartyState(await sendPartyAction(action))
}

export const loadPartyState = async() => request({ action: 'get_state' })

const enterRoom = async(action: LX.Party.ServiceActions) => {
  await partyPlayer.enter(async() => request(action))
  // 收到房间时还没有跟着放，让显示接下来放什么的地方再读一次
  if (party.room) party.room = { ...party.room }
}

export const createPartyRoom = async(input: LX.Party.RoomCreateInput) => enterRoom({ action: 'create_room', data: input })

export const joinPartyRoom = async(input: LX.Party.RoomJoinInput) => enterRoom({ action: 'join_room', data: input })

export const leavePartyRoom = async() => request({ action: 'leave_room' })

export const dismissPartyRoom = async() => request({ action: 'dismiss_room' })

export const updatePartyRoom = async(input: LX.Party.RoomUpdateInput) => request({ action: 'update_room', data: input })

export const transferPartyOwner = async(clientId: string) => request({ action: 'transfer_owner', data: clientId })

export const removePartyMember = async(clientId: string) => request({ action: 'remove_member', data: clientId })

export const updatePartyMember = async(input: LX.Party.MemberUpdateInput) => request({ action: 'ping', data: input })

export const syncPartyPlayback = async(input: LX.Party.PlaybackUpdateInput) => request({ action: 'sync_playback', data: input })

export const appendPartyQueue = async(musicInfos: LX.Music.MusicInfo[]) => request({
  action: 'queue_append',
  data: musicInfos.map(musicInfo => ({ musicInfo })),
})

/** 从歌曲菜单加入一起听队列 */
export const addToPartyQueue = async(musicInfos: Array<LX.Music.MusicInfo | LX.Download.ListItem>) => {
  try {
    await appendPartyQueue(musicInfos.map(musicInfo => 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo))
  } catch (error) {
    showPartyNotice(getPartyErrorMessage(error))
  }
}

export const removePartyQueueItems = async(ids: string[]) => request({ action: 'queue_remove', data: ids })

export const movePartyQueueItem = async(id: string, position: number) => request({ action: 'queue_move', data: { id, position } })

export const copyPartyRoomCode = () => {
  if (party.room) clipboardWriteText(party.room.roomCode)
}
