const Patient = require('../core/patient.model');
const PatientCharge = require('./patient-charge.model');
const {
    fetchEligibleLaboratoryCharges
} = require('./laboratory-api.client');
const AppError = require('../../shared/utils/app-error');

// ==========================================
// MEDILINK BILLING
// CHARGE SYNCHRONIZATION SERVICE
// ==========================================
// Pulls eligible charges from the Laboratory API and reconciles them into
// the Billing-owned patient_charges collection.
//
// Guarantees:
// - No duplicate charges (unique sourceSubsystem + sourceRecordId index).
// - Source prices are validated on the backend and can never be overwritten
//   by a frontend request.
// - Charges with payments or final statuses are never silently changed.
// - Nothing is ever deleted.

function isValidObjectId(value) {
    return (
        typeof value === 'string' &&
        /^[0-9a-fA-F]{24}$/.test(value)
    );
}

function toDateOrNull(value) {
    if (!value) {
        return null;
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function getPatientCode(patient) {
    return patient?.patientId || patient?.patientCode || String(patient?._id || '');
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

function getActorId(actor) {
    return actor?._id || actor?.id || null;
}

function buildDescription(sourceReferenceNumber, itemCount) {
    return `Laboratory charges for request ${sourceReferenceNumber} (${itemCount} test${itemCount === 1 ? '' : 's'}).`;
}

// ==========================================
// 1. VALIDATE AN UPSTREAM LABORATORY CHARGE
// ==========================================

function validateLaboratoryChargePayload(charge, patient) {
    if (!charge || typeof charge !== 'object' || Array.isArray(charge)) {
        throw new AppError('The Laboratory subsystem returned an invalid charge.', 502);
    }

    if (charge.sourceSubsystem !== 'laboratory') {
        throw new AppError('The Laboratory subsystem returned a charge with an invalid source.', 502);
    }

    if (!isValidObjectId(charge.sourceRecordId)) {
        throw new AppError('The Laboratory subsystem returned a charge with an invalid request ID.', 502);
    }

    if (
        typeof charge.sourceReferenceNumber !== 'string' ||
        !charge.sourceReferenceNumber.trim() ||
        charge.sourceReferenceNumber.trim().length > 100
    ) {
        throw new AppError('The Laboratory subsystem returned a charge with an invalid request number.', 502);
    }

    const sourcePatientId = charge.patient?.id;

    if (!sourcePatientId || String(sourcePatientId) !== patient._id.toString()) {
        throw new AppError(
            'The Laboratory charge does not belong to the requested patient.',
            409
        );
    }

    const localPatientCode = getPatientCode(patient);
    const sourcePatientCode = charge.patient?.patientCode;

    if (
        sourcePatientCode &&
        localPatientCode &&
        String(sourcePatientCode).trim().toUpperCase() !==
            String(localPatientCode).trim().toUpperCase()
    ) {
        throw new AppError(
            'The Laboratory charge patient code does not match the patient record.',
            409
        );
    }

    if (!Array.isArray(charge.chargeItems) || charge.chargeItems.length === 0) {
        throw new AppError('The Laboratory charge has no chargeable items.', 502);
    }

    const seenItemIds = new Set();
    const chargeItems = [];
    let computedTotalCentavos = 0;

    for (const item of charge.chargeItems) {
        if (!item || typeof item !== 'object') {
            throw new AppError('The Laboratory charge contains an invalid item.', 502);
        }

        const sourceItemId = String(item.sourceItemId || '').trim();

        if (!sourceItemId) {
            throw new AppError('The Laboratory charge item is missing its source reference.', 502);
        }

        if (seenItemIds.has(sourceItemId)) {
            throw new AppError('The Laboratory charge contains duplicate items.', 502);
        }

        seenItemIds.add(sourceItemId);

        const quantity = Number(item.quantity);

        if (!Number.isInteger(quantity) || quantity < 1) {
            throw new AppError('The Laboratory charge item has an invalid quantity.', 502);
        }

        const unitPriceCentavos = Number(item.unitPriceCentavos);

        if (!Number.isInteger(unitPriceCentavos) || unitPriceCentavos < 0) {
            throw new AppError('The Laboratory charge item has an invalid unit price.', 502);
        }

        const expectedSubtotal = quantity * unitPriceCentavos;
        const subtotalCentavos = Number(item.subtotalCentavos);

        if (
            !Number.isInteger(subtotalCentavos) ||
            subtotalCentavos !== expectedSubtotal
        ) {
            throw new AppError('The Laboratory charge item subtotal is inconsistent.', 502);
        }

        if (item.currency && item.currency !== 'PHP') {
            throw new AppError('The Laboratory charge uses an unsupported currency.', 502);
        }

        computedTotalCentavos += subtotalCentavos;

        chargeItems.push({
            sourceItemId,
            serviceId: String(item.testId || ''),
            serviceCode: String(item.testCode || ''),
            serviceName: String(item.testName || 'Laboratory test'),
            category: String(item.category || ''),
            quantity,
            unitPriceCentavos,
            subtotalCentavos,
            currency: 'PHP'
        });
    }

    const totalAmountCentavos = Number(charge.totalAmountCentavos);

    if (
        !Number.isInteger(totalAmountCentavos) ||
        totalAmountCentavos < 0 ||
        totalAmountCentavos !== computedTotalCentavos
    ) {
        throw new AppError('The Laboratory charge total is inconsistent.', 502);
    }

    return {
        sourceSubsystem: 'laboratory',
        sourceRecordId: String(charge.sourceRecordId),
        sourceReferenceNumber: charge.sourceReferenceNumber.trim(),
        sourceStatus: String(charge.requestStatus || ''),
        sourceCreatedAt: toDateOrNull(charge.requestCreatedAt),
        sourceCompletedAt: toDateOrNull(charge.requestCompletedAt),
        chargeItems,
        totalAmountCentavos,
        priceIsDemonstration: charge.chargeItems.some(
            (item) => item.priceIsDemonstration !== false
        )
    };
}

// ==========================================
// 2. RECONCILE ONE CHARGE (INSERT OR UPDATE)
// ==========================================

function summarizeItems(items) {
    return JSON.stringify(
        items.map((item) => ({
            sourceItemId: item.sourceItemId,
            quantity: item.quantity,
            unitPriceCentavos: item.unitPriceCentavos,
            subtotalCentavos: item.subtotalCentavos
        }))
    );
}

async function upsertLaboratoryCharge(validatedCharge, patient, actor) {
    const sourceFilter = {
        sourceSubsystem: 'laboratory',
        sourceRecordId: validatedCharge.sourceRecordId
    };

    const now = new Date();
    const actorId = getActorId(actor);
    const actorName = getActorName(actor);

    let existing = await PatientCharge.findOne(sourceFilter);

    if (!existing) {
        try {
            const created = await PatientCharge.create({
                patient: patient._id,
                patientCode: getPatientCode(patient),
                sourceSubsystem: 'laboratory',
                sourceRecordId: validatedCharge.sourceRecordId,
                sourceReferenceNumber: validatedCharge.sourceReferenceNumber,
                description: buildDescription(
                    validatedCharge.sourceReferenceNumber,
                    validatedCharge.chargeItems.length
                ),
                chargeItems: validatedCharge.chargeItems,
                quantity: validatedCharge.chargeItems.length,
                unitPriceCentavos: validatedCharge.totalAmountCentavos,
                subtotalCentavos: validatedCharge.totalAmountCentavos,
                totalAmountCentavos: validatedCharge.totalAmountCentavos,
                amountPaidCentavos: 0,
                balanceCentavos: validatedCharge.totalAmountCentavos,
                currency: 'PHP',
                status: 'pending',
                sourceStatus: validatedCharge.sourceStatus,
                sourceCreatedAt: validatedCharge.sourceCreatedAt,
                sourceCompletedAt: validatedCharge.sourceCompletedAt,
                lastSyncedAt: now,
                syncStatus: 'synced',
                syncMessage: '',
                priceIsDemonstration: validatedCharge.priceIsDemonstration,
                statusHistory: [
                    {
                        status: 'pending',
                        previousStatus: null,
                        reason: 'Charge synchronized from the Laboratory subsystem.',
                        changedBy: actorId,
                        changedByName: actorName,
                        changedAt: now,
                        source: 'sync'
                    }
                ],
                createdBy: actorId,
                updatedBy: actorId
            });

            return { outcome: 'created', charge: created };
        } catch (error) {
            if (error && error.code === 11000) {
                // A concurrent synchronization inserted it first.
                existing = await PatientCharge.findOne(sourceFilter);
            } else {
                throw error;
            }
        }
    }

    if (!existing) {
        throw new AppError('Unable to reconcile the synchronized charge.', 500);
    }

    const sourceChanged =
        existing.totalAmountCentavos !== validatedCharge.totalAmountCentavos ||
        existing.sourceReferenceNumber !== validatedCharge.sourceReferenceNumber ||
        existing.sourceStatus !== validatedCharge.sourceStatus ||
        summarizeItems(existing.chargeItems) !== summarizeItems(validatedCharge.chargeItems);

    if (!sourceChanged) {
        existing.lastSyncedAt = now;
        existing.syncStatus = 'synced';
        existing.syncMessage = '';
        await existing.save();

        return { outcome: 'unchanged', charge: existing };
    }

    const isProtected =
        ['paid', 'refunded', 'cancelled'].includes(existing.status) ||
        existing.amountPaidCentavos > 0;

    if (isProtected) {
        existing.lastSyncedAt = now;
        existing.syncStatus = 'stale';
        existing.syncMessage =
            'The source charge changed, but this charge already has payments or a final status. Manual review is required.';
        await existing.save();

        return { outcome: 'skipped', charge: existing };
    }

    const previousTotalCentavos = existing.totalAmountCentavos;

    existing.chargeItems = validatedCharge.chargeItems;
    existing.quantity = validatedCharge.chargeItems.length;
    existing.unitPriceCentavos = validatedCharge.totalAmountCentavos;
    existing.subtotalCentavos = validatedCharge.totalAmountCentavos;
    existing.totalAmountCentavos = validatedCharge.totalAmountCentavos;
    existing.balanceCentavos =
        validatedCharge.totalAmountCentavos - existing.amountPaidCentavos;
    existing.description = buildDescription(
        validatedCharge.sourceReferenceNumber,
        validatedCharge.chargeItems.length
    );
    existing.sourceReferenceNumber = validatedCharge.sourceReferenceNumber;
    existing.sourceStatus = validatedCharge.sourceStatus;
    existing.sourceCreatedAt = validatedCharge.sourceCreatedAt;
    existing.sourceCompletedAt = validatedCharge.sourceCompletedAt;
    existing.lastSyncedAt = now;
    existing.syncStatus = 'synced';
    existing.syncMessage = '';
    existing.priceIsDemonstration = validatedCharge.priceIsDemonstration;
    existing.updatedBy = actorId;

    existing.statusHistory.push({
        status: existing.status,
        previousStatus: existing.status,
        reason: `Source charge reconciled (${previousTotalCentavos} -> ${validatedCharge.totalAmountCentavos} centavos).`,
        changedBy: actorId,
        changedByName: actorName,
        changedAt: now,
        source: 'sync'
    });

    await existing.save();

    return { outcome: 'updated', charge: existing };
}

// ==========================================
// 3. SYNCHRONIZE ALL ELIGIBLE CHARGES FOR A PATIENT
// ==========================================

async function syncLaboratoryChargesForPatient(patientId, actor, options = {}) {
    if (!isValidObjectId(patientId)) {
        throw new AppError('A valid patient ID is required.', 400);
    }

    const patient = await Patient
        .findById(patientId)
        .select('patientId patientCode firstName middleName lastName');

    if (!patient) {
        throw new AppError('Patient not found.', 404);
    }

    const fetchCharges =
        typeof options.fetchCharges === 'function'
            ? options.fetchCharges
            : fetchEligibleLaboratoryCharges;

    const responseData = await fetchCharges(patientId);

    if (
        !responseData ||
        typeof responseData !== 'object' ||
        !Array.isArray(responseData.charges)
    ) {
        throw new AppError(
            'The Laboratory subsystem returned an invalid charge response.',
            502
        );
    }

    if (
        responseData.patient?.id &&
        String(responseData.patient.id) !== patient._id.toString()
    ) {
        throw new AppError(
            'The Laboratory subsystem returned charges for a different patient.',
            409
        );
    }

    // Validate the complete response BEFORE writing anything so an invalid
    // payload cannot leave partially synchronized charges behind.
    const validatedCharges = responseData.charges.map((charge) =>
        validateLaboratoryChargePayload(charge, patient)
    );

    const seenSourceRecordIds = new Set();

    for (const charge of validatedCharges) {
        if (seenSourceRecordIds.has(charge.sourceRecordId)) {
            throw new AppError(
                'The Laboratory subsystem returned duplicate charges.',
                502
            );
        }

        seenSourceRecordIds.add(charge.sourceRecordId);
    }

    const summary = {
        fetched: validatedCharges.length,
        created: 0,
        updated: 0,
        unchanged: 0,
        skipped: 0,
        flaggedForReview: 0
    };

    const results = [];

    for (const charge of validatedCharges) {
        const result = await upsertLaboratoryCharge(charge, patient, actor);

        summary[result.outcome] += 1;

        results.push({
            chargeId: result.charge._id.toString(),
            sourceRecordId: result.charge.sourceRecordId,
            sourceReferenceNumber: result.charge.sourceReferenceNumber,
            status: result.charge.status,
            totalAmountCentavos: result.charge.totalAmountCentavos,
            outcome: result.outcome
        });
    }

    // Previously synchronized charges that the Laboratory no longer returns
    // as eligible are flagged for manual review. They are never cancelled or
    // deleted automatically.
    const fetchedSourceRecordIds = validatedCharges.map(
        (charge) => charge.sourceRecordId
    );

    const unmatchedCharges = await PatientCharge.find({
        patient: patient._id,
        sourceSubsystem: 'laboratory',
        sourceRecordId: { $nin: fetchedSourceRecordIds },
        status: { $in: ['pending', 'billed', 'partially_paid'] },
        syncStatus: { $ne: 'stale' }
    });

    for (const unmatchedCharge of unmatchedCharges) {
        unmatchedCharge.syncStatus = 'stale';
        unmatchedCharge.syncMessage =
            'The Laboratory subsystem no longer returns this charge as eligible. The source request may have been cancelled or changed. Manual review is required.';
        unmatchedCharge.lastSyncedAt = new Date();
        await unmatchedCharge.save();
        summary.flaggedForReview += 1;
    }

    return {
        patient: {
            id: patient._id.toString(),
            patientCode: getPatientCode(patient),
            fullName: [
                patient.firstName,
                patient.middleName,
                patient.lastName
            ].filter(Boolean).join(' ')
        },
        sourceSubsystem: 'laboratory',
        summary,
        charges: results
    };
}

module.exports = {
    syncLaboratoryChargesForPatient,
    validateLaboratoryChargePayload
};
