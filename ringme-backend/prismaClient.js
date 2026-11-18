const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  errorFormat: 'minimal',
});

// Gracefully close connection pool on process termination to prevent connection leaks
const handleShutdown = async () => {
  try {
    await prisma.$disconnect();
  } catch {}
};

process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);

module.exports = prisma;
