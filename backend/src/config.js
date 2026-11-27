require('dotenv').config();
module.exports = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://warehouse:warehouse@localhost:5432/warehouse',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  lockTtl: Number(process.env.PICK_LOCK_TTL_SECONDS || 900),
  marketplaceUrl: process.env.MARKETPLACE_URL || 'http://localhost:4000'
};
