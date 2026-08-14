// PM2 process manager config. Keeps the app running and restarts it on crash
// or server reboot.  Usage:
//   pm2 start ecosystem.config.js
//   pm2 save && pm2 startup   (to survive reboots)
module.exports = {
  apps: [
    {
      name: 'whatsappmsg',
      script: 'server.js',
      instances: 1, // MUST stay 1 — the WhatsApp session is a single browser.
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '600M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
