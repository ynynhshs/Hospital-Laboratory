const express = require('express');

const {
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
} = require('./billing.controller');

const {
    requireAuth,
    authorizeBillingRoles
} = require('../../middleware/auth.middleware');

const router = express.Router();

// ==========================================
// MEDILINK BILLING
// BILLING ROUTES
// ==========================================
// Every billing endpoint requires an authenticated user with a Billing
// role. Laboratory administrators do not implicitly receive billing access.

router.use(requireAuth);
router.use(authorizeBillingRoles('billing_admin', 'billing_staff'));

// Dashboard and reports.
router.get('/dashboard', getDashboardController);
router.get('/reports/summary', getReportController);

// Charges.
router.get('/charges', listChargesController);
router.get('/charges/:chargeId', getChargeController);
router.get('/charges/:chargeId/payments', listChargePaymentsController);

router.patch('/charges/:chargeId/status', updateChargeStatusController);
router.post('/charges/:chargeId/payments', recordPaymentController);

// Refunds are restricted to billing administrators.
router.post(
    '/charges/:chargeId/refunds',
    authorizeBillingRoles('billing_admin'),
    refundChargeController
);

// Patient billing records and synchronization.
router.get('/patients/:patientId/charges', getPatientChargesController);
router.get('/patients/:patientId/billing-record', getBillingRecordController);
router.post('/patients/:patientId/sync', syncPatientChargesController);

// Invoices.
router.get('/invoices', listInvoicesController);
router.get('/invoices/:invoiceId', getInvoiceController);
router.post('/patients/:patientId/invoices', generateInvoiceController);

// Payment history.
router.get('/payments', listPaymentsController);

module.exports = router;
