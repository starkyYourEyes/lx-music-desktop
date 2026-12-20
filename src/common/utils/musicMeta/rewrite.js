const fs = require('fs')
const path = require('path')
const { randomUUID } = require('crypto')

// Keep temporary files beside the track for an atomic rename. Never derive their names from artwork URLs.
const tempPath = filePath => path.join(path.dirname(filePath), '.lx-' + randomUUID() + '.tmp')

const rewrite = async(filePath, write) => {
  const target = tempPath(filePath)
  const output = await fs.promises.open(target, 'wx')
  try {
    try {
      await write(output)
    } finally {
      await output.close()
    }
    await fs.promises.rename(target, filePath)
  } catch (error) {
    await fs.promises.unlink(target).catch(() => {})
    throw error
  }
}

module.exports = { rewrite, tempPath }
