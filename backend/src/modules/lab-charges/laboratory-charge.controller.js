const {
    getEligibleChargesForPatient
} = require('./laboratory-charge.service');

// ==========================================
// MEDILINK LABORATORY
// LABORATORY CHARGE CONTROLLER
// ==========================================

async function getPatientChargesController(req, res, next) {
    try {
        const result = await getEligibleChargesForPatient(
            req.params.patientId
        );

        return res.status(200).json({
            success: true,
            message: 'Eligible laboratory charges retrieved successfully.',
            data: result
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    getPatientChargesController
};
