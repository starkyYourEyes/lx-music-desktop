const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { withTestEnvironment } = require('../scripts/run-test-environment')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { verifyPlatformApiCopy } = require('../scripts/test-utils/platform-api-copy')
const { createTestStorageRoot } = require('./storage/helpers/test-storage-root')

const copyDir = path.resolve(__dirname, '../src/common/platform-api')
const removedNeteasePackage = '@neteasecloudmusicapienhanced/api'

const withTempCopy = check => {
  const run = () => {
    const fixture = createTestStorageRoot('platform-api-copy')
    try {
      // Keep the fixture's ownership marker outside the verified tree.
      const dir = path.join(fixture.path, 'copy')
      fs.cpSync(copyDir, dir, { recursive: true })
      check(dir)
      return 0
    } finally {
      fixture.cleanup()
    }
  }
  if (process.env.LX_TEST_STORAGE_ROOT) run()
  else withTestEnvironment(run)
}

test('副本与 manifest 一致', () => {
  const problems = verifyPlatformApiCopy(copyDir)
  assert.deepEqual(problems, [], `src/common/platform-api 由 lx-platform-api 同步生成，不能手改。到 ~/projects/lx-platform-api 修改并提交，再运行 npm run sync:desktop。问题：\n${problems.join('\n')}`)
})

for (const [platform, heading] of [['kugou', 'MIT License'], ['netease', 'The MIT License (MIT)']]) {
  test(`${platform} MIT notice matches the shared source and is included in extraResources`, () => {
    const source = fs.readFileSync(path.join(copyDir, `LICENSE-${platform}.md`), 'utf8')
    const notice = fs.readFileSync(path.resolve(__dirname, `../licenses/${platform}-music-api-MIT.txt`), 'utf8')
    assert.ok(notice.startsWith(heading))
    assert.equal(notice, source.slice(source.indexOf(heading)))
    const buildPack = fs.readFileSync(path.join(__dirname, 'build-pack.js'), 'utf8')
    assert.match(buildPack, /extraResources:\s*\[[^\]]*['"]\.\/licenses['"]/)
  })
}

test('the desktop manifest has no NetEase package dependency', () => {
  const manifest = require('../package.json')
  for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.equal(manifest[section]?.[removedNeteasePackage], undefined, section)
  }
})

test('the main process does not externalize the NetEase package', () => {
  const { externals } = require('./main/webpack.config.base')
  assert.ok(!JSON.stringify(externals).includes(removedNeteasePackage))
})

test('the packager does not copy the NetEase package', () => {
  const buildPack = fs.readFileSync(path.join(__dirname, 'build-pack.js'), 'utf8')
  assert.ok(!buildPack.includes(removedNeteasePackage))
})

test('only the synced licence and public key attribution mention the NetEase package in src', () => {
  const src = path.resolve(__dirname, '../src')
  const references = []
  for (const entry of fs.readdirSync(src, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = path.join(entry.parentPath, entry.name)
    let text = fs.readFileSync(file, 'utf8')
    if (file == path.join(copyDir, 'LICENSE-netease.md')) text = text.replace(`\`${removedNeteasePackage}\``, '')
    if (file == path.join(copyDir, 'netease/crypto.ts')) text = text.replace(`// 从 ${removedNeteasePackage} 4.33.0 的 weapi 公钥导出。`, '')
    if (text.includes(removedNeteasePackage)) references.push(path.relative(src, file))
  }
  assert.deepEqual(references, [])
})

test('能发现 README.md 改了一个字', () => withTempCopy(dir => {
  const file = path.join(dir, 'README.md')
  const text = fs.readFileSync(file, 'utf8')
  fs.writeFileSync(file, text.replace(/^./u, char => char == '本' ? '此' : '本'))
  assert.deepEqual(verifyPlatformApiCopy(dir), ['内容被改：README.md'])
}))

test('能发现改过、多出、缺少的文件和 dirty', () => withTempCopy(dir => {
  const file = path.join(dir, 'qq/auth.ts')
  fs.appendFileSync(file, '\n// changed\n')
  assert.deepEqual(verifyPlatformApiCopy(dir), ['内容被改：qq/auth.ts'])
  fs.unlinkSync(file)
  assert.deepEqual(verifyPlatformApiCopy(dir), ['缺少文件：qq/auth.ts'])
  fs.copyFileSync(path.join(copyDir, 'qq/auth.ts'), file)

  const extra = path.join(dir, 'qq/extra.ts')
  fs.writeFileSync(extra, '')
  assert.deepEqual(verifyPlatformApiCopy(dir), ['多出文件：qq/extra.ts'])
  fs.unlinkSync(extra)

  const manifestPath = path.join(dir, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, dirty: true }))
  assert.deepEqual(verifyPlatformApiCopy(dir), ['副本是带着未提交改动同步的（dirty）'])
  fs.unlinkSync(manifestPath)
  assert.deepEqual(verifyPlatformApiCopy(dir), ['找不到 manifest.json'])
}))

test('指向目录的符号链接只报一次内容被改', () => {
  for (const relative of ['runtime.ts', 'manifest.json']) {
    withTempCopy(dir => {
      const file = path.join(dir, relative)
      fs.unlinkSync(file)
      fs.symlinkSync(path.join(dir, 'qq'), file, process.platform == 'win32' ? 'junction' : 'dir')
      assert.deepEqual(verifyPlatformApiCopy(dir), [`内容被改：${relative}`])
    })
  }
})

test('manifest.json 不是合法 JSON 时报格式不对', () => withTempCopy(dir => {
  fs.writeFileSync(path.join(dir, 'manifest.json'), '{')
  assert.deepEqual(verifyPlatformApiCopy(dir), ['manifest.json 格式不对'])
}))

test('manifest.json 的 files 不是普通对象时报格式不对', () => withTempCopy(dir => {
  for (const files of [null, [], 'invalid', 1, false, undefined]) {
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ files }))
    assert.deepEqual(verifyPlatformApiCopy(dir), ['manifest.json 格式不对'])
  }
}))

test('platformRuntime.ts 注入了 md5、sha256Hex、randomInt', () => {
  const calls = []
  loadTsModule(path.resolve(__dirname, '../src/main/modules/platformRuntime.ts'), {
    '@common/platform-api/runtime': { configurePlatformRuntime: runtime => calls.push(runtime) },
  })
  assert.equal(calls.length, 1)
  const { md5, sha256Hex, randomInt } = calls[0]
  assert.equal(md5('abc'), '900150983cd24fb0d6963f7d28e17f72')
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(randomInt(1), 0)
})

test('qqMusic/index.ts 的第一条 import 是 ../platformRuntime', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/main/modules/qqMusic/index.ts'), 'utf8')
  assert.equal(source.match(/^\s*import\b.*/m)?.[0].trim(), "import '../platformRuntime'")
})
