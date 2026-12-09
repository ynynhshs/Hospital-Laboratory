const mongoose = require('mongoose');

const { Schema } = mongoose;

// ==========================================
// MEDILINK BILLING
// PATIENT CHARGE MODEL
// ==========================================
// Owned by the Billing subsystem. Charges are synchronized from other
// MediLink subsystems (Laboratory first) through their APIs and stored in
// the dedicated patient_charges collection.
//
// All monetary values are integer centavos (1 PHP = 100 centavos).
// A fetched charge is NEVER a payment: amountPaidCentavos only changes when
// a payment transaction is recorded.

const CHARGE_STATUSES = [
    'pending',
    'billed',
    'partially_paid',
    'paid',
    'cancelled',
    'refunded'
];

// Extensible list: Billing never assumes every charge is from Laboratory.
const SOURCE_SUBSYSTEMS = [
    'laboratory',
    'pharmacy',
    'consultation',
    'diagnostic_imaging',
    'other'
];

const SYNC_STATUSES = ['synced', 'stale', 'failed'];

const centavosValidator = {
    validator: (value) => Number.isInteger(value) && value >= 0,
    message: 'Monetary values must be non-negative integer amounts in centavos.'
};

// ==========================================
// 1. INDIVIDUAL SERVICE / TEST CHARGE
// ==========================================

const chargeItemSchema = new Schema(
    {
        // Identifier of the item in the source subsystem (for Laboratory:
        // the requested-test subdocument ID).
        sourceItemId: {
            type: String,
            required: true,
            trim: true
        },

        // Identifier of the service in the source catalog (for Laboratory:
        // the TestCatalog ID).
        serviceId: {
            type: String,
            trim: true,
            default: ''
        },

        serviceCode: {
            type: String,
            trim: true,
            default: ''
        },

        serviceName: {
            type: String,
            required: true,
            trim: true
        },

        category: {
            type: String,
            trim: true,
            default: ''
        },

        quantity: {
            type: Number,
            required: true,
            min: 1,
            default: 1,
            validate: {
                validator: Number.isInteger,
                message: 'Quantity must be a positive integer.'
            }
        },

        unitPriceCentavos: {
            type: Number,
            required: true,
            min: 0,
            validate: centavosValidator
        },

        subtotalCentavos: {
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

// ==========================================
// 2. AUDITABLE STATUS HISTORY
// ==========================================

const chargeStatusHistorySchema = new Schema(
    {
        status: {
            type: String,
            enum: CHARGE_STATUSES,
            required: true
        },

        previousStatus: {
            type: String,
            enum: [...CHARGE_STATUSES, null],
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

        changedByName: {
            type: String,
            trim: true,
            default: 'system'
        },

        changedAt: {
            type: Date,
            default: Date.now,
            required: true
        },

        source: {
            type: String,
            enum: ['sync', 'user', 'payment', 'system'],
            default: 'system'
        }
    },
    { _id: false }
);

// ==========================================
// 3. PATIENT CHARGE
// ==========================================

const patientChargeSchema = new Schema(
    {
        patient: {
            type: Schema.Types.ObjectId,
            ref: 'Patient',
            required: true
        },

        // Denormalized business patient code (patientId, or legacy
        // patientCode). The patient document is the source of truth.
        patientCode: {
            type: String,
            required: true,
            trim: true
        },

        sourceSubsystem: {
            type: String,
            enum: SOURCE_SUBSYSTEMS,
            required: true
        },

        // Original record ID in the source subsystem (Laboratory request ID).
        sourceRecordId: {
            type: String,
            required: true,
            trim: true
        },

        // Human-readable original reference (Laboratory request number).
        sourceReferenceNumber: {
            type: String,
            required: true,
            trim: true
        },

        description: {
            type: String,
            required: true,
            trim: true,
            maxlength: 500
        },

        chargeItems: {
            type: [chargeItemSchema],
            default: []
        },

        // Charge-level aggregates. Per-service detail lives in chargeItems.
        quantity: {
            type: Number,
            min: 1,
            default: 1,
            validate: {
                validator: Number.isInteger,
                message: 'Quantity must be a positive integer.'
            }
        },

        unitPriceCentavos: {
            type: Number,
            min: 0,
            default: 0,
            validate: centavosValidator
        },

        subtotalCentavos: {
            type: Number,
            min: 0,
            default: 0,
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
            enum: CHARGE_STATUSES,
            default: 'pending',
            required: true
        },

        // Status of the originating request at the last synchronization.
        sourceStatus: {
            type: String,
            trim: true,
            default: ''
        },

        sourceCreatedAt: {
            type: Date,
            default: null
        },

        sourceCompletedAt: {
            type: Date,
            default: null
        },

        lastSyncedAt: {
            type: Date,
            default: null
        },

        syncStatus: {
            type: String,
            enum: SYNC_STATUSES,
            default: 'synced'
        },

        syncMessage: {
            type: String,
            trim: true,
            maxlength: 500,
            default: ''
        },

        priceIsDemonstration: {
            type: Boolean,
            default: true
        },

        statusHistory: {
            type: [chargeStatusHistorySchema],
            default: []
        },

        createdBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        updatedBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null
        }
    },
    {
        timestamps: true,
        collection: 'patient_charges'
    }
);

// Keep the outstanding balance derived from the authoritative amounts.
patientChargeSchema.pre('validate', function deriveBalance() {
    if (
        Number.isInteger(this.totalAmountCentavos) &&
        Number.isInteger(this.amountPaidCentavos)
    ) {
        this.balanceCentavos =
            this.totalAmountCentavos - this.amountPaidCentavos;
    }
});

// ==========================================
// 4. INDEXES
// ==========================================

patientChargeSchema.index({ patient: 1, createdAt: -1 });
patientChargeSchema.index({ patient: 1, sourceSubsystem: 1, status: 1 });
patientChargeSchema.index({ sourceSubsystem: 1, status: 1 });
patientChargeSchema.index({ sourceReferenceNumber: 1 });
patientChargeSchema.index({ status: 1, createdAt: -1 });
patientChargeSchema.index({ lastSyncedAt: -1 });

// Prevent duplicate charges: one charge per source record per subsystem.
// Re-fetching the same laboratory request reconciles this document instead
// of inserting another one.
patientChargeSchema.index(
    { sourceSubsystem: 1, sourceRecordId: 1 },
    { unique: true }
);

const PatientCharge =
    mongoose.models.PatientCharge ||
    mongoose.model(
        'PatientCharge',
        patientChargeSchema,
        'patient_charges'
    );

module.exports = PatientCharge;
module.exports.CHARGE_STATUSES = CHARGE_STATUSES;
module.exports.SOURCE_SUBSYSTEMS = SOURCE_SUBSYSTEMS;
module.exports.SYNC_STATUSES = SYNC_STATUSES;
