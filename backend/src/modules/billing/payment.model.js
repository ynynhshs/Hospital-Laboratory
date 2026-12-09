const mongoose = require('mongoose');

const { Schema } = mongoose;

// ==========================================
// MEDILINK BILLING
// PAYMENT TRANSACTION MODEL
// ==========================================
// A payment is the ONLY way a charge becomes partially paid or paid.
// Refunds are separate transactions (transactionType: 'refund') and never
// delete or modify the original payment record.

const PAYMENT_METHODS = [
    'cash',
    'card',
    'bank_transfer',
    'insurance',
    'other'
];

const PAYMENT_TRANSACTION_TYPES = ['payment', 'refund'];

const PAYMENT_STATUSES = ['posted', 'voided'];

const paymentSchema = new Schema(
    {
        paymentNumber: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            uppercase: true
        },

        transactionType: {
            type: String,
            enum: PAYMENT_TRANSACTION_TYPES,
            default: 'payment',
            required: true
        },

        patient: {
            type: Schema.Types.ObjectId,
            ref: 'Patient',
            required: true
        },

        charge: {
            type: Schema.Types.ObjectId,
            ref: 'PatientCharge',
            required: true
        },

        invoice: {
            type: Schema.Types.ObjectId,
            ref: 'BillingInvoice',
            default: null
        },

        amountCentavos: {
            type: Number,
            required: true,
            min: 1,
            validate: {
                validator: (value) => Number.isInteger(value) && value > 0,
                message: 'Payment amount must be a positive integer amount in centavos.'
            }
        },

        currency: {
            type: String,
            enum: ['PHP'],
            default: 'PHP',
            required: true
        },

        method: {
            type: String,
            enum: PAYMENT_METHODS,
            default: 'cash',
            required: true
        },

        referenceNumber: {
            type: String,
            trim: true,
            maxlength: 100,
            default: ''
        },

        notes: {
            type: String,
            trim: true,
            maxlength: 500,
            default: ''
        },

        status: {
            type: String,
            enum: PAYMENT_STATUSES,
            default: 'posted',
            required: true
        },

        receivedBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },

        receivedAt: {
            type: Date,
            default: Date.now,
            required: true
        }
    },
    {
        timestamps: true,
        collection: 'billing_payments'
    }
);

paymentSchema.index({ patient: 1, receivedAt: -1 });
paymentSchema.index({ charge: 1, receivedAt: -1 });
paymentSchema.index({ status: 1, receivedAt: -1 });
paymentSchema.index({ transactionType: 1, receivedAt: -1 });

// Model name is namespaced to the Billing subsystem to avoid collisions
// when MediLink subsystems are combined into one process.
const Payment =
    mongoose.models.BillingPayment ||
    mongoose.model('BillingPayment', paymentSchema, 'billing_payments');

module.exports = Payment;
module.exports.PAYMENT_METHODS = PAYMENT_METHODS;
module.exports.PAYMENT_TRANSACTION_TYPES = PAYMENT_TRANSACTION_TYPES;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
