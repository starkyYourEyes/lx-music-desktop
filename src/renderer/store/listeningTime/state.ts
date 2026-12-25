import { reactive } from '@common/utils/vueTools'
import type { ListeningOverviewV1 } from '@common/storage/playback'

export const listeningTimeStats = reactive<ListeningOverviewV1>({
  version: 1,
  total: { playedMs: 0 },
  daily: [],
  tracks: [],
  updatedAtMs: 0,
  devices: [],
})
