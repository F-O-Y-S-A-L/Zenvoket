"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadConfig = loadConfig;
function loadConfig(env) {
    if (env === void 0) { env = process.env; }
    var requiredInProd = ['MONGODB_URI', 'REDIS_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'API_KEY_PEPPER', 'SIGNING_MASTER_KEY'];
    if (env.NODE_ENV === 'production') {
        for (var _i = 0, requiredInProd_1 = requiredInProd; _i < requiredInProd_1.length; _i++) {
            var key = requiredInProd_1[_i];
            if (!env[key])
                throw new Error("Missing required production environment variable: ".concat(key));
        }
    }
    return {
        nodeEnv: env.NODE_ENV || 'development',
        port: Number(env.PORT || 4000),
        mongodbUri: env.MONGODB_URI || 'mongodb://localhost:27017/hookrelay?replicaSet=rs0',
        mongodbDbName: env.MONGODB_DB_NAME || 'hookrelay',
        redisUrl: env.REDIS_URL || 'redis://localhost:6379',
        jwtAccessSecret: env.JWT_ACCESS_SECRET || '',
        jwtRefreshSecret: env.JWT_REFRESH_SECRET || '',
        apiKeyPepper: env.API_KEY_PEPPER || '',
        signingMasterKey: env.SIGNING_MASTER_KEY || '',
        signingKeyVersion: env.SIGNING_KEY_VERSION || 'v1',
        allowHttpWebhooks: env.ALLOW_HTTP_WEBHOOKS === 'true',
        defaultTimeoutMs: Number(env.WEBHOOK_DEFAULT_TIMEOUT_MS || 5000),
        maxAttempts: Number(env.WEBHOOK_MAX_ATTEMPTS || 5),
        maxPayloadBytes: Number(env.WEBHOOK_MAX_PAYLOAD_BYTES || 262144),
        retentionDays: Number(env.DATA_RETENTION_DAYS || 30),
    };
}
