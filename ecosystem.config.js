// Pinned to Node 26 (LTS "Lithium", supported to about April 2029). The AWS SDK behind the
// nightly backup requires Node 22 or later from January 2027; 22 itself leaves support in
// April 2027, so 26 is the one that lasts. Pinned by absolute path because the machine's
// default node (nvm default, and pm2's own node) is shared with other apps on the box and
// may change under us. NODE_BIN is also put first on PATH so `npm run dev` and vite's
// `#!/usr/bin/env node` resolve to the same node.
//
// Changing it: update NODE_BIN here, the two wazeer lines in root's crontab, and
// "engines" in both package.json files. Then `pm2 delete wazeer-backend wazeer-frontend`,
// `pm2 start ecosystem.config.js` and `pm2 save` — a plain restart keeps the old interpreter.
const NODE_BIN = '/root/.nvm/versions/node/v26.14.0/bin';
const PATH = `${NODE_BIN}:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`;

module.exports = {
  apps: [
    {
      name: 'wazeer-backend',
      cwd: '/root/jusail/wazeer/backend',
      script: 'server.js',
      interpreter: `${NODE_BIN}/node`,
      env: {
        NODE_ENV: 'development',
        PATH,
      },
    },
    {
      name: 'wazeer-frontend',
      cwd: '/root/jusail/wazeer/frontend',
      script: `${NODE_BIN}/npm`,
      interpreter: `${NODE_BIN}/node`,
      // A production build, rebuilt on every start. The dev server reloaded everyone's
      // page whenever a phone woke up or the code changed, losing unsaved work.
      args: 'run serve',
      env: {
        VITE_API_PROXY: 'http://localhost:7201',
        PATH,
      },
    },
  ],
};
