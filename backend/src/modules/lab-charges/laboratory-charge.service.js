const Patient = require('../core/patient.model');
const LaboratoryRequest = require('../lab-requests/laboratory-request.model');
const {
    getOrCreateActivePricesForTests
} = require('../lab-pricing/laboratory-test-price.service');
const AppError = require('../../shared/utils/app-error');

// ==========================================
// MEDILINK LABORATORY
// ELIGIBLE LABORATORY CHARGES SERVICE
// ==========================================
// Read-only projection of laboratory requests for the Billing subsystem.
// Draft and cancelled requests are never billable. Price snapshots recorded
// on the request are the source of truth; the current catalog price is used
// only for legacy requests that never captured a price.

const ELIGIBLE_REQUEST_STATUSES = [
    'submitted',
    'accepted',
    'in_progress',
    'partially_completed',
    'completed'
];

function isValidObjectId(value) {
    return (
        typeof value === 'string' &&
        /^[0-9a-fA-F]{24}$/.test(value)
    );
}

async function resolvePatient(patientIdentifier) {
    if (typeof patientIdentifier !== 'string' || !patientIdentifier.trim()) {
        throw new AppError('A valid patient ID is required.', 400);
    }

    const identifier = patientIdentifier.trim();

    if (isValidObjectId(identifier)) {
        return Patient.findById(identifier);
    }

    const normalizedCode = identifier.toUpperCase();

    return Patient.findOne({
        $or: [
            { patientId: normalizedCode },
            { patientCode: normalizedCode }
        ]
    });
}

function getPatientCode(patient) {
    return patient?.patientId || patient?.patientCode || String(patient?._id || '');
}

function getPatientFullName(patient) {
    return [
        patient?.firstName,
        patient?.middleName,
        patient?.lastName
    ].filter(Boolean).join(' ') || getPatientCode(patient);
}

function toPublicPatient(patient) {
    return {
        id: patient._id.toString(),
        patientCode: getPatientCode(patient),
        firstName: patient.firstName || '',
        middleName: patient.middleName || '',
        lastName: patient.lastName || '',
        fullName: getPatientFullName(patient),
        sex: patient.sex || '',
        birthDate: patient.birthDate || null,
        contactNo: patient.contactNo || patient.contactNumber || ''
    };
}

function buildChargeItem(requestedTest, fallbackPriceMap) {
    const snapshot = requestedTest.testSnapshot || {};

    const hasCapturedPrice = Boolean(snapshot.priceCapturedAt);
    const fallbackPrice = requestedTest.test
        ? fallbackPriceMap.get(requestedTest.test.toString())
        : null;

    let unitPriceCentavos;
    let priceIsDemonstration;
    let priceSource;

    if (hasCapturedPrice) {
        unitPriceCentavos = Number.isInteger(snapshot.unitPriceCentavos)
            ? snapshot.unitPriceCentavos
            : 0;
        priceIsDemonstration = snapshot.priceIsDemonstration !== false;
        priceSource = 'request_snapshot';
    } else if (fallbackPrice) {
        unitPriceCentavos = fallbackPrice.priceCentavos;
        priceIsDemonstration = fallbackPrice.isDemonstration !== false;
        priceSource = 'catalog_fallback';
    } else {
        unitPriceCentavos = Number.isInteger(snapshot.unitPriceCentavos)
            ? snapshot.unitPriceCentavos
            : 0;
        priceIsDemonstration = true;
        priceSource = 'unavailable';
    }

    // One requested test is one unit of service. Duplicate tests are not
    // allowed inside a laboratory request.
    const quantity = 1;

    return {
        sourceItemId: requestedTest._id.toString(),
        testId: requestedTest.test ? requestedTest.test.toString() : null,
        testCode: snapshot.testCode || '',
        testName: snapshot.testName || '',
        category: snapshot.category || '',
        quantity,
        unitPriceCentavos,
        subtotalCentavos: quantity * unitPriceCentavos,
        currency: 'PHP',
        priceIsDemonstration,
        priceSource
    };
}

function buildChargeFromRequest(request, patient) {
    const billableTests = (request.tests || []).filter(
        (requestedTest) => requestedTest.status !== 'cancelled'
    );

    if (billableTests.length === 0) {
        return null;
    }

    return {
        sourceSubsystem: 'laboratory',
        sourceRecordId: request._id.toString(),
        sourceReferenceNumber: request.requestNumber,
        patient: {
            id: patient._id.toString(),
            patientCode: getPatientCode(patient)
        },
        requestStatus: request.status,
        requestPriority: request.priority,
        requestCreatedAt: request.createdAt || null,
        requestSubmittedAt: request.submittedAt || null,
        requestCompletedAt: request.completedAt || null,
        eligibility: {
            eligible: true,
            billingStatus: request.status === 'completed' ? 'final' : 'provisional'
        },
        currency: 'PHP',
        billableTests,
        // Filled by buildCharges; kept explicit for clarity.
        chargeItems: [],
        itemCount: 0,
        totalAmountCentavos: 0
    };
}

async function buildCharges(requests, patient) {
    const missingPriceTestIds = [];

    for (const request of requests) {
        for (const requestedTest of request.tests || []) {
            if (
                requestedTest.status !== 'cancelled' &&
                requestedTest.test &&
                !requestedTest.testSnapshot?.priceCapturedAt
            ) {
                missingPriceTestIds.push(requestedTest.test.toString());
            }
        }
    }

    const fallbackPriceMap = await getOrCreateActivePricesForTests(
        missingPriceTestIds
    );

    const charges = [];

    for (const request of requests) {
        const charge = buildChargeFromRequest(request, patient);

        if (!charge) {
            continue;
        }

        charge.chargeItems = charge.billableTests.map(
            (requestedTest) => buildChargeItem(requestedTest, fallbackPriceMap)
        );

        delete charge.billableTests;

        charge.itemCount = charge.chargeItems.length;
        charge.totalAmountCentavos = charge.chargeItems.reduce(
            (total, item) => total + item.subtotalCentavos,
            0
        );

        charges.push(charge);
    }

    return charges;
}

// ==========================================
// 1. GET ELIGIBLE CHARGES FOR A PATIENT
// ==========================================

async function getEligibleChargesForPatient(patientIdentifier) {
    const patient = await resolvePatient(patientIdentifier);

    if (!patient) {
        throw new AppError('Patient not found.', 404);
    }

    const requests = await LaboratoryRequest.find({
        patient: patient._id,
        status: { $in: ELIGIBLE_REQUEST_STATUSES }
    }).sort({ createdAt: 1 });

    const charges = await buildCharges(requests, patient);

    return {
        patient: toPublicPatient(patient),
        charges,
        totals: {
            chargeCount: charges.length,
            itemCount: charges.reduce((total, charge) => total + charge.itemCount, 0),
            totalAmountCentavos: charges.reduce(
                (total, charge) => total + charge.totalAmountCentavos,
                0
            ),
            currency: 'PHP'
        }
    };
}

module.exports = {
    ELIGIBLE_REQUEST_STATUSES,
    getEligibleChargesForPatient
};
