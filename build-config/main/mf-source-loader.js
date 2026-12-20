// Bundle browser libraries for QuickJS at build time. The worker receives source text only.
const { buildSync } = require('esbuild')

module.exports = function() {
  const result = buildSync({
    entryPoints: [this.resourcePath],
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    target: 'es2020',
    minify: true,
    write: false,
    metafile: true,
  })
  for (const file of Object.keys(result.metafile.inputs)) this.addDependency(require('node:path').resolve(file))
  return result.outputFiles[0].text
}
