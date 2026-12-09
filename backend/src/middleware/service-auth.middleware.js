const { requireAuth, authorizeRoles } = require('./auth.middleware');
const { getServiceApiKey, secureCompare } = require('../shared/utils/service-key');

// ==========================================
// MEDILINK
// SUBSYSTEM SERVICE AUTHENTICATION
// ==========================================
// Allows either:
//   1. Another MediLink subsystem authenticating with the shared service key
//      (x-service-api-key header), or
//   2. An authenticated MediLink user whose role is in `roles`.
//
// If a service key is supplied, it must be valid. An invalid key never falls
// back to session authentication.

function getHeader(req, name) {
    if (req && typeof req.get === 'function') {
        return req.get(name);
    }

    const headers = req?.headers || {};
    return headers[name] || headers[name.toLowerCase()] || undefined;
}

function authenticateServiceOrRoles(options = {}) {
    const roles = Array.isArray(options.roles) ? options.roles : [];
    const defaultServiceName = options.serviceName || 'subsystem';

    return (req, res, next) => {
        const providedKey = getHeader(req, 'x-service-api-key');

        if (providedKey) {
            const expectedKey = getServiceApiKey();

            if (!expectedKey || !secureCompare(providedKey, expectedKey)) {
                return res.status(401).json({
                    success: false,
                    message: 'Invalid service credentials.'
                });
            }

            req.service = {
                name: getHeader(req, 'x-service-name') || defaultServiceName,
                authenticated: true
            };

            return next();
        }

        return requireAuth(req, res, (error) => {
            if (error) {
                return next(error);
            }

            return authorizeRoles(...roles)(req, res, next);
        });
    };
}

module.exports = { authenticateServiceOrRoles };
