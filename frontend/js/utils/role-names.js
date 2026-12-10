// ==========================================
// MEDILINK LABORATORY
// SHARED ROLE-NAME UTILITY
// ==========================================

(function () {
    'use strict';

    const ROLE_NAMES = {
        lab_admin: 'Laboratory Administrator',
        lab_receptionist: 'Laboratory Receptionist',
        lab_technologist: 'Laboratory Technologist',
        result_verifier: 'Result Verifier',
        requesting_clinician: 'Requesting Clinician',
        billing_admin: 'Billing Administrator',
        billing_staff: 'Billing Staff'
    };

    function formatRole(role) {
        if (!role) return 'Laboratory Personnel';
        if (ROLE_NAMES[role]) return ROLE_NAMES[role];
        // Fallback: humanize unknown roles instead of hiding them.
        return String(role)
            .replace(/_/g, ' ')
            .split(' ')
            .filter(Boolean)
            .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
            .join(' ');
    }

    window.MediLinkRoles = { ROLE_NAMES, formatRole };
})();
