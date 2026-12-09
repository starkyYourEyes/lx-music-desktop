/**
 * Capabilities a custom source declared the last time its runtime initialized.
 *
 * A custom source runs in its own hidden renderer process. Without this record the playback session
 * has to start that process just to learn which platforms the source supports, even when it supports
 * none of the song's platform, and idle release would make it start again on the next song.
 * Entries survive idle release of the runtime (the script did not change) and are dropped only when
 * the installed script changes, is removed, or reports different capabilities.
 */
const known = new Map<string, LX.Playback.SourceCapabilities>()

export const getKnownSourceCapabilities = (apiId: string): LX.Playback.SourceCapabilities | undefined => known.get(apiId)

export const rememberSourceCapabilities = (apiId: string, capabilities: LX.Playback.SourceCapabilities) => {
  known.set(apiId, capabilities)
}

export const forgetSourceCapabilities = (apiId: string) => {
  known.delete(apiId)
}
