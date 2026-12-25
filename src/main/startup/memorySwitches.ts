import { app } from 'electron'
import { addToSwitch } from '@main/utils/commandLine'

/**
 * Switches with which Chromium takes less memory without anybody noticing, measured on Linux with Mesa only.
 * They have to be set before the main script waits for anything: right after that Chromium reads which features to use.
 */
export const applyMemorySwitches = () => {
  if (process.platform != 'linux') return
  // Chromium draws each part of a page with 4 or 8 samples per pixel. The buffers for them stay, and
  // take more memory than the page itself. Without them edges are smoothed in another way.
  app.commandLine.appendSwitch('gpu-rasterization-msaa-sample-count', '0')
  // A part of a page may get a used texture that is up to twice as large as it needs.
  app.commandLine.appendSwitch('disallow-non-exact-resource-reuse')
  // Behind the page of a transparent window lies an empty layer of the same size. It cannot be left
  // out, but it can have half the bytes per pixel, and a few large textures instead of a hundred small.
  app.commandLine.appendSwitch('ui-enable-rgba-4444-textures')
  addToSwitch('enable-features', 'UiGpuRasterization')
  // The script engine of a page looks more often what is not used any more, and moves the rest together. Chrome
  // does the same for its tabs to save memory. New objects may take 4 MiB until then instead of 16: with less
  // of it a page needs longer for its work, and no less memory.
  addToSwitch('js-flags', '--memory-saver-mode,--max-semi-space-size=4')
}
