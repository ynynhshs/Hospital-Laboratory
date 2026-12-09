const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Patient = require('../src/modules/core/patient.model');
const User = require('../src/modules/core/user.model');
const TestCatalog = require('../src/modules/test-catalog/test-catalog.model');
const LaboratoryRequest = require('../src/modules/lab-requests/laboratory-request.model');
const LaboratoryTestPrice = require('../src/modules/lab-pricing/laboratory-test-price.model');

const {
    getEligibleChargesForPatient,
    ELIGIBLE_REQUEST_STATUSES
} = require('../src/modules/lab-charges/laboratory-charge.service');

const {
    ensurePriceForTest
} = require('../src/modules/lab-pricing/laboratory-test-price.service');

let mongoServer;
let patient;
let clinician;
let testCounter = 0;

async function createCatalogTest(overrides = {}) {
    testCounter += 1;

    return TestCatalog.create({
        testCode: `HEM-CHARGE-${String(testCounter).padStart(3, '0')}`,
        testName: `Charge Test ${testCounter}`,
        category: 'Hematology',
        specimenType: 'Whole Blood',
        testingMethod: 'Automated Analyzer',
        turnaroundTime: '1 day',
        status: 'active',
        ...overrides
    });
}

async function createRequest({
    status = 'submitted',
    testItems = [],
    requestNumber
}) {
    testCounter += 1;

    return LaboratoryRequest.create({
        requestNumber: requestNumber || `LAB-CHG-${String(testCounter).padStart(6, '0')}`,
        patient: patient._id,
        requestedBy: clinician._id,
        createdBy: clinician._id,
        priority: 'routine',
        status,
        tests: testItems,
        activities: [
            {
                action: 'created',
                message: 'Test request created.',
                performedBy: clinician._id
            }
        ]
    });
}

async function createRequestedTest({
    test,
    priceCentavos,
    capturedAt = new Date(),
    status = 'pending'
}) {
    const price = await ensurePriceForTest(test);

    return {
        test: test._id,
        testSnapshot: {
            testCode: test.testCode,
            testName: test.testName,
            category: test.category,
            specimenType: test.specimenType,
            testingMethod: test.testingMethod,
            turnaroundTime: test.turnaroundTime,
            unitPriceCentavos: priceCentavos ?? price.priceCentavos,
            currency: 'PHP',
            priceIsDemonstration: true,
            priceCapturedAt: capturedAt
        },
        status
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
        dbName: 'medilink_lab_charges_test'
    });

    await Promise.all([
        Patient.init(),
        User.init(),
        TestCatalog.init(),
        LaboratoryRequest.init(),
        LaboratoryTestPrice.init()
    ]);
});

beforeEach(async () => {
    await Promise.all([
        Patient.deleteMany({}),
        User.deleteMany({}),
        TestCatalog.deleteMany({}),
        LaboratoryRequest.deleteMany({}),
        LaboratoryTestPrice.deleteMany({})
    ]);

    patient = await Patient.create({
        patientId: 'PAT-700001',
        firstName: 'Maria',
        middleName: 'Santos',
        lastName: 'Dela Cruz',
        birthDate: new Date('1990-04-10'),
        sex: 'Female',
        contactNo: '09171234567'
    });

    clinician = await User.create({
        employeeId: 'LAB-CLIN-CHG-01',
        firstName: 'Jose',
        lastName: 'Rizal',
        username: 'charge_clinician',
        email: 'charge_clinician@example.com',
        passwordHash: 'test-hash',
        role: 'requesting_clinician',
        status: 'Active'
    });
});

after(async () => {
    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// 1. ELIGIBILITY
// ==========================================

test('returns eligible charges with snapshot prices and patient information', async () => {
    const testDoc = await createCatalogTest();
    const requestedTest = await createRequestedTest({ test: testDoc });

    await createRequest({ status: 'submitted', testItems: [requestedTest] });

    const result = await getEligibleChargesForPatient(patient._id.toString());

    assert.equal(result.patient.id, patient._id.toString());
    assert.equal(result.patient.patientCode, 'PAT-700001');
    assert.equal(result.charges.length, 1);

    const [charge] = result.charges;

    assert.equal(charge.sourceSubsystem, 'laboratory');
    assert.equal(charge.chargeItems.length, 1);
    assert.equal(charge.chargeItems[0].testCode, testDoc.testCode);
    assert.equal(charge.chargeItems[0].quantity, 1);
    assert.equal(
        charge.chargeItems[0].subtotalCentavos,
        charge.chargeItems[0].unitPriceCentavos
    );
    assert.equal(charge.chargeItems[0].priceSource, 'request_snapshot');
    assert.equal(
        charge.totalAmountCentavos,
        charge.chargeItems[0].subtotalCentavos
    );
    assert.equal(result.totals.totalAmountCentavos, charge.totalAmountCentavos);
});

test('excludes draft and cancelled requests', async () => {
    const testDoc = await createCatalogTest();
    const requestedTest = await createRequestedTest({ test: testDoc });

    await createRequest({ status: 'draft', testItems: [requestedTest] });
    await createRequest({ status: 'cancelled', testItems: [requestedTest] });

    const result = await getEligibleChargesForPatient(patient._id.toString());

    assert.equal(result.charges.length, 0);
    assert.equal(result.totals.totalAmountCentavos, 0);
});

test('includes every eligible workflow status', async () => {
    const testDoc = await createCatalogTest();
    const requestedTest = await createRequestedTest({ test: testDoc });

    for (const status of ELIGIBLE_REQUEST_STATUSES) {
        await createRequest({ status, testItems: [requestedTest] });
    }

    const result = await getEligibleChargesForPatient(patient._id.toString());

    assert.equal(result.charges.length, ELIGIBLE_REQUEST_STATUSES.length);
});

test('excludes cancelled test items from a charge', async () => {
    const firstTest = await createCatalogTest();
    const secondTest = await createCatalogTest();

    const activeItem = await createRequestedTest({ test: firstTest });
    const cancelledItem = await createRequestedTest({
        test: secondTest,
        status: 'cancelled'
    });

    await createRequest({
        status: 'submitted',
        testItems: [activeItem, cancelledItem]
    });

    const result = await getEligibleChargesForPatient(patient._id.toString());

    assert.equal(result.charges.length, 1);
    assert.equal(result.charges[0].chargeItems.length, 1);
    assert.equal(
        result.charges[0].chargeItems[0].testCode,
        firstTest.testCode
    );
});

test('omits requests whose test items are all cancelled', async () => {
    const testDoc = await createCatalogTest();
    const cancelledItem = await createRequestedTest({
        test: testDoc,
        status: 'cancelled'
    });

    await createRequest({ status: 'submitted', testItems: [cancelledItem] });

    const result = await getEligibleChargesForPatient(patient._id.toString());

    assert.equal(result.charges.length, 0);
});

// ==========================================
// 2. LEGACY PRICE FALLBACK
// ==========================================

test('uses the current catalog price only for legacy requests without a snapshot price', async () => {
    const testDoc = await createCatalogTest();
    const activePrice = await ensurePriceForTest(testDoc);

    const legacyItem = {
        test: testDoc._id,
        testSnapshot: {
            testCode: testDoc.testCode,
            testName: testDoc.testName,
            category: testDoc.category,
            specimenType: testDoc.specimenType,
            testingMethod: testDoc.testingMethod,
            turnaroundTime: testDoc.turnaroundTime,
            unitPriceCentavos: 0,
            currency: 'PHP',
            priceIsDemonstration: true,
            priceCapturedAt: null
        },
        status: 'pending'
    };

    await createRequest({ status: 'submitted', testItems: [legacyItem] });

    const result = await getEligibleChargesForPatient(patient._id.toString());

    assert.equal(result.charges.length, 1);
    assert.equal(
        result.charges[0].chargeItems[0].unitPriceCentavos,
        activePrice.priceCentavos
    );
    assert.equal(
        result.charges[0].chargeItems[0].priceSource,
        'catalog_fallback'
    );
});

// ==========================================
// 3. PATIENT RESOLUTION AND VALIDATION
// ==========================================

test('accepts a patient code instead of a MongoDB ID', async () => {
    const result = await getEligibleChargesForPatient('PAT-700001');

    assert.equal(result.patient.id, patient._id.toString());
    assert.equal(result.charges.length, 0);
});

test('rejects unknown patients and invalid identifiers', async () => {
    const unknownPatientId = new mongoose.Types.ObjectId().toString();

    await expectAppError(
        getEligibleChargesForPatient(unknownPatientId),
        404
    );

    await expectAppError(
        getEligibleChargesForPatient('PAT-DOES-NOT-EXIST'),
        404
    );

    await expectAppError(
        getEligibleChargesForPatient(''),
        400
    );

    await expectAppError(
        getEligibleChargesForPatient(null),
        400
    );
});
