const Specimen = require('./specimen.model');
const LaboratoryRequest = require('../lab-requests/laboratory-request.model');
const { logActivity } = require('../audit-logs/audit-log.service');

// 1. Create a new specimen
exports.createSpecimen = async (req, res, next) => {
    try {
        const { requestId, collectedAt, notes } = req.body;

        // Verify the lab request exists and is submitted/accepted
        const request = await LaboratoryRequest.findById(requestId);
        if (!request) {
            return res.status(404).json({ success: false, message: 'Laboratory request not found.' });
        }

        // One specimen per laboratory request: once a specimen is registered
        // the request is done at the collection stage.
        const existingSpecimen = await Specimen.findOne({ requestId });
        if (existingSpecimen) {
            return res.status(409).json({
                success: false,
                message: 'A specimen is already registered for this laboratory request.'
            });
        }

        // The specimen type is derived from the request's laboratory tests.
        // Client input is ignored so it can never overwrite the source data.
        const specimenTypes = Array.from(new Set(
            (request.tests || [])
                .filter((test) => test.status !== 'cancelled')
                .map((test) => String(test.testSnapshot?.specimenType || '').trim())
                .filter(Boolean)
        ));

        if (specimenTypes.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'The selected laboratory request has no specimen type to record.'
            });
        }

        const specimenType = specimenTypes.join(', ');

        // Generate a unique specimen code
        const randomStr = Math.random().toString(36).substring(2, 6).toUpperCase();
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const specimenCode = `SPC-${dateStr}-${randomStr}`;

        const specimen = await Specimen.create({
            specimenCode,
            requestId,
            specimenType,
            status: 'collected',
            collectedBy: req.user.id, // Assuming your auth middleware attaches user to req
            collectedAt: collectedAt || new Date(),
            notes
        });

        await logActivity(
            req.user.username,
            req.user.role,
            'REGISTER_SPECIMEN',
            'Specimen Management',
            `Registered specimen ${specimen.specimenCode} for request ${request.requestNumber}`,
            req.ip
        );

        res.status(201).json({
            success: true,
            message: 'Specimen registered successfully.',
            data: { specimen }
        });
    } catch (error) {
        next(error);
    }
};

// 2. Get all specimens (with populated request and patient data)
exports.getAllSpecimens = async (req, res, next) => {
    try {
        const specimens = await Specimen.find()
            .populate({
                path: 'requestId',
                populate: { path: 'patient', select: 'firstName lastName patientId' }
            })
            .sort({ createdAt: -1 });

        res.status(200).json({
            success: true,
            data: { specimens }
        });
    } catch (error) {
        next(error);
    }
};