const { Queue } = require('bullmq');
const redis = require('./redis');
const reportQueue = new Queue('marketplace-reports', { connection: redis });
module.exports = reportQueue;
