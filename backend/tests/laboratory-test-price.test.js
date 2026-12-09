const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const TestCatalog = require('../src/modules/test-catalog/test-catalog.model');
const LaboratoryTestPrice = require('../src/modules/lab-pricing/laboratory-test-price.model');
const Patient = require('../src/modules/core/patient.model');
const User = require('../src/modules/core/user.model');
const LaboratoryRequest = require('../src/modules/lab-requests/laboratory-request.model');

const {
    computeDemoPriceCentavos,
    ensurePriceForTest,
    ensureDemoPricesForAllTests,
    getOrCreateActivePricesForTests,
    setTestPrice
} = require('../src/modules/lab-pricing/laboratory-test-price.service');

const {
    createTest
} = require('../src/modules/test-catalog/test-catalog.service');

const {
    createDraftRequest
} = require('../src/modules/lab-requests/laboratory-request.service');

let mongoServer;
let testCounter = 0;

function buildCatalogData(overrides = {}) {
    testCounter += 1;

    return {
        testCode: `HEM-TEST-${String(testCounter).padStart(3, '0')}`,
        testName: `Hematology Test ${testCounter}`,
        category: 'Hematology',
        specimenType: 'Whole Blood',
        testingMethod: 'Automated Analyzer',
        turnaroundTime: '1 day',
        status: 'active',
        ...overrides
    };
}

async function createCatalogTest(overrides = {}) {
    return TestCatalog.create(buildCatalogData(overrides));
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
        dbName: 'medilink_lab_pricing_test'
    });

    await Promise.all([
        TestCatalog.init(),
        LaboratoryTestPrice.init(),
        Patient.init(),
        User.init(),
        LaboratoryRequest.init()
    ]);
});

beforeEach(async () => {
    await Promise.all([
        TestCatalog.deleteMany({}),
        LaboratoryTestPrice.deleteMany({}),
        Patient.deleteMany({}),
        User.deleteMany({}),
        LaboratoryRequest.deleteMany({})
    ]);
});

after(async () => {
    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// 1. DEMONSTRATION PRICE GENERATION
// ==========================================

test('computes a deterministic integer demonstration price', () => {
    const testDoc = {
        testCode: 'HEM-CBC-001',
        testName: 'Complete Blood Count',
        category: 'Hematology'
    };

    const first = computeDemoPriceCentavos(testDoc);
    const second = computeDemoPriceCentavos(testDoc);

    assert.equal(first, second);
    assert.equal(Number.isInteger(first), true);
    assert.ok(first > 0);

    const otherCategory = computeDemoPriceCentavos({
        ...testDoc,
        testCode: 'URN-001',
        category: 'Urinalysis'
    });

    assert.notEqual(first, otherCategory);
});

// ==========================================
// 2. AUTOMATIC ASSIGNMENT FOR EXISTING TESTS
// ==========================================

test('assigns a demonstration price to every existing laboratory test', async () => {
    await Promise.all([
        createCatalogTest(),
        createCatalogTest({ category: 'Clinical Chemistry' }),
        createCatalogTest({ category: 'Microbiology' })
    ]);

    const summary = await ensureDemoPricesForAllTests();

    assert.equal(summary.totalTests, 3);
    assert.equal(summary.created, 3);
    assert.equal(summary.alreadyPriced, 0);

    const prices = await LaboratoryTestPrice.find({});

    assert.equal(prices.length, 3);
    assert.equal(LaboratoryTestPrice.collection.name, 'laboratory_test_prices');

    for (const price of prices) {
        assert.equal(price.currency, 'PHP');
        assert.equal(price.isDemonstration, true);
        assert.equal(price.status, 'active');
        assert.equal(Number.isInteger(price.priceCentavos), true);
        assert.ok(price.priceCentavos > 0);
    }
});

test('does not create duplicate prices when backfilled repeatedly', async () => {
    await createCatalogTest();
    await createCatalogTest();

    await ensureDemoPricesForAllTests();
    const secondSummary = await ensureDemoPricesForAllTests();

    assert.equal(secondSummary.created, 0);
    assert.equal(secondSummary.alreadyPriced, 2);
    assert.equal(await LaboratoryTestPrice.countDocuments({}), 2);
});

test('automatically assigns a price when a new laboratory test is registered', async () => {
    const testDoc = await createTest({
        testName: 'Glucose',
        category: 'Clinical Chemistry',
        specimenType: 'Serum',
        testingMethod: 'Enzymatic Method',
        turnaroundTime: 'Same day'
    });

    const price = await LaboratoryTestPrice.findOne({
        test: testDoc._id,
        status: 'active'
    });

    assert.ok(price);
    assert.equal(price.testCode, testDoc.testCode);
    assert.equal(price.currency, 'PHP');
    assert.equal(price.isDemonstration, true);
});

test('active price lookup creates a missing price on demand', async () => {
    const testDoc = await createCatalogTest();

    const priceMap = await getOrCreateActivePricesForTests([
        testDoc._id.toString(),
        testDoc._id.toString()
    ]);

    assert.equal(priceMap.size, 1);
    assert.ok(priceMap.get(testDoc._id.toString()));
    assert.equal(await LaboratoryTestPrice.countDocuments({}), 1);
});

// ==========================================
// 3. HISTORICAL PRICE PRESERVATION
// ==========================================

test('records a new price version without deleting the previous price', async () => {
    const testDoc = await createCatalogTest();
    const originalPrice = await ensurePriceForTest(testDoc);

    const result = await setTestPrice(
        testDoc._id.toString(),
        {
            priceCentavos: originalPrice.priceCentavos + 5000,
            reason: 'Updated demonstration rate.'
        },
        { _id: new mongoose.Types.ObjectId(), username: 'admin' }
    );

    assert.equal(result.changed, true);

    const history = await LaboratoryTestPrice
        .find({ test: testDoc._id })
        .sort({ version: 1 });

    assert.equal(history.length, 2);

    assert.equal(history[0]._id.toString(), originalPrice._id.toString());
    assert.equal(history[0].status, 'superseded');
    assert.equal(history[0].priceCentavos, originalPrice.priceCentavos);
    assert.ok(history[0].supersededAt instanceof Date);

    assert.equal(history[1].status, 'active');
    assert.equal(history[1].priceCentavos, originalPrice.priceCentavos + 5000);
    assert.equal(history[1].version, 2);
});

test('rejects invalid price values', async () => {
    const testDoc = await createCatalogTest();
    const actor = { _id: new mongoose.Types.ObjectId(), username: 'admin' };

    await expectAppError(
        setTestPrice(testDoc._id.toString(), { priceCentavos: -1 }, actor),
        400
    );

    await expectAppError(
        setTestPrice(testDoc._id.toString(), { priceCentavos: 10.5 }, actor),
        400
    );

    await expectAppError(
        setTestPrice(testDoc._id.toString(), { priceCentavos: '100' }, actor),
        400
    );

    await expectAppError(
        setTestPrice('invalid-id', { priceCentavos: 100 }, actor),
        400
    );

    const unknownTestId = new mongoose.Types.ObjectId().toString();

    await expectAppError(
        setTestPrice(unknownTestId, { priceCentavos: 100 }, actor),
        404
    );
});

// ==========================================
// 4. REQUEST PRICE SNAPSHOTS
// ==========================================

test('captures the applicable test price in the request snapshot and never changes it', async () => {
    const testDoc = await createCatalogTest();
    const price = await ensurePriceForTest(testDoc);

    const patient = await Patient.create({
        patientId: 'PAT-900001',
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        birthDate: new Date('1995-06-15'),
        sex: 'Male'
    });

    const clinician = await User.create({
        employeeId: 'LAB-CLIN-PRICE-01',
        firstName: 'Jose',
        lastName: 'Rizal',
        username: 'price_clinician',
        email: 'price_clinician@example.com',
        passwordHash: 'test-hash',
        role: 'requesting_clinician',
        status: 'Active'
    });

    const authenticatedUser = {
        id: clinician._id.toString(),
        role: 'requesting_clinician'
    };

    const firstRequest = await createDraftRequest(
        {
            patientId: patient._id.toString(),
            testIds: [testDoc._id.toString()]
        },
        authenticatedUser
    );

    assert.equal(
        firstRequest.tests[0].testSnapshot.unitPriceCentavos,
        price.priceCentavos
    );
    assert.equal(firstRequest.tests[0].testSnapshot.currency, 'PHP');
    assert.equal(firstRequest.tests[0].testSnapshot.priceIsDemonstration, true);
    assert.ok(firstRequest.tests[0].testSnapshot.priceCapturedAt instanceof Date);

    // Catalog price changes after the request was recorded.
    await setTestPrice(
        testDoc._id.toString(),
        { priceCentavos: price.priceCentavos + 10000, reason: 'New rate.' },
        { _id: clinician._id, username: 'price_clinician' }
    );

    const unchangedRequest = await LaboratoryRequest.findById(firstRequest._id);

    assert.equal(
        unchangedRequest.tests[0].testSnapshot.unitPriceCentavos,
        price.priceCentavos
    );

    const secondRequest = await createDraftRequest(
        {
            patientId: patient._id.toString(),
            testIds: [testDoc._id.toString()]
        },
        authenticatedUser
    );

    assert.equal(
        secondRequest.tests[0].testSnapshot.unitPriceCentavos,
        price.priceCentavos + 10000
    );
});
