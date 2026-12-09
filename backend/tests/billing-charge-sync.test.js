const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Patient = require('../src/modules/core/patient.model');
const PatientCharge = require('../src/modules/billing/patient-charge.model');
const Payment = require('../src/modules/billing/payment.model');
const BillingInvoice = require('../src/modules/billing/invoice.model');
const User = require('../src/modules/core/user.model');

const {
    syncLaboratoryChargesForPatient
} = require('../src/modules/billing/charge-sync.service');

const {
    recordPayment
} = require('../src/modules/billing/payment.service');

let mongoServer;
let patient;
let actor;

function laboratoryItem(overrides = {}) {
    return {
        sourceItemId: new mongoose.Types.ObjectId().toString(),
        testId: new mongoose.Types.ObjectId().toString(),
        testCode: 'HEM-CBC-001',
        testName: 'Complete Blood Count',
        category: 'Hematology',
        quantity: 1,
        unitPriceCentavos: 35000,
        subtotalCentavos: 35000,
        currency: 'PHP',
        priceIsDemonstration: true,
        ...overrides
    };
}

function laboratoryCharge(overrides = {}) {
    const chargeItems = overrides.chargeItems || [laboratoryItem()];

    const totalAmountCentavos = chargeItems.reduce(
        (total, item) => total + item.subtotalCentavos,
        0
    );

    return {
        sourceSubsystem: 'laboratory',
        sourceRecordId: new mongoose.Types.ObjectId().toString(),
        sourceReferenceNumber: `LAB-SYNC-${new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase()}`,
        patient: {
            id: patient._id.toString(),
            patientCode: patient.patientId
        },
        requestStatus: 'submitted',
        requestCreatedAt: new Date().toISOString(),
        requestCompletedAt: null,
        chargeItems,
        totalAmountCentavos,
        currency: 'PHP',
        ...overrides
    };
}

function fetcherFor(charges) {
    return async () => ({
        patient: {
            id: patient._id.toString(),
            patientCode: patient.patientId
        },
        charges,
        totals: {
            chargeCount: charges.length,
            totalAmountCentavos: charges.reduce(
                (total, charge) => total + charge.totalAmountCentavos,
                0
            ),
            currency: 'PHP'
        }
    });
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
        dbName: 'medilink_billing_sync_test'
    });

    await Promise.all([
        Patient.init(),
        PatientCharge.init(),
        Payment.init(),
        BillingInvoice.init(),
        User.init()
    ]);
});

beforeEach(async () => {
    await Promise.all([
        Patient.deleteMany({}),
        PatientCharge.deleteMany({}),
        Payment.deleteMany({}),
        BillingInvoice.deleteMany({})
    ]);

    patient = await Patient.create({
        patientId: 'PAT-800001',
        firstName: 'Ana',
        middleName: 'Reyes',
        lastName: 'Santos',
        birthDate: new Date('1988-02-20'),
        sex: 'Female'
    });

    actor = {
        _id: new mongoose.Types.ObjectId(),
        username: 'billing_staff',
        firstName: 'Billing',
        lastName: 'Staff',
        role: 'billing_staff'
    };
});

after(async () => {
    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// 1. DEDICATED COLLECTION AND INITIAL INSERT
// ==========================================

test('stores fetched laboratory charges in the dedicated patient_charges collection', async () => {
    const charge = laboratoryCharge();

    const result = await syncLaboratoryChargesForPatient(
        patient._id.toString(),
        actor,
        { fetchCharges: fetcherFor([charge]) }
    );

    assert.equal(PatientCharge.collection.name, 'patient_charges');
    assert.equal(await PatientCharge.countDocuments({}), 1);
    assert.equal(result.summary.created, 1);
    assert.equal(result.summary.fetched, 1);

    const stored = await PatientCharge.findOne({});

    assert.equal(stored.patient.toString(), patient._id.toString());
    assert.equal(stored.patientCode, 'PAT-800001');
    assert.equal(stored.sourceSubsystem, 'laboratory');
    assert.equal(stored.sourceRecordId, charge.sourceRecordId);
    assert.equal(stored.sourceReferenceNumber, charge.sourceReferenceNumber);
    assert.equal(stored.totalAmountCentavos, charge.totalAmountCentavos);
    assert.equal(stored.balanceCentavos, charge.totalAmountCentavos);
    assert.equal(stored.amountPaidCentavos, 0);
    assert.equal(stored.status, 'pending');
    assert.equal(stored.currency, 'PHP');
    assert.equal(stored.chargeItems.length, 1);
    assert.equal(stored.statusHistory.length, 1);

    // Fetching a charge must never treat it as paid.
    assert.equal(await Payment.countDocuments({}), 0);
});

// ==========================================
// 2. DUPLICATE PREVENTION AND RECONCILIATION
// ==========================================

test('does not duplicate charges when the same data is fetched again', async () => {
    const charge = laboratoryCharge();
    const fetchCharges = fetcherFor([charge]);

    await syncLaboratoryChargesForPatient(patient._id.toString(), actor, { fetchCharges });
    const secondResult = await syncLaboratoryChargesForPatient(patient._id.toString(), actor, { fetchCharges });

    assert.equal(await PatientCharge.countDocuments({}), 1);
    assert.equal(secondResult.summary.created, 0);
    assert.equal(secondResult.summary.unchanged, 1);
});

test('updates a pending charge when the source amount changes', async () => {
    const sourceRecordId = new mongoose.Types.ObjectId().toString();

    await syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
        fetchCharges: fetcherFor([
            laboratoryCharge({ sourceRecordId })
        ])
    });

    const updatedItem = laboratoryItem({ unitPriceCentavos: 40000, subtotalCentavos: 40000 });

    const result = await syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
        fetchCharges: fetcherFor([
            laboratoryCharge({
                sourceRecordId,
                chargeItems: [updatedItem],
                totalAmountCentavos: 40000
            })
        ])
    });

    assert.equal(result.summary.updated, 1);
    assert.equal(await PatientCharge.countDocuments({}), 1);

    const stored = await PatientCharge.findOne({});

    assert.equal(stored.totalAmountCentavos, 40000);
    assert.equal(stored.balanceCentavos, 40000);
    assert.equal(stored.amountPaidCentavos, 0);
    assert.ok(
        stored.statusHistory.some((entry) =>
            entry.reason.includes('Source charge reconciled')
        )
    );
});

test('never changes a charge that already has payments', async () => {
    const sourceRecordId = new mongoose.Types.ObjectId().toString();

    await syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
        fetchCharges: fetcherFor([
            laboratoryCharge({ sourceRecordId })
        ])
    });

    const storedCharge = await PatientCharge.findOne({});

    await recordPayment(
        storedCharge._id.toString(),
        { amountCentavos: 10000, method: 'cash' },
        actor
    );

    const result = await syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
        fetchCharges: fetcherFor([
            laboratoryCharge({
                sourceRecordId,
                chargeItems: [laboratoryItem({ unitPriceCentavos: 50000, subtotalCentavos: 50000 })],
                totalAmountCentavos: 50000
            })
        ])
    });

    assert.equal(result.summary.skipped, 1);

    const protectedCharge = await PatientCharge.findOne({});

    assert.equal(protectedCharge.totalAmountCentavos, 35000);
    assert.equal(protectedCharge.amountPaidCentavos, 10000);
    assert.equal(protectedCharge.status, 'partially_paid');
    assert.equal(protectedCharge.syncStatus, 'stale');
});

test('flags previously synchronized charges that are no longer eligible for review', async () => {
    await syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
        fetchCharges: fetcherFor([laboratoryCharge()])
    });

    const result = await syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
        fetchCharges: fetcherFor([])
    });

    assert.equal(result.summary.flaggedForReview, 1);

    const stored = await PatientCharge.findOne({});

    // The charge is retained and flagged, never cancelled or deleted.
    assert.equal(await PatientCharge.countDocuments({}), 1);
    assert.equal(stored.status, 'pending');
    assert.equal(stored.syncStatus, 'stale');
});

test('enforces the unique source index at the database level', async () => {
    const sourceRecordId = new mongoose.Types.ObjectId().toString();

    const baseCharge = {
        patient: patient._id,
        patientCode: patient.patientId,
        sourceSubsystem: 'laboratory',
        sourceRecordId,
        sourceReferenceNumber: 'LAB-DUP-001',
        description: 'Duplicate guard test.',
        totalAmountCentavos: 10000,
        unitPriceCentavos: 10000,
        subtotalCentavos: 10000,
        quantity: 1
    };

    await PatientCharge.create(baseCharge);

    await assert.rejects(
        PatientCharge.create(baseCharge),
        (error) => error.code === 11000
    );

    assert.equal(await PatientCharge.countDocuments({}), 1);
});

// ==========================================
// 3. PATIENT MATCHING
// ==========================================

test('rejects charges belonging to a different patient', async () => {
    const otherPatientId = new mongoose.Types.ObjectId().toString();

    await expectAppError(
        syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
            fetchCharges: fetcherFor([
                laboratoryCharge({
                    patient: { id: otherPatientId, patientCode: 'PAT-OTHER' }
                })
            ])
        }),
        409
    );

    assert.equal(await PatientCharge.countDocuments({}), 0);
});

test('rejects charges whose patient code does not match', async () => {
    await expectAppError(
        syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
            fetchCharges: fetcherFor([
                laboratoryCharge({
                    patient: { id: patient._id.toString(), patientCode: 'PAT-WRONG' }
                })
            ])
        }),
        409
    );

    assert.equal(await PatientCharge.countDocuments({}), 0);
});

test('requires an existing patient and a valid patient ID', async () => {
    const fetchCharges = fetcherFor([]);

    await expectAppError(
        syncLaboratoryChargesForPatient('invalid-id', actor, { fetchCharges }),
        400
    );

    await expectAppError(
        syncLaboratoryChargesForPatient(
            new mongoose.Types.ObjectId().toString(),
            actor,
            { fetchCharges }
        ),
        404
    );
});

// ==========================================
// 4. MONETARY VALIDATION
// ==========================================

test('rejects inconsistent money values from the source', async () => {
    const badSubtotal = laboratoryCharge({
        chargeItems: [
            laboratoryItem({ quantity: 2, unitPriceCentavos: 1000, subtotalCentavos: 1500 })
        ]
    });

    await expectAppError(
        syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
            fetchCharges: fetcherFor([badSubtotal])
        }),
        502
    );

    const badTotal = laboratoryCharge();
    badTotal.totalAmountCentavos += 1;

    await expectAppError(
        syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
            fetchCharges: fetcherFor([badTotal])
        }),
        502
    );

    assert.equal(await PatientCharge.countDocuments({}), 0);
});

test('rejects negative and non-integer prices', async () => {
    for (const unitPrice of [-5, 10.5]) {
        await expectAppError(
            syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
                fetchCharges: fetcherFor([
                    laboratoryCharge({
                        chargeItems: [
                            laboratoryItem({
                                unitPriceCentavos: unitPrice,
                                subtotalCentavos: unitPrice
                            })
                        ],
                        totalAmountCentavos: unitPrice
                    })
                ])
            }),
            502
        );
    }

    assert.equal(await PatientCharge.countDocuments({}), 0);
});

// ==========================================
// 5. FAILURE HANDLING
// ==========================================

test('propagates Laboratory API failures without writing charges', async () => {
    const failingFetcher = async () => {
        const error = new Error('The Laboratory subsystem is unavailable.');
        error.statusCode = 503;
        error.isOperational = true;
        throw error;
    };

    await expectAppError(
        syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
            fetchCharges: failingFetcher
        }),
        503
    );

    assert.equal(await PatientCharge.countDocuments({}), 0);
});

test('rejects an invalid Laboratory API response shape', async () => {
    await expectAppError(
        syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
            fetchCharges: async () => ({ charges: 'not-an-array' })
        }),
        502
    );

    assert.equal(await PatientCharge.countDocuments({}), 0);
});

test('rejects duplicate source records inside one response', async () => {
    const charge = laboratoryCharge();

    await expectAppError(
        syncLaboratoryChargesForPatient(patient._id.toString(), actor, {
            fetchCharges: fetcherFor([charge, { ...charge }])
        }),
        502
    );

    assert.equal(await PatientCharge.countDocuments({}), 0);
});
