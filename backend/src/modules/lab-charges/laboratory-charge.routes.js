const express = require('express');

const {
    getPatientChargesController
} = require('./laboratory-charge.controller');

const {
    authenticateServiceOrRoles
} = require('../../middleware/service-auth.middleware');

const router = express.Router();

// ==========================================
// MEDILINK LABORATORY
// LABORATORY CHARGE ROUTES
// ==========================================
// Consumed by the Billing subsystem through the service key, or by an
// authenticated billing user. The database is never exposed directly.

router.get(
    '/patient/:patientId',
    authenticateServiceOrRoles({
        roles: ['billing_staff', 'billing_admin'],
        serviceName: 'billing'
    }),
    getPatientChargesController
);

module.exports = router;
