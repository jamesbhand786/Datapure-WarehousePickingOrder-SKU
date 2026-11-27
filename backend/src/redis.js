const Redis = require('ioredis');
const { redisUrl } = require('./config');
const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
module.exports = redis;
