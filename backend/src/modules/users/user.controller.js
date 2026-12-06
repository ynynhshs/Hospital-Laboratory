const {
    createUser,
    listUsers,
    setUserStatus,
    ALLOWED_ROLES,
    USER_STATUSES,
    CHANGEABLE_STATUSES,
    ASSIGNABLE_PAGES
} = require('./lab-user.service');
const { logActivity } = require('../audit-logs/audit-log.service');
const AppError = require('../../shared/utils/app-error');

// Convert service errors into proper HTTP responses.
function toHttpError(error) {
    if (error instanceof AppError) {
        return error;
    }

    // MongoDB duplicate key (e.g. username/email unique index).
    if (error && error.code === 11000) {
        return new AppError('Username or email address is already registered.', 409);
    }

    const message = (error && error.message) || 'Unable to process the user request.';

    if (error && error.notFound) {
        return new AppError(message, 404);
    }

    if (/not found/i.test(message)) {
        return new AppError(message, 404);
    }

    if (/already registered/i.test(message)) {
        return new AppError(message, 409);
    }

    return new AppError(message, 400);
}

// GET /api/v1/users
// Fetch the complete list of users from the shared users collection.
async function listUsersController(req, res, next) {
    try {
        const users = await listUsers();

        return res.status(200).json({
            success: true,
            message: 'Users retrieved successfully.',
            data: { users }
        });
    } catch (error) {
        return next(toHttpError(error));
    }
}

// GET /api/v1/users/options
// Options for the admin user-creation form: roles, statuses, assignable pages.
async function getUserOptions(req, res, next) {
    try {
        return res.status(200).json({
            success: true,
            message: 'User options retrieved successfully.',
            data: {
                roles: ALLOWED_ROLES,
                statuses: USER_STATUSES,
                changeableStatuses: CHANGEABLE_STATUSES,
                pages: ASSIGNABLE_PAGES
            }
        });
    } catch (error) {
        return next(toHttpError(error));
    }
}

// POST /api/v1/users
// Create a new laboratory user in the shared users collection.
// Admins choose the user's role and, optionally, which pages it can access.
async function createUserController(req, res, next) {
    try {
        const body = req.body || {};

        const user = await createUser({
            firstName: body.firstName,
            lastName: body.lastName,
            username: body.username,
            email: body.email,
            password: body.password,
            role: body.role,
            status: body.status,
            allowedPages: body.allowedPages
        });

        // Additive audit entry only; nothing is removed from any collection.
        await logActivity(
            req.user.username,
            req.user.role,
            'CREATE_USER',
            'User Management',
            `Created user ${user.username} (role=${user.role}, status=${user.status}, ` +
                `allowedPages=${(user.allowedPages || []).length ? user.allowedPages.join('|') : 'role-default'})`,
            req.ip
        );

        return res.status(201).json({
            success: true,
            message: 'User created successfully.',
            data: { user }
        });
    } catch (error) {
        return next(toHttpError(error));
    }
}

// PATCH /api/v1/users/:id/status
// Activate or deactivate a user. The account is never deleted.
async function setUserStatusController(req, res, next) {
    try {
        const { status } = req.body || {};

        const user = await setUserStatus(req.params.id, status);

        await logActivity(
            req.user.username,
            req.user.role,
            status === 'Active' ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
            'User Management',
            `${status === 'Active' ? 'Activated' : 'Deactivated'} user ${user.username}`,
            req.ip
        );

        return res.status(200).json({
            success: true,
            message: status === 'Active' ? 'User activated.' : 'User deactivated.',
            data: { user }
        });
    } catch (error) {
        return next(toHttpError(error));
    }
}

module.exports = {
    listUsersController,
    getUserOptions,
    createUserController,
    setUserStatusController
};
