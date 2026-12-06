const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');

const User = require('../core/user.model');
const { hashPassword } = require('../../shared/utils/password');
const {
    ALLOWED_ROLES,
    USER_STATUSES,
    CHANGEABLE_STATUSES,
    ASSIGNABLE_PAGES
} = require('../../shared/constants/user-access');

const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 128;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// This module only ever INSERTS new users or UPDATES safe profile fields.
// It never deletes any document from any collection.

function generateEmployeeId() {
    return `LAB-${randomBytes(4).toString('hex').toUpperCase()}`;
}

function normalizeAllowedPages(allowedPages) {
    if (allowedPages === undefined || allowedPages === null) {
        return [];
    }

    if (!Array.isArray(allowedPages)) {
        throw new Error('allowedPages must be an array of page names.');
    }

    const pages = [];

    for (const page of allowedPages) {
        if (typeof page !== 'string') {
            throw new Error('Invalid page name in allowedPages.');
        }

        const name = page.trim();
        if (!name) continue;

        if (!ASSIGNABLE_PAGES.includes(name)) {
            throw new Error(`Invalid page name in allowedPages: ${name}`);
        }

        if (!pages.includes(name)) {
            pages.push(name);
        }
    }

    return pages;
}

async function createUser(userData) {
    const {
        username,
        email,
        password,
        firstName,
        lastName,
        role,
        status,
        allowedPages
    } = userData || {};

    if (
        !username ||
        !email ||
        !password ||
        !firstName ||
        !lastName ||
        !role
    ) {
        throw new Error('All user fields are required.');
    }

    if (!ALLOWED_ROLES.includes(role)) {
        throw new Error('Invalid laboratory user role.');
    }

    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
        throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }

    if (password.length > MAX_PASSWORD_LENGTH) {
        throw new Error(`Password must be no more than ${MAX_PASSWORD_LENGTH} characters.`);
    }

    const normalizedUsername = String(username).trim().toLowerCase();
    const normalizedEmail = String(email).trim().toLowerCase();

    if (!EMAIL_PATTERN.test(normalizedEmail)) {
        throw new Error('A valid email address is required.');
    }

    const normalizedStatus =
        status === undefined || status === null || status === ''
            ? 'Active'
            : status;

    if (!USER_STATUSES.includes(normalizedStatus)) {
        throw new Error('Invalid user status.');
    }

    const normalizedAllowedPages = normalizeAllowedPages(allowedPages);

    // The shared users collection is the only user collection.
    const existingUser = await User.findOne({
        $or: [
            { username: normalizedUsername },
            { email: normalizedEmail }
        ]
    });

    if (existingUser) {
        throw new Error('Username or email address is already registered.');
    }

    let employeeId;
    do {
        employeeId = generateEmployeeId();
    } while (await User.exists({ employeeId }));

    const passwordHash = await hashPassword(password);

    return User.create({
        employeeId,
        username: normalizedUsername,
        email: normalizedEmail,
        passwordHash,
        passwordVersion: 0,
        firstName: String(firstName).trim(),
        lastName: String(lastName).trim(),
        role,
        status: normalizedStatus,
        allowedPages: normalizedAllowedPages
    });
}

// Fetch the complete list of users from the shared users collection.
// Never returns password hashes. Never modifies or removes anything.
async function listUsers() {
    return User.find({})
        .sort({ createdAt: 1, username: 1 })
        .select('-passwordHash')
        .lean();
}

// Activate or deactivate a user. Only the status field is updated;
// the user record itself is never deleted.
async function setUserStatus(userId, status) {
    if (!mongoose.isValidObjectId(userId)) {
        throw new Error('Invalid user ID.');
    }

    if (!CHANGEABLE_STATUSES.includes(status)) {
        throw new Error('Invalid user status.');
    }

    const user = await User.findByIdAndUpdate(
        userId,
        { $set: { status } },
        { returnDocument: 'after', runValidators: true }
    ).select('-passwordHash');

    if (!user) {
        const error = new Error('User not found.');
        error.notFound = true;
        throw error;
    }

    return user.toJSON();
}

module.exports = {
    createUser,
    listUsers,
    setUserStatus,
    normalizeAllowedPages,
    ALLOWED_ROLES,
    USER_STATUSES,
    CHANGEABLE_STATUSES,
    ASSIGNABLE_PAGES,
    MIN_PASSWORD_LENGTH,
    MAX_PASSWORD_LENGTH
};
