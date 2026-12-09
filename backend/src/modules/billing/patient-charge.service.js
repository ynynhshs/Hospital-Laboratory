const Patient = require('../core/patient.model');
const PatientCharge = require('./patient-charge.model');
const AppError = require('../../shared/utils/app-error');

const {
    CHARGE_STATUSES,
    SOURCE_SUBSYSTEMS
} = require('./patient-charge.model');

// ==========================================
// MEDILINK BILLING
// PATIENT CHARGE SERVICE
// ==========================================

function isValidObjectId(value) {
    return (
        typeof value === 'string' &&
        /^[0-9a-fA-F]{24}$/.test(value)
    );
}

function normalizePagination(options = {}) {
    const page = Number(options.page ?? 1);
    const limit = Number(options.limit ?? 10);

    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AppError('Invalid pagination settings.', 400);
    }

    return { page, limit, skip: (page - 1) * limit };
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getPatientCode(patient) {
    return patient?.patientId || patient?.patientCode || String(patient?._id || '');
}

function getActorId(actor) {
    return actor?._id || actor?.id || null;
}

function getActorName(actor) {
    if (!actor) {
        return 'system';
    }

    return (
        [actor.firstName, actor.lastName].filter(Boolean).join(' ') ||
        actor.username ||
        'system'
    );
}

async function findPatientOrFail(patientId) {
    if (!isValidObjectId(patientId)) {
        throw new AppError('A valid patient ID is required.', 400);
    }

    const patient = await Patient
        .findById(patientId)
        .select('patientId patientCode firstName middleName lastName sex birthDate contactNo contactNumber');

    if (!patient) {
        throw new AppError('Patient not found.', 404);
    }

    return patient;
}

// ==========================================
// 1. LIST CHARGES
// ==========================================

async function listCharges(options = {}) {
    const { page, limit, skip } = normalizePagination(options);

    const filter = {};

    if (options.patientId !== undefined && options.patientId !== '') {
        if (!isValidObjectId(options.patientId)) {
            throw new AppError('A valid patient ID is required.', 400);
        }

        filter.patient = options.patientId;
    }

    if (options.sourceSubsystem !== undefined && options.sourceSubsystem !== '') {
        if (!SOURCE_SUBSYSTEMS.includes(options.sourceSubsystem)) {
            throw new AppError('Invalid source subsystem.', 400);
        }

        filter.sourceSubsystem = options.sourceSubsystem;
    }

    if (options.status !== undefined && options.status !== '') {
        if (!CHARGE_STATUSES.includes(options.status)) {
            throw new AppError('Invalid charge status.', 400);
        }

        filter.status = options.status;
    }

    if (options.search !== undefined && options.search !== '') {
        if (
            typeof options.search !== 'string' ||
            !options.search.trim() ||
            options.search.trim().length > 100
        ) {
            throw new AppError('Invalid charge search term.', 400);
        }

        const searchRegex = new RegExp(escapeRegex(options.search.trim()), 'i');

        filter.$or = [
            { sourceReferenceNumber: searchRegex },
            { description: searchRegex },
            { patientCode: searchRegex }
        ];
    }

    const [charges, total] = await Promise.all([
        PatientCharge.find(filter)
            .populate('patient', 'patientId patientCode firstName middleName lastName')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit),
        PatientCharge.countDocuments(filter)
    ]);

    return {
        charges,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
}

// ==========================================
// 2. GET CHARGE BY ID
// ==========================================

async function getChargeById(chargeId) {
    if (!isValidObjectId(chargeId)) {
        throw new AppError('A valid charge ID is required.', 400);
    }

    const charge = await PatientCharge
        .findById(chargeId)
        .populate('patient', 'patientId patientCode firstName middleName lastName sex birthDate contactNo contactNumber')
        .populate('createdBy', 'username firstName lastName role')
        .populate('updatedBy', 'username firstName lastName role');

    if (!charge) {
        throw new AppError('Patient charge not found.', 404);
    }

    return charge;
}

// ==========================================
// 3. GROUPED PATIENT CHARGES
// ==========================================

async function getPatientChargesGrouped(patientId) {
    const patient = await findPatientOrFail(patientId);

    const charges = await PatientCharge
        .find({ patient: patient._id })
        .sort({ createdAt: -1 });

    const statusCounts = Object.fromEntries(
        CHARGE_STATUSES.map((status) => [status, 0])
    );

    let totalChargedCentavos = 0;
    let totalPaidCentavos = 0;
    let outstandingBalanceCentavos = 0;

    for (const charge of charges) {
        statusCounts[charge.status] += 1;

        totalPaidCentavos += charge.amountPaidCentavos;

        if (!['cancelled', 'refunded'].includes(charge.status)) {
            totalChargedCentavos += charge.totalAmountCentavos;
        }

        if (['pending', 'billed', 'partially_paid'].includes(charge.status)) {
            outstandingBalanceCentavos += charge.balanceCentavos;
        }
    }

    const groups = SOURCE_SUBSYSTEMS
        .map((sourceSubsystem) => {
            const sourceCharges = charges.filter(
                (charge) => charge.sourceSubsystem === sourceSubsystem
            );

            return {
                sourceSubsystem,
                chargeCount: sourceCharges.length,
                totalAmountCentavos: sourceCharges.reduce(
                    (total, charge) =>
                        ['cancelled', 'refunded'].includes(charge.status)
                            ? total
                            : total + charge.totalAmountCentavos,
                    0
                ),
                outstandingBalanceCentavos: sourceCharges.reduce(
                    (total, charge) =>
                        ['pending', 'billed', 'partially_paid'].includes(charge.status)
                            ? total + charge.balanceCentavos
                            : total,
                    0
                ),
                charges: sourceCharges
            };
        })
        .filter((group) => group.chargeCount > 0);

    return {
        patient: {
            id: patient._id.toString(),
            patientCode: getPatientCode(patient),
            firstName: patient.firstName || '',
            middleName: patient.middleName || '',
            lastName: patient.lastName || '',
            fullName: [
                patient.firstName,
                patient.middleName,
                patient.lastName
            ].filter(Boolean).join(' ')
        },
        groups,
        charges,
        totals: {
            chargeCount: charges.length,
            totalChargedCentavos,
            totalPaidCentavos,
            outstandingBalanceCentavos,
            currency: 'PHP',
            statusCounts
        }
    };
}

// ==========================================
// 4. UPDATE CHARGE STATUS (AUDITABLE)
// ==========================================

const ALLOWED_MANUAL_TRANSITIONS = {
    pending: ['billed', 'cancelled'],
    billed: ['cancelled'],
    partially_paid: [],
    paid: [],
    cancelled: [],
    refunded: []
};

async function updateChargeStatus(chargeId, statusData, actor) {
    if (!isValidObjectId(chargeId)) {
        throw new AppError('A valid charge ID is required.', 400);
    }

    const targetStatus = statusData?.status;

    if (!CHARGE_STATUSES.includes(targetStatus)) {
        throw new AppError('Invalid charge status.', 400);
    }

    // Paid states are only reachable through a recorded payment.
    if (['paid', 'partially_paid'].includes(targetStatus)) {
        throw new AppError(
            'This status is set automatically when a payment is recorded.',
            400
        );
    }

    // Refunds require a refund transaction.
    if (targetStatus === 'refunded') {
        throw new AppError(
            'Use the refund endpoint to refund a charge.',
            400
        );
    }

    const charge = await PatientCharge.findById(chargeId);

    if (!charge) {
        throw new AppError('Patient charge not found.', 404);
    }

    const previousStatus = charge.status;
    const allowedTargets = ALLOWED_MANUAL_TRANSITIONS[previousStatus] || [];

    if (!allowedTargets.includes(targetStatus)) {
        throw new AppError(
            `A charge with status "${previousStatus}" cannot be changed to "${targetStatus}".`,
            409
        );
    }

    const reason = typeof statusData?.reason === 'string'
        ? statusData.reason.trim().slice(0, 500)
        : '';

    if (targetStatus === 'cancelled') {
        if (actor?.role !== 'billing_admin') {
            throw new AppError('Only a billing administrator can cancel a charge.', 403);
        }

        if (charge.amountPaidCentavos > 0) {
            throw new AppError(
                'A charge with recorded payments cannot be cancelled. Process a refund instead.',
                409
            );
        }

        if (!reason) {
            throw new AppError('A cancellation reason is required.', 400);
        }
    }

    charge.status = targetStatus;
    charge.updatedBy = getActorId(actor);

    charge.statusHistory.push({
        status: targetStatus,
        previousStatus,
        reason: reason || `Status changed to ${targetStatus}.`,
        changedBy: getActorId(actor),
        changedByName: getActorName(actor),
        changedAt: new Date(),
        source: 'user'
    });

    await charge.save();

    return charge;
}

module.exports = {
    listCharges,
    getChargeById,
    getPatientChargesGrouped,
    updateChargeStatus
};
