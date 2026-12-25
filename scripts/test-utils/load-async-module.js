const fs = require('node:fs')
const path = require('node:path')
const babel = require('@babel/core')

/** Runs a module that loads others with `import()`. `requireMock` hands out every module it asks for. */
module.exports = (file, requireMock) => {
  const filename = path.resolve(__dirname, '../..', file)
  const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    presets: [[require.resolve('@babel/preset-typescript'), { allowDeclareFields: true }]],
    plugins: [require.resolve('@babel/plugin-transform-dynamic-import'), require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  const module = { exports: {} }
  // Execute the production module, with module loading as the controlled boundary.
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', code)(requireMock, module, module.exports)
  return module.exports
}
