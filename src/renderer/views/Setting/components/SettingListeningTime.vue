<template lang="pug">
dt#listening_time 听歌时间
dd
  div(:class="$style.hero")
    div(:class="$style.heroText")
      p(:class="$style.label") 累计听歌
      p(:class="$style.total") {{ totalLabel }}
      p.tip 只统计真实播放经过的时间，暂停、快进和切歌不会重复累计。
    div(:class="$style.ring" :style="ringStyle")
      span {{ todayPercent }}%
      small 每天 {{ dayGoalHours }} 小时
  div(:class="$style.stats")
    div
      p(:class="$style.label") 今日
      strong {{ todayLabel }}
    div
      p(:class="$style.label") 本周
      strong {{ weekLabel }}
    div
      p(:class="$style.label") 听过的歌曲
      strong {{ songCount }} 首

dd
  h3 最近 7 天
  div(:class="$style.weekList")
    div(v-for="item in weekItems" :key="item.key" :class="$style.weekRow")
      span(:class="$style.weekLabel") {{ item.label }}
      div(:class="$style.weekTrack" aria-hidden="true")
        div(:class="$style.weekFill" :style="{ width: `${item.width}%` }")
      span(:class="$style.weekDuration") {{ item.duration }}

dd(v-if="devices.length")
  h3 各设备
  div(:class="$style.weekList")
    div(v-for="(item, index) in devices" :key="index" :class="[$style.weekRow, $style.deviceRow]")
      span(:class="$style.weekLabel" :title="item.name") {{ item.name }}
      div(:class="$style.weekTrack" aria-hidden="true")
        div(:class="$style.weekFill" :style="{ width: `${item.width}%` }")
      span(:class="$style.weekDuration") {{ item.duration }}
  p.tip 这一页的数字都是所有设备的合计。

dd
  h3 最常听
  div.scroll(v-if="topSongs.length" :class="$style.songList" role="list")
    div(v-for="song in topSongs" :key="song.key" :class="$style.songItem" role="listitem")
      span(:class="$style.songRank") {{ song.rank }}
      div(:class="$style.songMeta")
        strong {{ song.name }}
        span {{ song.singer || '未知歌手' }}
      em 播放 {{ song.playCount }} 次
  p.tip(v-else) 听过的歌曲会按播放次数排在这里。
</template>

<script>
import { computed, onBeforeUnmount, ref, watch } from '@common/utils/vueTools'
import {
  buildListeningWeekRows,
  formatListeningTime,
  getLocalDateKey,
  rankTracksByPlayCount,
} from '@common/utils/listeningTime'
import { listeningTimeStats } from '@renderer/store/listeningTime/state'

const DAY_GOAL_SECONDS = 2 * 60 * 60

export default {
  name: 'SettingListeningTime',
  setup() {
    // Re-read the clock at each local midnight and whenever stats refresh, so "today"
    // follows the calendar while the page stays open.
    const now = ref(new Date())
    let dayTimer = null
    const refreshDay = () => {
      clearTimeout(dayTimer)
      const current = new Date()
      now.value = current
      const nextDay = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1)
      dayTimer = setTimeout(refreshDay, nextDay.getTime() - current.getTime())
    }
    refreshDay()
    watch(() => listeningTimeStats.daily, refreshDay)
    onBeforeUnmount(() => {
      clearTimeout(dayTimer)
    })

    const todayKey = computed(() => getLocalDateKey(now.value))
    const todaySeconds = computed(() => (listeningTimeStats.daily.find(item => item.localDay == todayKey.value)?.playedMs ?? 0) / 1000)
    const weekItems = computed(() => buildListeningWeekRows(listeningTimeStats.daily, now.value))
    const weekSeconds = computed(() => {
      const weekKeys = new Set(weekItems.value.map(item => item.key))
      return listeningTimeStats.daily.reduce((sum, item) =>
        sum + (weekKeys.has(item.localDay) ? item.playedMs / 1000 : 0), 0)
    })
    const todayPercent = computed(() => Math.min(100, Math.round(todaySeconds.value / DAY_GOAL_SECONDS * 100)))
    const ringStyle = computed(() => ({
      '--progress': `${todayPercent.value * 3.6}deg`,
    }))
    const topSongs = computed(() => rankTracksByPlayCount(listeningTimeStats.tracks, 100))
    // 只有这一台设备时不用列出来
    const devices = computed(() => {
      const others = listeningTimeStats.devices.filter(item => item.playedMs > 0)
      if (!others.length) return []
      const ownMs = listeningTimeStats.total.playedMs - others.reduce((sum, item) => sum + item.playedMs, 0)
      const items = [{ name: '这台电脑', playedMs: ownMs }, ...others].sort((a, b) => b.playedMs - a.playedMs)
      return items.map(({ name, playedMs }) => ({
        name: name || '未命名的设备',
        duration: formatListeningTime(playedMs / 1000),
        width: playedMs / items[0].playedMs * 100,
      }))
    })

    return {
      totalLabel: computed(() => formatListeningTime(listeningTimeStats.total.playedMs / 1000)),
      todayLabel: computed(() => formatListeningTime(todaySeconds.value)),
      weekLabel: computed(() => formatListeningTime(weekSeconds.value)),
      songCount: computed(() => listeningTimeStats.tracks.filter(song => song.playCount > 0 || song.playedMs > 0).length),
      todayPercent,
      dayGoalHours: DAY_GOAL_SECONDS / 3600,
      ringStyle,
      weekItems,
      topSongs,
      devices,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}
.heroText {
  min-width: 0;
}
.label {
  font-size: 13px;
  color: var(--color-font-label);
}
.total {
  margin: 2px 0 8px;
  font-size: 30px;
  line-height: 1.2;
  font-weight: 650;
  letter-spacing: -.01em;
}
.ring {
  --progress: 0deg;
  position: relative;
  flex: none;
  width: 112px;
  height: 112px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;

  // A gradient cut to a ring, so that the page shows through its middle.
  &::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: conic-gradient(var(--color-accent) var(--progress), var(--color-fill-strong) 0);
    -webkit-mask: radial-gradient(circle, transparent calc(70% - 8px), #000 calc(70% - 7px));
  }

  span {
    font-size: 22px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
  small {
    margin-top: 2px;
    font-size: 12px;
    color: var(--color-font-label);
  }
}
.stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 18px;
  border-top: 1px solid var(--color-line);

  > div {
    padding: 14px 0 0;

    + div {
      padding-left: 20px;
    }
  }
  strong {
    display: block;
    margin-top: 2px;
    font-size: 18px;
    font-weight: 600;
  }
}
.weekList {
  display: grid;
  gap: 4px;
}
.weekRow {
  display: grid;
  grid-template-columns: 5rem minmax(0, 1fr) 6rem;
  align-items: center;
  gap: 12px;
  min-height: 28px;
}
.deviceRow {
  grid-template-columns: minmax(5rem, 25%) minmax(0, 1fr) 6rem;

  .weekLabel {
    .mixin-ellipsis-1();
  }
}
.weekLabel,
.weekDuration {
  font-size: 13px;
  white-space: nowrap;
}
.weekLabel {
  color: var(--color-font-label);
}
.weekTrack {
  height: 8px;
  border-radius: 4px;
  background: var(--color-fill);
  overflow: hidden;
}
.weekFill {
  height: 100%;
  border-radius: inherit;
  background: var(--color-accent);
}
.weekDuration {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.songList {
  height: 420px;
  overflow-y: auto;
}
.songItem {
  display: grid;
  grid-template-columns: 2rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding-right: 10px;

  + .songItem {
    border-top: 1px solid var(--color-line);
  }

  em {
    font-size: 13px;
    font-style: normal;
    font-variant-numeric: tabular-nums;
    color: var(--color-font-label);
  }
}
.songRank {
  color: var(--color-font-label);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.songMeta {
  min-width: 0;
  display: grid;
  gap: 2px;

  strong,
  span {
    .mixin-ellipsis-1();
  }
  strong {
    font-weight: 500;
  }
  span {
    color: var(--color-font-label);
    font-size: 12.5px;
  }
}

@media (max-width: 860px) {
  .total {
    font-size: 24px;
  }
  .ring {
    width: 88px;
    height: 88px;

    span {
      font-size: 18px;
    }
  }
}
</style>
