/**
 * Staging-only load test data seeder & JWT generator.
 * SAFETY GUARD: Refuses to run unless STAGING_ONLY=true and DATABASE_URL is not production.
 *
 * Usage:
 *   STAGING_ONLY=true LOADTEST_USERS=200 node loadtest/seed-and-tokens.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const prisma = require('../prismaClient');
const { JWT_SECRET } = require('../middleware/auth');

function assertStagingOnly() {
  if (process.env.STAGING_ONLY !== 'true') {
    throw new Error('REFUSED: Set STAGING_ONLY=true to confirm you are running against an isolated staging database.');
  }
  const dbUrl = (process.env.DATABASE_URL || '').toLowerCase();
  if (!dbUrl || dbUrl.includes('prod') || process.env.NODE_ENV === 'production') {
    throw new Error('REFUSED: DATABASE_URL or NODE_ENV appears to be production. Never run loadtest seed against production.');
  }
}

async function main() {
  assertStagingOnly();
  const count = Math.min(Math.max(parseInt(process.env.LOADTEST_USERS || '100', 10), 1), 10000);
  const runId = crypto.randomBytes(4).toString('hex');
  const entries = [];

  console.log(`[LoadTest Seed] Seeding ${count} synthetic staging users (runId=${runId})...`);
  for (let i = 0; i < count; i++) {
    const email = `loadtest_${runId}_${i}@staging.invalid`;
    const user = await prisma.user.create({
      data: {
        email,
        emailVerified: true,
        name: `LoadUser${i}`,
        role: 'FREE_USER',
        tokenVersion: 0
      }
    });
    const tagId = `LT${runId.slice(0, 2).toUpperCase()}${String(i).padStart(4, '0')}`;
    const tag = await prisma.tag.create({
      data: {
        ownerId: user.id,
        tagId,
        name: `Staging Vehicle ${i}`,
        status: 'active',
        isActive: true
      }
    });
    const accessToken = jwt.sign(
      { id: user.id, role: user.role, email: user.email, tokenType: 'access', tokenVersion: 0 },
      JWT_SECRET,
      { expiresIn: '2h' }
    );
    entries.push({ userId: user.id, email, tagId: tag.tagId, tagDbId: tag.id, accessToken });
  }

  const outPath = path.join(__dirname, 'tokens.staging.json');
  fs.writeFileSync(outPath, JSON.stringify({ runId, createdAt: new Date().toISOString(), entries }, null, 2));
  console.log(`[LoadTest Seed] Wrote ${entries.length} entries to ${outPath}`);
  await prisma.$disconnect();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(err.message || err);
    try { await prisma.$disconnect(); } catch {}
    process.exit(1);
  });
}

module.exports = { assertStagingOnly };
