export interface MenuItem {
  action: string
  /** Shown, but there is nothing to do at the moment. */
  disabled?: boolean | null
  /** Left out: this can never be done with what the menu is for. */
  hide?: boolean
  [name: string]: unknown
}

export interface MenuEntry {
  item: MenuItem
  /** Empty for an action that is not listed below. */
  icon: string
  /** A line separates this entry from the one before it. */
  isGroupStart: boolean
}

/** Icon and group of every action. Within a menu the entries of a group follow each other. */
const PRESENTATION: Record<string, readonly [icon: string, group: string]> = {
  play: ['ui-play', 'play'],
  playNext: ['ui-play-next', 'play'],
  playLater: ['ui-queue', 'play'],
  partyQueue: ['ui-headphones', 'play'],
  start: ['ui-download', 'play'],
  pause: ['ui-pause', 'play'],

  addTo: ['ui-add', 'keep'],
  moveTo: ['ui-move', 'keep'],
  collect: ['ui-star', 'keep'],
  sort: ['ui-sort', 'keep'],
  duplicate: ['ui-copy', 'keep'],
  download: ['ui-download', 'keep'],
  uploadToWebDAV: ['ui-cloud', 'keep'],
  file: ['ui-folder', 'keep'],

  toggleSource: ['ui-swap', 'about'],
  copyName: ['ui-copy', 'about'],
  search: ['ui-search', 'about'],
  sourceDetail: ['ui-external', 'about'],
  import: ['ui-import', 'about'],
  export: ['ui-export', 'about'],

  rename: ['ui-pencil', 'edit'],
  move_group: ['ui-move', 'edit'],
  sync: ['ui-sync', 'edit'],
  saveAs: ['ui-plus', 'edit'],
  overwrite: ['ui-check', 'edit'],
  overwriteActive: ['ui-check', 'edit'],

  local_file: ['ui-music-folder', 'files'],
  webdav_file: ['ui-cloud', 'files'],
  webdav_refresh: ['ui-sync', 'files'],

  dislike: ['ui-ban', 'remove'],
  remove: ['ui-trash', 'remove'],
  delete: ['ui-trash', 'remove'],
}

/** A short menu is read at a glance, lines would only cut it into pieces. */
const MIN_LENGTH_WITH_LINES = 6

export const arrangeMenu = (items: readonly MenuItem[]): MenuEntry[] => {
  const hasLines = items.length >= MIN_LENGTH_WITH_LINES
  let currentGroup: string | undefined
  return items.map(item => {
    const [icon, group] = PRESENTATION[item.action] ?? ['', currentGroup]
    const isGroupStart = hasLines && currentGroup != null && group != currentGroup
    currentGroup = group
    return { item, icon, isGroupStart }
  })
}
