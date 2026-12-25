import { reactive } from '@common/utils/vueTools'
import { BUILTIN_SCENES } from '@common/soundEffect/builtinScenes'
import { capDevices, parseSoundEffectState } from '@common/soundEffect/stateSchema'
import { STATE_LIMITS, type Correction, type DeviceSoundState, type Scene, type SceneParams, type SoundEffectStateV1 } from '@common/soundEffect/types'
import { getSoundEffectState, saveSoundEffectState } from '@renderer/utils/ipc'

const ORIGINAL_ID = 'builtin:original'
const SAVE_DELAY = 500
const SCENE_FORMAT = 'lx-sound-scene'
const MAX_NAME_LENGTH = 50

export const SCENE_IMPORT_ERROR = 'player__sound_effect_scene_import_invalid'
export const SCENE_EXPORT_ERROR = 'player__sound_effect_scene_export_failed'
/** Thrown (as the message) when adding a scene or a correction would pass the storage limit. */
export const SCENE_LIMIT_ERROR = 'player__sound_effect_scene_limit'
export const CORRECTION_LIMIT_ERROR = 'player__sound_effect_correction_limit'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const cloneParams = (p: SceneParams): SceneParams => ({ eq: clone(p.eq), space: clone(p.space) })
const sameParams = (a: SceneParams, b: SceneParams) => JSON.stringify(a) == JSON.stringify(b)

const emptyDevice = (): DeviceSoundState => ({ label: '', sceneId: ORIGINAL_ID, edits: {}, correctionId: null, correctionEnabled: false })
const cloneDevice = (d: DeviceSoundState): DeviceSoundState => clone(d)

const initialParams: SceneParams = { eq: [], space: { reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } } }

export const soundEffectState = reactive({
  loaded: false,
  deviceKey: '',
  deviceLabel: '',
  scenes: [] as Scene[],
  activeSceneId: ORIGINAL_ID,
  isModified: false,
  params: initialParams,
  correction: null as Correction | null,
  correctionEnabled: false,
  /** Copy of the saved corrections (built-in database picks and imported files) */
  corrections: [] as Correction[],
  /** Linear preamp the player currently applies (set by useSoundEffect; the panel only displays it) */
  preamp: 1,
})

export const setAppliedPreamp = (preamp: number) => {
  if (soundEffectState.preamp != preamp) soundEffectState.preamp = preamp
}

let userScenes: Scene[] = []
let corrections: Correction[] = []
let devices: Record<string, DeviceSoundState> = {}
let lastUsed: DeviceSoundState = emptyDevice()
let current: DeviceSoundState = emptyDevice()
let pendingDevice: { key: string, label: string } | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null

const allScenes = (): Scene[] => [...BUILTIN_SCENES, ...userScenes]
const findScene = (id: string) => allScenes().find(s => s.id == id)
const savedParams = (id: string): SceneParams => cloneParams(findScene(id) ?? BUILTIN_SCENES[0])

/** Writes the working copy of the active scene into the device's edits (only when it differs from the saved scene). */
const syncEdits = () => {
  const id = soundEffectState.activeSceneId
  if (sameParams(soundEffectState.params, savedParams(id))) Reflect.deleteProperty(current.edits, id)
  else current.edits[id] = cloneParams(soundEffectState.params)
}

/** Runs on every drag step: only what an edit of the params can change. */
const refreshModified = () => {
  soundEffectState.isModified = !sameParams(soundEffectState.params, savedParams(soundEffectState.activeSceneId))
}

/** Runs after discrete changes: copies of the lists and the device's correction. */
const refreshDerived = () => {
  soundEffectState.scenes = clone(allScenes())
  soundEffectState.corrections = clone(corrections)
  soundEffectState.correction = clone(corrections.find(c => c.id == current.correctionId) ?? null)
  soundEffectState.correctionEnabled = current.correctionEnabled && soundEffectState.correction != null
  refreshModified()
}

const buildState = (): SoundEffectStateV1 => {
  const all = { ...devices }
  if (soundEffectState.deviceKey) all[soundEffectState.deviceKey] = current
  return clone({ schemaVersion: 1 as const, scenes: userScenes, corrections, devices: all, lastUsed })
}

const persistNow = () => {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (!soundEffectState.loaded) return
  saveSoundEffectState(buildState())
}

const persistSoon = () => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(persistNow, SAVE_DELAY)
}

/** Switches the working state to a device state, falling back where it references a missing scene or correction. */
const applyDevice = (device: DeviceSoundState) => {
  current = cloneDevice(device)
  if (!findScene(current.sceneId)) current.sceneId = ORIGINAL_ID
  if (current.correctionId != null && !corrections.some(c => c.id == current.correctionId)) {
    current.correctionId = null
    current.correctionEnabled = false
  }
  soundEffectState.activeSceneId = current.sceneId
  soundEffectState.params = cloneParams(current.edits[current.sceneId] ?? savedParams(current.sceneId))
  refreshDerived()
}

/** Common tail of every discrete mutation: keep derived fields and lastUsed in step, then save at once. */
const changed = () => {
  lastUsed = cloneDevice(current)
  refreshDerived()
  persistNow()
}

/** Device ids are different ones in every installation: a device from a backup is recognized by its label, last used first. */
const findDevice = (list: Record<string, DeviceSoundState>, key: string, label: string): DeviceSoundState | undefined => {
  if (Object.hasOwn(list, key) || !label) return list[key]
  return Object.values(list)
    .filter(device => device.label == label)
    .sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0))[0]
}

export const setActiveDevice = (key: string, label: string) => {
  if (!soundEffectState.loaded) {
    pendingDevice = { key, label }
    return
  }
  if (key == soundEffectState.deviceKey) {
    soundEffectState.deviceLabel = label
    current.label = label
    return
  }
  syncEdits()
  const now = Date.now()
  // The device switched away from was in use until now.
  if (soundEffectState.deviceKey) devices[soundEffectState.deviceKey] = { ...cloneDevice(current), lastSeen: now }
  const known = findDevice(devices, key, label)
  const next = known
    ? { ...cloneDevice(known), label, lastSeen: now }
    : { ...cloneDevice(lastUsed), label, correctionId: null, correctionEnabled: false, lastSeen: now }
  // Bounded storage: with the active device, at most STATE_LIMITS.devices are kept.
  Reflect.deleteProperty(devices, key)
  devices = capDevices(devices, STATE_LIMITS.devices - 1)
  soundEffectState.deviceKey = key
  soundEffectState.deviceLabel = label
  applyDevice(next)
  changed()
}

let loading: Promise<void> | null = null

const loadState = async() => {
  const stored = await getSoundEffectState()
  userScenes = stored.scenes
  corrections = stored.corrections
  devices = stored.devices
  lastUsed = stored.lastUsed
  soundEffectState.loaded = true
  const pending = pendingDevice
  pendingDevice = null
  if (pending) setActiveDevice(pending.key, pending.label)
  else applyDevice(lastUsed)
}

/** Loads the stored state once; concurrent callers share the same load, and a failed load can be retried. */
export const initSoundEffectState = async(): Promise<void> => {
  if (soundEffectState.loaded) return
  loading ??= loadState().finally(() => { loading = null })
  return loading
}

/** A copy of everything that is saved. */
export const getSavedState = async(): Promise<SoundEffectStateV1> => {
  await initSoundEffectState()
  return buildState()
}

const mergeById = <T extends { id: string }>(list: T[], added: T[], limit: number): T[] => {
  const merged = new Map(list.map(item => [item.id, item]))
  for (const item of added) {
    if (merged.has(item.id) || merged.size < limit) merged.set(item.id, item)
  }
  return [...merged.values()]
}

/** Adds a saved state to the current one. It wins where both have a scene, a correction or a device; the rest stays. */
export const mergeSavedState = async(saved: SoundEffectStateV1): Promise<void> => {
  await initSoundEffectState()
  const { deviceKey, deviceLabel } = soundEffectState
  const { correctionId, correctionEnabled, lastSeen } = current
  userScenes = mergeById(userScenes, saved.scenes, STATE_LIMITS.scenes)
  corrections = mergeById(corrections, saved.corrections, STATE_LIMITS.corrections)
  const merged = { ...saved.devices }
  for (const [key, device] of Object.entries(devices)) {
    if (!findDevice(saved.devices, key, device.label)) merged[key] = device
  }
  Reflect.deleteProperty(merged, deviceKey)
  devices = capDevices(merged, STATE_LIMITS.devices - 1)
  // A device it does not know gets the sound used last, but keeps its correction: that one was made for the device.
  const next = findDevice(saved.devices, deviceKey, deviceLabel) ?? { ...saved.lastUsed, correctionId, correctionEnabled }
  applyDevice({ ...next, label: deviceLabel, lastSeen })
  changed()
}

export const selectScene = (id: string) => {
  if (!findScene(id) || id == soundEffectState.activeSceneId) return
  syncEdits()
  current.sceneId = id
  soundEffectState.activeSceneId = id
  soundEffectState.params = cloneParams(current.edits[id] ?? savedParams(id))
  changed()
}

export const editParams = (mutate: (params: SceneParams) => void) => {
  mutate(soundEffectState.params)
  syncEdits()
  lastUsed = cloneDevice(current)
  refreshModified()
  persistSoon()
}

export const commitParams = () => {
  persistNow()
}

export const resetScene = () => {
  const id = soundEffectState.activeSceneId
  Reflect.deleteProperty(current.edits, id)
  soundEffectState.params = savedParams(id)
  changed()
}

const newSceneId = () => `custom:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

const cleanName = (name: string) => name.trim().slice(0, MAX_NAME_LENGTH)

/** Drops every device's edits of a scene (its saved params changed or it was removed). */
const dropEdits = (id: string) => {
  for (const device of [current, lastUsed, ...Object.values(devices)]) Reflect.deleteProperty(device.edits, id)
}

/** Returns null (and changes nothing) for an empty name; throws SCENE_LIMIT_ERROR when the list is full. */
export const saveSceneAs = (name: string): Scene | null => {
  const cleaned = cleanName(name)
  if (!cleaned) return null
  if (userScenes.length >= STATE_LIMITS.scenes) throw new Error(SCENE_LIMIT_ERROR)
  const sourceId = soundEffectState.activeSceneId
  const scene: Scene = {
    id: newSceneId(),
    name: cleaned,
    builtIn: false,
    ...cloneParams(soundEffectState.params),
  }
  userScenes.push(scene)
  // The changes now live in the new scene; the source scene goes back to its saved values
  Reflect.deleteProperty(current.edits, sourceId)
  current.sceneId = scene.id
  soundEffectState.activeSceneId = scene.id
  soundEffectState.params = cloneParams(scene)
  changed()
  return clone(scene)
}

export const overwriteScene = (id: string) => {
  const scene = userScenes.find(s => s.id == id)
  if (!scene) return
  const params = cloneParams(soundEffectState.params)
  const sourceId = soundEffectState.activeSceneId
  scene.eq = params.eq
  scene.space = params.space
  if (sourceId != id) Reflect.deleteProperty(current.edits, sourceId)
  dropEdits(id)
  current.sceneId = id
  soundEffectState.activeSceneId = id
  soundEffectState.params = cloneParams(scene)
  changed()
}

export const renameScene = (id: string, name: string) => {
  const scene = userScenes.find(s => s.id == id)
  const trimmed = cleanName(name)
  if (!scene || !trimmed) return
  scene.name = trimmed
  changed()
}

export const deleteScene = (id: string) => {
  const index = userScenes.findIndex(s => s.id == id)
  if (index < 0) return
  userScenes.splice(index, 1)
  dropEdits(id)
  for (const device of [current, lastUsed, ...Object.values(devices)]) {
    if (device.sceneId == id) device.sceneId = ORIGINAL_ID
  }
  if (soundEffectState.activeSceneId == id) {
    soundEffectState.activeSceneId = ORIGINAL_ID
    soundEffectState.params = cloneParams(current.edits[ORIGINAL_ID] ?? savedParams(ORIGINAL_ID))
  }
  changed()
}

/** `displayName` lets the caller pass a translated name for built-in scenes (whose `name` is an i18n key). */
export const exportScene = (id: string, displayName?: string): string => {
  const scene = findScene(id)
  if (!scene) throw new Error(SCENE_EXPORT_ERROR)
  const params = id == soundEffectState.activeSceneId ? soundEffectState.params : current.edits[id] ?? scene
  return JSON.stringify({
    format: SCENE_FORMAT,
    version: 1,
    name: displayName ?? scene.name,
    eq: params.eq,
    space: params.space,
  })
}

export const importScene = (json: string): Scene => {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    throw new Error(SCENE_IMPORT_ERROR)
  }
  const d = data as Record<string, unknown> | null
  if (typeof d != 'object' || d == null || d.format != SCENE_FORMAT || d.version != 1 || typeof d.name != 'string') {
    throw new Error(SCENE_IMPORT_ERROR)
  }
  const name = cleanName(d.name)
  // Reuse the state parser to validate the pieces and clamp out-of-range values
  const parsed = parseSoundEffectState({
    schemaVersion: 1,
    scenes: [{ id: 'import', name: name || 'import', eq: d.eq, space: d.space }],
    corrections: [],
    devices: {},
    lastUsed: emptyDevice(),
  })
  const parsedScene = parsed?.scenes[0]
  if (!name || !parsedScene) throw new Error(SCENE_IMPORT_ERROR)
  if (userScenes.length >= STATE_LIMITS.scenes) throw new Error(SCENE_LIMIT_ERROR)
  const scene: Scene = { id: newSceneId(), name, builtIn: false, eq: parsedScene.eq, space: parsedScene.space }
  userScenes.push(scene)
  changed()
  return clone(scene)
}

/** Throws CORRECTION_LIMIT_ERROR when a new correction would pass the storage limit. */
export const setCorrection = (correction: Correction | null) => {
  if (correction) {
    const index = corrections.findIndex(c => c.id == correction.id)
    if (index < 0 && corrections.length >= STATE_LIMITS.corrections) throw new Error(CORRECTION_LIMIT_ERROR)
    if (index < 0) corrections.push(clone(correction))
    else corrections[index] = clone(correction)
    current.correctionId = correction.id
    current.correctionEnabled = true
  } else {
    current.correctionId = null
    current.correctionEnabled = false
  }
  changed()
}

export const setCorrectionEnabled = (enabled: boolean) => {
  current.correctionEnabled = enabled
  changed()
}

export const removeCorrection = (id: string) => {
  corrections = corrections.filter(c => c.id != id)
  for (const device of [current, lastUsed, ...Object.values(devices)]) {
    if (device.correctionId == id) {
      device.correctionId = null
      device.correctionEnabled = false
    }
  }
  changed()
}
