const mongoose = require('mongoose');

const { Schema } = mongoose;

// ==========================================
// MEDILINK BILLING
// INVOICE MODEL
// ==========================================
// An invoice is a snapshot of the charges included at generation time.
// Payment amounts and status are recalculated from the linked charges.
// Invoices are never deleted; they are cancelled or closed.

const INVOICE_STATUSES = [
    'draft',
    'issued',
    'partially_paid',
    'paid',
    'cancelled',
    'refunded'
];

const centavosValidator = {
    validator: (value) => Number.isInteger(value) && value >= 0,
    message: 'Monetary values must be non-negative integer amounts in centavos.'
};

const invoiceLineItemSchema = new Schema(
    {
        chargeId: {
            type: Schema.Types.ObjectId,
            ref: 'PatientCharge',
            required: true
        },

        sourceSubsystem: {
            type: String,
            required: true,
            trim: true
        },

        sourceReferenceNumber: {
            type: String,
            trim: true,
            default: ''
        },

        description: {
            type: String,
            required: true,
            trim: true
        },

        amountCentavos: {
            type: Number,
            required: true,
            min: 0,
            validate: centavosValidator
        },

        currency: {
            type: String,
            enum: ['PHP'],
            default: 'PHP'
        }
    },
    { _id: false }
);

const invoiceStatusHistorySchema = new Schema(
    {
        status: {
            type: String,
            enum: INVOICE_STATUSES,
            required: true
        },

        previousStatus: {
            type: String,
            enum: [...INVOICE_STATUSES, null],
            default: null
        },

        reason: {
            type: String,
            trim: true,
            maxlength: 500,
            default: ''
        },

        changedBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        changedAt: {
            type: Date,
            default: Date.now,
            required: true
        }
    },
    { _id: false }
);

const billingInvoiceSchema = new Schema(
    {
        invoiceNumber: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            uppercase: true
        },

        patient: {
            type: Schema.Types.ObjectId,
            ref: 'Patient',
            required: true
        },

        patientCode: {
            type: String,
            trim: true,
            default: ''
        },

        chargeIds: {
            type: [{ type: Schema.Types.ObjectId, ref: 'PatientCharge' }],
            default: []
        },

        lineItems: {
            type: [invoiceLineItemSchema],
            default: []
        },

        subtotalCentavos: {
            type: Number,
            required: true,
            min: 0,
            validate: centavosValidator
        },

        totalAmountCentavos: {
            type: Number,
            required: true,
            min: 0,
            validate: centavosValidator
        },

        amountPaidCentavos: {
            type: Number,
            min: 0,
            default: 0,
            validate: centavosValidator
        },

        balanceCentavos: {
            type: Number,
            min: 0,
            default: 0,
            validate: centavosValidator
        },

        currency: {
            type: String,
            enum: ['PHP'],
            default: 'PHP',
            required: true
        },

        status: {
            type: String,
            enum: INVOICE_STATUSES,
            default: 'issued',
            required: true
        },

        // Only one open invoice per patient is allowed.
        isOpen: {
            type: Boolean,
            default: true,
            required: true
        },

        issuedAt: {
            type: Date,
            default: Date.now,
            required: true
        },

        dueAt: {
            type: Date,
            default: null
        },

        closedAt: {
            type: Date,
            default: null
        },

        notes: {
            type: String,
            trim: true,
            maxlength: 1000,
            default: ''
        },

        createdBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        statusHistory: {
            type: [invoiceStatusHistorySchema],
            default: []
        }
    },
    {
        timestamps: true,
        collection: 'billing_invoices'
    }
);

billingInvoiceSchema.index({ patient: 1, createdAt: -1 });
billingInvoiceSchema.index({ status: 1, createdAt: -1 });
billingInvoiceSchema.index(
    { patient: 1 },
    {
        unique: true,
        partialFilterExpression: { isOpen: true }
    }
);

const BillingInvoice =
    mongoose.models.BillingInvoice ||
    mongoose.model(
        'BillingInvoice',
        billingInvoiceSchema,
        'billing_invoices'
    );

module.exports = BillingInvoice;
module.exports.INVOICE_STATUSES = INVOICE_STATUSES;
