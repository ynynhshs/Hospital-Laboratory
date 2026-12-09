const { randomBytes } = require('node:crypto');

const Patient = require('../core/patient.model');
const PatientCharge = require('./patient-charge.model');
const BillingInvoice = require('./invoice.model');
const AppError = require('../../shared/utils/app-error');

const { INVOICE_STATUSES } = require('./invoice.model');

// ==========================================
// MEDILINK BILLING
// INVOICE SERVICE
// ==========================================
// Invoices are snapshots. They are closed, cancelled, or refunded, never
// deleted. Payment figures are derived from the linked charge records.

function isValidObjectId(value) {
    return (
        typeof value === 'string' &&
        /^[0-9a-fA-F]{24}$/.test(value)
    );
}

function getActorId(actor) {
    return actor?._id || actor?.id || null;
}

function getPatientCode(patient) {
    return patient?.patientId || patient?.patientCode || String(patient?._id || '');
}

function generateInvoiceNumber() {
    const now = new Date();
    const datePart = [
        now.getUTCFullYear(),
        String(now.getUTCMonth() + 1).padStart(2, '0'),
        String(now.getUTCDate()).padStart(2, '0')
    ].join('');

    return `INV-${datePart}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function validatePagination(options = {}) {
    const page = Number(options.page ?? 1);
    const limit = Number(options.limit ?? 10);

    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AppError('Invalid pagination settings.', 400);
    }

    return { page, limit, skip: (page - 1) * limit };
}

// ==========================================
// 1. RECALCULATE AN INVOICE FROM ITS CHARGES
// ==========================================

async function recalculateInvoice(invoice) {
    if (!invoice || !Array.isArray(invoice.chargeIds) || invoice.chargeIds.length === 0) {
        return invoice;
    }

    const charges = await PatientCharge.find({
        _id: { $in: invoice.chargeIds }
    });

    const totalPaid = charges.reduce(
        (total, charge) => total + charge.amountPaidCentavos,
        0
    );

    const cappedPaid = Math.min(totalPaid, invoice.totalAmountCentavos);
    const balance = Math.max(invoice.totalAmountCentavos - cappedPaid, 0);

    let status = invoice.status;

    if (!['cancelled', 'refunded'].includes(invoice.status)) {
        const allCancelled =
            charges.length > 0 &&
            charges.every((charge) => charge.status === 'cancelled');

        const allRefunded =
            charges.length > 0 &&
            charges.every((charge) => charge.status === 'refunded');

        if (allRefunded) {
            status = 'refunded';
        } else if (allCancelled) {
            status = 'cancelled';
        } else if (balance === 0 && cappedPaid > 0) {
            status = 'paid';
        } else if (cappedPaid > 0) {
            status = 'partially_paid';
        } else {
            status = 'issued';
        }
    }

    const isOpen = !['paid', 'cancelled', 'refunded'].includes(status);

    const changed =
        invoice.amountPaidCentavos !== cappedPaid ||
        invoice.balanceCentavos !== balance ||
        invoice.status !== status ||
        invoice.isOpen !== isOpen;

    if (changed) {
        invoice.amountPaidCentavos = cappedPaid;
        invoice.balanceCentavos = balance;
        invoice.isOpen = isOpen;

        if (invoice.status !== status) {
            invoice.statusHistory.push({
                status,
                previousStatus: invoice.status,
                reason: 'Invoice status recalculated from linked charges.',
                changedBy: null,
                changedAt: new Date()
            });

            invoice.status = status;
        }

        if (!isOpen && !invoice.closedAt) {
            invoice.closedAt = new Date();
        }

        await invoice.save();
    }

    return invoice;
}

// ==========================================
// 2. GENERATE OR RETRIEVE THE OPEN INVOICE
// ==========================================

async function generateOrGetInvoiceForPatient(patientId, actor) {
    if (!isValidObjectId(patientId)) {
        throw new AppError('A valid patient ID is required.', 400);
    }

    const patient = await Patient
        .findById(patientId)
        .select('patientId patientCode firstName middleName lastName');

    if (!patient) {
        throw new AppError('Patient not found.', 404);
    }

    const existingOpenInvoice = await BillingInvoice
        .findOne({ patient: patient._id, isOpen: true })
        .sort({ createdAt: -1 });

    if (existingOpenInvoice) {
        return {
            invoice: await recalculateInvoice(existingOpenInvoice),
            created: false
        };
    }

    const charges = await PatientCharge
        .find({
            patient: patient._id,
            status: { $in: ['pending', 'billed', 'partially_paid'] },
            balanceCentavos: { $gt: 0 }
        })
        .sort({ createdAt: 1 });

    if (charges.length === 0) {
        throw new AppError(
            'No billable charges are available for this patient.',
            400
        );
    }

    const lineItems = charges.map((charge) => ({
        chargeId: charge._id,
        sourceSubsystem: charge.sourceSubsystem,
        sourceReferenceNumber: charge.sourceReferenceNumber,
        description: charge.description,
        amountCentavos: charge.totalAmountCentavos,
        currency: 'PHP'
    }));

    const totalAmountCentavos = lineItems.reduce(
        (total, item) => total + item.amountCentavos,
        0
    );

    const amountPaidCentavos = Math.min(
        charges.reduce((total, charge) => total + charge.amountPaidCentavos, 0),
        totalAmountCentavos
    );

    const balanceCentavos = totalAmountCentavos - amountPaidCentavos;

    const dueAt = new Date();
    dueAt.setDate(dueAt.getDate() + 30);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
        try {
            const invoice = await BillingInvoice.create({
                invoiceNumber: generateInvoiceNumber(),
                patient: patient._id,
                patientCode: getPatientCode(patient),
                chargeIds: charges.map((charge) => charge._id),
                lineItems,
                subtotalCentavos: totalAmountCentavos,
                totalAmountCentavos,
                amountPaidCentavos,
                balanceCentavos,
                currency: 'PHP',
                status: amountPaidCentavos > 0 ? 'partially_paid' : 'issued',
                isOpen: balanceCentavos > 0,
                issuedAt: new Date(),
                dueAt,
                createdBy: getActorId(actor),
                statusHistory: [
                    {
                        status: amountPaidCentavos > 0 ? 'partially_paid' : 'issued',
                        previousStatus: null,
                        reason: 'Invoice generated from billable patient charges.',
                        changedBy: getActorId(actor),
                        changedAt: new Date()
                    }
                ]
            });

            return { invoice, created: true };
        } catch (error) {
            const duplicateInvoice =
                error?.code === 11000 &&
                (error.keyPattern?.invoiceNumber || error.keyValue?.invoiceNumber);

            if (duplicateInvoice && attempt < 5) {
                continue;
            }

            // A concurrent request created the open invoice for this patient.
            if (error?.code === 11000) {
                const concurrentInvoice = await BillingInvoice.findOne({
                    patient: patient._id,
                    isOpen: true
                });

                if (concurrentInvoice) {
                    return {
                        invoice: await recalculateInvoice(concurrentInvoice),
                        created: false
                    };
                }
            }

            throw error;
        }
    }

    throw new AppError(
        'Unable to generate a unique invoice number. Please try again.',
        503
    );
}

// ==========================================
// 3. RETRIEVE INVOICES
// ==========================================

async function listInvoices(options = {}) {
    const { page, limit, skip } = validatePagination(options);

    const filter = {};

    if (options.patientId !== undefined && options.patientId !== '') {
        if (!isValidObjectId(options.patientId)) {
            throw new AppError('A valid patient ID is required.', 400);
        }

        filter.patient = options.patientId;
    }

    if (options.status !== undefined && options.status !== '') {
        if (!INVOICE_STATUSES.includes(options.status)) {
            throw new AppError('Invalid invoice status.', 400);
        }

        filter.status = options.status;
    }

    const [invoices, total] = await Promise.all([
        BillingInvoice.find(filter)
            .populate('patient', 'patientId patientCode firstName middleName lastName')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit),
        BillingInvoice.countDocuments(filter)
    ]);

    return {
        invoices,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
}

async function getInvoiceById(invoiceId) {
    if (!isValidObjectId(invoiceId)) {
        throw new AppError('A valid invoice ID is required.', 400);
    }

    const invoice = await BillingInvoice
        .findById(invoiceId)
        .populate('patient', 'patientId patientCode firstName middleName lastName')
        .populate('createdBy', 'username firstName lastName role');

    if (!invoice) {
        throw new AppError('Invoice not found.', 404);
    }

    return recalculateInvoice(invoice);
}

async function listInvoicesForPatient(patientId) {
    if (!isValidObjectId(patientId)) {
        throw new AppError('A valid patient ID is required.', 400);
    }

    return BillingInvoice
        .find({ patient: patientId })
        .sort({ createdAt: -1 });
}

module.exports = {
    generateOrGetInvoiceForPatient,
    recalculateInvoice,
    listInvoices,
    getInvoiceById,
    listInvoicesForPatient
};
