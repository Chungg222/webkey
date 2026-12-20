module.exports = {
  apps: [
    {
      name: 'webkey',
      cwd: '/var/www/webkey',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '200M',
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: '3000',
        // CHANGE THIS before going public
        ADMIN_KEY: 'change-this-to-a-strong-secret'
        // Optional:
        // DATA_DIR: '/var/www/webkey/data'
      }
    }
  ]
};
