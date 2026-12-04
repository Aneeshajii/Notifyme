/**
 * Production startup wrapper for ringme-backend.
 * Runs `prisma migrate deploy` before launching `index.js`.
 * If DIRECT_URL is not yet configured in the environment, falls back to DATABASE_URL
 * with a warning so deployments never crash before DIRECT_URL is added.
 */
const { spawnSync } = require('child_process');
const path = require('path');

const backendDir = path.resolve(__dirname, '..');
const env = { ...process.env };

if (!env.DIRECT_URL && env.DATABASE_URL) {
  console.warn(
    '[Startup] WARNING: DIRECT_URL is not set; falling back to DATABASE_URL for prisma migrate deploy. ' +
    'Set DIRECT_URL to your unpooled Postgres URL in production for reliable migrations.'
  );
  env.DIRECT_URL = env.DATABASE_URL;
}

const isWin = process.platform === 'win32';
const prismaBin = path.join(backendDir, 'node_modules', '.bin', isWin ? 'prisma.cmd' : 'prisma');

const migrate = spawnSync(prismaBin, ['migrate', 'deploy'], {
  cwd: backendDir,
  env,
  stdio: 'inherit',
  shell: isWin
});

if (migrate.status !== 0) {
  console.error(`[Startup] prisma migrate deploy failed with exit code ${migrate.status}. Aborting startup.`);
  process.exit(migrate.status || 1);
}

require(path.join(backendDir, 'index.js'));
