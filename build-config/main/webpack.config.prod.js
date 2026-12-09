const path = require('path')
const { merge } = require('webpack-merge')
const webpack = require('webpack')
const CopyWebpackPlugin = require('copy-webpack-plugin')
const TerserPlugin = require('terser-webpack-plugin')

const baseConfig = require('./webpack.config.base')

// const { dependencies } = require('../../package.json')

// const buildConfig = require('../webpack-build-config')

// The main process keeps every loaded script's source text in V8 for its whole life, and these
// chunks contain Chinese text, so V8 stores them as UTF-16: ~8.5 MiB for main + the DB worker.
// Minified with non-ASCII escaped it is ~2.6 MiB. Function and class names are kept for log stack
// traces; the emitted source maps (not loaded at runtime) map line/column back to the sources.
// Tests that instrument the bundle's webpack output build it unminified with LX_MAIN_UNMINIFIED=1.
const minifyMain = process.env.LX_MAIN_UNMINIFIED != '1'


module.exports = merge(baseConfig, {
  mode: 'production',
  devtool: minifyMain ? 'source-map' : false,
  entry: {
    main: path.join(__dirname, '../../src/main/index.ts'),
    // 'dbService.worker': path.join(__dirname, '../../src/main/worker/dbService/index.ts'),
  },
  node: {
    __dirname: false,
    __filename: false,
  },
  plugins: [
    new CopyWebpackPlugin({
      patterns: [
        {
          from: path.join(__dirname, '../../src/main/modules/userApi/renderer/user-api.html'),
          to: path.join(__dirname, '../../dist/userApi/renderer/user-api.html'),
        },
        {
          from: path.join(__dirname, '../../src/common/theme/images/*').replace(/\\/g, '/'),
          to: path.join(__dirname, '../../dist/theme_images/[name][ext]'),
        },
      ],
    }),
    new webpack.DefinePlugin({
      'process.env.NODE_ENV': JSON.stringify('production'),
    }),
  ],
  performance: {
    maxEntrypointSize: 1024 * 1024 * 10,
    maxAssetSize: 1024 * 1024 * 20,
  },
  optimization: {
    minimize: minifyMain,
    minimizer: [
      new TerserPlugin({
        terserOptions: {
          keep_classnames: true,
          keep_fnames: true,
          format: { ascii_only: true, comments: false },
        },
      }),
    ],
  },
})
