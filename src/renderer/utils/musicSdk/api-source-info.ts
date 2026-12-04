// Support qualitys: 128k 320k flac wav

const sources: Array<{
  id: string
  name: string
  disabled: boolean
  descriptionKey?: string
  persistentCache?: boolean
  supportQualitys: Partial<Record<LX.OnlineSource, LX.Quality[]>>
}> = [
  {
    id: 'gdstudio',
    name: 'GD 音乐台',
    descriptionKey: 'setting__basic_source_gdstudio_desc',
    disabled: false,
    persistentCache: false,
    supportQualitys: {
      wy: ['128k', '192k', '320k', 'flac', 'flac24bit'],
    },
  },
  // {
  //   id: 'test',
  //   name: '测试接口',
  //   disabled: false,
  //   supportQualitys: {
  //     kw: ['128k'],
  //     kg: ['128k'],
  //     tx: ['128k'],
  //     wy: ['128k'],
  //     mg: ['128k'],
  //     // bd: ['128k'],
  //   },
  // },
  // {
  //   id: 'temp',
  //   name: '临时接口',
  //   disabled: false,
  //   supportQualitys: {
  //     kw: ['128k'],
  //   },
  // },
]

export default sources

// Third-party URLs must never share the account-scoped NetEase/QQ URL cache.
export const isPersistentMusicUrlApi = (apiId: string): boolean => (
  !/^user_api/.test(apiId) && sources.find(source => source.id == apiId)?.persistentCache !== false
)
