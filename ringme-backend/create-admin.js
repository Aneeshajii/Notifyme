require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_ADMIN_SEED !== 'true') {
    throw new Error('Refusing to run create-admin in production without ALLOW_ADMIN_SEED=true.');
  }

  const email = (process.env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD || '';
  const forceReset = process.argv.includes('--force-reset');

  if (!email || password.length < 12) {
    throw new Error(
      'SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (min 12 chars) environment variables are required.'
    );
  }

  const hashedPassword = await argon2.hash(password);
  const existingAdmin = await prisma.user.findUnique({ where: { email } });

  if (existingAdmin) {
    if (!forceReset) {
      console.log(`Admin ${email} already exists; skipping update (pass --force-reset to reset password).`);
      return;
    }
    await prisma.user.update({
      where: { email },
      data: { role: 'MASTER_ADMIN', password: hashedPassword }
    });
    console.log(`Admin user updated for ${email} (--force-reset).`);
  } else {
    await prisma.user.create({
      data: {
        email,
        name: 'Master',
        lastName: 'Admin',
        password: hashedPassword,
        role: 'MASTER_ADMIN'
      }
    });
    console.log(`Admin user created for ${email}.`);
  }
}

main()
  .catch(e => {
    console.error(e.message || e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
