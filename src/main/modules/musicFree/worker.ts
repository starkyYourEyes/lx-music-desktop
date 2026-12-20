import { parentPort, workerData } from 'node:worker_threads'
import type { Request } from '@common/musicFree'
import { configureProxyHosts } from './http'
import { createService } from './service'

configureProxyHosts(workerData.proxyHosts)
const service = createService(workerData.root)
parentPort!.on('message', ({ command, selectedFile }: { command: Request, selectedFile?: string }) => {
  void service(command, selectedFile).then(
    result => { parentPort!.postMessage({ result }) },
    error => { parentPort!.postMessage({ error: String(error?.message || error).slice(0, 300) }) },
  )
})
