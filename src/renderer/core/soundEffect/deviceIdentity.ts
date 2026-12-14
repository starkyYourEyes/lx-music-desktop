interface DeviceInfo {
  deviceId: string
  groupId: string
  label: string
  kind: string
}

const PSEUDO_IDS = ['default', 'communications']
const DEFAULT_LABEL_PREFIX = /^(?:Default|默认)\s*-\s*/i

/**
 * Resolve the identity used for per-device sound-effect memory.
 * An explicit device id is used as is; the system default is mapped to the
 * physical device behind it (by groupId, then by label), so plugging in a
 * headset switches memory even though the app setting stays "default".
 */
export const resolveDeviceIdentity = (selectedId: string, devices: readonly DeviceInfo[]): { key: string, label: string } => {
  const outputs = devices.filter(d => d.kind == 'audiooutput')
  if (selectedId != 'default') {
    const device = outputs.find(d => d.deviceId == selectedId)
    return { key: selectedId, label: device?.label ?? '' }
  }

  const def = outputs.find(d => d.deviceId == 'default')
  const physical = outputs.filter(d => !PSEUDO_IDS.includes(d.deviceId))
  if (def) {
    if (def.groupId) {
      const byGroup = physical.find(d => d.groupId == def.groupId)
      if (byGroup) return { key: byGroup.deviceId, label: byGroup.label }
    }
    const bare = def.label.replace(DEFAULT_LABEL_PREFIX, '')
    if (bare) {
      const byLabel = physical.find(d => d.label == bare)
      if (byLabel) return { key: byLabel.deviceId, label: byLabel.label }
    }
  }
  return { key: 'default', label: def?.label ?? '' }
}
