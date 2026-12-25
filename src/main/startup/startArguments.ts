import { app } from 'electron'
import { addToSwitch, parseEnvParams } from '@main/utils/commandLine'

/**
 * The start arguments that Chromium has to know from the beginning. They have to be applied before the main script
 * waits for anything: right after that Chromium reads which features to use and starts its GPU process, and Electron
 * does not turn hardware acceleration off any more.
 */
export const applyStartArguments = () => {
  const { dha, dhmkh, ugd } = parseEnvParams().cmdParams
  if (dha) app.disableHardwareAcceleration()
  if (dhmkh) addToSwitch('disable-features', 'HardwareMediaKeyHandling')
  // Legacy workaround for black transparent windows on Linux
  // (https://github.com/electron/electron/issues/25153#issuecomment-843688494).
  // On current Electron the desktop GL backend fails to initialise, so the GPU
  // process exits and every animation is rasterised/composited on the CPU.
  // Transparency works with the default backend now, so this is opt-in only.
  if (ugd && process.platform == 'linux') app.commandLine.appendSwitch('use-gl', 'desktop')
}
