const mongoose = require('mongoose');
const { Schema } = mongoose;

const resultSchema = new Schema(
    {
        requestId: {
            type: Schema.Types.ObjectId,
            ref: 'LaboratoryRequest',
            required: true
        },
        testId: {
            type: Schema.Types.ObjectId,
            required: true
        },
        testName: {
            type: String,
            required: true
        },
        patientId: {
            type: Schema.Types.ObjectId,
            ref: 'Patient',
            required: true
        },
        specimenId: {
            type: Schema.Types.ObjectId,
            ref: 'Specimen'
        },
        resultValue: {
            type: String,
            required: true,
            trim: true
        },
        unit: {
            type: String,
            trim: true
        },
        referenceRange: {
            type: String,
            trim: true
        },
        remarks: {
            type: String,
            trim: true
        },
        enteredBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },
        verifiedBy: {
            type: Schema.Types.ObjectId,
            ref: 'User'
        },
        verifiedAt: {
            type: Date
        },
        // Approved values preserved at the moment of verification. Later
        // catalog or result edits never change this snapshot.
        verifiedResultValue: {
            type: String,
            trim: true
        },
        verifiedUnit: {
            type: String,
            trim: true
        },
        verifiedReferenceRange: {
            type: String,
            trim: true
        },
        releasedBy: {
            type: Schema.Types.ObjectId,
            ref: 'User'
        },
        releasedAt: {
            type: Date
        },
        // Auditable amendment chain. The original released result is kept.
        amendsResultId: {
            type: Schema.Types.ObjectId,
            ref: 'Result'
        },
        amendedByResultId: {
            type: Schema.Types.ObjectId,
            ref: 'Result'
        },
        amendmentReason: {
            type: String,
            trim: true,
            maxlength: 1000
        },
        // ADDED: To store the reason for returning
        verificationRemarks: {
            type: String,
            trim: true
        },
        status: {
            type: String,
            // ADDED: 'amended' for corrections after release
            enum: ['draft', 'pending_verification', 'verified', 'released', 'returned_for_correction', 'amended'],
            default: 'pending_verification'
        }
    },
    {
        timestamps: true,
        collection: 'laboratory_results'
    }
);

const Result = mongoose.models.Result || mongoose.model('Result', resultSchema, 'laboratory_results');
module.exports = Result;