export const KUGOU_AUTH_REQUIRED = 'KUGOU_AUTH_REQUIRED'

export const kugouGlobalCollectionId = (id: string): string | null => {
  if (typeof id != 'string') return null
  if (/^https?:\/\//i.test(id)) {
    try {
      id = new URL(id).searchParams.get('global_collection_id') ?? ''
    } catch {
      return null
    }
  }
  return /^collection_\w+$/.test(id) ? id : null
}

export const isKugouAuthError = (error: unknown): boolean => {
  const message = error instanceof Error
    ? error.message
    : typeof (error as { message?: unknown } | null)?.message == 'string'
      ? String((error as { message: string }).message)
      : ''
  return message.includes(KUGOU_AUTH_REQUIRED)
}
