const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Patient = require('../src/modules/core/patient.model');
const User = require('../src/modules/core/user.model');
const TestCatalog = require('../src/modules/test-catalog/test-catalog.model');
const LaboratoryRequest = require('../src/modules/lab-requests/laboratory-request.model');
const LaboratoryTestPrice = require('../src/modules/lab-pricing/laboratory-test-price.model');
const PatientCharge = require('../src/modules/billing/patient-charge.model');
const Payment = require('../src/modules/billing/payment.model');
const BillingInvoice = require('../src/modules/billing/invoice.model');

const laboratoryChargeRoutes = require('../src/modules/lab-charges/laboratory-charge.routes');

const {
    ensurePriceForTest
} = require('../src/modules/lab-pricing/laboratory-test-price.service');

const {
    fetchEligibleLaboratoryCharges
} = require('../src/modules/billing/laboratory-api.client');

const {
    syncLaboratoryChargesForPatient
} = require('../src/modules/billing/charge-sync.service');

const TEST_SERVICE_KEY = 'integration-service-key-abcdef0123456789';

let mongoServer;
let httpServer;
let patient;
let clinician;
let catalogTest;
let price;
let actor;

async function createEligibleRequest() {
    return LaboratoryRequest.create({
        requestNumber: `LAB-INT-${new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase()}`,
        patient: patient._id,
        requestedBy: clinician._id,
        createdBy: clinician._id,
        priority: 'routine',
        status: 'submitted',
        tests: [
            {
                test: catalogTest._id,
                testSnapshot: {
                    testCode: catalogTest.testCode,
                    testName: catalogTest.testName,
                    category: catalogTest.category,
                    specimenType: catalogTest.specimenType,
                    testingMethod: catalogTest.testingMethod,
                    turnaroundTime: catalogTest.turnaroundTime,
                    unitPriceCentavos: price.priceCentavos,
                    currency: 'PHP',
                    priceIsDemonstration: true,
                    priceCapturedAt: new Date()
                },
                status: 'pending'
            }
        ],
        activities: [
            {
                action: 'created',
                message: 'Integration test request.',
                performedBy: clinician._id
            }
        ]
    });
}

before(async () => {
    mongoServer = await MongoMemoryServer.create();

    await mongoose.connect(mongoServer.getUri(), {
        dbName: 'medilink_billing_integration_test'
    });

    await Promise.all([
        Patient.init(),
        User.init(),
        TestCatalog.init(),
        LaboratoryRequest.init(),
        LaboratoryTestPrice.init(),
        PatientCharge.init(),
        Payment.init(),
        BillingInvoice.init()
    ]);

    const integrationApp = express();

    integrationApp.use(express.json());
    integrationApp.use('/api/v1/lab-charges', laboratoryChargeRoutes);

    integrationApp.use((error, req, res, next) => {
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || 'Unexpected server error.'
        });
    });

    await new Promise((resolve) => {
        httpServer = integrationApp.listen(0, '127.0.0.1', resolve);
    });

    const { port } = httpServer.address();

    process.env.LAB_API_BASE_URL = `http://127.0.0.1:${port}/api/v1`;
    process.env.LAB_SERVICE_API_KEY = TEST_SERVICE_KEY;
});

beforeEach(async () => {
    await Promise.all([
        Patient.deleteMany({}),
        User.deleteMany({}),
        TestCatalog.deleteMany({}),
        LaboratoryRequest.deleteMany({}),
        LaboratoryTestPrice.deleteMany({}),
        PatientCharge.deleteMany({}),
        Payment.deleteMany({}),
        BillingInvoice.deleteMany({})
    ]);

    patient = await Patient.create({
        patientId: 'PAT-500001',
        firstName: 'Liza',
        middleName: 'Cruz',
        lastName: 'Mendoza',
        birthDate: new Date('1992-08-12'),
        sex: 'Female'
    });

    clinician = await User.create({
        employeeId: 'LAB-CLIN-INT-01',
        firstName: 'Ramon',
        lastName: 'Bautista',
        username: 'integration_clinician',
        email: 'integration_clinician@example.com',
        passwordHash: 'test-hash',
        role: 'requesting_clinician',
        status: 'Active'
    });

    catalogTest = await TestCatalog.create({
        testCode: 'HEM-INT-001',
        testName: 'Integration Complete Blood Count',
        category: 'Hematology',
        specimenType: 'Whole Blood',
        testingMethod: 'Automated Analyzer',
        turnaroundTime: '1 day',
        status: 'active'
    });

    price = await ensurePriceForTest(catalogTest);

    actor = {
        _id: new mongoose.Types.ObjectId(),
        username: 'billing_staff',
        role: 'billing_staff'
    };
});

after(async () => {
    if (httpServer) {
        await new Promise((resolve) => httpServer.close(resolve));
    }

    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// 1. REAL HTTP BOUNDARY
// ==========================================

test('the Billing client retrieves eligible charges from the Laboratory API', async () => {
    await createEligibleRequest();

    const result = await fetchEligibleLaboratoryCharges(
        patient._id.toString()
    );

    assert.equal(result.patient.id, patient._id.toString());
    assert.equal(result.patient.patientCode, 'PAT-500001');
    assert.equal(result.charges.length, 1);
    assert.equal(
        result.charges[0].totalAmountCentavos,
        price.priceCentavos
    );
    assert.equal(
        result.charges[0].chargeItems[0].unitPriceCentavos,
        price.priceCentavos
    );
});

test('Billing synchronizes charges end-to-end through the Laboratory HTTP API', async () => {
    await createEligibleRequest();

    const result = await syncLaboratoryChargesForPatient(
        patient._id.toString(),
        actor
    );

    assert.equal(result.summary.created, 1);
    assert.equal(await PatientCharge.countDocuments({}), 1);

    const stored = await PatientCharge.findOne({});

    assert.equal(stored.sourceSubsystem, 'laboratory');
    assert.equal(stored.totalAmountCentavos, price.priceCentavos);
    assert.equal(stored.status, 'pending');
    assert.equal(stored.amountPaidCentavos, 0);
});

test('the Laboratory API rejects invalid and missing service credentials', async () => {
    await createEligibleRequest();

    const url = `${process.env.LAB_API_BASE_URL}/lab-charges/patient/${patient._id}`;

    const invalidResponse = await fetch(url, {
        headers: { 'x-service-api-key': 'invalid-key' }
    });

    assert.equal(invalidResponse.status, 401);

    const missingResponse = await fetch(url);

    assert.equal(missingResponse.status, 401);
});

test('the Billing client maps a missing Laboratory patient to a clear error', async () => {
    const unknownPatientId = new mongoose.Types.ObjectId().toString();

    await assert.rejects(
        fetchEligibleLaboratoryCharges(unknownPatientId),
        (error) => {
            assert.equal(error.statusCode, 404);
            assert.match(error.message, /Patient not found/i);
            return true;
        }
    );
});

// ==========================================
// 2. ARCHITECTURAL BOUNDARY
// ==========================================

test('Billing services never import Laboratory models directly', () => {
    const billingDirectory = path.join(__dirname, '../src/modules/billing');

    // The shared Patient model belongs to the common MediLink core, so only
    // Laboratory-owned modules and models are forbidden here.
    const forbidden = [
        /laboratory-request\.model/,
        /test-catalog\.model/,
        /laboratory-test-price\.model/,
        /modules\/lab-/
    ];

    for (const fileName of fs.readdirSync(billingDirectory)) {
        if (!fileName.endsWith('.js')) continue;

        const contents = fs.readFileSync(
            path.join(billingDirectory, fileName),
            'utf8'
        );

        for (const pattern of forbidden) {
            assert.equal(
                pattern.test(contents),
                false,
                `${fileName} must not import Laboratory internals (${pattern}).`
            );
        }
    }
});
