<template>
  <transition enter-active-class="animated-fast fadeIn" leave-active-class="animated-fast fadeOut">
    <div v-show="visible" class="scroll" :class="$style.start">
      <section v-if="isShowHistory && historyList.length" :class="$style.section">
        <common-section-head :title="$t('history_search')">
          <button type="button" class="icon-btn" :aria-label="$t('history_clear')" @click="clearHistoryList">
            <svg-icon name="ui-trash" />
          </button>
        </common-section-head>
        <ul :class="$style.history">
          <li v-for="(item, index) in historyList" :key="item" :class="$style.chip">
            <button type="button" :class="$style.word" @click="handleSearch(item)" @contextmenu="removeHistoryWord(index)"><span>{{ item }}</span></button>
            <button type="button" :class="$style.remove" :aria-label="$t('history_remove')" @click="removeHistoryWord(index)">
              <svg-icon name="ui-close" />
            </button>
          </li>
        </ul>
      </section>
      <section v-if="hotSearchList.length" :class="$style.section">
        <common-section-head :title="$t('search__hot_search')" />
        <ol :class="$style.hot">
          <li v-for="(item, index) in hotSearchList" :key="item">
            <button type="button" :class="$style.track" @click="handleSearch(item)">
              <span :class="$style.rank">{{ index + 1 }}</span>
              <span :class="$style.name">{{ item }}</span>
            </button>
          </li>
        </ol>
      </section>
      <common-empty-state
        v-if="!hotSearchList.length && !(isShowHistory && historyList.length)"
        :class="$style.welcome" icon="ui-search" :message="$t('search__welcome')"
        :detail="isShowHot || isShowHistory ? '' : $t('search__welcome_detail')"
      />
    </div>
  </transition>
</template>

<script setup lang="ts">
import { watch, shallowRef } from '@common/utils/vueTools'
import { historyList } from '@renderer/store/search/state'
import { getHistoryList, removeHistoryWord, clearHistoryList } from '@renderer/store/search/action'
import { getList, type Source } from '@renderer/store/hotSearch'
import { appSetting } from '@renderer/store/setting'
import { useRouter } from '@common/utils/vueRouter'

const props = defineProps<{
  visible: boolean
  source: Source
}>()

const isShowHot = appSetting['search.isShowHotSearch']
const isShowHistory = appSetting['search.isShowHistorySearch']

const hotSearchList = shallowRef<string[]>([])

if (isShowHot) {
  watch(() => [props.visible, props.source] as const, ([visible, source]) => {
    if (!visible) return
    void getList(source).catch(error => {
      console.log(error)
      return []
    }).then(list => {
      if (source == props.source) hotSearchList.value = list
    })
  }, {
    immediate: true,
  })
}

if (isShowHistory) {
  void getHistoryList()
}

const router = useRouter()
const handleSearch = (text: string) => {
  void router.replace({
    path: '/search',
    query: {
      text,
    },
  })
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.start {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-flow: column nowrap;
  padding: 14px @page-padding 20px;
  overflow: hidden auto;
}

.section {
  flex: none;

  + .section {
    margin-top: 26px;
  }
}

.welcome {
  flex: auto;
}

.history {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  display: flex;
  align-items: center;
  max-width: 260px;
  height: 34px;
  border-radius: 17px;
  background-color: var(--color-fill);

  &:hover {
    background-color: var(--color-fill-strong);
  }

  button {
    height: 100%;
    border: none;
    background: none;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--color-accent);
      outline-offset: -2px;
      border-radius: 17px;
    }
  }
}

.word {
  min-width: 0;
  padding: 0 4px 0 14px;
  font-size: 13.5px;
  color: var(--color-font);

  > span {
    display: block;
    .mixin-ellipsis-1();
  }
}

.remove {
  flex: none;
  display: grid;
  place-items: center;
  width: 30px;
  padding: 0 6px 0 0;
  color: var(--color-font-label);

  > :global(.svg-icon) {
    width: 14px;
    height: 14px;
  }

  &:hover {
    color: var(--color-font);
  }
}

.hot {
  // Reads like the back of a sleeve: down one column, then the next.
  columns: 15rem;
  column-gap: 22px;
  margin: 0 -10px;

  li {
    break-inside: avoid;
  }
}

.track {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 38px;
  padding: 0 10px;
  border: none;
  border-radius: @radius-control;
  font-size: 14px;
  text-align: left;
  color: var(--color-font);
  background-color: transparent;
  cursor: pointer;

  &:hover {
    background-color: var(--color-fill);
  }

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }
}

.rank {
  flex: none;
  width: 22px;
  text-align: right;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--color-font-label);

  .hot li:nth-child(-n + 3) & {
    font-weight: 650;
    color: var(--color-accent-font);
  }
}

.name {
  min-width: 0;
  .mixin-ellipsis-1();
}

@media (max-height: 640px) {
  .start {
    padding: 8px 18px 14px;
  }
}
</style>
