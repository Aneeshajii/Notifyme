require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_ADMIN_SEED !== 'true') {
    throw new Error('Refusing to run seedAdmin in production without ALLOW_ADMIN_SEED=true.');
  }

  const email = (process.env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
  const rawPassword = process.env.SEED_ADMIN_PASSWORD || '';
  const forceReset = process.argv.includes('--force-reset');

  if (!email || rawPassword.length < 12) {
    throw new Error(
      'SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (min 12 chars) environment variables are required.'
    );
  }

  const password = await argon2.hash(rawPassword);
  const existingAdmin = await prisma.user.findUnique({ where: { email } });

  if (!existingAdmin) {
    await prisma.user.create({
      data: {
        name: 'Master',
        lastName: 'Admin',
        email,
        password,
        role: 'MASTER_ADMIN'
      }
    });
    console.log(`Master Admin created for ${email}.`);
  } else if (forceReset) {
    await prisma.user.update({
      where: { email },
      data: {
        role: 'MASTER_ADMIN',
        password
      }
    });
    console.log(`Master Admin password reset for ${email} (--force-reset).`);
  } else {
    console.log(`Admin ${email} already exists; skipping password overwrite (pass --force-reset to override).`);
  }
}

main()
  .catch(e => {
    console.error(e.message || e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
