const path = require('node:path')
const load = require('../../scripts/test-utils/load-ts-module')

const main = path.resolve(__dirname, '../../src/main')

/**
 * Runs the first script of the app and returns what Chromium was told by the time the app waits for something.
 * Later is too late: right after that Chromium reads which features to use and starts its GPU process.
 */
module.exports = (t, { platform = 'linux', args = [], given = {} } = {}) => {
  const { argv } = process
  const original = Object.getOwnPropertyDescriptor(process, 'platform')
  t.after(() => {
    process.argv = argv
    Object.defineProperty(process, 'platform', original)
  })
  process.argv = ['/opt/app/app', ...args]
  Object.defineProperty(process, 'platform', { ...original, value: platform })

  const told = { switches: { ...given }, hardwareAcceleration: true }
  const electron = {
    app: {
      commandLine: {
        appendSwitch(name, value = '') { told.switches[name] = value },
        getSwitchValue: name => told.switches[name] ?? '',
      },
      disableHardwareAcceleration() { told.hardwareAcceleration = false },
    },
  }
  const commandLine = load(path.join(main, 'utils/commandLine.ts'), {
    electron,
    '@common/constants': load(path.join(main, '../common/constants.ts')),
  })
  const startup = name => load(path.join(main, `startup/${name}.ts`), { electron, '@main/utils/commandLine': commandLine })
  let toldAtStart
  load(path.join(main, 'index.ts'), {
    './startup/memorySwitches': startup('memorySwitches'),
    './startup/startArguments': startup('startArguments'),
    './bootstrap': { async bootstrap() { toldAtStart = structuredClone(told) } },
  })
  return toldAtStart
}
