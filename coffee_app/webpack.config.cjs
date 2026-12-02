const path = require('path')
const fs = require('fs')
const webpack = require('webpack')
const HtmlWebpackPlugin = require('html-webpack-plugin')
const CopyWebpackPlugin = require('copy-webpack-plugin')
const dotenv = require('dotenv')

const envKeys = [
  'APP_MODE',
  'CHAT_ENABLED',
  'ESPRESSO_MACHINE_LABEL',
  'GRINDER_LABEL',
  'DEFAULT_DOSE_G',
  'DEFAULT_GRIND',
  'DEFAULT_BASKET',
  'DEFAULT_PAPER',
  'DEFAULT_TEMP',
  'DEFAULT_PUCK_SCREEN',
  'PRIVY_APP_ID',
  'PRIVY_CLIENT_ID',
  'API_BASE_URL',
  'DISABLE_DEV_WORKOUT',
  'DEV_PREVIEW_WORKOUT',
  'APP_VERSION',
  'BUILD_TIME',
  'VERCEL_ENV',
  'VERCEL_GIT_COMMIT_SHA',
  'VERCEL_GIT_COMMIT_TIMESTAMP',
  'VERCEL_GIT_COMMIT_REF',
]

// Sign-in is Google and email only. Privy bundles wallet SDKs for features we never enable, and bootstrap.tsx turns
// external wallets off so nothing calls into them. Drop these aliases and that flag together if wallet login is ever wanted.
const unusedWalletPackages = [
  '@coinbase/wallet-sdk',
  '@walletconnect/ethereum-provider',
  '@walletconnect/universal-provider',
  '@solana/kit',
  '@solana-program/system',
  '@solana-program/token',
  '@solana-program/token-2022',
  '@solana-program/memo',
  '@solana-program/compute-budget',
]

const perBuildKeys = ['APP_VERSION', 'BUILD_TIME', 'VERCEL_GIT_COMMIT_SHA', 'VERCEL_GIT_COMMIT_TIMESTAMP', 'VERCEL_GIT_COMMIT_REF']

const originOf = (value) => {
  try { return new URL(value).origin } catch { return '' }
}

const parseEnvFile = (filename) => {
  const envPath = path.resolve(__dirname, filename)
  if (!fs.existsSync(envPath)) return {}
  return dotenv.parse(fs.readFileSync(envPath))
}

const loadEnv = () => {
  const parsed = {
    ...parseEnvFile('../.env'),
    ...parseEnvFile('.env'),
    ...parseEnvFile('.env.local'),
    ...process.env,
  }
  return envKeys.reduce((acc, key) => {
    const value = parsed[key] ?? ''
    acc[key] = value
    return acc
  }, {})
}

module.exports = (_env, argv) => {
  const mode = argv.mode || 'development'
  const env = { ...loadEnv(), NODE_ENV: mode }
  // On Vercel, vercel.json proxies /device/* so the session cookie is set by the app's own origin; elsewhere device calls go to the API like the rest.
  if (process.env.VERCEL) env.DEVICE_BASE_URL = ''
  if (!env.BUILD_TIME) {
    env.BUILD_TIME = new Date().toISOString()
  }
  const serviceWorkerBuildId = [
    env.VERCEL_GIT_COMMIT_SHA || env.APP_VERSION || 'build',
    env.BUILD_TIME,
  ].join('-').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)

  return {
    mode,
    entry: path.resolve(__dirname, 'src', env.APP_MODE === 'selfhost' ? 'bootstrap.selfhost.tsx' : 'bootstrap.tsx'),
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: mode === 'production' ? 'assets/[name].[contenthash].js' : 'assets/[name].js',
      publicPath: '/',
      clean: true,
    },
    devtool: mode === 'production' ? 'source-map' : 'eval-cheap-module-source-map',
    resolve: {
      extensions: ['.tsx', '.ts', '.js'],
      alias: {
        '@farcaster/mini-app-solana': false,
        ...Object.fromEntries(unusedWalletPackages.map((name) => [name, false])),
      },
    },
    target: ['web', 'es2020'],
    // Dependencies and the webpack runtime get their own long-lived files, so a deploy only re-downloads the small app chunk.
    optimization: mode === 'production' ? {
      runtimeChunk: 'single',
      splitChunks: {
        cacheGroups: {
          vendor: { test: /[\\/]node_modules[\\/]/, name: 'vendor', chunks: 'initial', enforce: true },
        },
      },
    } : {},
    module: {
      rules: [
        { test: /\.html$/, include: path.resolve(__dirname, 'src'), type: 'asset/source' },
        {
          test: /\.tsx?$/,
          use: {
            loader: 'ts-loader',
            options: {
              transpileOnly: true,
            },
          },
          exclude: /node_modules/,
        },
        {
          test: /\.css$/,
          use: ['style-loader', 'css-loader'],
        },
        {
          test: /\.(png|jpg|jpeg|gif|svg|mp3)$/i,
          type: 'asset/resource',
          generator: {
            filename: 'assets/[name][ext]',
          },
        },
      ],
    },
    plugins: [
      new HtmlWebpackPlugin({
        template: path.resolve(__dirname, 'public', 'index.html'),
        // Open the sign-in and API connections while the bundle downloads.
        templateParameters: {
          preconnect: [env.APP_MODE === 'selfhost' ? '' : 'https://auth.privy.io', originOf(env.API_BASE_URL)].filter(Boolean),
          startup: fs.readFileSync(path.resolve(__dirname, 'src/components/startup.html'), 'utf8'),
        },
      }),
      new CopyWebpackPlugin({
        patterns: [
          {
            from: path.resolve(__dirname, 'public', 'sw.js'),
            to: path.resolve(__dirname, 'dist', 'sw.js'),
            transform: (content) => Buffer.from(
              content.toString().replace('__COFFEE_BUILD_ID__', serviceWorkerBuildId)
            ),
          },
          {
            from: path.resolve(__dirname, 'public'),
            noErrorOnMissing: true,
            to: path.resolve(__dirname, 'dist'),
            globOptions: {
              ignore: ['**/index.html', '**/sw.js'],
            },
          },
        ],
      }),
      new webpack.DefinePlugin({
        // Libraries read process.env as a whole object. Keeping per-build values out of it keeps the vendor chunk's hash stable across deploys.
        'process.env': JSON.stringify(Object.fromEntries(Object.entries(env).filter(([key]) => !perBuildKeys.includes(key)))),
        ...Object.fromEntries(perBuildKeys.map(key => [`process.env.${key}`, JSON.stringify(env[key])])),
      }),
    ],
    devServer: {
      static: {
        directory: path.resolve(__dirname, 'public'),
      },
      allowedHosts: 'all',
      historyApiFallback: true,
      port: 5176,
      host: '::',
      hot: true,
    },
  }
}
