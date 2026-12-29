// pm2 process definition, used INSIDE the backend container (pm2-runtime).
// Logs go to stdout/stderr so Docker's json-file driver handles rotation
// (max-size/max-file configured in docker-compose.yml).
module.exports = {
  apps: [
    {
      name: "rastabot-demo-api",
      script: "dist/server.js",
      instances: 1,
      exec_mode: "fork",
      env: { PORT: 4000, NODE_ENV: "production" },
      max_memory_restart: "200M",
      autorestart: true,
      time: true,
      // No pm2 log files: stream to container stdout for log rotation.
      out_file: "/dev/null",
      error_file: "/dev/null",
      merge_logs: true,
    },
  ],
};