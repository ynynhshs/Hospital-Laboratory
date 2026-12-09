const PatientCharge = require('./patient-charge.model');
const Payment = require('./payment.model');
const BillingInvoice = require('./invoice.model');
const AppError = require('../../shared/utils/app-error');

const { CHARGE_STATUSES } = require('./patient-charge.model');

// ==========================================
// MEDILINK BILLING
// DASHBOARD AND REPORT SERVICE
// ==========================================

const ACTIVE_BALANCE_STATUSES = ['pending', 'billed', 'partially_paid'];

// ==========================================
// 1. BILLING DASHBOARD
// ==========================================

async function getBillingDashboard() {
    const [
        chargeStatusRows,
        sourceRows,
        invoiceStatusRows,
        outstandingPatients,
        recentCharges,
        recentPayments
    ] = await Promise.all([
        PatientCharge.aggregate([
            {
                $group: {
                    _id: '$status',
                    count: { $sum: 1 },
                    totalAmountCentavos: { $sum: '$totalAmountCentavos' },
                    amountPaidCentavos: { $sum: '$amountPaidCentavos' },
                    balanceCentavos: { $sum: '$balanceCentavos' }
                }
            }
        ]),
        PatientCharge.aggregate([
            {
                $group: {
                    _id: '$sourceSubsystem',
                    count: { $sum: 1 },
                    totalAmountCentavos: { $sum: '$totalAmountCentavos' },
                    amountPaidCentavos: { $sum: '$amountPaidCentavos' },
                    balanceCentavos: { $sum: '$balanceCentavos' }
                }
            },
            { $sort: { _id: 1 } }
        ]),
        BillingInvoice.aggregate([
            {
                $group: {
                    _id: '$status',
                    count: { $sum: 1 },
                    totalAmountCentavos: { $sum: '$totalAmountCentavos' },
                    balanceCentavos: { $sum: '$balanceCentavos' }
                }
            }
        ]),
        PatientCharge.distinct('patient', {
            status: { $in: ACTIVE_BALANCE_STATUSES },
            balanceCentavos: { $gt: 0 }
        }),
        PatientCharge
            .find({})
            .populate('patient', 'patientId patientCode firstName lastName')
            .sort({ createdAt: -1 })
            .limit(8),
        Payment
            .find({ status: 'posted' })
            .populate('patient', 'patientId firstName lastName')
            .populate('charge', 'sourceReferenceNumber')
            .sort({ receivedAt: -1 })
            .limit(8)
    ]);

    const statusCounts = Object.fromEntries(
        CHARGE_STATUSES.map((status) => [status, 0])
    );

    let totalChargedCentavos = 0;
    let totalPaidCentavos = 0;
    let unpaidBalanceCentavos = 0;
    let chargeCount = 0;

    for (const row of chargeStatusRows) {
        statusCounts[row._id] = row.count;
        chargeCount += row.count;
        totalPaidCentavos += row.amountPaidCentavos;

        if (!['cancelled', 'refunded'].includes(row._id)) {
            totalChargedCentavos += row.totalAmountCentavos;
        }

        if (ACTIVE_BALANCE_STATUSES.includes(row._id)) {
            unpaidBalanceCentavos += row.balanceCentavos;
        }
    }

    const invoiceStatusCounts = {};

    for (const row of invoiceStatusRows) {
        invoiceStatusCounts[row._id] = {
            count: row.count,
            totalAmountCentavos: row.totalAmountCentavos,
            balanceCentavos: row.balanceCentavos
        };
    }

    return {
        summary: {
            chargeCount,
            totalChargedCentavos,
            totalPaidCentavos,
            unpaidBalanceCentavos,
            outstandingAccounts: outstandingPatients.length,
            currency: 'PHP'
        },
        statusCounts,
        bySourceSubsystem: sourceRows.map((row) => ({
            sourceSubsystem: row._id,
            chargeCount: row.count,
            totalAmountCentavos: row.totalAmountCentavos,
            amountPaidCentavos: row.amountPaidCentavos,
            balanceCentavos: row.balanceCentavos
        })),
        invoiceStatusCounts,
        recentCharges,
        recentPayments
    };
}

// ==========================================
// 2. BILLING REPORTS
// ==========================================

function parseOptionalDate(value, fieldName) {
    if (value === undefined || value === null || value === '') {
        return null;
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        throw new AppError(`Invalid ${fieldName} date.`, 400);
    }

    return date;
}

async function getBillingReport(options = {}) {
    const from = parseOptionalDate(options.from, 'from');
    const to = parseOptionalDate(options.to, 'to');

    if (from && to && from > to) {
        throw new AppError('The from date must be before the to date.', 400);
    }

    const chargeDateFilter = {};

    if (from || to) {
        chargeDateFilter.createdAt = {
            ...(from ? { $gte: from } : {}),
            ...(to ? { $lte: to } : {})
        };
    }

    const paymentDateFilter = {};

    if (from || to) {
        paymentDateFilter.receivedAt = {
            ...(from ? { $gte: from } : {}),
            ...(to ? { $lte: to } : {})
        };
    }

    const [chargeRows, paymentRows] = await Promise.all([
        PatientCharge.aggregate([
            ...(Object.keys(chargeDateFilter).length
                ? [{ $match: chargeDateFilter }]
                : []),
            {
                $group: {
                    _id: {
                        sourceSubsystem: '$sourceSubsystem',
                        status: '$status'
                    },
                    count: { $sum: 1 },
                    totalAmountCentavos: { $sum: '$totalAmountCentavos' },
                    amountPaidCentavos: { $sum: '$amountPaidCentavos' },
                    balanceCentavos: { $sum: '$balanceCentavos' }
                }
            },
            {
                $sort: {
                    '_id.sourceSubsystem': 1,
                    '_id.status': 1
                }
            }
        ]),
        Payment.aggregate([
            {
                $match: {
                    status: 'posted',
                    ...paymentDateFilter
                }
            },
            {
                $group: {
                    _id: {
                        transactionType: '$transactionType',
                        method: '$method'
                    },
                    count: { $sum: 1 },
                    amountCentavos: { $sum: '$amountCentavos' }
                }
            },
            {
                $sort: {
                    '_id.transactionType': 1,
                    '_id.method': 1
                }
            }
        ])
    ]);

    const chargeSummary = chargeRows.map((row) => ({
        sourceSubsystem: row._id.sourceSubsystem,
        status: row._id.status,
        count: row.count,
        totalAmountCentavos: row.totalAmountCentavos,
        amountPaidCentavos: row.amountPaidCentavos,
        balanceCentavos: row.balanceCentavos
    }));

    const paymentSummary = paymentRows.map((row) => ({
        transactionType: row._id.transactionType,
        method: row._id.method,
        count: row.count,
        amountCentavos: row.amountCentavos
    }));

    const totalChargedCentavos = chargeSummary
        .filter((row) => !['cancelled', 'refunded'].includes(row.status))
        .reduce((total, row) => total + row.totalAmountCentavos, 0);

    const totalCollectedCentavos = paymentSummary
        .filter((row) => row.transactionType === 'payment')
        .reduce((total, row) => total + row.amountCentavos, 0);

    const totalRefundedCentavos = paymentSummary
        .filter((row) => row.transactionType === 'refund')
        .reduce((total, row) => total + row.amountCentavos, 0);

    const outstandingBalanceCentavos = chargeSummary
        .filter((row) => ACTIVE_BALANCE_STATUSES.includes(row.status))
        .reduce((total, row) => total + row.balanceCentavos, 0);

    return {
        range: {
            from: from ? from.toISOString() : null,
            to: to ? to.toISOString() : null
        },
        charges: chargeSummary,
        payments: paymentSummary,
        totals: {
            totalChargedCentavos,
            totalCollectedCentavos,
            totalRefundedCentavos,
            outstandingBalanceCentavos,
            currency: 'PHP'
        }
    };
}

module.exports = {
    getBillingDashboard,
    getBillingReport
};
