require('dotenv').config();
const { neon } = require('@neondatabase/serverless');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL environment variable is required to run seed_neon.js.');
}

const sql = neon(process.env.DATABASE_URL);

async function main() {
  await sql`
    INSERT INTO "SubscriptionPlan" (id, name, price, "maxQrCodes", benefits, "isActive", "createdAt", "updatedAt")
    VALUES
    ('cll123456789', 'Basic', 0, 1, '["1 QR Code Allowed", "Basic Support"]', true, NOW(), NOW()),
    ('cll123456790', 'Standard', 99, 5, '["5 QR Codes Allowed", "Priority Support", "Custom Tags"]', true, NOW(), NOW()),
    ('cll123456791', 'Premium', 199, 20, '["20 QR Codes Allowed", "24/7 Support", "Analytics"]', true, NOW(), NOW())
    ON CONFLICT DO NOTHING;
  `;
  console.log('Seeded via HTTP!');
}

main().catch(console.error);
