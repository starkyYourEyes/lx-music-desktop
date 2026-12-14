import { clampCorrectionBand } from '@common/soundEffect/eqMath'
import type { BandType, Correction } from '@common/soundEffect/types'

type DatabaseBand = [t: 0 | 1 | 2, freq: number, gain: number, q: number]
type DatabaseEntry = [name: string, source: string, bands: DatabaseBand[]]
interface Database {
  commit: string
  entries: DatabaseEntry[]
}

interface SearchRow {
  id: string
  name: string
  source: string
  key: string
}

const BAND_TYPES: BandType[] = ['peaking', 'lowshelf', 'highshelf']
const ID_PREFIX = 'autoeq:'

let entries = new Map<string, DatabaseEntry>()
let rows: SearchRow[] = []
let loading: Promise<void> | null = null

const normalize = (text: string) => text.toLowerCase().replace(/[\s_-]+/g, '')

const importDatabase = async() => await import('@renderer/assets/autoeq/headphones.json') as unknown as { default: Database }

/**
 * Loads the bundled headphone database the first time it is called; webpack keeps it in its own
 * chunk. `load` only exists so tests can supply data without a bundler.
 */
export const loadAutoEqDatabase = async(load: () => Promise<{ default: Database }> = importDatabase): Promise<void> => {
  loading ??= load().then((module) => {
    const data = module.default
    entries = new Map(data.entries.map(entry => [ID_PREFIX + entry[0], entry]))
    rows = data.entries.map(([name, source]) => ({ id: ID_PREFIX + name, name, source, key: normalize(name) }))
  }, (error) => {
    loading = null
    throw error
  })
  return loading
}

export const searchHeadphones = (query: string, limit = 50): Array<{ id: string, name: string, source: string }> => {
  const needle = normalize(query)
  if (!needle) return []
  const prefix: SearchRow[] = []
  const inner: SearchRow[] = []
  for (const row of rows) {
    const at = row.key.indexOf(needle)
    if (at == 0) prefix.push(row)
    else if (at > 0) inner.push(row)
  }
  return [...prefix, ...inner].slice(0, limit).map(({ id, name, source }) => ({ id, name, source }))
}

export const getHeadphoneCorrection = (id: string): Correction => {
  const entry = entries.get(id)
  if (!entry) throw new Error(`Unknown headphone: ${id}`)
  return {
    id,
    name: entry[0],
    source: 'autoeq',
    bands: entry[2].map(([t, freq, gain, q]) => clampCorrectionBand({ type: BAND_TYPES[t], freq, gain, q })),
  }
}
