import crypto from 'node:crypto'
import { configurePlatformRuntime } from '@common/platform-api/runtime'

configurePlatformRuntime({
  md5: text => crypto.createHash('md5').update(text).digest('hex'),
  sha256Hex: text => crypto.createHash('sha256').update(text).digest('hex'),
  randomInt: max => crypto.randomInt(max),
})
