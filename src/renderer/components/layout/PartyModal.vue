<template>
  <material-modal :show="party.isShowModal" title="一起听" width="46rem" max-width="90%" max-height="90%" @close="handleClose">
    <main class="modal-body scroll" :class="$style.main">
      <template v-if="party.room">
        <p v-if="!party.isConnected" :class="$style.banner">
          <span>和同步服务断开了，现在听的是本机的进度。重新连接后会接着同步。</span>
        </p>
        <p v-else-if="partySelfMember?.isAway" :class="$style.banner">
          <span>你还在房间里，但是没有跟着放。</span>
          <button type="button" class="pill-btn primary" @click="partyPlayer.resume">接着一起听</button>
        </p>

        <section :class="$style.room">
          <div :class="$style.roomInfo">
            <h3>{{ party.room.name || '一起听房间' }}</h3>
            <p>{{ currentMusicText }}</p>
            <p>{{ party.room.settings.controlMode == 'all' ? '所有成员都能切歌、暂停和拖动进度' : '只有房主能切歌、暂停、拖动进度和改一起听队列' }}</p>
          </div>
          <div :class="$style.roomCode">
            <span>房间号</span>
            <strong class="select">{{ party.room.roomCode }}</strong>
            <button type="button" class="tool-btn" @click="handleCopyRoomCode"><svg-icon name="ui-copy" />复制</button>
          </div>
        </section>

        <section :class="$style.section">
          <div :class="$style.sectionHead">
            <h3>一起听队列</h3>
            <button v-if="queue.length && canControlParty" type="button" class="tool-btn" :disabled="isDisabled" @click="handleClearQueue">
              <svg-icon name="ui-trash" />清空
            </button>
            <button type="button" class="tool-btn" :disabled="isDisabled || !currentPlayableMusic || !canControlParty" @click="handleAddCurrentSong">
              <svg-icon name="ui-plus" />加入当前歌曲
            </button>
          </div>
          <p class="tip">{{ queueTip }}</p>
          <ol v-if="queue.length" :class="$style.list">
            <li v-for="(item, index) in queue" :key="item.id" :class="[$style.row, { [$style.current]: index == playback.currentIndex, [$style.past]: isPast(index) }]">
              <span :class="$style.number">{{ index + 1 }}</span>
              <div :class="$style.text">
                <p>{{ item.musicInfo.name }}</p>
                <p>{{ item.musicInfo.singer }}，由 {{ getMemberName(item.requestedBy) }} 添加</p>
              </div>
              <span v-if="index == playback.currentIndex" :class="$style.state">{{ playback.playing ? '正在播放' : '已暂停' }}</span>
              <span v-else-if="index == playback.nextIndex" :class="$style.state">下一首</span>
              <template v-if="canControlParty">
                <button type="button" class="icon-btn" :aria-label="`播放《${item.musicInfo.name}》`" :disabled="isDisabled" @click="partyPlayer.playQueueItem(index)">
                  <svg-icon name="ui-play" />
                </button>
                <button type="button" class="icon-btn" :aria-label="`把《${item.musicInfo.name}》往前移`" :disabled="isDisabled || !index || index == playback.currentIndex || index == playback.nextIndex" @click="handleMoveQueueItem(item.id, index - 1)">
                  <svg-icon name="ui-chevron-down" :class="$style.up" />
                </button>
                <button type="button" class="icon-btn" :aria-label="`从一起听队列移除《${item.musicInfo.name}》`" :disabled="isDisabled" @click="handleRemoveQueueItem(item.id)">
                  <svg-icon name="ui-close" />
                </button>
              </template>
            </li>
          </ol>
        </section>

        <section :class="$style.section">
          <div :class="$style.sectionHead">
            <h3>成员</h3>
            <span>{{ onlineCount }} / {{ party.room.members.length }} 在线</span>
          </div>
          <ul :class="$style.list">
            <li v-for="member in party.room.members" :key="member.clientId" :class="[$style.row, { [$style.past]: !member.isOnline }]">
              <svg-icon name="ui-user" />
              <div :class="$style.text">
                <p>
                  {{ getMemberName(member) }}
                  <span v-if="member.clientId == party.selfClientId" :class="$style.tag">我</span>
                  <span v-if="member.isHost" :class="$style.tag">房主</span>
                </p>
                <p v-if="member.deviceName != getMemberName(member)">{{ member.deviceName }}</p>
              </div>
              <span :class="$style.state">{{ getMemberState(member) }}</span>
              <template v-if="partySelfMember?.isHost && !member.isHost">
                <button type="button" class="tool-btn" :disabled="isDisabled || !member.isOnline" @click="handleTransferOwner(member)">设为房主</button>
                <button type="button" class="tool-btn" :disabled="isDisabled" @click="handleRemoveMember(member)">移出</button>
              </template>
            </li>
          </ul>
        </section>

        <form v-if="partySelfMember?.isHost" :class="[$style.section, $style.settings]" @submit.prevent="handleSaveSettings">
          <h3>房间设置</h3>
          <label>
            <span>房间名称</span>
            <base-input v-model="settingForm.name" :class="$style.input" :disabled="isDisabled" />
          </label>
          <label>
            <span>人数上限</span>
            <base-input v-model="settingForm.maxMembers" type="number" :class="$style.input" :disabled="isDisabled" />
          </label>
          <label>
            <span>{{ party.room.settings.hasPassword ? '更换密码' : '设置密码' }}</span>
            <base-input v-model="settingForm.password" :class="$style.input" :disabled="isDisabled" :placeholder="party.room.settings.hasPassword ? '留空则不更换' : '留空则不设密码'" />
          </label>
          <base-checkbox id="party_setting_host_only" v-model="settingForm.isHostOnly" :disabled="isDisabled" label="只有房主能切歌、暂停和拖动进度" />
          <base-checkbox v-if="party.room.settings.hasPassword" id="party_setting_remove_password" v-model="settingForm.isRemovePassword" :disabled="isDisabled" label="去掉密码" />
          <button type="submit" class="pill-btn" :class="$style.submit" :disabled="isDisabled">保存设置</button>
        </form>
      </template>

      <template v-else>
        <p class="tip">和朋友同步听同一首歌，也能一起往一起听队列里加歌。需要先连接同一个同步服务。</p>
        <div :class="$style.forms">
          <form :class="$style.form" @submit.prevent="handleCreateRoom">
            <h3>创建房间</h3>
            <p class="tip">都可以不填，房间名和房间号会自动生成。</p>
            <base-input v-model="createForm.name" :class="$style.input" placeholder="房间名称（可选）" />
            <base-input v-model="createForm.roomCode" :class="$style.input" placeholder="房间号（可选，4-12 位大写字母或数字）" />
            <base-input v-model="createForm.displayName" :class="$style.input" placeholder="你的昵称（可选）" />
            <base-input v-model="createForm.password" :class="$style.input" placeholder="房间密码（可选）" />
            <base-checkbox id="party_create_host_only" v-model="createForm.isHostOnly" :class="$style.option" label="只有房主能控制播放" />
            <button type="submit" class="pill-btn" :class="[$style.submit, { primary: !joinForm.roomCode }]" :disabled="isSubmitting">创建并加入</button>
          </form>
          <form :class="$style.form" @submit.prevent="handleJoinRoom">
            <h3>加入房间</h3>
            <p class="tip">向房主要房间号，房间有密码时一起填上。</p>
            <base-input v-model="joinForm.roomCode" :class="$style.input" placeholder="房间号" />
            <base-input v-model="joinForm.password" :class="$style.input" placeholder="房间密码（可选）" />
            <base-input v-model="joinForm.displayName" :class="$style.input" placeholder="你的昵称（可选）" />
            <button type="submit" class="pill-btn" :class="[$style.submit, { primary: joinForm.roomCode }]" :disabled="isSubmitting || !joinForm.roomCode">加入房间</button>
          </form>
        </div>
      </template>
    </main>
    <template v-if="party.room || statusText" #footer>
      <p :class="$style.status" role="status">{{ statusText }}</p>
      <template v-if="party.room">
        <button v-if="partySelfMember?.isHost" type="button" class="pill-btn" :disabled="isDisabled" @click="handleDismissRoom">解散房间</button>
        <button type="button" class="pill-btn" :disabled="isSubmitting" @click="handleLeaveRoom">退出房间</button>
      </template>
    </template>
  </material-modal>
</template>

<script setup>
import { isListening } from '@common/party/room'
import { computed, reactive, ref, watch } from '@common/utils/vueTools'
import {
  appendPartyQueue,
  copyPartyRoomCode,
  createPartyRoom,
  dismissPartyRoom,
  getPartyErrorMessage,
  joinPartyRoom,
  leavePartyRoom,
  movePartyQueueItem,
  removePartyMember,
  removePartyQueueItems,
  transferPartyOwner,
  updatePartyRoom,
} from '@renderer/core/party'
import { dialog } from '@renderer/plugins/Dialog'
import { playMusicInfo } from '@renderer/store/player/state'
import { canControlParty, party, partyPlayer, partySelfMember } from '@renderer/store/party'

const normalizeRoomCode = value => value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
const getMemberName = member => member.displayName || member.userName || member.deviceName

const isSubmitting = ref(false)
const isDisabled = computed(() => isSubmitting.value || !party.isConnected)
const statusText = ref('')
const createForm = reactive({ name: '', roomCode: '', password: '', displayName: '', isHostOnly: false })
const joinForm = reactive({ roomCode: '', password: '', displayName: '' })
const settingForm = reactive({ name: '', maxMembers: 8, password: '', isHostOnly: false, isRemovePassword: false })

const playback = computed(() => party.room.playback)
const queue = computed(() => playback.value.queue)
const onlineCount = computed(() => party.room.members.filter(member => member.isOnline).length)

const currentMusicText = computed(() => {
  const { currentMusic, playing, waiting } = playback.value
  if (!currentMusic) return '还没有歌，放一首就开始'
  const state = !playing ? '已暂停' : waiting ? '正在加载' : '正在播放'
  return `${state}：${currentMusic.name} - ${currentMusic.singer}`
})
const queueTip = computed(() => {
  if (!queue.value.length) return canControlParty.value ? '队列还是空的。在歌曲的右键菜单里也能把歌加进来。' : '队列还是空的。'
  return playback.value.nextIndex < 0 ? '队列里的歌都放过了，接下来按播放列表继续。' : '房间会先放队列里的歌，放完后按播放列表继续。'
})
const isPast = index => index != playback.value.currentIndex && (playback.value.nextIndex < 0 || index < playback.value.nextIndex)

const getMemberState = member => {
  if (!member.isOnline) return '离线'
  if (member.isAway) return '没有在听'
  return isListening(party.room, member) ? '在线' : '这首放不出来'
}

const currentPlayableMusic = computed(() => {
  const music = playMusicInfo.musicInfo
  return music && 'progress' in music ? music.metadata.musicInfo : music
})

const resetSettingForm = () => {
  if (!party.room) return
  const { name, settings: { maxMembers, controlMode } } = party.room
  Object.assign(settingForm, { name, maxMembers, password: '', isHostOnly: controlMode == 'host', isRemovePassword: false })
}
// 房间的状态一直在变，正在填的只在换了房间或者设置真的变了时才重来
watch([() => party.room?.roomId, () => party.room?.name, () => party.room?.settings.maxMembers, () => party.room?.settings.controlMode], resetSettingForm, { immediate: true })
// 说的是之前那个房间。自己退出、解散时，run 之后会再写上
watch(() => party.room?.roomId, () => { statusText.value = '' }, { flush: 'sync' })

const handleClose = () => {
  party.isShowModal = false
  statusText.value = ''
}

const run = async(action, successText = '') => {
  isSubmitting.value = true
  statusText.value = ''
  try {
    await action()
    statusText.value = successText
  } catch (error) {
    statusText.value = getPartyErrorMessage(error)
  } finally {
    isSubmitting.value = false
  }
}
const confirm = async message => dialog.confirm({ message, confirmButtonText: '确定', cancelButtonText: '取消' })

const handleCreateRoom = async() => {
  createForm.roomCode = normalizeRoomCode(createForm.roomCode)
  const { name, roomCode, password, displayName, isHostOnly } = createForm
  await run(async() => createPartyRoom({
    name: name.trim() || undefined,
    roomCode: roomCode || undefined,
    password: password.trim() || undefined,
    displayName: displayName.trim() || undefined,
    controlMode: isHostOnly ? 'host' : 'all',
  }), '房间已创建')
}

const handleJoinRoom = async() => {
  joinForm.roomCode = normalizeRoomCode(joinForm.roomCode)
  const { roomCode, password, displayName } = joinForm
  if (!roomCode) {
    statusText.value = '请输入房间号'
    return
  }
  await run(async() => joinPartyRoom({
    roomCode,
    password: password.trim() || undefined,
    displayName: displayName.trim() || undefined,
  }), '已加入房间')
}

const handleLeaveRoom = async() => run(leavePartyRoom, '已退出房间')

const handleDismissRoom = async() => {
  if (await confirm('解散以后所有成员都会离开房间，确定解散吗？')) await run(dismissPartyRoom, '房间已解散')
}

const handleSaveSettings = async() => {
  const { name, maxMembers, password, isHostOnly, isRemovePassword } = settingForm
  await run(async() => {
    await updatePartyRoom({
      name: name.trim() || undefined,
      maxMembers: Number(maxMembers) || undefined,
      controlMode: isHostOnly ? 'host' : 'all',
      password: isRemovePassword ? null : password.trim() || undefined,
    })
    resetSettingForm()
  }, '设置已保存')
}

const handleTransferOwner = async member => run(async() => transferPartyOwner(member.clientId), `${getMemberName(member)} 现在是房主`)

const handleRemoveMember = async member => {
  if (await confirm(`把 ${getMemberName(member)} 移出房间吗？`)) await run(async() => removePartyMember(member.clientId), '已移出')
}

const handleCopyRoomCode = () => {
  copyPartyRoomCode()
  statusText.value = '房间号已复制'
}

const handleAddCurrentSong = async() => run(async() => appendPartyQueue([currentPlayableMusic.value]), '已加入一起听队列')
const handleRemoveQueueItem = async id => run(async() => removePartyQueueItems([id]), '已从一起听队列移除')
const handleMoveQueueItem = async(id, position) => run(async() => movePartyQueueItem(id, position))
const handleClearQueue = async() => run(async() => removePartyQueueItems(queue.value.map(({ id }) => id)), '已清空一起听队列')
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  font-size: 13px;

  h3 {
    font-size: 15px;
    font-weight: 600;
  }
}

.forms {
  display: grid;
  grid-template-columns: 1fr 1fr;
  margin: 18px 0 4px;
}
.form {
  display: flex;
  flex-flow: column nowrap;
  min-width: 0;

  &:first-child {
    padding-right: 24px;
  }
  + .form {
    padding-left: 24px;
    border-left: 1px solid var(--color-line);
  }
}
.form .input {
  height: 36px;
  margin-top: 10px;
  padding: 0 12px;
  font-size: 14px;
}
.option {
  margin-top: 12px;
}
.submit {
  align-self: flex-start;
  margin-top: 16px;
}

.banner {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 50px;
  margin-bottom: 12px;
  padding: 0 8px 0 16px;
  border-radius: @radius-control;
  background-color: var(--color-fill-strong);

  span {
    flex: auto;
    min-width: 0;
  }
}

.room {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 20px;
  padding: 14px 16px;
  border-radius: @radius-control;
  background-color: var(--color-fill);
}
.roomInfo {
  min-width: 0;

  h3 {
    font-size: 17px;
  }
  p {
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }
}
.roomCode {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;

  > span {
    color: var(--color-font-label);
  }
  strong {
    font-size: 18px;
    font-variant-numeric: tabular-nums;
  }
}

.section {
  margin-top: 18px;
}
.sectionHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;

  h3 {
    margin-right: auto;
  }
  > span {
    color: var(--color-font-label);
  }
}

.list {
  margin: 4px -12px 0;
}
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 50px;
  padding: 0 8px 0 12px;
  border-radius: @radius-control;

  :global(.icon-btn + .icon-btn) {
    margin-left: -8px;
  }

  &:hover {
    background-color: var(--color-fill);
  }
  > :global(.svg-icon) {
    flex: none;
    width: 20px;
    height: 20px;
  }
}
.number,
.state {
  flex: none;
  color: var(--color-font-label);
}
.number {
  width: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.state {
  padding-right: 4px;
}
.text {
  flex: auto;
  min-width: 0;
  line-height: 1.45;

  p {
    font-size: 14px;
    .mixin-ellipsis-1();

    + p {
      color: var(--color-font-label);
      font-size: 12.5px;
    }
  }
}
.current .text p:first-child,
.current .state {
  color: var(--color-accent-font);
}
.past {
  color: var(--color-font-label);
}
.up {
  transform: rotate(180deg);
}
.tag {
  margin-left: 4px;
  padding: 1px 6px;
  border-radius: 4px;
  color: var(--color-font-label);
  background-color: var(--color-fill-strong);
  font-size: 11.5px;
}

.settings {
  display: grid;
  gap: 10px;
  max-width: 26rem;

  label > span {
    display: block;
    margin-bottom: 4px;
    color: var(--color-font-label);
  }
  .input {
    width: 100%;
    height: 36px;
    padding: 0 12px;
    font-size: 14px;
  }
  .submit {
    margin-top: 6px;
    justify-self: start;
  }
}

.status {
  flex: 1 1 200px;
  min-width: 0;
  min-height: 1.5em;
  font-size: 13px;
  line-height: 1.5;
  color: var(--color-accent-font);
}

@media (max-width: 760px) {
  .forms {
    grid-template-columns: 1fr;
    gap: 22px;
  }
  .form:first-child {
    padding-right: 0;
  }
  .form + .form {
    padding-left: 0;
    border-left: none;
  }
}
</style>
