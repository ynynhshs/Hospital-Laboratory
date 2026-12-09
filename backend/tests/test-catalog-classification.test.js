const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const TestCatalog = require('../src/modules/test-catalog/test-catalog.model');
const LaboratoryTestPrice = require('../src/modules/lab-pricing/laboratory-test-price.model');

const {
    createTest,
    updateTest
} = require('../src/modules/test-catalog/test-catalog.service');

let mongoServer;
let adminUser;

function validTestData(overrides = {}) {
    return {
        testName: 'Routine Urinalysis',
        category: 'Urinalysis',
        specimenType: 'Midstream Urine',
        testingMethod: 'Dipstick with Microscopy',
        turnaroundTime: '1 hour',
        status: 'active',
        ...overrides
    };
}

async function expectAppError(operation, expectedStatusCode) {
    await assert.rejects(operation, (error) => {
        assert.equal(error.statusCode, expectedStatusCode);
        assert.equal(error.isOperational, true);
        return true;
    });
}

before(async () => {
    mongoServer = await MongoMemoryServer.create();

    await mongoose.connect(mongoServer.getUri(), {
        dbName: 'medilink_test_catalog_classification_test'
    });

    await Promise.all([
        TestCatalog.init(),
        LaboratoryTestPrice.init()
    ]);

    adminUser = {
        _id: new mongoose.Types.ObjectId(),
        username: 'lab_admin',
        role: 'lab_admin'
    };
});

beforeEach(async () => {
    await Promise.all([
        TestCatalog.deleteMany({}),
        LaboratoryTestPrice.deleteMany({})
    ]);
});

after(async () => {
    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// 1. NAME / CATEGORY / SPECIMEN VALIDATION
// ==========================================

test('accepts a matching test name and category-specific specimen type', async () => {
    const testDoc = await createTest(
        validTestData({
            specimenType: 'midstream urine'
        }),
        adminUser
    );

    assert.equal(testDoc.category, 'Urinalysis');
    assert.equal(testDoc.specimenType, 'Midstream Urine');
});

test('rejects a test name unrelated to the selected category', async () => {
    await expectAppError(
        createTest(
            validTestData({
                testName: 'Complete Blood Count',
                category: 'Urinalysis'
            }),
            adminUser
        ),
        400
    );

    assert.equal(await TestCatalog.countDocuments({}), 0);
});

test('rejects a specimen type that does not belong to the category', async () => {
    await expectAppError(
        createTest(
            validTestData({
                specimenType: 'Serum'
            }),
            adminUser
        ),
        400
    );

    assert.equal(await TestCatalog.countDocuments({}), 0);
});

test('rejects an unsupported category', async () => {
    await expectAppError(
        createTest(
            validTestData({
                category: 'Cardiology'
            }),
            adminUser
        ),
        400
    );
});

// ==========================================
// 2. PRICE ENTRY
// ==========================================

test('stores an entered price as a configured price', async () => {
    const testDoc = await createTest(
        validTestData({ priceCentavos: 45000 }),
        adminUser
    );

    const price = await LaboratoryTestPrice.findOne({
        test: testDoc._id,
        status: 'active'
    });

    assert.ok(price);
    assert.equal(price.priceCentavos, 45000);
    assert.equal(price.isDemonstration, false);
    assert.equal(price.version, 1);
    assert.equal(price.currency, 'PHP');
});

test('assigns a demonstration price when no price is entered', async () => {
    const testDoc = await createTest(validTestData(), adminUser);

    const price = await LaboratoryTestPrice.findOne({
        test: testDoc._id,
        status: 'active'
    });

    assert.ok(price);
    assert.equal(price.isDemonstration, true);
    assert.ok(price.priceCentavos > 0);
});

test('rejects invalid price values without registering the test', async () => {
    for (const priceCentavos of [-1, 10.5, '450']) {
        await expectAppError(
            createTest(validTestData({ priceCentavos }), adminUser),
            400
        );
    }

    assert.equal(await TestCatalog.countDocuments({}), 0);
});

test('records a new price version when the price is updated', async () => {
    const testDoc = await createTest(
        validTestData({ priceCentavos: 45000 }),
        adminUser
    );

    await updateTest(
        testDoc._id.toString(),
        { priceCentavos: 50000 },
        adminUser
    );

    const history = await LaboratoryTestPrice
        .find({ test: testDoc._id })
        .sort({ version: 1 });

    assert.equal(history.length, 2);
    assert.equal(history[0].status, 'superseded');
    assert.equal(history[0].priceCentavos, 45000);
    assert.equal(history[1].status, 'active');
    assert.equal(history[1].priceCentavos, 50000);
});

// ==========================================
// 3. UPDATE VALIDATION
// ==========================================

test('validates the classification when category fields are updated', async () => {
    const testDoc = await createTest(validTestData(), adminUser);

    await expectAppError(
        updateTest(
            testDoc._id.toString(),
            { category: 'Hematology' },
            adminUser
        ),
        400
    );

    const updated = await updateTest(
        testDoc._id.toString(),
        {
            category: 'Hematology',
            testName: 'Complete Blood Count',
            specimenType: 'EDTA Whole Blood'
        },
        adminUser
    );

    assert.equal(updated.category, 'Hematology');
    assert.equal(updated.specimenType, 'EDTA Whole Blood');
});

test('does not revalidate classification for unrelated updates on legacy records', async () => {
    const legacyTest = await TestCatalog.create({
        testCode: 'URN-LEGACY-001',
        testName: 'Legacy Record',
        category: 'Urinalysis',
        specimenType: 'Whole Blood',
        testingMethod: 'Legacy Method',
        turnaroundTime: '1 day',
        status: 'active'
    });

    const updated = await updateTest(
        legacyTest._id.toString(),
        { status: 'inactive' },
        adminUser
    );

    assert.equal(updated.status, 'inactive');
    assert.equal(updated.specimenType, 'Whole Blood');
});
