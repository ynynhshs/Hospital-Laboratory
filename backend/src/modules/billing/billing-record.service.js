const {
    getPatientChargesGrouped
} = require('./patient-charge.service');
const {
    listInvoicesForPatient
} = require('./invoice.service');
const {
    listPayments
} = require('./payment.service');

// ==========================================
// MEDILINK BILLING
// PATIENT BILLING RECORD
// ==========================================
// Combines charges from every source subsystem with invoices and payment
// history into the patient's complete billing record.

async function getPatientBillingRecord(patientId, options = {}) {
    const grouped = await getPatientChargesGrouped(patientId);
    const invoices = await listInvoicesForPatient(patientId);
    const payments = await listPayments({
        patientId,
        page: 1,
        limit: options.paymentLimit ?? 25
    });

    const openInvoice =
        invoices.find((invoice) => invoice.isOpen) || null;

    return {
        ...grouped,
        invoices,
        openInvoice,
        payments: payments.payments,
        paymentPagination: payments.pagination
    };
}

module.exports = { getPatientBillingRecord };
