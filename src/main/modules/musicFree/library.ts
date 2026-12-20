import fs from 'node:fs/promises'
import path from 'node:path'
import type { PluginInfo } from '@common/musicFree'

export const maxHeaderBytes = 8192
export const maxPlugins = 100
export const idPattern = /^[a-f0-9]{32}$/

export const listPlugins = async(root: string) => {
  const plugins: PluginInfo[] = []
  const files: string[] = await fs.readdir(root).catch((err: NodeJS.ErrnoException) => {
    if (err.code == 'ENOENT') return []
    throw err
  })
  // The first line is metadata. Listing never loads plugin code or starts QuickJS.
  const buffer = Buffer.alloc(maxHeaderBytes)
  for (const name of files) {
    const id = name.slice(0, -3)
    if (!name.endsWith('.mf') || !idPattern.test(id)) continue
    const handle = await fs.open(path.join(root, name), 'r').catch((err: NodeJS.ErrnoException) => {
      if (err.code == 'ENOENT') return
      throw err
    })
    if (!handle) continue
    try {
      const { bytesRead } = await handle.read(buffer)
      const end = buffer.subarray(0, bytesRead).indexOf(10)
      if (end == -1) continue
      const info: PluginInfo = JSON.parse(buffer.toString('utf8', 0, end))
      if (info?.id != id || typeof info.alias != 'string') continue
      plugins.push({ ...info, backup: files.includes(name + '.bak') })
    } catch (err) {
      // A corrupt header should not hide the remaining plugins.
      if (!(err instanceof SyntaxError)) throw err
    } finally { await handle.close() }
    if (plugins.length == maxPlugins) break
  }
  return plugins.sort((a, b) => a.alias.localeCompare(b.alias))
}
