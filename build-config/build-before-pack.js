const fs = require('fs')
const fsPromises = require('fs').promises
const path = require('path')
const { Arch } = require('electron-builder')

const better_sqlite3_fileNameMap = {
  [Arch.x64]: 'linux-x64',
  [Arch.arm64]: 'linux-arm64',
  [Arch.armv7l]: 'linux-arm',
}

const qrc_decode_fileNameMap = {
  win32: {
    [Arch.x64]: 'win32-x64',
    [Arch.ia32]: 'win32-ia32',
    [Arch.arm64]: 'win32-arm64',
  },
  linux: {
    [Arch.x64]: 'linux-x64',
    [Arch.arm64]: 'linux-arm64',
    [Arch.armv7l]: 'linux-arm',
  },
  darwin: {
    [Arch.x64]: 'darwin-x64',
    [Arch.arm64]: 'darwin-arm64',
  },
}

const replaceSqliteLib = async(electronNodeAbi, arch) => {
  // console.log(await fs.readdir(path.join(context.appOutDir, './resources/')))
  // if (context.electronPlatformName != 'linux' || context.arch != Arch.arm64) return
  // Native SQLite binaries must match Electron ABI and target architecture.
  console.log('replace sqlite lib...')
  const filePath = path.join(__dirname, `./lib/better_sqlite3_electron-v${electronNodeAbi}-${better_sqlite3_fileNameMap[arch]}.node`)
  console.log(filePath)
  const targetPath = path.join(__dirname, '../node_modules/better-sqlite3/build/Release/better_sqlite3.node')
  await fsPromises.unlink(targetPath).catch(_ => _)
  await fsPromises.copyFile(filePath, targetPath)
}

// bufferutil / utf-8-validate ship N-API prebuilds for every platform, so the
// matching prebuild is copied over the host build output instead of cross-compiling.
// Each entry maps the package name to its prebuild filename and the filename that
// node-gyp-build expects under build/Release (they differ for utf-8-validate).
const napiPrebuildTargets = {
  bufferutil: { prebuild: 'bufferutil.node', release: 'bufferutil.node' },
  'utf-8-validate': { prebuild: 'utf-8-validate.node', release: 'validation.node' },
}

const replaceNapiPrebuilds = async(platform, arch) => {
  if (platform !== 'linux') return
  const targetArch = arch == Arch.x64 ? 'x64' : arch == Arch.arm64 ? 'arm64' : null
  if (targetArch == null || targetArch !== 'x64') {
    console.log(`skip napi prebuild replacement for ${platform}-${Arch[arch]}`)
    return
  }
  for (const [packageName, { prebuild, release }] of Object.entries(napiPrebuildTargets)) {
    const packageDir = path.join(__dirname, '../node_modules', packageName)
    const sourcePath = path.join(packageDir, 'prebuilds', `${platform}-${targetArch}`, prebuild)
    if (!fs.existsSync(sourcePath)) {
      console.log(`missing napi prebuild: ${sourcePath}`)
      continue
    }
    console.log(`replace napi prebuild... ${packageName}`)
    const targetPath = path.join(packageDir, 'build/Release', release)
    await fsPromises.mkdir(path.dirname(targetPath), { recursive: true })
    await fsPromises.copyFile(sourcePath, targetPath)
  }
}

const replaceQrcDecodeLib = async(electronNodeAbi, platform, arch) => {
  console.log('replace qrc_decode lib...', platform, electronNodeAbi, qrc_decode_fileNameMap[platform][arch])
  const filePath = path.join(__dirname, `./lib/qrc_decode_electron-v${electronNodeAbi}-${qrc_decode_fileNameMap[platform][arch]}.node`)
  const targetPath = path.join(__dirname, '../build/Release/qrc_decode.node')
  const targetDir = path.dirname(targetPath)
  if (fs.existsSync(targetDir)) await fsPromises.unlink(targetPath).catch(_ => _)
  else await fsPromises.mkdir(targetDir, { recursive: true })
  await fsPromises.copyFile(filePath, targetPath)
}


module.exports = async(context) => {
  const { electronPlatformName, arch } = context
  const electronVersion = context.packager?.info?._framework?.version ?? require('../package.json').devDependencies.electron.replace(/^[^\d]*?(\d+)/, '$1')
  const nodeAbi = await import('node-abi')
  const electronNodeAbi = nodeAbi.getAbi(electronVersion, 'electron')
  await replaceQrcDecodeLib(electronNodeAbi, electronPlatformName, arch)
  await replaceNapiPrebuilds(electronPlatformName, arch)
  if (electronPlatformName !== 'linux' || process.env.FORCE) return
  const bindingFilePath = path.join(__dirname, '../node_modules/better-sqlite3/binding.gyp')
  const bindingBakFilePath = path.join(__dirname, '../node_modules/better-sqlite3/binding.gyp.bak')
  switch (arch) {
    case Arch.x64:
    case Arch.arm64:
    case Arch.armv7l:
      if (fs.existsSync(bindingFilePath)) {
        // console.log('rename binding file...')
        await fsPromises.rename(bindingFilePath, bindingBakFilePath)
      }
      await replaceSqliteLib(electronNodeAbi, arch)
      break

    default:
      if (fs.existsSync(bindingFilePath)) return
      // console.log('restore binding file...')
      await fsPromises.rename(bindingBakFilePath, bindingFilePath)
      break
  }
}
