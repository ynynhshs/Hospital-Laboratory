// Shared constants for laboratory user access control.
// Additive-only data: nothing here ever removes database records.

// Roles an administrator can assign to a MediLink user.
const ALLOWED_ROLES = [
    'lab_admin',
    'lab_receptionist',
    'lab_technologist',
    'result_verifier',
    'requesting_clinician',
    'billing_admin',
    'billing_staff'
];

// Roles that belong to the Billing subsystem.
const BILLING_ROLES = ['billing_admin', 'billing_staff'];

// Account statuses supported by the users collection.
const USER_STATUSES = ['Pending', 'Active', 'Inactive'];

// Statuses an administrator can set when activating/deactivating a user.
const CHANGEABLE_STATUSES = ['Active', 'Inactive'];

// Frontend pages an administrator can grant to a user.
// When a user has a non-empty allowedPages list, only these pages are reachable.
const ASSIGNABLE_PAGES = [
    'dashboard.html',
    'patients.html',
    'test-catalog.html',
    'laboratory-requests.html',
    'request-details.html',
    'specimen-management.html',
    'processing-worklist.html',
    'result-entry.html',
    'result-verification.html',
    'laboratory-history.html',
    'reports.html',
    'audit-logs.html',
    'change-password.html',
    'user-management.html'
];

// Child pages inherit access from their parent page when restricting access.
const PAGE_ALIASES = {
    'request-details.html': 'laboratory-requests.html'
};

// Default page allowlist for roles with a fixed, limited workspace.
// It is only applied when the user has no explicit allowedPages list.
// Roles not listed here keep their existing unrestricted behavior.
const ROLE_DEFAULT_PAGES = {
    result_verifier: [
        'dashboard.html',
        'result-verification.html',
        'laboratory-history.html',
        'laboratory-requests.html',
        'patients.html',
        'change-password.html'
    ]
};

// Pages every authenticated user can always open (e.g. manage own account).
const ALWAYS_ALLOWED_PAGES = ['change-password.html'];

module.exports = {
    ALLOWED_ROLES,
    BILLING_ROLES,
    USER_STATUSES,
    CHANGEABLE_STATUSES,
    ASSIGNABLE_PAGES,
    PAGE_ALIASES,
    ROLE_DEFAULT_PAGES,
    ALWAYS_ALLOWED_PAGES
};
