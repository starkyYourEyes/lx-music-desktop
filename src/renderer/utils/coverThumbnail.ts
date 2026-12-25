/**
 * A small version of a cover, where its server has one. Covers come at the size they were uploaded in, often
 * more than a thousand pixels wide, and all of that would be loaded and decoded for a card of 160.
 */
export const getCoverThumbnail = (url: string | null | undefined, size: 'card' | 'row' = 'card') => {
  if (!url) return ''
  const pixels = size == 'card' ? 300 : 150
  if (/^https?:\/\/p\d+\.music\.126\.net\/[^?]+$/.test(url)) return `${url}?param=${pixels}y${pixels}`
  return url.replace(/^(https?:\/\/y\.gtimg\.cn\/music\/photo_new\/T00\dR)\d+x\d+(M)/, `$1${pixels}x${pixels}$2`)
}
