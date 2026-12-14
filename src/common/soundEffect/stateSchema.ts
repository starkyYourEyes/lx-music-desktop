import { EQ_LIMITS, STATE_LIMITS, type BandType, type Correction, type DeviceSoundState, type EqBand, type Scene, type SceneParams, type SceneSpace, type SoundEffectStateV1 } from './types'
import { clampBand, clampCorrectionBand } from './eqMath'
import { REVERBS } from './reverbs'

const BAND_TYPES: readonly BandType[] = ['peaking', 'lowshelf', 'highshelf']

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const isObj = (v: unknown): v is Record<string, unknown> => typeof v == 'object' && v != null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v == 'number' && Number.isFinite(v)
// Map keys that would change the prototype of a plain object instead of adding an entry.
const isSafeKey = (key: string) => key != '__proto__'
const isNewer = (v: unknown) => isObj(v) && isNum(v.schemaVersion) && v.schemaVersion > 1

const parseBand = (v: unknown, clamp: (band: EqBand) => EqBand): EqBand | null => {
  if (!isObj(v) || !BAND_TYPES.includes(v.type as BandType)) return null
  if (!isNum(v.freq) || !isNum(v.gain) || !isNum(v.q)) return null
  return clamp({ type: v.type as BandType, freq: v.freq, gain: v.gain, q: v.q })
}

/** Scene bands are clamped to the editing limits, correction bands to the wider correction limits. */
const parseBands = (v: unknown, clamp: (band: EqBand) => EqBand = clampBand): EqBand[] | null => {
  if (!Array.isArray(v)) return null
  const bands: EqBand[] = []
  for (const item of v) {
    const band = parseBand(item, clamp)
    if (band && bands.length < EQ_LIMITS.maxBands) bands.push(band)
  }
  return bands
}

const parseSpace = (v: unknown): SceneSpace | null => {
  if (!isObj(v) || typeof v.reverb != 'string' || !isNum(v.mix) || !isObj(v.panner)) return null
  const p = v.panner
  if (typeof p.enable != 'boolean' || !isNum(p.speed) || !isNum(p.radius)) return null
  return {
    // An impulse that is not built in cannot be loaded: no reverb (imported scenes, older builds).
    reverb: REVERBS.some(reverb => reverb.file == v.reverb) ? v.reverb : '',
    mix: clamp(v.mix, 0, 100),
    panner: { enable: p.enable, speed: clamp(p.speed, 1, 50), radius: clamp(p.radius, 1, 30) },
  }
}

const parseParams = (v: unknown): SceneParams | null => {
  if (!isObj(v)) return null
  const eq = parseBands(v.eq)
  const space = parseSpace(v.space)
  return eq && space ? { eq, space } : null
}

const parseScene = (v: unknown): Scene | null => {
  // Built-in scenes are never stored; a user scene with such an id would shadow one.
  if (!isObj(v) || typeof v.id != 'string' || typeof v.name != 'string' || v.id.startsWith('builtin:')) return null
  const params = parseParams(v)
  return params ? { id: v.id, name: v.name, builtIn: false, ...params } : null
}

const parseCorrection = (v: unknown): Correction | null => {
  if (!isObj(v) || typeof v.id != 'string' || typeof v.name != 'string') return null
  const source = v.source as Correction['source']
  if (source != 'autoeq' && source != 'import') return null
  const bands = parseBands(v.bands, clampCorrectionBand)
  return bands ? { id: v.id, name: v.name, source, bands } : null
}

const parseDevice = (v: unknown): DeviceSoundState | null => {
  if (!isObj(v) || typeof v.label != 'string' || typeof v.sceneId != 'string' || !isObj(v.edits)) return null
  if (v.correctionId != null && typeof v.correctionId != 'string') return null
  if (typeof v.correctionEnabled != 'boolean') return null
  const edits: Record<string, SceneParams> = {}
  for (const [id, raw] of Object.entries(v.edits)) {
    const params = parseParams(raw)
    if (params && isSafeKey(id)) edits[id] = params
  }
  const device: DeviceSoundState = {
    label: v.label,
    sceneId: v.sceneId,
    edits,
    correctionId: v.correctionId ?? null,
    correctionEnabled: v.correctionEnabled,
  }
  if (isNum(v.lastSeen)) device.lastSeen = v.lastSeen
  return device
}

/** Keeps the first valid item of each id, up to `limit` items. */
const parseList = <T extends { id: string }>(v: unknown, parse: (item: unknown) => T | null, limit: number): T[] | null => {
  if (!Array.isArray(v)) return null
  const list: T[] = []
  const ids = new Set<string>()
  for (const item of v) {
    if (list.length >= limit) break
    const parsed = parse(item)
    if (parsed && !ids.has(parsed.id)) {
      ids.add(parsed.id)
      list.push(parsed)
    }
  }
  return list
}

/** Keeps the most recently used devices (by lastSeen; never seen counts as oldest), at most `limit`. */
export const capDevices = (devices: Record<string, DeviceSoundState>, limit: number = STATE_LIMITS.devices): Record<string, DeviceSoundState> => {
  const entries = Object.entries(devices)
  if (entries.length <= limit) return devices
  const kept = entries.sort(([, a], [, b]) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0)).slice(0, limit)
  const result: Record<string, DeviceSoundState> = {}
  for (const [id, device] of kept) result[id] = device
  return result
}

const defaultDevice = (): DeviceSoundState => ({
  label: '',
  sceneId: 'builtin:original',
  edits: {},
  correctionId: null,
  correctionEnabled: false,
})

const emptyState = (): SoundEffectStateV1 => ({ schemaVersion: 1, scenes: [], corrections: [], devices: {}, lastUsed: defaultDevice() })

/**
 * Validates the persisted state, clamping out-of-range values and dropping invalid
 * elements individually. Returns null only for a broken top level.
 */
export const parseSoundEffectState = (value: unknown): SoundEffectStateV1 | null => {
  if (!isObj(value) || value.schemaVersion !== 1 || !isObj(value.devices)) return null
  const scenes = parseList(value.scenes, parseScene, STATE_LIMITS.scenes)
  const corrections = parseList(value.corrections, parseCorrection, STATE_LIMITS.corrections)
  if (!scenes || !corrections) return null
  const devices: Record<string, DeviceSoundState> = {}
  for (const [id, raw] of Object.entries(value.devices)) {
    const device = parseDevice(raw)
    if (device && isSafeKey(id)) devices[id] = device
  }
  return { schemaVersion: 1, scenes, corrections, devices: capDevices(devices), lastUsed: parseDevice(value.lastUsed) ?? defaultDevice() }
}

export interface ResolvedSoundEffectState {
  state: SoundEffectStateV1
  /** write this to the 'stateBackup' store key before anything else */
  backup?: unknown
  /** whether `state` should be written to the 'state' store key */
  persist: boolean
}

/**
 * Decides what `get` returns and which store writes it needs, never discarding stored data
 * without a backup. A stored schemaVersion above 1 is never overwritten (persist=false, and the
 * save handler refuses too): we migrate in memory for this session so a later, newer build still
 * finds its data. That state stays in place, so it is only backed up into an empty backup slot.
 */
export const resolveSoundEffectState = (stored: unknown, migrate: () => SoundEffectStateV1, storedBackup?: unknown): ResolvedSoundEffectState => {
  if (stored == null) return { state: parseSoundEffectState(migrate()) ?? emptyState(), persist: true }
  const parsed = parseSoundEffectState(stored)
  if (parsed) {
    // Damaged elements were dropped: keep the original around, but don't rewrite until the next save.
    const changed = JSON.stringify(parsed) !== JSON.stringify(stored)
    return changed ? { state: parsed, backup: stored, persist: false } : { state: parsed, persist: false }
  }
  const state = parseSoundEffectState(migrate()) ?? emptyState()
  if (isNewer(stored)) return storedBackup == null ? { state, backup: stored, persist: false } : { state, persist: false }
  return { state, backup: stored, persist: true }
}

/** The state a save writes, or null to leave the store alone: invalid input, or a stored state from a newer build. */
export const resolveSoundEffectSave = (stored: unknown, params: unknown): SoundEffectStateV1 | null => {
  if (isNewer(stored)) return null
  return parseSoundEffectState(params)
}
