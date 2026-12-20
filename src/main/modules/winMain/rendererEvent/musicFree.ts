import { dialog } from 'electron'
import { Worker } from 'node:worker_threads'
import path from 'node:path'
import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import { mainHandle } from '@common/mainIpc'
import type { Media, Request, Response } from '@common/musicFree'
import { createMediaHeaders } from '@main/modules/musicFree/mediaHeaders'
import { createHost } from '@main/modules/musicFree/host'
import { getWebContents, isRendererAlive } from '../main'

export default () => {
  const root = () => path.join(global.storagePaths.profileRoot, 'plugins', 'music-free')
  const list = async() => {
    const { listPlugins } = await import(/* webpackChunkName: "music-free.library" */ '../../musicFree/library')
    return listPlugins(root())
  }
  const host = createHost(() => new Worker(new URL(
    /* webpackChunkName: "music-free.worker" */
    '../../musicFree/worker',
    import.meta.url,
  ), {
    workerData: { root: root(), proxyHosts: global.lx.appSetting['common.mfFakeIpHosts'] },
    resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 8 },
  }))
  const mediaHeaders = createMediaHeaders()
  let closing = false
  const enabled = () => !closing && ['dual', 'mf'].includes(global.lx.appSetting['common.sourceFramework'])
  global.lx.event_app.on('updated_config', keys => {
    if (keys.includes('common.mfFakeIpHosts') || (keys.includes('common.sourceFramework') && !enabled())) {
      mediaHeaders.clear()
      void host.stop()
    }
  })
  global.lx.storage?.registerShutdownFlusher('music-free', async() => {
    closing = true
    mediaHeaders.clear()
    await host.stop()
  })
  mainHandle<Request, Response>(WIN_MAIN_RENDERER_EVENT_NAME.music_free, async({ event, params }) => {
    if (!isRendererAlive() || event.sender !== getWebContents() || event.senderFrame !== event.sender.mainFrame || !enabled()) {
      throw new Error('MF: unavailable')
    }
    if (params.action == 'cancelDownload') {
      await host.cancelDownload(params.data.downloadId)
      return
    }
    if (params.action == 'list') return list()
    if ((params.action == 'install' && !params.data.url) || (params.action == 'update' && params.data.local)) {
      const selection = await dialog.showOpenDialog({
        properties: ['openFile'], filters: [{ name: 'MusicFree', extensions: ['js'] }],
      })
      if (!enabled()) throw new Error('MF: stopped')
      if (selection.canceled) return list()
      return host.submit(params, selection.filePaths[0])
    }
    const result = await host.submit(params)
    if (params.action != 'media') return result
    if (!enabled() || event.sender.isDestroyed()) throw new Error('MF: stopped')
    const media = result as Media
    if (params.data.downloadId) return media
    mediaHeaders.set(event.sender, media)
    const { headers: _headers, ...resource } = media
    return resource
  })
}
