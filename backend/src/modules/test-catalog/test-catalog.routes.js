const express = require('express');
const router = express.Router();
const testCatalogController = require('./test-catalog.controller');
const { requireAuth, authorizeRoles } = require('../../middleware/auth.middleware');

router.get('/', requireAuth, testCatalogController.searchTestsController);
router.post('/', requireAuth, authorizeRoles('lab_admin'), testCatalogController.createTestController);

// Form options must be declared before /:testId so it is not treated as an ID.
router.get('/options', requireAuth, testCatalogController.getTestOptionsController);

router.get('/:testId', requireAuth, testCatalogController.getTestByIdController);

// ADDED: Update route
router.patch('/:testId', requireAuth, authorizeRoles('lab_admin'), testCatalogController.updateTestController);

module.exports = router;