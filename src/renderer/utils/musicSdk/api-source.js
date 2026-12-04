import apiSourceInfo from './api-source-info'
import { userApi } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { getPlaybackPrimarySource } from '@common/utils/playbackSourceSetting'
import gdstudio from './gdstudio'
// import api_temp_kw from './kw/api-temp'
// // import api_test_bd from './bd/api-test'
// import api_test_tx from './tx/api-test'
// import api_test_kg from './kg/api-test'
// import api_test_kw from './kw/api-test'
// import api_test_mg from './mg/api-test'
// import api_test_wy from './wy/api-test'

const allApi = {
  gdstudio_wy: gdstudio,
  // temp_kw: api_temp_kw,
  // // test_bd: api_test_bd,
  // test_tx: api_test_tx,
  // test_kg: api_test_kg,
  // test_kw: api_test_kw,
  // test_mg: api_test_mg,
  // test_wy: api_test_wy,
}

const apiList = {}
const supportQuality = {}

for (const api of apiSourceInfo) {
  supportQuality[api.id] = api.supportQualitys
  for (const source of Object.keys(api.supportQualitys)) {
    apiList[`${api.id}_api_${source}`] = allApi[`${api.id}_${source}`]
  }
}

const getApiById = (apiId, source) => {
  const api = apiList[`${apiId}_api_${source}`]
  if (api) return api
  throw new Error('Api is not found')
}

const apis = source => {
  const apiId = getPlaybackPrimarySource(appSetting, source)
  if (/^user_api/.test(apiId)) return userApi.apis[source]
  return getApiById(apiId, source)
}

export { apis, getApiById, supportQuality }
export { isPersistentMusicUrlApi } from './api-source-info'
