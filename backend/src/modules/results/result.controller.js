const Result = require('./result.model');
const LaboratoryRequest = require('../lab-requests/laboratory-request.model');
const Specimen = require('../specimens/specimen.model');
const { logActivity } = require('../audit-logs/audit-log.service');

// 1. Save a new result OR Update a returned result
exports.createResult = async (req, res, next) => {
    try {
        const { requestId, testId, testName, patientId, specimenId, resultValue, unit, referenceRange, remarks } = req.body;

        let result = await Result.findOne({ requestId, testId });

        if (result) {
            // If it exists, only allow update if it was returned for correction
            if (result.status === 'returned_for_correction') {
                result.resultValue = resultValue;
                result.unit = unit;
                result.referenceRange = referenceRange;
                result.remarks = remarks;
                result.enteredBy = req.user._id || req.user.id;
                result.status = 'pending_verification'; // Reset status
                result.verificationRemarks = undefined; // Clear old correction note
                await result.save();
                await logActivity(req.user.username, req.user.role, 'CORRECT_RESULT', 'Laboratory Results', `Corrected result for ${testName}`, req.ip);
                return res.status(200).json({ success: true, message: 'Corrected result resubmitted.', data: { result } });
            } else {
                return res.status(400).json({ success: false, message: 'Result already exists and cannot be edited.' });
            }
        }

        // Create new result
        result = await Result.create({
            requestId, testId, testName, patientId, specimenId, resultValue, unit, referenceRange, remarks,
            enteredBy: req.user._id || req.user.id,
            status: 'pending_verification'
        });

        await logActivity(req.user.username, req.user.role, 'ENTER_RESULT', 'Laboratory Results', `Entered result for ${testName}`, req.ip);

        res.status(201).json({ success: true, message: 'Result saved successfully.', data: { result } });
    } catch (error) {
        next(error);
    }
};

// 2. Get all results (for verification)
exports.getAllResults = async (req, res, next) => {
    try {
        const filter = {};

        // Requesting clinicians may only see released reports for their own
        // laboratory requests.
        if (req.user && req.user.role === 'requesting_clinician') {
            const requestIds = await LaboratoryRequest
                .find({ requestedBy: req.user._id || req.user.id })
                .distinct('_id');

            filter.requestId = { $in: requestIds };
            filter.status = 'released';
        }

        const results = await Result.find(filter)
            .populate('requestId', 'requestNumber')
            .populate('patientId', 'firstName lastName patientId')
            .populate('enteredBy', 'firstName lastName fullName username')
            .populate('verifiedBy', 'firstName lastName fullName username')
            .populate('releasedBy', 'firstName lastName fullName username')
            .populate('specimenId', 'specimenCode')
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, data: { results } });
    } catch (error) {
        next(error);
    }
};

// 2b. Get released laboratory reports
exports.getReleasedResults = async (req, res, next) => {
    try {
        const filter = { status: 'released' };

        if (req.user && req.user.role === 'requesting_clinician') {
            const requestIds = await LaboratoryRequest
                .find({ requestedBy: req.user._id || req.user.id })
                .distinct('_id');

            filter.requestId = { $in: requestIds };
        }

        const results = await Result.find(filter)
            .populate('requestId', 'requestNumber')
            .populate('patientId', 'firstName lastName patientId')
            .populate('enteredBy', 'firstName lastName fullName username')
            .populate('verifiedBy', 'firstName lastName fullName username')
            .populate('releasedBy', 'firstName lastName fullName username')
            .populate('specimenId', 'specimenCode')
            .sort({ releasedAt: -1 });

        res.status(200).json({ success: true, data: { results } });
    } catch (error) {
        next(error);
    }
};

// 3. Get tests that are completed but don't have results yet (OR were returned)
exports.getAwaitingResults = async (req, res, next) => {
    try {
        const requests = await LaboratoryRequest.find({ 'tests.status': 'completed' })
            .populate('patient', 'firstName lastName patientId')
            .lean();

        const existingResults = await Result.find({}, 'requestId testId status resultValue unit referenceRange verificationRemarks').lean();
        
        const resultMap = {};
        existingResults.forEach(r => { resultMap[`${r.requestId}_${r.testId}`] = r; });

        const awaiting = [];
        for (const req of requests) {
            const specimen = await Specimen.findOne({ requestId: req._id });
            
            req.tests.forEach(test => {
                if (test.status === 'completed') {
                    const key = `${req._id}_${test._id}`;
                    const existing = resultMap[key];

                    // Show if NO result exists, OR if the result was RETURNED for correction
                    if (!existing || existing.status === 'returned_for_correction') {
                        awaiting.push({
                            requestId: req._id,
                            requestNumber: req.requestNumber,
                            testId: test._id,
                            testName: test.testSnapshot.testName,
                            patientId: req.patient?._id,
                            patientName: req.patient ? `${req.patient.firstName} ${req.patient.lastName}` : 'Unknown',
                            specimenType: test.testSnapshot.specimenType || 'N/A',
                            specimenId: specimen ? specimen._id : null,
                            specimenCode: specimen ? specimen.specimenCode : 'N/A',
                            completedAt: req.completedAt || null,
                            unit: test.testSnapshot.unit || '',
                            referenceRange: test.testSnapshot.referenceRange || '',
                            // Pass correction data if it exists
                            isReturned: existing && existing.status === 'returned_for_correction',
                            verificationRemarks: existing ? existing.verificationRemarks : null,
                            previousValue: existing ? existing.resultValue : null
                        });
                    }
                }
            });
        }

        res.status(200).json({ success: true, data: { awaiting } });
    } catch (error) {
        next(error);
    }
};

// 4. Verify a Result
// Verification and release are separate actions and statuses.
exports.verifyResult = async (req, res, next) => {
    try {
        const { resultId } = req.params;
        const result = await Result.findById(resultId);
        if (!result) return res.status(404).json({ success: false, message: 'Result not found.' });

        const verifierId = String(req.user._id || req.user.id);
        const isAdmin = req.user && req.user.role === 'lab_admin';
        // Separation of duties applies to verifiers; lab admins may verify any result.
        if (!isAdmin && String(result.enteredBy) === verifierId) {
            return res.status(403).json({
                success: false,
                message: 'You cannot verify a laboratory result that you entered.'
            });
        }

        if (result.status !== 'pending_verification') {
            return res.status(409).json({
                success: false,
                message: 'Only results awaiting verification can be verified.'
            });
        }

        // Preserve the approved values used during verification.
        result.verifiedResultValue = result.resultValue;
        result.verifiedUnit = result.unit || '';
        result.verifiedReferenceRange = result.referenceRange || '';

        result.status = 'verified';
        result.verifiedBy = req.user._id || req.user.id;
        result.verifiedAt = new Date();
        await result.save();

        await logActivity(req.user.username, req.user.role, 'VERIFY_RESULT', 'Laboratory Results', `Verified result for ${result.testName}`, req.ip);

        res.status(200).json({
            success: true,
            message: 'Result verified successfully. It is ready for release.',
            data: { result }
        });
    } catch (error) {
        next(error);
    }
};

// 5. Release a Verified Result
exports.releaseResult = async (req, res, next) => {
    try {
        const { resultId } = req.params;
        const result = await Result.findById(resultId);
        if (!result) return res.status(404).json({ success: false, message: 'Result not found.' });

        if (result.status !== 'verified' || !result.verifiedBy || !result.verifiedAt) {
            return res.status(409).json({
                success: false,
                message: 'Only a successfully verified result can be released.'
            });
        }

        result.status = 'released';
        result.releasedBy = req.user._id || req.user.id;
        result.releasedAt = new Date();
        await result.save();

        await logActivity(req.user.username, req.user.role, 'RELEASE_RESULT', 'Laboratory Results', `Released result for ${result.testName}`, req.ip);

        res.status(200).json({
            success: true,
            message: 'Result released successfully.',
            data: { result }
        });
    } catch (error) {
        next(error);
    }
};

// 6. Amend a Released Result
// The original report is preserved; a new amendment result must go through
// verification and release again.
exports.amendResult = async (req, res, next) => {
    try {
        const { resultId } = req.params;
        const { resultValue, remarks, reason } = req.body || {};

        const original = await Result.findById(resultId);
        if (!original) return res.status(404).json({ success: false, message: 'Result not found.' });

        if (original.status !== 'released') {
            return res.status(409).json({
                success: false,
                message: 'Only released results can be amended.'
            });
        }

        if (typeof reason !== 'string' || !reason.trim()) {
            return res.status(400).json({
                success: false,
                message: 'An amendment reason is required.'
            });
        }

        if (typeof resultValue !== 'string' || !resultValue.trim()) {
            return res.status(400).json({
                success: false,
                message: 'An amended result value is required.'
            });
        }

        // Unit and reference range always come from the original approved
        // configuration, never from the client.
        const amendment = await Result.create({
            requestId: original.requestId,
            testId: original.testId,
            testName: original.testName,
            patientId: original.patientId,
            specimenId: original.specimenId,
            resultValue: resultValue.trim(),
            unit: original.unit,
            referenceRange: original.referenceRange,
            remarks: typeof remarks === 'string' ? remarks.trim() : '',
            enteredBy: req.user._id || req.user.id,
            status: 'pending_verification',
            amendsResultId: original._id,
            amendmentReason: reason.trim()
        });

        original.status = 'amended';
        original.amendedByResultId = amendment._id;
        await original.save();

        await logActivity(req.user.username, req.user.role, 'AMEND_RESULT', 'Laboratory Results', `Amended released result for ${original.testName}`, req.ip);

        res.status(201).json({
            success: true,
            message: 'Amendment created. It must be verified and released.',
            data: { result: amendment, amendedResult: original }
        });
    } catch (error) {
        next(error);
    }
};

// 5. Return Result for Correction
exports.returnForCorrection = async (req, res, next) => {
    try {
        const { resultId } = req.params;
        const { remarks } = req.body;

        if (!remarks || !remarks.trim()) {
            return res.status(400).json({ success: false, message: 'A reason for returning is required.' });
        }

        const result = await Result.findById(resultId);
        if (!result) return res.status(404).json({ success: false, message: 'Result not found.' });

        result.status = 'returned_for_correction';
        result.verificationRemarks = remarks.trim();
        result.verifiedBy = req.user._id || req.user.id;
        result.verifiedAt = new Date();
        await result.save();

        await logActivity(req.user.username, req.user.role, 'RETURN_RESULT', 'Laboratory Results', `Returned result for ${result.testName} for correction`, req.ip);


        res.status(200).json({ success: true, message: 'Result returned to technologist for correction.', data: { result } });
    } catch (error) {
        next(error);
    }
};