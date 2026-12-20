import type { Worker } from 'node:worker_threads'
import type { Request, Response } from '@common/musicFree'

interface Job {
  command: Request
  selectedFile?: string
  resolve: (result: Response) => void
  reject: (error: Error) => void
}

// At most one worker, one active invocation and a small queue, irrespective of plugin count.
export const createHost = (start: () => Worker, idleMs = 10000, timeoutMs = 16000) => {
  const queue: Job[] = []
  let worker: Worker | undefined
  let stopping: Promise<void> | undefined
  let active: Job | undefined
  let timer: NodeJS.Timeout | undefined

  const terminate = async(error: Error) => {
    clearTimeout(timer)
    active?.reject(error)
    active = undefined
    if (!worker) return stopping
    const current = worker
    worker = undefined
    stopping = current.terminate().then(() => {}, () => {}).finally(() => {
      stopping = undefined
      pump()
    })
    return stopping
  }

  const stop = async(error = new Error('MF: stopped')) => {
    for (const job of queue.splice(0)) job.reject(error)
    await terminate(error)
  }

  const cancelDownload = async(downloadId: string) => {
    if (!downloadId) return
    const matches = ({ command }: Job) => command.action == 'media' && command.data.downloadId === downloadId
    const error = new Error('MF: cancelled')
    const index = queue.findIndex(matches)
    if (index >= 0) queue.splice(index, 1)[0].reject(error)
    if (active && matches(active)) await terminate(error)
  }

  const pump = () => {
    if (active != null || stopping != null || !queue.length) return
    clearTimeout(timer)
    active = queue.shift()!
    try {
      if (!worker) {
        const current = worker = start()
        current.on('message', ({ error, result }) => {
          if (worker !== current || !active) return
          clearTimeout(timer)
          if (error) active.reject(new Error(error))
          else active.resolve(result)
          active = undefined
          if (queue.length) pump()
          else timer = setTimeout(() => { void stop() }, idleMs)
        })
        current.on('error', err => { if (worker === current) void stop(err) })
        current.on('exit', () => { if (worker === current) void stop() })
      }
      timer = setTimeout(() => { void terminate(new Error('MF: timeout')) }, timeoutMs)
      worker.postMessage({ command: active.command, selectedFile: active.selectedFile })
    } catch (err) {
      void stop(err as Error)
    }
  }

  const submit = async(command: Request, selectedFile?: string) => new Promise<Response>((resolve, reject) => {
    if (command.action == 'search' || command.action == 'browse') {
      const index = queue.findIndex(job => job.command.action == 'search' || job.command.action == 'browse')
      if (index >= 0) queue.splice(index, 1)[0].reject(new Error('MF: superseded'))
    }
    if (queue.length >= 6) {
      reject(new Error('MF: busy'))
      return
    }
    queue.push({ command, selectedFile, resolve, reject })
    pump()
  })
  return { submit, stop, cancelDownload }
}
