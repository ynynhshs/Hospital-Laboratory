const path = require('path');

const User = require('../modules/core/user.model');
const {
    ASSIGNABLE_PAGES,
    PAGE_ALIASES,
    ROLE_DEFAULT_PAGES,
    ALWAYS_ALLOWED_PAGES
} = require('../shared/constants/user-access');

// Middleware to ensure the user is authenticated
async function requireAuth(req, res, next) {
    try {
        // Check if session exists and has a userId
        if (!req.session || !req.session.userId) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized. Please log in.'
            });
        }

        // Find the user using the new unified User model
        const user = await User.findById(req.session.userId);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'User account no longer exists.'
            });
        }

        // Check if account is active
        if (user.status !== 'Active') {
            return res.status(403).json({
                success: false,
                message: 'Your account is not active.'
            });
        }

        if (
            (req.session.passwordVersion || 0) !==
            (user.passwordVersion || 0)
        ) {
            return res.status(401).json({
                success: false,
                message: 'Your password was changed. Please sign in again.'
            });
        }

        // Attach a safe profile only. The password hash must never reach a
        // controller response or the current-user endpoint.
        req.user = {
            id: user._id.toString(),
            _id: user._id,
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            role: user.role,
            status: user.status,
            passwordVersion: user.passwordVersion || 0,
            allowedPages: Array.isArray(user.allowedPages) ? user.allowedPages : []
        };
        next();
    } catch (error) {
        console.error('Auth middleware error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error during authentication.'
        });
    }
}

// Middleware to check if user has a specific role
function authorizeRoles(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized.'
            });
        }

        // Laboratory administrators can access all system features.
        if (req.user.role === 'lab_admin') {
            return next();
        }

        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden. You do not have permission to perform this action.'
            });
        }

        next();
    };
}

// Middleware for Billing subsystem endpoints. Laboratory administrators
// can access all system features, including Billing.
function authorizeBillingRoles(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized.'
            });
        }

        // Laboratory administrators can access all system features.
        if (req.user.role === 'lab_admin') {
            return next();
        }

        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden. You do not have Billing subsystem access.'
            });
        }

        next();
    };
}

// Enforce per-user page restrictions for frontend pages.
// A user with a non-empty allowedPages list can only open those pages.
// Users with an empty list are governed solely by role (no page restriction).
function enforcePageAccess(req, res, next) {
    // Laboratory administrators can access every system feature.
    if (req.user && req.user.role === 'lab_admin') {
        return next();
    }

    const explicitAllowedPages = req.user && Array.isArray(req.user.allowedPages)
        ? req.user.allowedPages
        : [];

    // A role with a fixed workspace (for example the Result Verifier) is
    // restricted even when no explicit per-user page list is configured.
    const roleDefaultPages =
        ROLE_DEFAULT_PAGES[req.user && req.user.role] || [];

    const allowedPages = explicitAllowedPages.length > 0
        ? explicitAllowedPages
        : roleDefaultPages;

    if (allowedPages.length === 0) {
        return next();
    }

    const page = path.basename(req.path || '').toLowerCase();

    // Only guard actual page documents; ignore assets and directory requests.
    if (!page.endsWith('.html')) {
        return next();
    }

    const normalizedAllowedPages = allowedPages
        .filter((name) => typeof name === 'string')
        .map((name) => name.trim().toLowerCase());

    if (ALWAYS_ALLOWED_PAGES.includes(page)) {
        return next();
    }

    if (normalizedAllowedPages.includes(page)) {
        return next();
    }

    // Child pages inherit access from their parent page.
    const parentPage = PAGE_ALIASES[page];
    if (parentPage && normalizedAllowedPages.includes(parentPage)) {
        return next();
    }

    // Send the user to the first page they are allowed to open.
    const fallback = normalizedAllowedPages.find((name) => ASSIGNABLE_PAGES.includes(name));
    if (fallback) {
        return res.redirect(`/pages/${fallback}`);
    }

    return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to access this page.'
    });
}

module.exports = {
    requireAuth,
    authorizeRoles,
    authorizeBillingRoles,
    enforcePageAccess
};
