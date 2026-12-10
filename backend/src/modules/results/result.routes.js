const express = require('express');
const router = express.Router();
const resultController = require('./result.controller');
const { requireAuth, authorizeRoles } = require('../../middleware/auth.middleware');

// Result entry is available to technologists. Laboratory administrators
// can access every system feature, so they are listed explicitly.
router.post('/', requireAuth, authorizeRoles('lab_admin', 'lab_technologist'), resultController.createResult);

// Read-only access for verification and released-report viewing.
router.get('/', requireAuth, authorizeRoles('lab_admin', 'lab_technologist', 'result_verifier', 'requesting_clinician'), resultController.getAllResults);
router.get('/awaiting', requireAuth, authorizeRoles('lab_admin', 'lab_technologist'), resultController.getAwaitingResults);
router.get('/released', requireAuth, authorizeRoles('lab_admin', 'lab_technologist', 'result_verifier', 'requesting_clinician'), resultController.getReleasedResults);

// Verification, release, return, and amendment belong to the verifier role.
// Laboratory administrators can also perform them.
router.patch('/:resultId/verify', requireAuth, authorizeRoles('lab_admin', 'result_verifier'), resultController.verifyResult);

router.patch('/:resultId/release', requireAuth, authorizeRoles('lab_admin', 'result_verifier'), resultController.releaseResult);

router.patch('/:resultId/return', requireAuth, authorizeRoles('lab_admin', 'result_verifier'), resultController.returnForCorrection);

router.post('/:resultId/amendments', requireAuth, authorizeRoles('lab_admin', 'result_verifier'), resultController.amendResult);

module.exports = router;
