const {
    syncLaboratoryChargesForPatient
} = require('./charge-sync.service');
const {
    listCharges,
    getChargeById,
    getPatientChargesGrouped,
    updateChargeStatus
} = require('./patient-charge.service');
const {
    recordPayment,
    refundCharge,
    listPayments,
    listPaymentsForCharge
} = require('./payment.service');
const {
    generateOrGetInvoiceForPatient,
    listInvoices,
    getInvoiceById
} = require('./invoice.service');
const {
    getBillingDashboard,
    getBillingReport
} = require('./billing-dashboard.service');
const {
    getPatientBillingRecord
} = require('./billing-record.service');
const { logActivity } = require('../audit-logs/audit-log.service');

// ==========================================
// MEDILINK BILLING
// BILLING CONTROLLER
// ==========================================

// ==========================================
// 1. CHARGE SYNCHRONIZATION
// ==========================================

async function syncPatientChargesController(req, res, next) {
    try {
        const result = await syncLaboratoryChargesForPatient(
            req.params.patientId,
            req.user
        );

        await logActivity(
            req.user.username,
            req.user.role,
            'SYNC_PATIENT_CHARGES',
            'Billing',
            `Synchronized laboratory charges for patient ${result.patient.patientCode} ` +
                `(created=${result.summary.created}, updated=${result.summary.updated}, ` +
                `unchanged=${result.summary.unchanged}, skipped=${result.summary.skipped}).`,
            req.ip
        );

        return res.status(200).json({
            success: true,
            message: 'Laboratory charges synchronized successfully.',
            data: result
        });
    } catch (error) {
        return next(error);
    }
}

// ==========================================
// 2. CHARGE RETRIEVAL
// ==========================================

async function listChargesController(req, res, next) {
    try {
        const result = await listCharges(req.query);

        return res.status(200).json({
            success: true,
            message: 'Patient charges retrieved successfully.',
            data: {
                charges: result.charges,
                pagination: result.pagination,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function getChargeController(req, res, next) {
    try {
        const charge = await getChargeById(req.params.chargeId);

        return res.status(200).json({
            success: true,
            message: 'Patient charge retrieved successfully.',
            data: { charge, currency: 'PHP' }
        });
    } catch (error) {
        return next(error);
    }
}

async function getPatientChargesController(req, res, next) {
    try {
        const result = await getPatientChargesGrouped(req.params.patientId);

        return res.status(200).json({
            success: true,
            message: 'Patient charges retrieved successfully.',
            data: result
        });
    } catch (error) {
        return next(error);
    }
}

async function getBillingRecordController(req, res, next) {
    try {
        const result = await getPatientBillingRecord(req.params.patientId);

        return res.status(200).json({
            success: true,
            message: 'Patient billing record retrieved successfully.',
            data: result
        });
    } catch (error) {
        return next(error);
    }
}

// ==========================================
// 3. CHARGE STATUS
// ==========================================

async function updateChargeStatusController(req, res, next) {
    try {
        const charge = await updateChargeStatus(
            req.params.chargeId,
            req.body,
            req.user
        );

        await logActivity(
            req.user.username,
            req.user.role,
            'UPDATE_CHARGE_STATUS',
            'Billing',
            `Changed charge ${charge.sourceReferenceNumber} status to ${charge.status}.`,
            req.ip
        );

        return res.status(200).json({
            success: true,
            message: 'Charge status updated successfully.',
            data: { charge, currency: 'PHP' }
        });
    } catch (error) {
        return next(error);
    }
}

// ==========================================
// 4. PAYMENTS AND REFUNDS
// ==========================================

async function recordPaymentController(req, res, next) {
    try {
        const result = await recordPayment(
            req.params.chargeId,
            req.body,
            req.user
        );

        await logActivity(
            req.user.username,
            req.user.role,
            'RECORD_PAYMENT',
            'Billing',
            `Recorded payment ${result.payment.paymentNumber} of ${result.payment.amountCentavos} centavos ` +
                `for charge ${result.charge.sourceReferenceNumber}. New status: ${result.charge.status}.`,
            req.ip
        );

        return res.status(201).json({
            success: true,
            message: 'Payment recorded successfully.',
            data: {
                payment: result.payment,
                charge: result.charge,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function refundChargeController(req, res, next) {
    try {
        const result = await refundCharge(
            req.params.chargeId,
            req.body,
            req.user
        );

        await logActivity(
            req.user.username,
            req.user.role,
            'REFUND_CHARGE',
            'Billing',
            `Processed refund ${result.refund.paymentNumber} of ${result.refund.amountCentavos} centavos ` +
                `for charge ${result.charge.sourceReferenceNumber}. New status: ${result.charge.status}.`,
            req.ip
        );

        return res.status(201).json({
            success: true,
            message: 'Refund processed successfully.',
            data: {
                refund: result.refund,
                charge: result.charge,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function listPaymentsController(req, res, next) {
    try {
        const result = await listPayments(req.query);

        return res.status(200).json({
            success: true,
            message: 'Payment history retrieved successfully.',
            data: {
                payments: result.payments,
                pagination: result.pagination,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function listChargePaymentsController(req, res, next) {
    try {
        const payments = await listPaymentsForCharge(req.params.chargeId);

        return res.status(200).json({
            success: true,
            message: 'Charge payment history retrieved successfully.',
            data: { payments, currency: 'PHP' }
        });
    } catch (error) {
        return next(error);
    }
}

// ==========================================
// 5. INVOICES
// ==========================================

async function generateInvoiceController(req, res, next) {
    try {
        const result = await generateOrGetInvoiceForPatient(
            req.params.patientId,
            req.user
        );

        if (result.created) {
            await logActivity(
                req.user.username,
                req.user.role,
                'GENERATE_INVOICE',
                'Billing',
                `Generated invoice ${result.invoice.invoiceNumber} ` +
                    `(${result.invoice.totalAmountCentavos} centavos).`,
                req.ip
            );
        }

        return res.status(result.created ? 201 : 200).json({
            success: true,
            message: result.created
                ? 'Invoice generated successfully.'
                : 'An open invoice already exists for this patient.',
            data: {
                invoice: result.invoice,
                created: result.created,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function listInvoicesController(req, res, next) {
    try {
        const result = await listInvoices(req.query);

        return res.status(200).json({
            success: true,
            message: 'Invoices retrieved successfully.',
            data: {
                invoices: result.invoices,
                pagination: result.pagination,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function getInvoiceController(req, res, next) {
    try {
        const invoice = await getInvoiceById(req.params.invoiceId);

        return res.status(200).json({
            success: true,
            message: 'Invoice retrieved successfully.',
            data: { invoice, currency: 'PHP' }
        });
    } catch (error) {
        return next(error);
    }
}

// ==========================================
// 6. DASHBOARD AND REPORTS
// ==========================================

async function getDashboardController(req, res, next) {
    try {
        const dashboard = await getBillingDashboard();

        return res.status(200).json({
            success: true,
            message: 'Billing dashboard retrieved successfully.',
            data: dashboard
        });
    } catch (error) {
        return next(error);
    }
}

async function getReportController(req, res, next) {
    try {
        const report = await getBillingReport(req.query);

        return res.status(200).json({
            success: true,
            message: 'Billing report retrieved successfully.',
            data: report
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    syncPatientChargesController,
    listChargesController,
    getChargeController,
    getPatientChargesController,
    getBillingRecordController,
    updateChargeStatusController,
    recordPaymentController,
    refundChargeController,
    listPaymentsController,
    listChargePaymentsController,
    generateInvoiceController,
    listInvoicesController,
    getInvoiceController,
    getDashboardController,
    getReportController
};
