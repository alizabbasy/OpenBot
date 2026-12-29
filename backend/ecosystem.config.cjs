// pm2 process definition, used INSIDE the backend container (pm2-runtime).
module.exports = {
  apps: [
    {
      name: "rastabot-demo-api",
      script: "dist/server.js",
      instances: 1,
      exec_mode: "fork",
      env: { PORT: 4000 },
      max_memory_restart: "256M",
      autorestart: true,
      time: true,
    },
  ],
};