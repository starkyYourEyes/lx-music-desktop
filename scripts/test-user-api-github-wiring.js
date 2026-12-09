const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const loadTsModule = require('./test-utils/load-ts-module')

const root = path.join(__dirname, '..')
const readSource = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8')

const assertInOrder = (source, snippets, label) => {
  let previousIndex = -1
  for (const snippet of snippets) {
    const index = source.indexOf(snippet, previousIndex + 1)
    assert.notEqual(index, -1, `${label} is missing ${snippet}`)
    assert.ok(index > previousIndex, `${label} has ${snippet} out of order`)
    previousIndex = index
  }
}

const extractBracedBlock = (source, marker, label = marker) => {
  const markerIndex = source.indexOf(marker)
  assert.notEqual(markerIndex, -1, `Missing ${label}`)
  const openIndex = source.indexOf('{', markerIndex + marker.length)
  assert.notEqual(openIndex, -1, `Missing opening brace for ${label}`)

  let depth = 0
  for (let index = openIndex; index < source.length; index++) {
    if (source[index] == '{') depth++
    else if (source[index] == '}' && --depth == 0) {
      return source.substring(markerIndex, index + 1)
    }
  }
  assert.fail(`Missing closing brace for ${label}`)
}

const extractBetween = (source, startMarker, endMarker, label) => {
  const startIndex = source.indexOf(startMarker)
  assert.notEqual(startIndex, -1, `Missing ${label} start`)
  const endIndex = source.indexOf(endMarker, startIndex + startMarker.length)
  assert.notEqual(endIndex, -1, `Missing ${label} end`)
  return source.substring(startIndex, endIndex)
}

const ipcNames = readSource('src/common/ipcNames.ts')
const userApiTypes = readSource('src/common/types/user_api.d.ts')
const mainHandler = readSource('src/main/modules/winMain/rendererEvent/userApi.ts')
const rendererIpc = readSource('src/renderer/utils/ipc.ts')
const userApiModal = readSource('src/renderer/views/Setting/components/UserApiModal.vue')
const settingSource = readSource('src/renderer/views/Setting/components/SettingSource.vue')
const baseCheckbox = readSource('src/renderer/components/base/Checkbox.vue')
const locales = ['zh-cn', 'zh-tw', 'en-us'].map(locale => ({
  locale,
  messages: JSON.parse(readSource(`src/lang/${locale}.json`)),
}))
const template = extractBetween(userApiModal, '<template', '</template>', 'template')
const checkboxTemplate = extractBetween(baseCheckbox, '<template', '</template>', 'checkbox template')
const style = extractBetween(userApiModal, '<style', '</style>', 'style')
const githubTestMethod = extractBracedBlock(
  userApiModal,
  'async handleGitHubTest(repository)',
  'GitHub test handler',
)
const githubImportMethod = extractBracedBlock(
  userApiModal,
  'async handleGitHubImport(repository)',
  'GitHub import handler',
)
const removeMethod = extractBracedBlock(userApiModal, 'async handleRemove(api)', 'remove handler')
const apiSectionsMethod = extractBracedBlock(userApiModal, 'apiSections()', 'API sections computed')
const closeMethod = extractBracedBlock(userApiModal, 'handleClose()', 'close handler')
const changeAlertMethod = extractBracedBlock(userApiModal, 'handleChangeAllowUpdateAlert(api, enable)', 'update alert handler')
const modelValueWatcher = extractBracedBlock(userApiModal, 'modelValue(show)', 'modelValue watcher')
const beforeUnmountHook = extractBracedBlock(userApiModal, 'beforeUnmount()', 'beforeUnmount hook')
const checkboxToggleMethod = extractBracedBlock(baseCheckbox, 'handleToggle(event)', 'checkbox toggle handler')
const groupTemplate = extractBetween(
  template,
  'section(v-for="section in apiSections"',
  'div(:class="$style.note")',
  'group template',
)
const footerTemplate = extractBetween(
  template,
  'div(:class="$style.footer")',
  'UserApiOnlineImportModal',
  'footer template',
)

assert.match(
  ipcNames,
  /replace_user_api_from_github:\s*'replace_user_api_from_github'/,
)
assert.match(
  mainHandler,
  /mainHandle<LX\.UserApi\.GitHubReplaceParams,/,
)
assert.match(mainHandler, /replaceApisFromGitHub\(repository, items\)/)
assert.match(rendererIpc, /export const replaceUserApisFromGitHub/)
assert.match(
  rendererIpc,
  /rendererInvoke<LX\.UserApi\.GitHubReplaceParams,/,
)
assert.match(
  rendererIpc,
  /WIN_MAIN_RENDERER_EVENT_NAME\.replace_user_api_from_github/,
)

assert.match(
  userApiTypes,
  /success:\s*false\s*\r?\n\s*apiList\?:\s*UserApiInfo\[\]/,
)
assert.match(
  userApiModal,
  /import\s*{[^}]*getGitHubUserApiSnapshot[^}]*downloadGitHubUserApiSnapshot[^}]*}\s*from\s*['"]@renderer\/utils\/githubUserApi['"]/s,
)
assert.match(
  userApiModal,
  /import\s*{[^}]*replaceUserApisFromGitHub[^}]*}\s*from\s*['"]@renderer\/utils\/ipc['"]/s,
)
for (const [label, method] of [
  ['GitHub test handler', githubTestMethod],
  ['GitHub import handler', githubImportMethod],
]) {
  assert.match(method, /if\s*\(this\.githubAction\)\s*return/, label + ' has no action guard')
  assert.match(method, /const\s+viewGeneration\s*=\s*this\.githubViewGeneration/)
  assert.match(
    method,
    /catch\s*\(err\)\s*{[\s\S]*?if\s*\(!this\.isGitHubViewCurrent\(viewGeneration\)\)\s*return/,
    label + ' does not suppress stale errors',
  )
  assert.match(
    method,
    /finally\s*{\s*if\s*\(this\.githubAction\s*==\s*action\)\s*this\.githubAction\s*=\s*['"]{2}/,
    label + ' can clear another action',
  )
}
assertInOrder(modelValueWatcher, [
  'this.githubViewGeneration++',
  'if (!show) return',
], 'modal view generation')
assert.match(
  beforeUnmountHook,
  /^beforeUnmount\(\)\s*{\s*this\.githubViewGeneration\+\+\s*}$/,
  'beforeUnmount must only invalidate the current GitHub view generation',
)
assertInOrder(checkboxToggleMethod, [
  'if (this.disabled) return',
  'event.lx_handled = true',
], 'disabled checkbox keyboard guard')
assert.match(
  checkboxTemplate,
  /:tabindex="disabled \? -1 : 0"/,
  'disabled checkbox custom control must leave the keyboard tab order',
)
assertInOrder(githubTestMethod, [
  'const viewGeneration = this.githubViewGeneration',
  'getGitHubUserApiSnapshot(repository)',
  'if (!this.isGitHubViewCurrent(viewGeneration)) return',
  "this.githubStatus = this.formatRepoStatus(repo, this.$t('user_api__github_test_success'",
], 'GitHub connection test lifecycle')
assertInOrder(githubImportMethod, [
  'const viewGeneration = this.githubViewGeneration',
  'getGitHubUserApiSnapshot(repository)',
  'if (!this.isGitHubViewCurrent(viewGeneration)) return',
  'this.$dialog.confirm',
  'if (!this.isGitHubViewCurrent(viewGeneration)) return',
  'if (!confirmed)',
  "this.githubStatus = ''",
  'return',
  'downloadGitHubUserApiSnapshot(snapshot)',
  'if (!this.isGitHubViewCurrent(viewGeneration)) return',
  'replaceUserApisFromGitHub(repository, items)',
], 'GitHub import flow')
assertInOrder(githubImportMethod, [
  'const oldCustomIds = new Set(this.apiList.map(api => api.id))',
  'const items = await downloadGitHubUserApiSnapshot(snapshot)',
  'const { apiList, skipped } = await replaceUserApisFromGitHub(repository, items)',
  'this.reconcileApiList(apiList, oldCustomIds)',
  'if (!this.isGitHubViewCurrent(viewGeneration)) return',
  "this.githubStatus = this.formatRepoStatus(repo, this.$t('user_api__github_import_success'",
  'if (skipped.length)',
], 'live selected custom source preservation')
const reconcileMethod = extractBracedBlock(userApiModal, 'reconcileApiList(apiList, previousCustomIds)')
assertInOrder(reconcileMethod, [
  'userApi.list = apiList',
  "const selectedId = appSetting['common.apiSource']",
  'if (!previousCustomIds.has(selectedId) || apiList.some(api => api.id == selectedId)) return',
  'const fallback = apiSourceInfo.find(api => !api.disabled) ?? apiList[0]',
  "setApiSource(fallback?.id ?? '')",
], 'canonical selection reconciliation')
assert.match(
  githubImportMethod,
  /catch\s*\(err\)\s*{[\s\S]*err\s+instanceof\s+Error[\s\S]*['"]apiList['"]\s+in\s+err[\s\S]*this\.reconcileApiList\(err\.apiList, oldCustomIds\)[\s\S]*this\.formatGitHubError\(err\)/,
  'GitHub import failure must reconcile the canonical API list before reporting the error',
)

assertInOrder(githubImportMethod, [
  '} catch (err) {',
  'this.reconcileApiList(err.apiList, oldCustomIds)',
  'if (!this.isGitHubViewCurrent(viewGeneration)) return',
  'const message = this.formatGitHubError(err)',
], 'GitHub import failure reconciliation')

assert.doesNotMatch(githubImportMethod, /\bpreviousId\b|\bpreviousWasCustom\b/)
assert.match(githubImportMethod, /confirmButtonText:\s*this\.\$t\('confirm_button_text'\)/)
assert.doesNotMatch(githubImportMethod, /confirmButtonText:\s*this\.\$t\('ok'\)/)
assert.match(template, /material-modal\([^\r\n]*:close-btn="!githubAction"/)

assert.match(template, /material-modal\([^\r\n]*:bg-close="!githubAction"/)
assertInOrder(closeMethod, [
  'if (this.githubAction) return',
  "this.$emit('update:modelValue', false)",
], 'modal close guard')

assert.match(userApiModal, /async\s+handleRemove\(api\)/)
assert.doesNotMatch(removeMethod, /this\.apiList\s*\[\s*index\s*\]/)
assertInOrder(removeMethod, [
  'if (this.githubAction) return',
  "if (appSetting['common.apiSource'] == api.id)",
  'apiSourceInfo.find(api => !api.disabled)',
  'userApi.list.find(item => item.id != api.id)',
  "setApiSource(backApi?.id ?? '')",
  'removeUserApi([api.id], apiList =>',
], 'custom source removal')
assert.match(groupTemplate, /@click\.stop="handleRemove\(api\)"/)
assert.match(groupTemplate, /base-btn\([^\r\n]*:disabled="!!githubAction"[^\r\n]*@click\.stop="handleRemove\(api\)"/)
assert.match(groupTemplate, /base-checkbox\([^\r\n]*:disabled="!!githubAction"/)
assertInOrder(changeAlertMethod, [
  'if (this.githubAction) return',
  'setAllowShowUserApiUpdateAlert(api.id, enable)',
], 'update alert guard')

assertInOrder(apiSectionsMethod, [
  'GITHUB_USER_API_REPOS.map(repo => ({',
  "key: 'repo:' + repo.repository",
  'for (const api of this.apiList)',
  'byRepository.get(api.remote?.repository)',
  "const key = 'group:' + section.repo.repository + ':' + name",
  'section.groups.get(key).apis.push(api)',
  'return local.apis.length ? [...sections, local] : sections',
], 'API sectioning')
assert.doesNotMatch(apiSectionsMethod, /\.sort\s*\(/)
assert.match(userApiModal, /import\s*{[^}]*GITHUB_USER_API_REPOS[^}]*}\s*from\s*['"]@common\/utils\/githubUserApi['"]/)
assert.match(groupTemplate, /section\(v-for="section in apiSections"/)
assert.match(groupTemplate, /:key="section\.key"/)
assert.match(groupTemplate, /span\(:class="\$style\.groupCount"\) {{ section\.apis\.length }}/)
assert.match(groupTemplate, /button\(type="button" :class="\$style\.sectionToggle" :aria-expanded="!collapsedGroups\.has\(section\.key\)" @click="toggleGroup\(section\.key\)"\)/)
assert.doesNotMatch(groupTemplate, /role="button"/)
{
  const lines = groupTemplate.split(/\r?\n/)
  const toggleIndex = lines.findIndex(line => line.includes('$style.sectionToggle'))
  const actionsIndex = lines.findIndex(line => line.includes('$style.sectionActions'))
  const toggleIndent = lines[toggleIndex].search(/\S/)
  assert.equal(lines[actionsIndex].search(/\S/), toggleIndent, 'section actions must be siblings of the toggle')
  for (let i = toggleIndex + 1; i < actionsIndex; i++) assert.doesNotMatch(lines[i], /base-btn\(/, 'action buttons must not be inside the toggle')
}
assert.match(groupTemplate, /div\(v-show="!collapsedGroups\.has\(section\.key\)"/)
assert.match(groupTemplate, /section\(v-for="group in section\.groups" :key="group\.key"/)
assert.match(groupTemplate, /ul\(v-show="!section\.repo \|\| !collapsedGroups\.has\(group\.key\)"\)/)
assert.match(groupTemplate, /button\(v-if="section\.repo" type="button" :class="\$style\.groupHeader"/)
assert.match(groupTemplate, /li\(v-for="api in group\.apis"/)
assert.equal(template.match(/li\(v-for=/g).length, 1, 'source rows must be rendered by a single template')
assert.match(groupTemplate, /\$t\('user_api__github_local_group'\)/)
assert.match(groupTemplate, /:aria-expanded="!collapsedGroups\.has\(group\.key\)"/)
assert.match(groupTemplate, /user_api__github_repo_empty/)
assert.match(groupTemplate, /#icon-down/)
for (const [method, idleKey, busyKey, actionPrefix] of [
  ['handleGitHubTest', 'user_api__github_repo_test', 'user_api__github_testing', 'test:'],
  ['handleGitHubImport', 'user_api__github_repo_update', 'user_api__github_importing', 'import:'],
]) {
  const buttonLine = groupTemplate.split(/\r?\n/).find(line => line.includes(`@click="${method}(section.repo.repository)"`))
  assert.ok(buttonLine, `${method} section button is missing`)
  assert.match(buttonLine, /:disabled="!!githubAction"/, `${method} section button is not guarded`)
  assert.ok(buttonLine.includes(`githubAction == '${actionPrefix}' + section.repo.repository`), `${method} busy label is not per repository`)
  assert.ok(buttonLine.includes(idleKey) && buttonLine.includes(busyKey), `${method} labels are wrong`)
}

assertInOrder(footerTemplate, [
  '@click="isShowOnlineImportModal = true"',
  '@click="handleImport"',
], 'footer actions')
const footerButtonLines = footerTemplate
  .split(/\r?\n/)
  .filter(line => line.trimStart().startsWith('base-btn('))
assert.equal(footerButtonLines.length, 2, 'Footer must contain only the two import buttons')
for (const line of footerButtonLines) {
  assert.match(line, /:disabled="!!githubAction"/, 'Footer action is not guarded')
}
assert.match(
  template,
  /role="status"\s+aria-live="polite"|aria-live="polite"\s+role="status"/,
)

const footerCss = extractBracedBlock(style, '.footer', 'footer CSS')
assert.match(footerCss, /display:\s*grid\s*;/)
assert.match(footerCss, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)\s*;/)
assert.match(footerCss, /gap:\s*10px\s*;/)
const responsiveCss = extractBracedBlock(
  style,
  '@media (max-width: 420px)',
  'responsive footer CSS',
)
assert.match(responsiveCss, /\.footer\s*{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*;/)
const groupHeaderCss = extractBracedBlock(style, '.groupHeader', 'group header CSS')
assert.match(groupHeaderCss, /width:\s*100%\s*;/)
assert.match(groupHeaderCss, /min-width:\s*0\s*;/)
const groupIconCss = extractBracedBlock(style, '.groupIcon', 'group icon CSS')
assert.match(groupIconCss, /width:\s*16px\s*;/)
assert.match(groupIconCss, /height:\s*16px\s*;/)
assert.match(groupIconCss, /\.collapsed\s*{[\s\S]*transform:\s*rotate\(-90deg\)\s*;/)
const statusCss = extractBracedBlock(style, '.githubStatus', 'GitHub status CSS')
assert.match(statusCss, /min-width:\s*0\s*;/)
assert.match(statusCss, /overflow-wrap:\s*anywhere\s*;/)
const footerButtonCss = extractBracedBlock(style, '.footerBtn', 'footer button CSS')
assert.match(footerButtonCss, /min-width:\s*0\s*;/)
assert.match(footerButtonCss, /white-space:\s*normal\s*;/)
assert.match(footerButtonCss, /overflow-wrap:\s*anywhere\s*;/)

assert.doesNotMatch(userApiModal, /this\.userApi\.list\.length\s*>\s*20/)

const translationKeys = [
  'user_api__github_repo_test',
  'user_api__github_repo_update',
  'user_api__github_testing',
  'user_api__github_importing',
  'user_api__github_local_group',
  'user_api__github_repo_empty',
  'user_api__github_repo_status',
  'user_api__github_test_success',
  'user_api__github_import_confirm',
  'user_api__github_import_success',
  'user_api__github_error_rate_limit',
  'user_api__github_error_http',
  'user_api__github_error_tree',
  'user_api__github_error_version',
  'user_api__github_error_scripts',
  'user_api__github_error_limit',
  'user_api__github_error_invalid_script',
  'user_api__github_error_generic',
]

const expectedTranslations = {
  'zh-cn': [
    '测试',
    '更新',
    '测试中...',
    '更新中...',
    '本地导入',
    '尚未获取，点击「更新」导入',
    '{repo}：{message}',
    '仓库连接成功：{version}，{count} 个音源，提交 {commit}',
    '将替换 {repo} 现有的 {localCount} 个音源，导入 {version} 的 {remoteCount} 个音源。其他仓库和本地导入的音源不受影响。是否继续？',
    '已导入 {version} 的 {count} 个音源',
    'GitHub 请求次数已达上限，请稍后重试',
    'GitHub 请求失败：{message}',
    '仓库目录数据无效或不完整',
    '仓库中没有可用的版本目录',
    '仓库中没有可用的 JS 音源',
    '远程音源数量或大小超过安全限制',
    '远程音源脚本无效：{message}',
    '获取 GitHub 音源失败：{message}',
  ],
  'zh-tw': [
    '測試',
    '更新',
    '測試中...',
    '更新中...',
    '本機匯入',
    '尚未取得，點擊「更新」匯入',
    '{repo}：{message}',
    '倉庫連線成功：{version}，{count} 個音源，提交 {commit}',
    '將替換 {repo} 現有的 {localCount} 個音源，匯入 {version} 的 {remoteCount} 個音源。其他倉庫和本機匯入的音源不受影響。是否繼續？',
    '已匯入 {version} 的 {count} 個音源',
    'GitHub 請求次數已達上限，請稍後重試',
    'GitHub 請求失敗：{message}',
    '倉庫目錄資料無效或不完整',
    '倉庫中沒有可用的版本目錄',
    '倉庫中沒有可用的 JS 音源',
    '遠端音源數量或大小超過安全限制',
    '遠端音源腳本無效：{message}',
    '取得 GitHub 音源失敗：{message}',
  ],
  'en-us': [
    'Test',
    'Update',
    'Testing...',
    'Updating...',
    'Local Imports',
    'Not fetched yet. Click Update to import.',
    '{repo}: {message}',
    'Repository connected: {version}, {count} sources, commit {commit}',
    'Replace the {localCount} existing {repo} sources with {remoteCount} sources from {version}? Sources from other repositories and local imports are not affected.',
    'Imported {count} sources from {version}',
    'GitHub rate limit reached. Try again later.',
    'GitHub request failed: {message}',
    'Repository tree data is invalid or incomplete.',
    'No version directory was found.',
    'No source scripts were found in the repository.',
    'The remote source batch exceeds the size or count limit.',
    'Invalid remote source script: {message}',
    'Failed to get GitHub sources: {message}',
  ],
}

for (const { locale, messages } of locales) {
  for (const key of translationKeys) {
    assert.equal(
      typeof messages[key],
      'string',
      `${locale} is missing ${key}`,
    )
    assert.ok(messages[key].trim(), `${locale} has an empty ${key}`)
    if (locale != 'en-us') {
      assert.match(messages[key], /[^\u0000-\u007f]/, `${locale} has corrupted ${key}`)
    }
  }
}

for (const { locale, messages } of locales) {
  assert.equal(expectedTranslations[locale].length, translationKeys.length)
  for (const [index, key] of translationKeys.entries()) {
    assert.equal(messages[key], expectedTranslations[locale][index], locale + ' has unexpected ' + key)
    assert.doesNotMatch(messages[key], /\uFFFD/, locale + ' has replacement characters in ' + key)
    assert.doesNotMatch(messages[key], /\?{2,}/, locale + ' has repeated question marks in ' + key)
  }
}

const replaceEventName = 'replace_user_api_from_github'
const createIpcNames = values => new Proxy(values, {
  get(target, property) {
    return Reflect.has(target, property) ? Reflect.get(target, property) : String(property)
  },
})
const winMainEventNames = createIpcNames({
  replace_user_api_from_github: replaceEventName,
})
const emptyEventNames = createIpcNames({})
const hotKeyGroup = new Proxy({}, {
  get(_target, property) {
    return { name: String(property), action: String(property) }
  },
})

const canonicalApiList = [{ id: 'canonical-source' }]
let rendererResult
const rollbackLoadError = new Error('simulated replacement load failure')
const rendererRuntime = loadTsModule(
  path.join(root, 'src/renderer/utils/ipc.ts'),
  {
    '@common/utils': { log: { error() {} } },
    '@common/storage/cache': { STORAGE_CACHE_GENERATION_EVENT: 'cache-generation' },
    './storageState': {},
    './shutdown': {},
    '@common/rendererIpc': {
      rendererSend() {},
      async rendererInvoke() {
        return structuredClone(rendererResult)
      },
      rendererOn() {},
      rendererOff() {},
    },
    '@common/ipcNames': {
      HOTKEY_RENDERER_EVENT_NAME: emptyEventNames,
      WIN_MAIN_RENDERER_EVENT_NAME: winMainEventNames,
      CMMON_EVENT_NAME: emptyEventNames,
    },
    '@common/utils/vueTools': {
      markRaw: value => value,
      toRaw: value => value,
    },
    '@common/hotKey': {
      __esModule: true,
      HOTKEY_PLAYER: hotKeyGroup,
      HOTKEY_COMMON: hotKeyGroup,
      HOTKEY_DESKTOP_LYRIC: hotKeyGroup,
    },
    '@common/constants': {
      APP_EVENT_NAMES: { winMainName: 'main', winLyricName: 'lyric' },
      DATA_KEYS: {},
      DEFAULT_SETTING: {},
    },
  },
)

const testRepository = 'pdone/lx-music-source'
let replaceImplementation
const registeredHandlers = new Map()
const mainRuntime = loadTsModule(
  path.join(root, 'src/main/modules/winMain/rendererEvent/userApi.ts'),
  {
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: winMainEventNames },
    '@common/utils': { log: { error() {} } },
    '@main/modules/userApi/ipcValidation': loadTsModule(path.join(root, 'src/main/modules/userApi/ipcValidation.ts')),
    '@main/modules/userApi/runtimeError': { normalizeRuntimeFailure: error => error },
    '@main/modules/userApi/runtimePool': { getUserApiRuntimePool: () => ({}) },
    '@common/mainIpc': {
      mainOn() {},
      mainHandle(name, handler) {
        registeredHandlers.set(name, handler)
      },
    },
    '@main/modules/userApi': {
      createReplacementFailureApiListCarrier: () => ({}),
      getApiList() {
        return canonicalApiList
      },
      importApi() {},
      takeReplacementFailureApiList(err) {
        return err === rollbackLoadError ? canonicalApiList : undefined
      },
      replaceApisFromGitHub(repository, items) {
        return replaceImplementation(repository, items)
      },
      removeApi() {},
      setApi() {},
      getStatus() {},
      request() {},
      cancelRequest() {},
      setAllowShowUpdateAlert() {},
    },
    '@main/modules/winMain/main': { sendEvent() {} },
  },
)
mainRuntime.default()
const replaceHandler = registeredHandlers.get(replaceEventName)
assert.equal(typeof replaceHandler, 'function')

const invokeMainReplacement = async() => structuredClone(await replaceHandler({
  params: { repository: testRepository, items: [] },
}))

;(async() => {
  const remotePath = 'v260724/online/file.js'
  const serializedInvalidError = {
    message: `GITHUB_INVALID_SCRIPT: ${remotePath}`,
    code: 'GITHUB_INVALID_SCRIPT',
    detail: remotePath,
  }
  rendererResult = { success: false, error: serializedInvalidError }
  await assert.rejects(
    () => rendererRuntime.replaceUserApisFromGitHub(testRepository, []),
    err => {
      assert(err instanceof Error)
      assert.equal(err.message, serializedInvalidError.message)
      assert.equal(err.code, serializedInvalidError.code)
      assert.equal(err.detail, serializedInvalidError.detail)
      assert.equal(Object.prototype.hasOwnProperty.call(err, 'apiList'), false)
      return true
    },
  )

  const successList = [{ id: 'github-source' }]
  const skipped = [{ path: 'invalid.js', reason: 'invalid_metadata' }]
  rendererResult = { success: true, apiList: successList, skipped }
  assert.deepStrictEqual(
    await rendererRuntime.replaceUserApisFromGitHub(testRepository, []),
    { apiList: successList, skipped },
  )

  rendererResult = {
    success: false,
    error: { message: 'simulated replacement close failure' },
  }
  await assert.rejects(
    () => rendererRuntime.replaceUserApisFromGitHub(testRepository, []),
    err => {
      assert.equal(err.message, 'simulated replacement close failure')
      assert.equal(Object.prototype.hasOwnProperty.call(err, 'code'), false)
      assert.equal(Object.prototype.hasOwnProperty.call(err, 'detail'), false)
      assert.equal(Object.prototype.hasOwnProperty.call(err, 'apiList'), false)
      return true
    },
  )

  rendererResult = {
    success: false,
    apiList: canonicalApiList,
    error: { message: rollbackLoadError.message },
  }
  await assert.rejects(
    () => rendererRuntime.replaceUserApisFromGitHub(testRepository, []),
    err => {
      assert.equal(err.message, rollbackLoadError.message)
      assert.deepStrictEqual(err.apiList, canonicalApiList)
      return true
    },
  )

  const invalidError = Object.assign(
    new Error(`${serializedInvalidError.message}\nsecret script contents`),
    {
      code: serializedInvalidError.code,
      detail: serializedInvalidError.detail,
    },
  )
  replaceImplementation = async() => { throw invalidError }
  assert.deepStrictEqual(await invokeMainReplacement(), {
    success: false,
    error: serializedInvalidError,
  })

  replaceImplementation = async() => { throw rollbackLoadError }
  assert.deepStrictEqual(await invokeMainReplacement(), {
    success: false,
    apiList: canonicalApiList,
    error: { message: 'simulated replacement load failure' },
  })

  const longError = Object.assign(new Error('m'.repeat(600)), {
    code: 'c'.repeat(150),
    detail: 'd'.repeat(600),
  })
  replaceImplementation = async() => { throw longError }
  const boundedResult = await invokeMainReplacement()
  assert.equal(boundedResult.error.message.length, 500)
  assert.equal(boundedResult.error.code.length, 100)
  assert.equal(boundedResult.error.detail.length, 500)

  replaceImplementation = async() => ({ apiList: successList, skipped })
  assert.deepStrictEqual(await invokeMainReplacement(), {
    success: true,
    apiList: successList,
    skipped,
  })

  const settingSourceUserApiMap = extractBracedBlock(
    settingSource,
    'userApi.list.map(',
    'setting source user API map',
  )
  assert.match(
    settingSource,
    /import\s*{[^}]*formatGitHubUserApiName[^}]*}\s*from\s*'@common\/utils\/githubUserApi'/,
  )
  assert.match(
    settingSourceUserApiMap,
    /const displayName = formatGitHubUserApiName\(api\.name, api\.remote\)/,
  )
  assert.match(settingSourceUserApiMap, /name:\s*displayName\b/)
  assert.match(settingSourceUserApiMap, /label:\s*`\$\{displayName\}/)

  console.log('GitHub user API IPC wiring tests passed')
})().catch(err => {
  console.error(err)
  process.exitCode = 1
})
