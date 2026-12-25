const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const babel = require('@babel/core')

const platformDir = path.resolve(__dirname, '../../src/common/platform-api')
const platformPrefix = '@common/platform-api/'

// The copy uses relative imports internally. Resolve them to the same mocks and
// modules as the host aliases, in particular the configured runtime singleton.
const resolvePlatformPath = (request, parent) => {
  let target
  if (request.startsWith(platformPrefix)) target = path.resolve(platformDir, request.slice(platformPrefix.length))
  else if (request.startsWith('.') && parent?.filename?.startsWith(platformDir + path.sep)) {
    target = path.resolve(path.dirname(parent.filename), request)
  }
  if (target?.startsWith(platformDir + path.sep)) return target
}

// A test that starts the same part of the app again and again compiles each file once.
const compiled = new Map()
const compile = filename => {
  const source = fs.readFileSync(filename, 'utf8')
  const last = compiled.get(filename)
  if (last?.source === source) return last.code
  const { code } = babel.transformSync(source, {
    babelrc: false,
    configFile: false,
    filename,
    presets: [[require.resolve('@babel/preset-typescript'), { allowDeclareFields: true }]],
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  compiled.set(filename, { source, code })
  return code
}

module.exports = (filePath, mocks = {}, platformModules = new Map()) => {
  const filename = path.resolve(filePath)
  const code = compile(filename)

  const loadedModule = new Module(filename, module)
  loadedModule.filename = filename
  loadedModule.paths = Module._nodeModulePaths(path.dirname(filename))

  const originalLoad = Module._load
  Module._load = (request, parent, isMain) => {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request]
    const platformPath = resolvePlatformPath(request, parent)
    if (platformPath) {
      const alias = platformPrefix + path.relative(platformDir, platformPath).split(path.sep).join('/')
      if (Object.hasOwn(mocks, alias)) return mocks[alias]
      const target = fs.existsSync(`${platformPath}.ts`) ? `${platformPath}.ts` : path.join(platformPath, 'index.ts')
      if (!platformModules.has(target)) platformModules.set(target, module.exports(target, mocks, platformModules))
      return platformModules.get(target)
    }
    if (request == '@renderer/store/kugouMusic') return { getKugouMusicAccountKey: () => null }
    if (request == '@common/musicFree') return module.exports(path.resolve(__dirname, '../../src/common/musicFree.ts'))
    if (request == '@common/kugouMusic') return module.exports(path.resolve(__dirname, '../../src/common/kugouMusic.ts'))
    if (request == '@common/utils/audioHeader') return module.exports(path.resolve(__dirname, '../../src/common/utils/audioHeader.ts'))
    if (request == '@common/utils/quality' || request == './utils/quality' || request == '../utils/quality') {
      return module.exports(path.resolve(__dirname, '../../src/common/utils/quality.ts'))
    }
    if (request == '@common/utils/playbackSourceSetting') {
      return module.exports(path.resolve(__dirname, '../../src/common/utils/playbackSourceSetting.ts'))
    }
    if (request == '@common/storage/cache') {
      return module.exports(path.resolve(__dirname, '../../src/common/storage/cache.ts'))
    }
    if (request == '@renderer/utils/errorMessage') {
      return module.exports(path.resolve(__dirname, '../../src/renderer/utils/errorMessage.ts'))
    }
    if (request == '@common/utils/byteRanges') {
      return module.exports(path.resolve(__dirname, '../../src/common/utils/byteRanges.ts'))
    }
    if (request == '@renderer/core/features/recommendationAccess') return require('./recommendation-access-enabled')
    if (/^@common\/performance\/[a-zA-Z]+$/.test(request)) {
      const target = path.resolve(__dirname, '../../src/common/performance', `${request.split('/').at(-1)}.ts`)
      if (fs.existsSync(target)) {
        mocks[request] = module.exports(target, mocks)
        return mocks[request]
      }
    }
    return originalLoad(request, parent, isMain)
  }
  try {
    loadedModule._compile(code, filename)
  } finally {
    Module._load = originalLoad
  }
  return loadedModule.exports
}
