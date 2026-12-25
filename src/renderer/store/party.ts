import { createPartyPlayer } from '@common/party/player'
import { canControlRoom } from '@common/party/room'
import { computed, reactive } from '@common/utils/vueTools'

export const party = reactive<{
  isShowModal: boolean
  room: LX.Party.RoomSnapshot | null
  selfClientId: string | null
  /** 断线时房间还显示着最后的样子 */
  isConnected: boolean
}>({
  isShowModal: false,
  room: null,
  selfClientId: null,
  isConnected: false,
})

/** 让播放器和房间保持一致。useParty 接上播放器以后才起作用 */
export const partyPlayer = createPartyPlayer()

export const setPartyState = (state: LX.Party.StatePayload) => {
  party.room = state.room
  party.selfClientId = state.selfClientId
  party.isConnected = state.isConnected
}

export const partySelfMember = computed(() => party.room?.members.find(member => member.clientId == party.selfClientId) ?? null)

export const canControlParty = computed(() => !!party.room && canControlRoom(party.room, party.selfClientId))

/** 歌曲菜单里的“加入一起听队列”现在能不能用。不在房间里时没有这一项 */
export const canAddToPartyQueue = computed(() => party.isConnected && canControlParty.value)
