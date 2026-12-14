/**
 * Generates src/renderer/assets/autoeq/headphones.json from the AutoEq repository
 * (https://github.com/jaakkopasanen/AutoEq, MIT licensed) at a pinned commit.
 *
 * Usage: node scripts/build-autoeq-db.js [path-to-extracted-AutoEq-repo]
 *
 * Without an argument the source archive of COMMIT is downloaded to a temp directory and only the
 * results/**\/*ParametricEQ.txt files and LICENSE are extracted. Only those text files are read;
 * nothing from the archive is ever executed. The download is not committed.
 *
 * The download path needs GNU tar (it uses --wildcards); on macOS install gnu-tar or pass an
 * already extracted repository instead.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const https = require('node:https')
const { execFileSync } = require('node:child_process')

const COMMIT = '7ae0f56d53074872b028649617a22bbb4232feb7'
const OUT_DIR = path.join(__dirname, '../src/renderer/assets/autoeq')
const MAX_BANDS = 16
const TYPES = { PK: 0, LS: 1, LSC: 1, HS: 2, HSC: 2 }
/** Highest priority first; the directory name under results/ maps onto these sources. */
const SOURCES = [
  ['oratory1990', 'oratory1990'],
  ['crinacle', 'crinacle'],
  ['Rtings', 'Rtings'],
  ['Innerfidelity', 'Innerfidelity'],
  ['Headphone.com Legacy', 'Headphone.com'],
]

const download = (url, dest, redirects = 5) => new Promise((resolve, reject) => {
  https.get(url, { headers: { 'User-Agent': 'build-autoeq-db' } }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
      res.resume()
      resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1))
      return
    }
    if (res.statusCode != 200) {
      res.resume()
      reject(new Error(`Download failed: HTTP ${res.statusCode}`))
      return
    }
    const file = fs.createWriteStream(dest)
    res.pipe(file)
    file.on('finish', () => file.close(resolve))
    file.on('error', reject)
  }).on('error', reject)
})

const fetchRepo = async() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoeq-'))
  const archive = path.join(dir, 'autoeq.tar.gz')
  console.log(`Downloading AutoEq ${COMMIT} ...`)
  await download(`https://codeload.github.com/jaakkopasanen/AutoEq/tar.gz/${COMMIT}`, archive)
  const extracted = path.join(dir, 'src')
  fs.mkdirSync(extracted)
  execFileSync('tar', ['-xzf', archive, '-C', extracted, '--strip-components=1', '--wildcards', '*/results/*ParametricEQ.txt', '*/LICENSE'], { stdio: 'inherit' })
  return extracted
}

const walk = (dir, found = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, found)
    else if (entry.name.endsWith(' ParametricEQ.txt')) found.push(full)
  }
  return found
}

const FILTER = /^Filter\s*\d*\s*:\s*(ON|OFF)\s+([A-Za-z]+)\s+Fc\s+(-?\d+(?:\.\d+)?)\s*Hz\s+Gain\s+(-?\d+(?:\.\d+)?)\s*dB\s+Q\s+(-?\d+(?:\.\d+)?)\s*$/i

/** Returns compact bands, or null when the file has anything unexpected. */
const parseFile = (text) => {
  const bands = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!/^Filter\b/i.test(line)) continue
    const match = FILTER.exec(line)
    if (!match || !(match[2].toUpperCase() in TYPES)) return null
    if (match[1].toUpperCase() == 'OFF') continue
    bands.push([TYPES[match[2].toUpperCase()], Number(match[3]), Number(match[4]), Number(match[5])])
  }
  return bands.length && bands.length <= MAX_BANDS ? bands : null
}

const main = async() => {
  const repo = process.argv[2] ? path.resolve(process.argv[2]) : await fetchRepo()
  const results = path.join(repo, 'results')
  const best = new Map()
  const stats = { files: 0, skipped: 0, byPriority: Object.fromEntries(SOURCES.map(([, label]) => [label, 0])) }

  SOURCES.forEach(([dirName, label], priority) => {
    const sourceDir = path.join(results, dirName)
    if (!fs.existsSync(sourceDir)) throw new Error(`Missing source directory: ${dirName}`)
    for (const file of walk(sourceDir).sort()) {
      stats.files++
      const name = path.basename(file, ' ParametricEQ.txt').trim()
      const bands = parseFile(fs.readFileSync(file, 'utf8'))
      if (!bands || !name) {
        stats.skipped++
        continue
      }
      const key = name.toLowerCase()
      const existing = best.get(key)
      if (existing && existing.priority <= priority) continue
      best.set(key, { priority, entry: [name, label, bands] })
    }
  })

  const entries = [...best.values()].map(({ entry }) => entry).sort((a, b) => a[0].localeCompare(b[0], 'en'))
  for (const entry of entries) stats.byPriority[entry[1]]++
  const json = JSON.stringify({ commit: COMMIT, entries })
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(path.join(OUT_DIR, 'headphones.json'), json + '\n')
  fs.copyFileSync(path.join(repo, 'LICENSE'), path.join(OUT_DIR, 'LICENSE-AutoEq.txt'))
  console.log(`commit ${COMMIT}`)
  console.log(`files read ${stats.files}, skipped ${stats.skipped}, entries ${entries.length}`)
  console.log('entries by chosen source', stats.byPriority)
  console.log(`headphones.json ${(Buffer.byteLength(json) / 1024).toFixed(1)} KiB`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
