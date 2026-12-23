/*
 * The end-to-end tests boot the whole app against their own database
 * (dropped afterwards), never the one in apps/backend/.env. Process env wins
 * over .env, so these apply before AppModule loads its configuration.
 */
const host = process.env.E2E_MONGO_HOST ?? '127.0.0.1:27017';
process.env.DATABASE_URL = `mongodb://${host}/rolefit-e2e`;
process.env.JWT_SECRET = 'e2e-jwt-secret';
process.env.ENCRYPTION_KEY = 'e2e-encryption-key';
process.env.NODE_ENV = 'test';
