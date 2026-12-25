const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const test = require('node:test')

const buildPackPath = path.join(__dirname, 'build-pack.js')
const electronBuilder = require('electron-builder')

const captureBuildConfiguration = async parameters => {
  const originalArgv = process.argv
  const originalLoad = Module._load
  let buildConfiguration

  process.argv = ['node', buildPackPath, ...parameters]
  Module._load = function(request, parent, isMain) {
    if (request == 'electron-builder') {
      return {
        ...electronBuilder,
        build: configuration => {
          buildConfiguration = configuration
          return Promise.resolve()
        },
      }
    }
    return originalLoad.call(this, request, parent, isMain)
  }

  try {
    delete require.cache[buildPackPath]
    require(buildPackPath)
    await new Promise(resolve => { setImmediate(resolve) })
  } finally {
    process.argv = originalArgv
    Module._load = originalLoad
    delete require.cache[buildPackPath]
  }

  assert.notEqual(buildConfiguration, undefined, 'electron-builder.build() was not called')
  return buildConfiguration
}

test('portable build passes a launch-unique extraction directory configuration to electron-builder', async() => {
  const buildConfiguration = await captureBuildConfiguration([
    'target=win',
    'arch=x64',
    'type=portable',
  ])

  assert.deepEqual(buildConfiguration.win, ['portable'])
  assert.deepEqual(buildConfiguration.config.portable, {
    unpackDirName: true,
  })
})

test('setup build does not receive portable extraction configuration', async() => {
  const buildConfiguration = await captureBuildConfiguration([
    'target=win',
    'arch=x64',
    'type=setup',
  ])

  assert.deepEqual(buildConfiguration.win, ['nsis'])
  assert.equal(buildConfiguration.config.portable, undefined)
})

test('setup build gives the desktop shortcut an icon file of its own', async() => {
  const { config } = await captureBuildConfiguration([
    'target=win',
    'arch=x64',
    'type=setup',
  ])
  const root = path.join(__dirname, '..')

  assert.equal(typeof config.nsis.include, 'string')
  const source = fs.readFileSync(path.join(root, config.nsis.include), 'utf8')
  const macro = /^!macro customInstall$([\s\S]*?)^!macroend$/m.exec(source)
  assert.notEqual(macro, null, 'electron-builder only runs a macro named customInstall')

  const icon = /File "\/oname=([^"]+)" "\$\{BUILD_RESOURCES_DIR\}([^"]+)"/.exec(macro[1])
  assert.notEqual(icon, null)
  assert.deepEqual(
    fs.readFileSync(path.join(root, config.directories.buildResources, ...icon[2].split('\\'))),
    fs.readFileSync(path.join(root, config.win.icon)),
    'the shortcut and the program must show the same icon',
  )

  // Explorer keeps the icon it has stored for the path of the program, so the shortcut must not take it from there.
  const shortcut = /CreateShortCut "\$newDesktopLink" "\$appExe" "" "([^"]+)" 0/.exec(macro[1])
  assert.equal(shortcut?.[1], icon[1])
  // The template has set this id, which joins the shortcut with the window in the taskbar; making it anew drops it.
  assert.match(macro[1].slice(shortcut.index), /WinShell::SetLnkAUMI "\$newDesktopLink" "\$\{APP_ID\}"/)
})
