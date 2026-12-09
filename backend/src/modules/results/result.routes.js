const express = require('express');
const router = express.Router();
const resultController = require('./result.controller');
const { requireAuth, authorizeRoles } = require('../../middleware/auth.middleware');

// Result entry is limited to the technologist role. Administrators retain
// the existing lab_admin override in authorizeRoles.
router.post('/', requireAuth, authorizeRoles('lab_technologist'), resultController.createResult);

// Read-only access for verification and released-report viewing.
router.get('/', requireAuth, authorizeRoles('lab_admin', 'lab_technologist', 'result_verifier', 'requesting_clinician'), resultController.getAllResults);
router.get('/awaiting', requireAuth, authorizeRoles('lab_technologist'), resultController.getAwaitingResults);
router.get('/released', requireAuth, authorizeRoles('lab_admin', 'lab_technologist', 'result_verifier', 'requesting_clinician'), resultController.getReleasedResults);

// Verification, release, return, and amendment belong to the verifier role.
router.patch('/:resultId/verify', requireAuth, authorizeRoles('result_verifier'), resultController.verifyResult);

router.patch('/:resultId/release', requireAuth, authorizeRoles('result_verifier'), resultController.releaseResult);

router.patch('/:resultId/return', requireAuth, authorizeRoles('result_verifier'), resultController.returnForCorrection);

router.post('/:resultId/amendments', requireAuth, authorizeRoles('result_verifier'), resultController.amendResult);

module.exports = router;
