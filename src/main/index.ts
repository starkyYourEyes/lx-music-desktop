import { bootstrap } from './bootstrap'
import { applyMemorySwitches } from './startup/memorySwitches'
import { applyStartArguments } from './startup/startArguments'

applyStartArguments()
applyMemorySwitches()
void bootstrap()
