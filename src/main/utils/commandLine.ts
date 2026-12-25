import { app } from 'electron'
import { URL_SCHEME_RXP } from '@common/constants'

/** What the app was started with: arguments like `-name` or `-name=value`, and a link that the app opens. */
export const parseEnvParams = (argv = process.argv): { cmdParams: LX.CmdParams, deeplink: string | null } => {
  const cmdParams: LX.CmdParams = {}
  let deeplink = null
  const rx = /^-\w+/
  for (let param of argv) {
    if (URL_SCHEME_RXP.test(param)) {
      deeplink = param
    }

    if (!rx.test(param)) continue
    param = param.substring(1)
    let index = param.indexOf('=')
    if (index < 0) {
      cmdParams[param] = true
    } else {
      cmdParams[param.substring(0, index)] = param.substring(index + 1)
    }
  }
  return {
    cmdParams,
    deeplink,
  }
}

/**
 * Adds to a switch of Chromium that takes a list, and keeps what somebody gave the app when starting it.
 * In case of doubt the last one counts, which is not ours.
 */
export const addToSwitch = (name: string, value: string) => {
  app.commandLine.appendSwitch(name, [value, app.commandLine.getSwitchValue(name)].filter(Boolean).join(','))
}
