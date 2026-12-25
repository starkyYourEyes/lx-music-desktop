import * as list from './list'
import * as dislike from './dislike'
import * as party from './party'
import * as listProfile from './listProfile'
import * as listeningTime from './listeningTime'
// export * as theme from './theme'


export const callObj = Object.assign({},
  list.handler,
  dislike.handler,
  party.handler,
  listProfile.handler,
  listeningTime.handler,
)


export const modules = {
  list,
  dislike,
  party,
  listProfile,
  listeningTime,
}

export const featureVersion = {
  list: 1,
  dislike: 1,
  party: 1,
  listProfile: 1,
  listeningTime: 1,
} as const
