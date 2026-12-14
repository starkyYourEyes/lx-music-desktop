// 手机端 lx-music-mobile/test/helpers/platformApiCopy.cjs 有一份行为相同的实现，两份要一起改。
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const verifyPlatformApiCopy = dir => {
  const manifestPath = path.join(dir, 'manifest.json')
  const manifestStat = fs.lstatSync(manifestPath, { throwIfNoEntry: false })
  if (!manifestStat) return ['找不到 manifest.json']
  if (!manifestStat.isFile()) return ['内容被改：manifest.json']

  const text = fs.readFileSync(manifestPath, 'utf8')
  let manifest
  try {
    manifest = JSON.parse(text)
  } catch {
    return ['manifest.json 格式不对']
  }
  const files = manifest?.files
  if (!files || typeof files != 'object' || Array.isArray(files)) return ['manifest.json 格式不对']

  const problems = []
  if (manifest.dirty) problems.push('副本是带着未提交改动同步的（dirty）')

  const remaining = new Map(Object.entries(files))
  // readdirSync 的 recursive 模式也会进入指向目录的符号链接。
  const visit = currentDir => {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const file = path.join(currentDir, entry.name)
      const relative = path.relative(dir, file).split(path.sep).join('/')
      if (relative == 'manifest.json') continue
      if (entry.isDirectory() && !remaining.has(relative)) {
        visit(file)
        continue
      }
      if (!entry.isFile()) {
        problems.push(`内容被改：${relative}`)
      } else if (!remaining.has(relative)) {
        problems.push(`多出文件：${relative}`)
      } else {
        const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
        if (hash != remaining.get(relative)) problems.push(`内容被改：${relative}`)
      }
      remaining.delete(relative)
    }
  }
  visit(dir)
  for (const relative of remaining.keys()) problems.push(`缺少文件：${relative}`)
  return problems
}

module.exports = { verifyPlatformApiCopy }
