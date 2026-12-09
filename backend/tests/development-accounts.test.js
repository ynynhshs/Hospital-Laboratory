const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../src/modules/core/user.model');
const {
    authenticateUser
} = require('../src/modules/auth/auth.service');
const {
    ACCOUNT_SPECS,
    createDevelopmentAccounts
} = require('../scripts/create-dev-accounts');

const VERIFIER_ENV = {
    LAB_VERIFIER_USERNAME: 'labverifier_dev',
    LAB_VERIFIER_EMAIL: 'labverifier_dev@example.com',
    LAB_VERIFIER_PASSWORD: 'Practice123',
    LAB_VERIFIER_FIRST_NAME: 'Development',
    LAB_VERIFIER_LAST_NAME: 'Verifier'
};

let mongoServer;
let verifierSpec;

function setVerifierEnv(overrides = {}) {
    Object.entries({ ...VERIFIER_ENV, ...overrides }).forEach(([key, value]) => {
        process.env[key] = value;
    });
}

before(async () => {
    mongoServer = await MongoMemoryServer.create();

    await mongoose.connect(mongoServer.getUri(), {
        dbName: 'medilink_dev_accounts_test'
    });

    await User.init();

    setVerifierEnv();

    verifierSpec = ACCOUNT_SPECS.find(
        (spec) => spec.role === 'result_verifier'
    );
});

beforeEach(async () => {
    await User.deleteMany({});
});

after(async () => {
    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// 1. ACCOUNT CREATION
// ==========================================

test('creates the development Result Verifier account in the shared users collection', async () => {
    const { created } = await createDevelopmentAccounts({
        accountSpecs: [verifierSpec],
        log: () => {}
    });

    assert.equal(created.length, 1);
    assert.equal(User.collection.name, 'users');

    const user = await User.findOne({ username: 'labverifier_dev' });

    assert.ok(user);
    assert.equal(user.role, 'result_verifier');
    assert.equal(user.status, 'Active');
    assert.equal(user.firstName, 'Development');
    assert.equal(user.lastName, 'Verifier');
});

// ==========================================
// 2. IDEMPOTENCY
// ==========================================

test('running the seed process repeatedly does not create duplicate accounts', async () => {
    await createDevelopmentAccounts({ accountSpecs: [verifierSpec], log: () => {} });

    const secondRun = await createDevelopmentAccounts({
        accountSpecs: [verifierSpec],
        log: () => {}
    });

    assert.equal(secondRun.created.length, 0);
    assert.equal(secondRun.skipped.length, 1);
    assert.equal(await User.countDocuments({ username: 'labverifier_dev' }), 1);
});

// ==========================================
// 3. PASSWORD SECURITY
// ==========================================

test('stores the password as an Argon2id hash and never as plain text', async () => {
    await createDevelopmentAccounts({ accountSpecs: [verifierSpec], log: () => {} });

    const user = await User
        .findOne({ username: 'labverifier_dev' })
        .select('+passwordHash');

    assert.ok(user.passwordHash.startsWith('$argon2id$'));
    assert.notEqual(user.passwordHash, VERIFIER_ENV.LAB_VERIFIER_PASSWORD);
});

// ==========================================
// 4. LOGIN AND ROLE
// ==========================================

test('the Result Verifier account can log in and has the exact result_verifier role', async () => {
    await createDevelopmentAccounts({ accountSpecs: [verifierSpec], log: () => {} });

    const authenticated = await authenticateUser(
        VERIFIER_ENV.LAB_VERIFIER_USERNAME,
        VERIFIER_ENV.LAB_VERIFIER_PASSWORD
    );

    assert.equal(authenticated.role, 'result_verifier');
    assert.equal(authenticated.username, 'labverifier_dev');
    assert.equal(authenticated.passwordHash, undefined);

    await assert.rejects(
        authenticateUser(
            VERIFIER_ENV.LAB_VERIFIER_USERNAME,
            'WrongPassword123'
        )
    );
});

// ==========================================
// 5. EXISTING ACCOUNTS ARE NEVER MODIFIED
// ==========================================

test('rerunning the seed leaves an existing account completely unchanged', async () => {
    await createDevelopmentAccounts({ accountSpecs: [verifierSpec], log: () => {} });

    const before = await User
        .findOne({ username: 'labverifier_dev' })
        .select('+passwordHash')
        .lean();

    // Change the configured password: the existing account must still win.
    setVerifierEnv({ LAB_VERIFIER_PASSWORD: 'DifferentPassword456' });

    try {
        await createDevelopmentAccounts({ accountSpecs: [verifierSpec], log: () => {} });
    } finally {
        setVerifierEnv();
    }

    const after = await User
        .findOne({ username: 'labverifier_dev' })
        .select('+passwordHash')
        .lean();

    assert.equal(after.passwordHash, before.passwordHash);
    assert.equal(after.role, before.role);
    assert.equal(after.status, before.status);
    assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime());
});
