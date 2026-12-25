import { useRouter } from '@common/utils/vueRouter'
import { isStartPage } from '@renderer/router'
import { getViewPrevState } from '@renderer/utils/ipc'
import { saveViewPrevState } from '@renderer/utils/data'

/** Saves which page is open. The function that it returns opens the one that was open when the app was closed. */
export default () => {
  const router = useRouter()

  router.afterEach((to, _from, failure) => {
    // Nobody asked for the start page. Saved, it would take the place of the last page when reading that one takes long.
    if (failure || isStartPage(to)) return
    if (to.path != '/songList/detail') saveViewPrevState({ url: to.path, query: { ...to.query } })
  })

  return async() => {
    const lastPage = await getViewPrevState().catch(error => { console.error(error) })
    // Somebody who asked for a page meanwhile wants that one.
    if (!lastPage || !isStartPage()) return
    await router.push({ path: lastPage.url, query: lastPage.query }).catch(() => {
      // The start page may have given way to one that does not open. The router tells why.
      if (!router.currentRoute.value.matched.length) void router.push('/')
    })
  }
}
