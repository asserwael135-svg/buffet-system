const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'production',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  sessionTtlHours: Math.max(1, parseInt(process.env.SESSION_TTL_HOURS || '168', 10)),
  sessionCookieName: 'buffet_sid',
  uploadDir: path.join(__dirname, 'uploads'),
  db: {
    server: process.env.DB_SERVER || 'localhost',
    database: process.env.DB_NAME || 'BuffetDB',
    user: process.env.DB_USER || 'sa',
    password: process.env.DB_PASSWORD || '',
    port: process.env.DB_INSTANCE ? undefined : parseInt(process.env.DB_PORT || '1433', 10),
    options: {
      instanceName: process.env.DB_INSTANCE || undefined,
      encrypt: process.env.DB_ENCRYPT === 'true',
      trustServerCertificate: process.env.DB_TRUST_CERT !== 'false',
      enableArithAbort: true
    },
    pool: {
      max: 20,
      min: 2,
      idleTimeoutMillis: 30000
    },
    connectionTimeout: 15000,
    requestTimeout: 15000
  },
  seed: {
    superAdminFp: process.env.SEED_SUPER_ADMIN_FP || '000',
    superAdminPass: process.env.SEED_SUPER_ADMIN_PASS || 'ChangeMe@000',
    managerFp: process.env.SEED_MANAGER_FP || '111',
    managerPass: process.env.SEED_MANAGER_PASS || 'ChangeMe@111'
  }
};

module.exports = config;
