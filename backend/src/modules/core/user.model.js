const mongoose = require('mongoose');
const { Schema } = mongoose;

const userSchema = new Schema({
    employeeId: { type: String, required: true, unique: true },
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    username: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    passwordVersion: { type: Number, default: 0 },
    role: { type: String, required: true }, // lab_admin, requesting_clinician, etc.
    status: { type: String, enum: ['Pending', 'Active', 'Inactive'], default: 'Active' },
    // Optional per-user page restriction. Empty array = no page restriction
    // (access is governed by role). Non-empty = only these pages are reachable.
    allowedPages: { type: [String], default: [] }
}, {
    timestamps: true,
    collection: 'users',
    toJSON: {
        transform(doc, ret) {
            delete ret.passwordHash;
            return ret;
        }
    }
});

module.exports = mongoose.models.User || mongoose.model('User', userSchema);