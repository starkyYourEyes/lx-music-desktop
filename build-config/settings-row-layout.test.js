const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const pug = require('pug')
const { parse } = require('@vue/compiler-sfc')

const root = path.resolve(__dirname, '..')
const componentsDir = path.join(root, 'src/renderer/views/Setting/components')
const baseline = require('./fixtures/settings-controls-baseline.json')

// Relative to the components directory; every migrated page appends itself here.
const MIGRATED_FILES = ['SettingGeneral.vue', 'SettingAppearance.vue', 'SettingPlay.vue', 'SettingLyric.vue', 'SettingPlayDetail.vue', 'SettingDesktopLyric.vue', 'SettingList.vue', 'SettingSearch.vue', 'SettingOdc.vue', 'SettingSource.vue', 'SettingRecommend.vue', 'SettingLocalMusic.vue', 'SettingWebDAV.vue', 'SettingDownload.vue', 'SettingHotKey.vue', 'SettingSync/index.vue', 'SettingSync/SyncServer.vue', 'SettingNetwork.vue', 'SettingOpenAPI.vue', 'SettingPerformance.vue', 'SettingStorage.vue', 'SettingBackup.vue', 'SettingSync/SyncClient.vue']

const readSource = file => fs.readFileSync(path.join(componentsDir, file), 'utf8')

const renderTemplate = file => {
  const filename = path.join(componentsDir, file)
  const { descriptor, errors } = parse(readSource(file), { filename })
  assert.deepEqual(errors, [], `${file} should parse`)
  const { template } = descriptor
  return template.lang == 'pug' ? pug.render(template.content, { filename, pretty: true }) : template.content
}

const assertRowsLabelTheirSwitches = file => {
  const html = renderTemplate(file)
  for (const match of html.matchAll(/<SettingSwitch\b[^>]*?\sid="([^"]+)"/g)) {
    assert(html.includes(`label-for="${match[1]}"`), `${file}: switch ${match[1]} has no row with label-for="${match[1]}"`)
  }
}

test('every pre-regroup control id and setting key survives in its file', () => {
  for (const [file, entry] of Object.entries(baseline)) {
    const source = readSource(file)
    for (const needle of [...entry.ids, ...entry.idPrefixes, ...entry.keys]) {
      assert(source.includes(needle), `${file} lost ${needle}`)
    }
  }
})

test('migrated pages use only the row controls', () => {
  for (const file of MIGRATED_FILES) {
    const source = readSource(file)
    const sourceCheckboxes = file == 'SettingSource.vue' ? 1 : 0
    assert.equal(source.split('base-checkbox').length - 1, sourceCheckboxes, `${file} base-checkbox count`)
    for (const legacy of ['base-selection', 'class="help-icon"', 'router-link(to="/setting?name=SettingPerformance")']) {
      assert(!source.includes(legacy), `${file} still uses ${legacy}`)
    }
  }
})

test('migrated pages label every switch', () => {
  for (const file of MIGRATED_FILES) assertRowsLabelTheirSwitches(file)
})

test('window size and font size stay locked in fullscreen', () => {
  const html = renderTemplate('SettingAppearance.vue')
  const source = readSource('SettingAppearance.vue')
  for (const [id, count] of [['setting_window_size', 8], ['setting_basic_font_size', 6]]) {
    const select = [...html.matchAll(/<SettingSelect\b[^>]*>/g)].map(m => m[0]).find(tag => tag.includes(id))
    assert(select, `${id} select exists`)
    assert(select.includes('disabled="isFullscreen"'), `${id} select is disabled in fullscreen`)
    assert(count > 0)
  }
  assert.equal((source.match(/setting__basic_font_size_1\dpx/g) ?? []).length, 6)
  assert(source.includes('setting_window_size_'))
})

test('Play page has the four agreed groups in order', () => {
  const html = renderTemplate('SettingPlay.vue')
  const source = readSource('SettingPlay.vue')
  const positions = ['play_behavior', 'basic_play_quality', 'play_audio_cache', 'play_mediaDevice'].map(id => {
    const match = html.match(new RegExp(`(?:title-id|label-id)="${id}"`))
    assert(match, `${id} exists as title-id or label-id`)
    return match.index
  })
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'groups appear in the agreed order')
  assert.doesNotMatch(source, /SettingPerformance/)
  assert.match(html, /<SettingRow\b[^>]*\bindent\b[^>]*label-for="setting_player_audio_cache_only_my_lists"|<SettingRow\b[^>]*label-for="setting_player_audio_cache_only_my_lists"[^>]*\bindent\b/)
})

test('Desktop lyric section has the five agreed groups', () => {
  const html = renderTemplate('SettingDesktopLyric.vue')
  const source = readSource('SettingDesktopLyric.vue')
  assert.match(html, /^\s*<dt[^>]*id="desktop_lyric"/)
  assert.equal([...html.matchAll(/<SettingGroup\b/g)].length, 5)
  const groups = html.split(/<SettingGroup\b/).slice(1)
  assert.match(groups[0], /^[^>]*>\s*<FeatureStatusRow\b[^>]*desktopLyric/)
  for (const feature of ['desktopLyric', 'audioVisualization']) {
    assert(source.includes(`performance.features.${feature}'] == 'off' ? $t('setting__feature_off_hint')`), `${feature} off hint`)
  }
  for (const id of ['font_weight_font', 'font_weight_line', 'font_weight_extended']) {
    const re = new RegExp(`<SettingRow\\b[^>]*\\bindent\\b[^>]*label-for="setting_setting__desktop_lyric_${id}"|<SettingRow\\b[^>]*label-for="setting_setting__desktop_lyric_${id}"[^>]*\\bindent\\b`)
    assert.match(html, re, `${id} row is indented`)
  }
  assert(!source.includes('fontWeight" :model-value'), 'dead fontWeight checkbox removed')
})

test('Recommend shows one loading-mode row for the three providers', () => {
  const html = renderTemplate('SettingRecommend.vue')
  const source = readSource('SettingRecommend.vue')
  assert.equal([...html.matchAll(/<FeatureStatusRow\b/g)].length, 1)
  const ids = [...source.matchAll(/\{ id: '(\w+Recommend)'/g)].map(m => m[1])
  assert.deepEqual(ids, ['neteaseRecommend', 'qqRecommend', 'kugouRecommend'])
  for (const key of ['platform_playlist__provider_netease', 'platform_playlist__provider_qq_music', 'platform_playlist__provider_kugou']) {
    assert(source.includes(`$t('${key}')`), `${key} labels a provider`)
  }
  assert.doesNotMatch(source, /performance_open_settings/)
})

test('double-click action is a dropdown', () => {
  const html = renderTemplate('SettingList.vue')
  assert.match(html, /<SettingSelect\b[^>]*:model-value="doubleClickAction"[^>]*@update:model-value="updateDoubleClickAction"|<SettingSelect\b[^>]*@update:model-value="updateDoubleClickAction"[^>]*:model-value="doubleClickAction"/)
})

test('Download shows its loading-mode row first', () => {
  const html = renderTemplate('SettingDownload.vue')
  assert.match(html, /<SettingGroup>\s*<FeatureStatusRow\b[^>]*download/)
  assert.equal([...html.matchAll(/<FeatureStatusRow\b/g)].length, 1)
  for (const id of ['isEmbedLyricT', 'isEmbedLyricR', 'isEmbedLyricLx', 'isDownloadTLrc', 'isDownloadRLrc', 'isDownloadLxLrc']) {
    const row = [...html.matchAll(/<SettingRow\b[^>]*>/g)].map(m => m[0]).find(tag => tag.includes(`label-for="setting_download_${id}"`))
    assert(row, `${id} row exists`)
    assert(/\bindent\b/.test(row), `${id} row is indented`)
  }
})

test('Storage cache cards show their help as descriptions', () => {
  const html = renderTemplate('SettingStorage.vue')
  for (const key of ['setting__other_resource_cache_tip', 'setting__other_audio_cache_tip']) {
    assert(html.includes(key), `${key} is rendered`)
    assert.match(html, new RegExp(`description="[^"]*${key}[^"]*"`), `${key} is a row description`)
  }
  assert(!html.includes('help-circle-outline'), 'no help icons remain')
})

test('no settings page is left on legacy controls', () => {
  const left = Object.entries(baseline)
    .filter(([, entry]) => entry.legacy)
    .map(([file]) => file)
    .filter(file => !MIGRATED_FILES.includes(file))
  assert.deepEqual(left, [], `pages still on legacy controls: ${left.join(', ')}`)
})

test('path rows keep the path below the row, clickable, and the label has no trailing colon', () => {
  const cases = [
    ['SettingDownload.vue', 'setting__download_path_label', "openDirInExplorer(appSetting['download.savePath'])"],
    ['SettingStorage.vue', 'setting__play_audio_cache_dir_label', 'openDirInExplorer(audioCacheDir)'],
    ['SettingPlay.vue', 'setting__play_audio_cache_dir_label', 'handleOpenAudioCacheDir'],
  ]
  for (const [file, labelKey, handler] of cases) {
    const html = renderTemplate(file)
    const row = html.match(new RegExp(`<SettingRow\\b[^>]*${labelKey}[\\s\\S]*?</SettingRow>`))[0]
    const control = (row.match(/<template #control[^>]*>[\s\S]*?<\/template>/) || [''])[0]
    assert(!control.includes(handler), `${file}: path must not be in the control slot`)
    const below = row.replace(control, '')
    assert(below.includes(handler), `${file}: path keeps its open-folder handler below the row`)
    assert.match(below, /class="[^"]*\bsetting-path\b/, `${file}: path uses the shared setting-path class`)
  }
  for (const locale of ['zh-cn', 'zh-tw', 'en-us']) {
    const messages = require(`../src/lang/${locale}.json`)
    for (const key of ['setting__download_path_label', 'setting__play_audio_cache_dir_label']) {
      assert(!/[:：]\s*$/.test(messages[key]), `${locale}.${key} has no trailing colon`)
    }
  }
})

test('playback settings expose strict quality, transitions and optional lyric shortcuts', () => {
  const html = renderTemplate('SettingPlay.vue')
  for (const key of ['strictQuality', 'fadeEnabled', 'skipSilentTail', 'clickLyricSeek', 'playButtonSeek']) {
    assert.ok(html.includes('player.' + key), key)
  }
  assert.match(html, /type="range"[^>]*min="50"[^>]*max="1000"/)
})
