const express = require('express');

const {
    listPricesController,
    getPriceHistoryController,
    backfillPricesController,
    setPriceController
} = require('./laboratory-test-price.controller');

const {
    requireAuth,
    authorizeRoles
} = require('../../middleware/auth.middleware');

const router = express.Router();

// ==========================================
// MEDILINK LABORATORY
// LABORATORY TEST PRICE ROUTES
// ==========================================

// List active demonstration prices.
router.get('/', requireAuth, listPricesController);

// Ensure every laboratory test has a demonstration price.
// Insert-only: existing prices are never changed or removed.
router.post(
    '/backfill',
    requireAuth,
    authorizeRoles('lab_admin'),
    backfillPricesController
);

// View the active price and the complete price history for one test.
router.get('/:testId', requireAuth, getPriceHistoryController);

// Record a new price. The previous price is superseded, never deleted.
router.patch(
    '/:testId',
    requireAuth,
    authorizeRoles('lab_admin'),
    setPriceController
);

module.exports = router;
