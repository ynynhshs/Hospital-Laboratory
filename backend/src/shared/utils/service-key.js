// ==========================================
// MEDILINK
// SUBSYSTEM SERVICE-TO-SERVICE AUTHENTICATION
// ==========================================
// Subsystem APIs authenticate each other with a shared service key sent in
// the x-service-api-key header. The key is configured through
// LAB_SERVICE_API_KEY. When that variable is not set, a stable key is
// derived from the existing SESSION_SECRET so local development works
// without storing a second secret. The key is never sent to the browser.

const crypto = require('node:crypto');

const SERVICE_KEY_CONTEXT = 'medilink-subsystem-service-key-v1';

function getServiceApiKey() {
    const configuredKey = (process.env.LAB_SERVICE_API_KEY || '').trim();

    if (configuredKey) {
        return configuredKey;
    }

    const sessionSecret = (process.env.SESSION_SECRET || '').trim();

    if (!sessionSecret) {
        return null;
    }

    return crypto
        .createHmac('sha256', sessionSecret)
        .update(SERVICE_KEY_CONTEXT)
        .digest('hex');
}

// Constant-time comparison to avoid leaking the key through timing.
function secureCompare(provided, expected) {
    if (typeof provided !== 'string' || typeof expected !== 'string') {
        return false;
    }

    const providedBuffer = Buffer.from(provided, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');

    if (providedBuffer.length !== expectedBuffer.length) {
        return false;
    }

    return crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

module.exports = {
    getServiceApiKey,
    secureCompare
};
