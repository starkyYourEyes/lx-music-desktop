import { ref, shallowReactive } from '@common/utils/vueTools'


export const searchText = ref('')
export const useMusicFreeSearch = ref(false)

export type onlineSource = LX.OnlineSource


export const historyList = shallowReactive<string[]>([])
