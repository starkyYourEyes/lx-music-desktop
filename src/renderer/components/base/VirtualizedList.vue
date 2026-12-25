<template>
  <component
    :is="containerEl"
    ref="dom_scrollContainer"
    :class="containerClass"
    tabindex="0"
    style="outline: none; height: 100%; overflow-y: auto; position: relative; display: flex; flex-flow: column nowrap; contain: strict;"
  >
    <div v-if="$slots.header" ref="dom_header" style="flex: none;">
      <slot name="header" />
    </div>
    <!-- Everything below the header. It reaches the bottom of the view even if the list is short. -->
    <div :class="bodyClass" style="flex: 1 0 auto;">
      <div v-if="$slots.columns" ref="dom_columns">
        <slot name="columns" />
      </div>
      <div v-if="$slots.stickyHeader" ref="dom_stickyHeader" style="position: sticky; top: 0; z-index: 3;">
        <slot name="stickyHeader" />
      </div>
      <component :is="contentEl" :class="contentClass" :style="contentStyle">
        <div v-for="item in views" :key="item.key" :style="item.style">
          <slot name="default" v-bind="{ item: item.item, index: item.index }" />
        </div>
      </component>
      <slot name="footer" />
    </div>
  </component>
</template>

<script>
import {
  computed,
  ref,
  nextTick,
  watch,
  onMounted,
  onBeforeUnmount,
} from 'vue'

/**
 * 生成防抖函数
 * @param {*} fn
 * @param {*} delay
 */
export const debounce = (fn, delay = 100) => {
  let timer = null
  let _args = null
  return function(...args) {
    _args = args
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      fn.apply(this, _args)
    }, delay)
  }
}

const easeInOutQuad = (t, b, c, d) => {
  t /= d / 2
  if (t < 1) return (c / 2) * t * t + b
  t--
  return (-c / 2) * (t * (t - 2) - 1) + b
}
const handleScroll = (element, to, duration = 300, callback = () => {}, onCancel = () => {}) => {
  if (!element) { callback(); return }
  const start = element.scrollTop || element.scrollY || 0
  let cancel = false
  if (to > start) {
    let maxScrollTop = element.scrollHeight - element.clientHeight
    if (to > maxScrollTop) to = maxScrollTop
  } else if (to < start) {
    if (to < 0) to = 0
  } else { callback(); return }
  const change = to - start
  const increment = 10
  if (!change) { callback(); return }

  let currentTime = 0
  let val
  let cancelCallback

  const animateScroll = () => {
    currentTime += increment
    val = parseInt(easeInOutQuad(currentTime, start, change, duration))
    if (element.scrollTo) {
      element.scrollTo(0, val)
    } else {
      element.scrollTop = val
    }
    if (currentTime < duration) {
      if (cancel) {
        cancelCallback?.()
        onCancel()
        return
      }
      window.setTimeout(animateScroll, increment)
    } else {
      callback()
    }
  }
  animateScroll()
  return (callback) => {
    cancelCallback = callback
    cancel = true
  }
}

export default {
  name: 'VirtualizedList',
  props: {
    containerEl: {
      type: String,
      default: 'div',
    },
    containerClass: {
      type: String,
      default: 'virtualized-list',
    },
    bodyClass: {
      type: [String, Array, Object],
      default: undefined,
    },
    contentEl: {
      type: String,
      default: 'div',
    },
    contentClass: {
      type: String,
      default: 'virtualized-list-content',
    },
    itemHeight: {
      type: Number,
      required: true,
    },
    keyName: {
      type: String,
      required: true,
    },
    list: {
      type: Array,
      required: true,
    },
  },
  emits: ['scroll'],
  setup(props, { emit }) {
    const views = ref([])
    const dom_scrollContainer = ref(null)
    const dom_header = ref(null)
    const dom_columns = ref(null)
    const dom_stickyHeader = ref(null)
    const headerHeight = ref(0)
    const stickyHeaderHeight = ref(0)
    let isListScrolling = false
    const isListScrollingRef = ref(false)
    let startIndex = -1
    let endIndex = -1
    let scrollTop = -1
    let cachedList = []
    let cancelScroll = null
    let isAutoScrolling = false
    let scrollToValue = 0
    let headerResizeObserver = null

    const createList = (startIndex, endIndex) => {
      const cache = cachedList.slice(startIndex, endIndex)
      const list = props.list.slice(startIndex, endIndex).map((item, i) => {
        if (cache[i]) return cache[i]
        const top = (startIndex + i) * props.itemHeight
        const index = startIndex + i
        return cachedList[index] = {
          item,
          top,
          style: { position: 'absolute', left: 0, right: 0, top: top + 'px', height: props.itemHeight + 'px' },
          index,
          key: item[props.keyName],
        }
      })
      return list
    }

    const updateView = (currentScrollTop = dom_scrollContainer.value?.scrollTop ?? 0) => {
      if (!dom_scrollContainer.value) return
      // const currentScrollTop = this.$refs.dom_scrollContainer.scrollTop
      const itemHeight = props.itemHeight
      const rowScrollTop = Math.max(currentScrollTop - headerHeight.value, 0)
      const currentStartIndex = Math.floor(rowScrollTop / itemHeight)
      const scrollContainerHeight = dom_scrollContainer.value.clientHeight
      const currentEndIndex = currentStartIndex + Math.ceil(scrollContainerHeight / itemHeight)
      const continuous = currentStartIndex <= endIndex && currentEndIndex >= startIndex
      const currentStartRenderIndex = Math.max(currentStartIndex, 0)
      const currentEndRenderIndex = currentEndIndex + 1
      // console.log(continuous)
      // debugger
      if (continuous) {
        // if (Math.abs(currentScrollTop - this.scrollTop) < this.itemHeight * 0.6) return
        // console.log('update')
        // if (currentScrollTop > scrollTop) { // scroll down
        //   // console.log('scroll down')
        //   views.value = createList(currentStartRenderIndex, currentEndRenderIndex)
        //   // views.value.push(...list.slice(list.indexOf(views.value[views.value.length - 1]) + 1))
        //   // // if (this.views.length > 100) {
        //   // nextTick(() => {
        //   //   views.value.splice(0, views.value.indexOf(list[0]))
        //   // })
        //   // }
        // } else if (currentScrollTop < scrollTop) { // scroll up
        //   // console.log('scroll up')
        //   views.value = createList(currentStartRenderIndex, currentEndRenderIndex)
        // } else return
        if (currentScrollTop == scrollTop && endIndex >= currentEndIndex) return
        requestAnimationFrame(() => {
          views.value = createList(currentStartRenderIndex, currentEndRenderIndex)
        })
      } else {
        requestAnimationFrame(() => {
          views.value = createList(currentStartRenderIndex, currentEndRenderIndex)
        })
      }
      startIndex = currentStartIndex
      endIndex = currentEndIndex
      scrollTop = currentScrollTop
    }

    const setStopScrollStatus = debounce(() => {
      isListScrolling = false
      isListScrollingRef.value = false
    }, 200)
    const onScroll = event => {
      if (!isListScrolling) isListScrolling = isListScrollingRef.value = true
      setStopScrollStatus()

      const currentScrollTop = dom_scrollContainer.value.scrollTop
      if (Math.abs(currentScrollTop - scrollTop) > props.itemHeight * 0.6) {
        updateView(currentScrollTop)
      }
      emit('scroll', event)
    }

    const scrollTo = (scrollTop, animate = false, onScrollEnd) => {
      if (onScrollEnd) {
        void new Promise(resolve => {
          if (cancelScroll) {
            cancelScroll(resolve)
          } else {
            resolve()
          }
        }).then(() => {
          if (animate) {
            isAutoScrolling = true
            scrollToValue = scrollTop
            cancelScroll = handleScroll(dom_scrollContainer.value, scrollTop, 300, () => {
              cancelScroll = null
              isAutoScrolling = false
              onScrollEnd(true)
            }, () => {
              cancelScroll = null
              isAutoScrolling = false
              onScrollEnd('canceled')
            })
          } else {
            dom_scrollContainer.value.scrollTop = scrollTop
          }
        })
      } else {
        dom_scrollContainer.value.scrollTo({
          top: scrollTop,
          behavior: animate ? 'smooth' : 'instant',
        })
      }
    }

    const scrollToIndex = (index, offset = 0, animate = false, onScrollEnd) => {
      scrollTo(Math.max(headerHeight.value - stickyHeaderHeight.value + index * props.itemHeight + offset, 0), animate, onScrollEnd)
    }

    const getScrollTop = () => {
      return isAutoScrolling ? scrollToValue : dom_scrollContainer.value.scrollTop
    }

    const getClientHeight = () => {
      return dom_scrollContainer.value?.clientHeight ?? 0
    }

    const handleResize = () => {
      window.setTimeout(updateView)
    }

    const contentStyle = computed(() => {
      const style = {
        display: 'block',
        position: 'relative',
        height: props.list.length * props.itemHeight + 'px',
      }
      if (isListScrollingRef.value) style['pointer-events'] = 'none'
      return style
    })

    const scheduleUpdateView = () => {
      void nextTick(() => {
        requestAnimationFrame(() => {
          updateView()
        })
      })
    }

    const updateHeaderHeight = () => {
      const nextStickyHeight = dom_stickyHeader.value?.offsetHeight ?? 0
      const nextHeight = (dom_header.value?.offsetHeight ?? 0) + (dom_columns.value?.offsetHeight ?? 0) + nextStickyHeight
      if (nextHeight == headerHeight.value && nextStickyHeight == stickyHeaderHeight.value) return
      stickyHeaderHeight.value = nextStickyHeight
      headerHeight.value = nextHeight
      scrollTop = -1
      scheduleUpdateView()
    }

    const handleReset = list => {
      cachedList = Array(list.length)
      startIndex = -1
      endIndex = -1
      scrollTop = -1
      if (cachedList.length) {
        scheduleUpdateView()
      } else {
        views.value = []
      }
    }
    watch(() => props.itemHeight, () => {
      handleReset(props.list)
    })
    watch(() => props.list, (list) => {
      handleReset(list)
    })
    watch(() => props.list.length, () => {
      handleReset(props.list)
    })

    onMounted(() => {
      dom_scrollContainer.value.addEventListener('scroll', onScroll, {
        capture: false,
        passive: true,
      })
      cachedList = Array(props.list.length)
      startIndex = -1
      endIndex = -1
      updateHeaderHeight()

      const headers = [dom_header.value, dom_columns.value, dom_stickyHeader.value].filter(header => header != null)
      if (headers.length && window.ResizeObserver) {
        headerResizeObserver = new window.ResizeObserver(updateHeaderHeight)
        for (const header of headers) headerResizeObserver.observe(header)
      }

      if (props.list.length) {
        scheduleUpdateView()
      }
      window.addEventListener('resize', handleResize)
    })
    onBeforeUnmount(() => {
      dom_scrollContainer.value.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', handleResize)
      if (headerResizeObserver) headerResizeObserver.disconnect()
      if (cancelScroll) cancelScroll()
    })

    return {
      views,
      dom_scrollContainer,
      dom_header,
      dom_columns,
      dom_stickyHeader,
      contentStyle,
      scrollTo,
      scrollToIndex,
      getScrollTop,
      getClientHeight,
    }
  },
}
</script>
