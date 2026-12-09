const { randomBytes } = require('node:crypto');

const PatientCharge = require('./patient-charge.model');
const Payment = require('./payment.model');
const AppError = require('../../shared/utils/app-error');

const {
    PAYMENT_METHODS
} = require('./payment.model');

// ==========================================
// MEDILINK BILLING
// PAYMENT SERVICE
// ==========================================
// Payments are append-only transactions. Original payments are never
// edited or deleted; corrections are refunds or voided records.

function isValidObjectId(value) {
    return (
        typeof value === 'string' &&
        /^[0-9a-fA-F]{24}$/.test(value)
    );
}

function getActorId(actor) {
    return actor?._id || actor?.id || null;
}

function generatePaymentNumber(transactionType = 'payment') {
    const now = new Date();
    const datePart = [
        now.getUTCFullYear(),
        String(now.getUTCMonth() + 1).padStart(2, '0'),
        String(now.getUTCDate()).padStart(2, '0')
    ].join('');

    const prefix = transactionType === 'refund' ? 'RFD' : 'PAY';
    const randomPart = randomBytes(3).toString('hex').toUpperCase();

    return `${prefix}-${datePart}-${randomPart}`;
}

function validatePagination(options = {}) {
    const page = Number(options.page ?? 1);
    const limit = Number(options.limit ?? 20);

    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AppError('Invalid pagination settings.', 400);
    }

    return { page, limit, skip: (page - 1) * limit };
}

async function createPaymentDocument(paymentData) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
        try {
            return await Payment.create({
                ...paymentData,
                paymentNumber: generatePaymentNumber(paymentData.transactionType)
            });
        } catch (error) {
            const duplicatePaymentNumber =
                error?.code === 11000 &&
                (error.keyPattern?.paymentNumber || error.keyValue?.paymentNumber);

            if (duplicatePaymentNumber && attempt < 5) {
                continue;
            }

            throw error;
        }
    }

    throw new AppError(
        'Unable to generate a unique payment number. Please try again.',
        503
    );
}

function validateTransactionInput(transactionData) {
    const amountCentavos = Number(transactionData?.amountCentavos);

    if (!Number.isInteger(amountCentavos) || amountCentavos <= 0) {
        throw new AppError(
            'Amount must be a positive integer amount in centavos.',
            400
        );
    }

    const method = transactionData?.method ?? 'cash';

    if (!PAYMENT_METHODS.includes(method)) {
        throw new AppError('Invalid payment method.', 400);
    }

    const referenceNumber = transactionData?.referenceNumber ?? '';

    if (typeof referenceNumber !== 'string' || referenceNumber.trim().length > 100) {
        throw new AppError('Invalid payment reference number.', 400);
    }

    const notes = transactionData?.notes ?? '';

    if (typeof notes !== 'string' || notes.trim().length > 500) {
        throw new AppError('Payment notes must not exceed 500 characters.', 400);
    }

    return {
        amountCentavos,
        method,
        referenceNumber: referenceNumber.trim(),
        notes: notes.trim()
    };
}

// ==========================================
// 1. RECORD A PAYMENT
// ==========================================

async function recordPayment(chargeId, paymentData, actor) {
    if (!isValidObjectId(chargeId)) {
        throw new AppError('A valid charge ID is required.', 400);
    }

    const actorId = getActorId(actor);

    if (!actorId) {
        throw new AppError('A valid authenticated user is required.', 401);
    }

    const input = validateTransactionInput(paymentData);

    const charge = await PatientCharge.findById(chargeId);

    if (!charge) {
        throw new AppError('Patient charge not found.', 404);
    }

    if (!['pending', 'billed', 'partially_paid'].includes(charge.status)) {
        throw new AppError(
            `A charge with status "${charge.status}" cannot receive a payment.`,
            409
        );
    }

    const outstandingBalance =
        charge.totalAmountCentavos - charge.amountPaidCentavos;

    if (input.amountCentavos > outstandingBalance) {
        throw new AppError(
            'Payment amount exceeds the outstanding balance.',
            400
        );
    }

    const payment = await createPaymentDocument({
        transactionType: 'payment',
        patient: charge.patient,
        charge: charge._id,
        amountCentavos: input.amountCentavos,
        currency: 'PHP',
        method: input.method,
        referenceNumber: input.referenceNumber,
        notes: input.notes,
        status: 'posted',
        receivedBy: actorId,
        receivedAt: new Date()
    });

    const newAmountPaid = charge.amountPaidCentavos + input.amountCentavos;
    const newBalance = charge.totalAmountCentavos - newAmountPaid;
    const newStatus = newBalance === 0 ? 'paid' : 'partially_paid';

    const updatedCharge = await PatientCharge.findOneAndUpdate(
        {
            _id: charge._id,
            amountPaidCentavos: charge.amountPaidCentavos,
            status: charge.status
        },
        {
            $set: {
                amountPaidCentavos: newAmountPaid,
                balanceCentavos: newBalance,
                status: newStatus,
                updatedBy: actorId
            },
            $push: {
                statusHistory: {
                    status: newStatus,
                    previousStatus: charge.status,
                    reason: `Payment of ${input.amountCentavos} centavos recorded (${payment.paymentNumber}).`,
                    changedBy: actorId,
                    changedByName: actor?.username || 'billing user',
                    changedAt: new Date(),
                    source: 'payment'
                }
            }
        },
        { returnDocument: 'after', runValidators: true }
    );

    if (!updatedCharge) {
        // Never delete the payment; void it with an audit note instead.
        await Payment.updateOne(
            { _id: payment._id },
            {
                $set: {
                    status: 'voided',
                    notes: `${input.notes} [Voided: the charge changed during processing.]`.trim()
                }
            }
        );

        throw new AppError(
            'The charge was modified by another transaction. Please review and try again.',
            409
        );
    }

    return { payment, charge: updatedCharge };
}

// ==========================================
// 2. REFUND A CHARGE
// ==========================================

async function refundCharge(chargeId, refundData, actor) {
    if (actor?.role !== 'billing_admin') {
        throw new AppError('Only a billing administrator can process a refund.', 403);
    }

    if (!isValidObjectId(chargeId)) {
        throw new AppError('A valid charge ID is required.', 400);
    }

    const actorId = getActorId(actor);

    if (!actorId) {
        throw new AppError('A valid authenticated user is required.', 401);
    }

    const input = validateTransactionInput({
        ...refundData,
        method: refundData?.method ?? 'other'
    });

    const reason = typeof refundData?.reason === 'string'
        ? refundData.reason.trim().slice(0, 500)
        : '';

    if (!reason) {
        throw new AppError('A refund reason is required.', 400);
    }

    const charge = await PatientCharge.findById(chargeId);

    if (!charge) {
        throw new AppError('Patient charge not found.', 404);
    }

    if (!['paid', 'partially_paid'].includes(charge.status)) {
        throw new AppError(
            'Only paid or partially paid charges can be refunded.',
            409
        );
    }

    if (input.amountCentavos > charge.amountPaidCentavos) {
        throw new AppError(
            'Refund amount exceeds the amount already paid.',
            400
        );
    }

    const refund = await createPaymentDocument({
        transactionType: 'refund',
        patient: charge.patient,
        charge: charge._id,
        amountCentavos: input.amountCentavos,
        currency: 'PHP',
        method: input.method,
        referenceNumber: input.referenceNumber,
        notes: reason,
        status: 'posted',
        receivedBy: actorId,
        receivedAt: new Date()
    });

    const newAmountPaid = charge.amountPaidCentavos - input.amountCentavos;
    const newBalance = charge.totalAmountCentavos - newAmountPaid;
    const newStatus = newAmountPaid === 0 ? 'refunded' : 'partially_paid';

    const updatedCharge = await PatientCharge.findOneAndUpdate(
        {
            _id: charge._id,
            amountPaidCentavos: charge.amountPaidCentavos,
            status: charge.status
        },
        {
            $set: {
                amountPaidCentavos: newAmountPaid,
                balanceCentavos: newBalance,
                status: newStatus,
                updatedBy: actorId
            },
            $push: {
                statusHistory: {
                    status: newStatus,
                    previousStatus: charge.status,
                    reason: `Refund of ${input.amountCentavos} centavos (${refund.paymentNumber}): ${reason}`,
                    changedBy: actorId,
                    changedByName: actor?.username || 'billing administrator',
                    changedAt: new Date(),
                    source: 'payment'
                }
            }
        },
        { returnDocument: 'after', runValidators: true }
    );

    if (!updatedCharge) {
        await Payment.updateOne(
            { _id: refund._id },
            {
                $set: {
                    status: 'voided',
                    notes: `${reason} [Voided: the charge changed during processing.]`.trim()
                }
            }
        );

        throw new AppError(
            'The charge was modified by another transaction. Please review and try again.',
            409
        );
    }

    return { refund, charge: updatedCharge };
}

// ==========================================
// 3. PAYMENT HISTORY
// ==========================================

async function listPayments(options = {}) {
    const { page, limit, skip } = validatePagination(options);

    const filter = {};

    if (options.patientId !== undefined && options.patientId !== '') {
        if (!isValidObjectId(options.patientId)) {
            throw new AppError('A valid patient ID is required.', 400);
        }

        filter.patient = options.patientId;
    }

    if (options.chargeId !== undefined && options.chargeId !== '') {
        if (!isValidObjectId(options.chargeId)) {
            throw new AppError('A valid charge ID is required.', 400);
        }

        filter.charge = options.chargeId;
    }

    if (options.transactionType !== undefined && options.transactionType !== '') {
        if (!['payment', 'refund'].includes(options.transactionType)) {
            throw new AppError('Invalid transaction type.', 400);
        }

        filter.transactionType = options.transactionType;
    }

    const [payments, total] = await Promise.all([
        Payment.find(filter)
            .populate('patient', 'patientId patientCode firstName middleName lastName')
            .populate('charge', 'sourceSubsystem sourceReferenceNumber status totalAmountCentavos')
            .sort({ receivedAt: -1 })
            .skip(skip)
            .limit(limit),
        Payment.countDocuments(filter)
    ]);

    return {
        payments,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
}

async function listPaymentsForCharge(chargeId) {
    if (!isValidObjectId(chargeId)) {
        throw new AppError('A valid charge ID is required.', 400);
    }

    return Payment
        .find({ charge: chargeId })
        .sort({ receivedAt: -1 });
}

module.exports = {
    recordPayment,
    refundCharge,
    listPayments,
    listPaymentsForCharge
};
