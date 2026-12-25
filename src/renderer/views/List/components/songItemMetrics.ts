import { computed } from '@common/utils/vueTools'
import { isFullscreen } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { getFontSizeWithScreen } from '@renderer/utils'

// Rows of songs in a dialog follow the font size like everything else, but a long list has to know them in pixels.
const fontSize = computed(() => isFullscreen.value ? getFontSizeWithScreen() : appSetting['common.fontSize'])

export const songItemHeight = computed(() => Math.ceil(fontSize.value * 3.2))
export const songArtworkSize = computed(() => Math.round(fontSize.value * 2.25))
