const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const {
    authenticateServiceOrRoles
} = require('../src/middleware/service-auth.middleware');

const {
    authorizeBillingRoles
} = require('../src/middleware/auth.middleware');

const {
    getServiceApiKey
} = require('../src/shared/utils/service-key');

const {
    ALLOWED_ROLES,
    BILLING_ROLES
} = require('../src/shared/constants/user-access');

const TEST_SERVICE_KEY = 'test-service-key-0123456789abcdef';
const TEST_SESSION_SECRET = 'test-session-secret-at-least-32-characters-long';

let originalServiceKey;
let originalSessionSecret;

function createMockResponse() {
    return {
        statusCode: null,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(data) {
            this.body = data;
            return this;
        }
    };
}

function createMockRequest(headers = {}) {
    const normalizedHeaders = Object.fromEntries(
        Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
    );

    return {
        headers: normalizedHeaders,
        get(name) {
            return normalizedHeaders[String(name).toLowerCase()];
        }
    };
}

before(() => {
    originalServiceKey = process.env.LAB_SERVICE_API_KEY;
    originalSessionSecret = process.env.SESSION_SECRET;

    process.env.LAB_SERVICE_API_KEY = TEST_SERVICE_KEY;
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
});

after(() => {
    if (originalServiceKey === undefined) {
        delete process.env.LAB_SERVICE_API_KEY;
    } else {
        process.env.LAB_SERVICE_API_KEY = originalServiceKey;
    }

    if (originalSessionSecret === undefined) {
        delete process.env.SESSION_SECRET;
    } else {
        process.env.SESSION_SECRET = originalSessionSecret;
    }
});

// ==========================================
// 1. SERVICE-TO-SERVICE AUTHENTICATION
// ==========================================

test('accepts a valid subsystem service key', () => {
    const req = createMockRequest({
        'x-service-api-key': TEST_SERVICE_KEY,
        'x-service-name': 'billing'
    });
    const res = createMockResponse();

    let nextCalled = false;

    authenticateServiceOrRoles({
        roles: ['billing_staff', 'billing_admin']
    })(req, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, null);
    assert.equal(req.service.name, 'billing');
    assert.equal(req.service.authenticated, true);
});

test('rejects an invalid subsystem service key', () => {
    const req = createMockRequest({
        'x-service-api-key': 'wrong-service-key'
    });
    const res = createMockResponse();

    let nextCalled = false;

    authenticateServiceOrRoles({
        roles: ['billing_staff']
    })(req, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.success, false);
});

test('falls back to session authentication when no service key is sent', () => {
    const req = createMockRequest({});
    const res = createMockResponse();

    let nextCalled = false;

    authenticateServiceOrRoles({
        roles: ['billing_staff']
    })(req, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
});

// ==========================================
// 2. BILLING ROLE AUTHORIZATION
// ==========================================

test('allows billing roles and the laboratory administrator, rejects other roles', () => {
    for (const role of [...BILLING_ROLES, 'lab_admin']) {
        const res = createMockResponse();
        let nextCalled = false;

        authorizeBillingRoles(...BILLING_ROLES)(
            { user: { id: 'user-id', role } },
            res,
            () => {
                nextCalled = true;
            }
        );

        assert.equal(nextCalled, true, `${role} should be allowed.`);
        assert.equal(res.statusCode, null);
    }

    for (const role of ['lab_technologist', 'requesting_clinician']) {
        const res = createMockResponse();
        let nextCalled = false;

        authorizeBillingRoles(...BILLING_ROLES)(
            { user: { id: 'user-id', role } },
            res,
            () => {
                nextCalled = true;
            }
        );

        assert.equal(nextCalled, false, `${role} should not receive billing access.`);
        assert.equal(res.statusCode, 403);
    }
});

test('rejects billing authorization without an authenticated user', () => {
    const res = createMockResponse();
    let nextCalled = false;

    authorizeBillingRoles(...BILLING_ROLES)({}, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
});

// ==========================================
// 3. SHARED ACCESS CONSTANTS
// ==========================================

test('exposes billing roles through the shared access constants', () => {
    for (const role of BILLING_ROLES) {
        assert.ok(ALLOWED_ROLES.includes(role));
    }
});

// ==========================================
// 4. SERVICE KEY DERIVATION
// ==========================================

test('derives a stable service key from SESSION_SECRET when none is configured', () => {
    delete process.env.LAB_SERVICE_API_KEY;

    const first = getServiceApiKey();
    const second = getServiceApiKey();

    assert.ok(first);
    assert.equal(first, second);
    assert.notEqual(first, TEST_SESSION_SECRET);

    process.env.LAB_SERVICE_API_KEY = TEST_SERVICE_KEY;
});
