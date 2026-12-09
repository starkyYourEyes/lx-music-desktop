/**
 * Splits a source list by folder (`subGroup`, such as 一般 and 优质), in the order the folders
 * first appear. Sources without a folder form one unnamed section, shown without a header.
 * @param {Array<{ id: string, subGroup?: string }>} items
 * @param {string} keyPrefix keeps collapse state apart between repositories
 * @param {string} [currentId] marks the section holding this source as current
 */
const splitSourceSections = (items, keyPrefix, currentId) => {
  const sections = new Map()
  for (const item of items) {
    const name = item.subGroup ?? ''
    const key = `${keyPrefix}:${name}`
    if (!sections.has(key)) sections.set(key, { key, name, items: [], current: false })
    const section = sections.get(key)
    section.items.push(item)
    if (currentId != null && item.id == currentId) section.current = true
  }
  return [...sections.values()]
}

module.exports = { splitSourceSections }
