/**
 * pm2 process file (pm2 is installed globally on the server: npm i -g pm2).
 * Run `npm run build` first, then `pm2 start ecosystem.config.cjs`.
 */
module.exports = {
  apps: [
    {
      name: "arslashplace",
      // tsx runs server.ts directly. "none" makes pm2 execute the script
      // itself instead of passing it to node.
      script: "node_modules/.bin/tsx",
      args: "server.ts",
      interpreter: "none",
      env: {
        NODE_ENV: "production",
        // Only Caddy on the same machine talks to it.
        HOST: "127.0.0.1",
        PORT: "3000",
        // Caddy sets X-Forwarded-For.
        TRUST_PROXY: "1",
      },
    },
  ],
};
