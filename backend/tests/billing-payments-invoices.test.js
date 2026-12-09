const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Patient = require('../src/modules/core/patient.model');
const User = require('../src/modules/core/user.model');
const PatientCharge = require('../src/modules/billing/patient-charge.model');
const Payment = require('../src/modules/billing/payment.model');
const BillingInvoice = require('../src/modules/billing/invoice.model');

const {
    recordPayment,
    refundCharge,
    listPayments
} = require('../src/modules/billing/payment.service');

const {
    generateOrGetInvoiceForPatient,
    getInvoiceById
} = require('../src/modules/billing/invoice.service');

const {
    updateChargeStatus,
    listCharges,
    getPatientChargesGrouped
} = require('../src/modules/billing/patient-charge.service');

const {
    getBillingDashboard,
    getBillingReport
} = require('../src/modules/billing/billing-dashboard.service');

let mongoServer;
let patient;
let billingStaff;
let billingAdmin;

async function createCharge({
    totalAmountCentavos = 100000,
    status = 'pending',
    amountPaidCentavos = 0,
    sourceSubsystem = 'laboratory',
    sourceReferenceNumber
} = {}) {
    const sourceRecordId = new mongoose.Types.ObjectId().toString();

    return PatientCharge.create({
        patient: patient._id,
        patientCode: patient.patientId,
        sourceSubsystem,
        sourceRecordId,
        sourceReferenceNumber:
            sourceReferenceNumber || `LAB-PAY-${sourceRecordId.slice(-6).toUpperCase()}`,
        description: `${sourceSubsystem} charges for test.`,
        chargeItems: [
            {
                sourceItemId: new mongoose.Types.ObjectId().toString(),
                serviceName: 'Complete Blood Count',
                quantity: 1,
                unitPriceCentavos: totalAmountCentavos,
                subtotalCentavos: totalAmountCentavos
            }
        ],
        quantity: 1,
        unitPriceCentavos: totalAmountCentavos,
        subtotalCentavos: totalAmountCentavos,
        totalAmountCentavos,
        amountPaidCentavos,
        balanceCentavos: totalAmountCentavos - amountPaidCentavos,
        status,
        statusHistory: []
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
        dbName: 'medilink_billing_payment_test'
    });

    await Promise.all([
        Patient.init(),
        User.init(),
        PatientCharge.init(),
        Payment.init(),
        BillingInvoice.init()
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
        patientId: 'PAT-600001',
        firstName: 'Pedro',
        middleName: 'Lim',
        lastName: 'Reyes',
        birthDate: new Date('1979-11-05'),
        sex: 'Male'
    });

    billingStaff = {
        _id: new mongoose.Types.ObjectId(),
        username: 'billing_staff',
        firstName: 'Billing',
        lastName: 'Staff',
        role: 'billing_staff'
    };

    billingAdmin = {
        _id: new mongoose.Types.ObjectId(),
        username: 'billing_admin',
        firstName: 'Billing',
        lastName: 'Admin',
        role: 'billing_admin'
    };
});

after(async () => {
    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// 1. PAYMENTS
// ==========================================

test('records a partial payment and marks the charge partially paid', async () => {
    const charge = await createCharge();

    const result = await recordPayment(
        charge._id.toString(),
        { amountCentavos: 40000, method: 'cash' },
        billingStaff
    );

    assert.equal(result.charge.status, 'partially_paid');
    assert.equal(result.charge.amountPaidCentavos, 40000);
    assert.equal(result.charge.balanceCentavos, 60000);
    assert.equal(result.payment.amountCentavos, 40000);
    assert.equal(result.payment.transactionType, 'payment');
    assert.equal(await Payment.countDocuments({}), 1);
});

test('records the remaining payment and marks the charge paid', async () => {
    const charge = await createCharge();

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 40000 },
        billingStaff
    );

    const result = await recordPayment(
        charge._id.toString(),
        { amountCentavos: 60000 },
        billingStaff
    );

    assert.equal(result.charge.status, 'paid');
    assert.equal(result.charge.amountPaidCentavos, 100000);
    assert.equal(result.charge.balanceCentavos, 0);
    assert.equal(await Payment.countDocuments({}), 2);
});

test('rejects invalid and excessive payment amounts', async () => {
    const charge = await createCharge();

    for (const amountCentavos of [0, -5, 10.5, 'abc']) {
        await expectAppError(
            recordPayment(
                charge._id.toString(),
                { amountCentavos },
                billingStaff
            ),
            400
        );
    }

    await expectAppError(
        recordPayment(
            charge._id.toString(),
            { amountCentavos: 100001 },
            billingStaff
        ),
        400
    );

    assert.equal(await Payment.countDocuments({}), 0);
});

test('rejects payments on cancelled or already paid charges', async () => {
    const cancelledCharge = await createCharge();
    await updateChargeStatus(
        cancelledCharge._id.toString(),
        { status: 'cancelled', reason: 'Duplicate request.' },
        billingAdmin
    );

    await expectAppError(
        recordPayment(
            cancelledCharge._id.toString(),
            { amountCentavos: 1000 },
            billingStaff
        ),
        409
    );

    const paidCharge = await createCharge();
    await recordPayment(
        paidCharge._id.toString(),
        { amountCentavos: 100000 },
        billingStaff
    );

    await expectAppError(
        recordPayment(
            paidCharge._id.toString(),
            { amountCentavos: 1000 },
            billingStaff
        ),
        409
    );
});

test('does not allow a charge to be marked paid without a payment transaction', async () => {
    const charge = await createCharge();

    await expectAppError(
        updateChargeStatus(
            charge._id.toString(),
            { status: 'paid' },
            billingAdmin
        ),
        400
    );

    const unchanged = await PatientCharge.findById(charge._id);

    assert.equal(unchanged.status, 'pending');
    assert.equal(unchanged.amountPaidCentavos, 0);
});

// ==========================================
// 2. STATUS CHANGES AND CANCELLATION
// ==========================================

test('allows a charge to be marked as billed', async () => {
    const charge = await createCharge();

    const billed = await updateChargeStatus(
        charge._id.toString(),
        { status: 'billed' },
        billingStaff
    );

    assert.equal(billed.status, 'billed');
    assert.equal(billed.statusHistory.length, 1);
});

test('only a billing administrator can cancel a charge and a reason is required', async () => {
    const charge = await createCharge();

    await expectAppError(
        updateChargeStatus(
            charge._id.toString(),
            { status: 'cancelled', reason: 'Duplicate.' },
            billingStaff
        ),
        403
    );

    await expectAppError(
        updateChargeStatus(
            charge._id.toString(),
            { status: 'cancelled' },
            billingAdmin
        ),
        400
    );

    const cancelled = await updateChargeStatus(
        charge._id.toString(),
        { status: 'cancelled', reason: 'Duplicate laboratory request.' },
        billingAdmin
    );

    assert.equal(cancelled.status, 'cancelled');

    assert.equal(
        cancelled.statusHistory.at(-1).reason,
        'Duplicate laboratory request.'
    );

    // Cancellation is a status change: the document still exists.
    assert.equal(await PatientCharge.countDocuments({}), 1);
});

// ==========================================
// 3. REFUNDS
// ==========================================

test('processes a refund as a new auditable transaction', async () => {
    const charge = await createCharge();

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 100000 },
        billingStaff
    );

    const result = await refundCharge(
        charge._id.toString(),
        { amountCentavos: 100000, reason: 'Patient transferred.' },
        billingAdmin
    );

    assert.equal(result.charge.status, 'refunded');
    assert.equal(result.charge.amountPaidCentavos, 0);
    assert.equal(result.refund.transactionType, 'refund');

    // Original payment is preserved; the refund is an additional record.
    assert.equal(await Payment.countDocuments({}), 2);
    assert.equal(
        await Payment.countDocuments({ transactionType: 'payment' }),
        1
    );
});

test('rejects refunds from non-administrators', async () => {
    const charge = await createCharge();

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 50000 },
        billingStaff
    );

    await expectAppError(
        refundCharge(
            charge._id.toString(),
            { amountCentavos: 50000, reason: 'Test.' },
            billingStaff
        ),
        403
    );
});

// ==========================================
// 4. INVOICES
// ==========================================

test('generates an invoice for billable charges and reuses the open invoice', async () => {
    await createCharge({ totalAmountCentavos: 30000 });
    await createCharge({ totalAmountCentavos: 45000 });

    const first = await generateOrGetInvoiceForPatient(
        patient._id.toString(),
        billingStaff
    );

    assert.equal(first.created, true);
    assert.equal(first.invoice.totalAmountCentavos, 75000);
    assert.equal(first.invoice.lineItems.length, 2);
    assert.equal(first.invoice.status, 'issued');
    assert.equal(first.invoice.isOpen, true);
    assert.equal(first.invoice.currency, 'PHP');

    const second = await generateOrGetInvoiceForPatient(
        patient._id.toString(),
        billingStaff
    );

    assert.equal(second.created, false);
    assert.equal(
        second.invoice._id.toString(),
        first.invoice._id.toString()
    );
    assert.equal(await BillingInvoice.countDocuments({}), 1);
});

test('updates invoice payment figures from recorded payments', async () => {
    const charge = await createCharge({ totalAmountCentavos: 100000 });

    const { invoice } = await generateOrGetInvoiceForPatient(
        patient._id.toString(),
        billingStaff
    );

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 25000 },
        billingStaff
    );

    const refreshed = await getInvoiceById(invoice._id.toString());

    assert.equal(refreshed.amountPaidCentavos, 25000);
    assert.equal(refreshed.balanceCentavos, 75000);
    assert.equal(refreshed.status, 'partially_paid');
});

test('rejects invoice generation when there are no billable charges', async () => {
    const charge = await createCharge();

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 100000 },
        billingStaff
    );

    await expectAppError(
        generateOrGetInvoiceForPatient(
            patient._id.toString(),
            billingStaff
        ),
        400
    );
});

// ==========================================
// 5. RETRIEVAL, DASHBOARD, AND REPORTS
// ==========================================

test('lists charges by patient, source subsystem, and status', async () => {
    await createCharge({ status: 'pending' });
    await createCharge({ status: 'billed' });

    const pending = await listCharges({
        patientId: patient._id.toString(),
        sourceSubsystem: 'laboratory',
        status: 'pending'
    });

    assert.equal(pending.pagination.total, 1);
    assert.equal(pending.charges[0].status, 'pending');
});

test('groups patient charges by originating subsystem', async () => {
    await createCharge({ sourceSubsystem: 'laboratory' });
    await createCharge({ sourceSubsystem: 'pharmacy' });

    const grouped = await getPatientChargesGrouped(patient._id.toString());

    assert.equal(grouped.groups.length, 2);

    assert.deepEqual(
        grouped.groups.map((group) => group.sourceSubsystem).sort(),
        ['laboratory', 'pharmacy']
    );

    assert.equal(grouped.totals.chargeCount, 2);
});

test('computes dashboard totals from actual charge and payment records', async () => {
    const charge = await createCharge({ totalAmountCentavos: 100000 });

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 30000 },
        billingStaff
    );

    await createCharge({ totalAmountCentavos: 50000 });

    const dashboard = await getBillingDashboard();

    assert.equal(dashboard.summary.chargeCount, 2);
    assert.equal(dashboard.summary.totalChargedCentavos, 150000);
    assert.equal(dashboard.summary.totalPaidCentavos, 30000);
    assert.equal(dashboard.summary.unpaidBalanceCentavos, 120000);
    assert.equal(dashboard.summary.outstandingAccounts, 1);
    assert.equal(dashboard.summary.currency, 'PHP');
    assert.equal(dashboard.statusCounts.partially_paid, 1);
    assert.equal(dashboard.statusCounts.pending, 1);
    assert.ok(
        dashboard.bySourceSubsystem.some(
            (row) => row.sourceSubsystem === 'laboratory'
        )
    );
});

test('computes report totals and rejects invalid date ranges', async () => {
    const charge = await createCharge({ totalAmountCentavos: 80000 });

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 20000, method: 'card' },
        billingStaff
    );

    const report = await getBillingReport({});

    assert.equal(report.totals.totalChargedCentavos, 80000);
    assert.equal(report.totals.totalCollectedCentavos, 20000);
    assert.equal(report.totals.outstandingBalanceCentavos, 60000);
    assert.equal(report.payments.length, 1);
    assert.equal(report.payments[0].method, 'card');

    await expectAppError(getBillingReport({ from: 'not-a-date' }), 400);

    await expectAppError(
        getBillingReport({ from: '2026-12-31', to: '2026-01-01' }),
        400
    );
});

test('returns payment history filtered by patient', async () => {
    const charge = await createCharge();

    await recordPayment(
        charge._id.toString(),
        { amountCentavos: 1000 },
        billingStaff
    );

    const history = await listPayments({ patientId: patient._id.toString() });

    assert.equal(history.pagination.total, 1);
    assert.equal(history.payments[0].amountCentavos, 1000);
});
