const base = {
  cwd: require('node:path').resolve(__dirname, '..'),
  node_args: '--env-file=.env',
  env: {
    NODE_ENV: 'production',
    API_HOST: '127.0.0.1',
    PORT: '8180',
    SERVE_UI: '1',
  },
  instances: 1,
  autorestart: true,
  restart_delay: 4000,
}

module.exports = {
  apps: [
    { ...base, name: 'website2video-api', script: 'server/app.ts', interpreter: process.execPath },
    { ...base, name: 'website2video-worker', script: 'server/worker.ts', interpreter: process.execPath },
  ],
}
