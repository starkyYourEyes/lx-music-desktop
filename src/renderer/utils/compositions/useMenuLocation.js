import { onMounted, onBeforeUnmount, watch, reactive, ref } from '@common/utils/vueTools'


export default ({ visible, location, onHide }) => {
  // `visibility` keeps a closed menu out of the tab order. It changes at once when the menu opens, so
  // that the menu can take the focus, and at the end of the transition when it closes.
  const transitionShow = 'transform, opacity'
  const transitionMove = 'transform, opacity, top, left'
  const transitionHide = 'transform, opacity, visibility'
  let show = false
  const dom_menu = ref(null)
  const menuStyles = reactive({
    left: 0,
    top: 0,
    opacity: 0,
    visibility: 'hidden',
    transitionProperty: transitionHide,
    transform: 'scale(.8, .7) translate(0,0)',
    pointerEvents: 'none',
  })

  const handleShow = () => {
    show = true
    menuStyles.transitionProperty = transitionShow
    menuStyles.visibility = 'visible'
    menuStyles.opacity = 1
    menuStyles.transform = `scale(1) translate(${handleGetOffsetXY(location.value.x, location.value.y)})`
    menuStyles.pointerEvents = 'auto'
  }
  const handleHide = () => {
    menuStyles.transitionProperty = transitionHide
    menuStyles.visibility = 'hidden'
    menuStyles.opacity = 0
    menuStyles.transform = 'scale(.8, .7) translate(0, 0)'
    menuStyles.pointerEvents = 'none'
    show = false
  }
  const handleGetOffsetXY = (left, top) => {
    const listWidth = dom_menu.value.clientWidth
    const listHeight = dom_menu.value.clientHeight
    const dom_container_parant = dom_menu.value.offsetParent
    const containerWidth = dom_container_parant.clientWidth
    const containerHeight = dom_container_parant.clientHeight
    const offsetWidth = containerWidth - left - listWidth
    const offsetHeight = containerHeight - top - listHeight
    let x = 0
    let y = 0
    if (containerWidth > listWidth && offsetWidth < 12) {
      x = offsetWidth - 12
    }
    if (containerHeight > listHeight && offsetHeight < 5) {
      y = offsetHeight - 5
    }
    return `${x}px, ${y}px`
  }
  const handleDocumentClick = (event) => {
    if (!show) return

    if (event.target == dom_menu.value || dom_menu.value.contains(event.target)) return

    onHide()
  }

  watch(visible, visible => {
    visible ? handleShow() : handleHide()
  }, { immediate: true })

  watch(location, location => {
    menuStyles.left = location.x - window.lx.rootOffset + 2 + 'px'
    menuStyles.top = location.y - window.lx.rootOffset + 'px'
    // nextTick(() => {
    if (show) {
      menuStyles.transitionProperty = transitionMove
      menuStyles.transform = `scale(1) translate(${handleGetOffsetXY(location.x, location.y)})`
    }
    // })
  }, { deep: true })

  // On the way down: a modal does not let the clicks inside it through to the page.
  onMounted(() => {
    document.addEventListener('click', handleDocumentClick, true)
    document.addEventListener('contextmenu', handleDocumentClick, true)
  })

  onBeforeUnmount(() => {
    document.removeEventListener('click', handleDocumentClick, true)
    document.removeEventListener('contextmenu', handleDocumentClick, true)
  })

  return {
    dom_menu,
    menuStyles,
  }
}
