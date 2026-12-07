// ==========================================
// MEDILINK LABORATORY
// PAGE-ACCESS NAV FILTER
// ==========================================
// Mirrors server-side page restrictions in the sidebar.
// Hides nav links to pages a restricted user cannot open.
// (Server-side enforcement remains the source of truth.)

(function () {
    'use strict';

    const ALWAYS_ALLOWED_PAGES = ['change-password.html'];
    const PAGE_ALIASES = { 'request-details.html': 'laboratory-requests.html' };

    async function filterSidebarNav() {
        if (!window.MediLinkAuth || !window.MediLinkAPI) return;

        let user;
        try {
            user = await window.MediLinkAuth.getCurrentUser();
        } catch (error) {
            return; // Let the page's own session handling deal with auth.
        }

        // Laboratory administrators can access every system feature.
        if (user.role === 'lab_admin') return;

        const allowed = Array.isArray(user.allowedPages)
            ? user.allowedPages
                .filter(name => typeof name === 'string')
                .map(name => name.trim().toLowerCase())
            : [];

        if (allowed.length === 0) return; // No page restriction.

        const links = document.querySelectorAll('.sidebar-nav a.nav-link');

        links.forEach(link => {
            const rawHref = link.getAttribute('href') || '';
            const page = rawHref.split('?')[0].split('#')[0].split('/').pop().toLowerCase();

            if (!page.endsWith('.html')) return;
            if (ALWAYS_ALLOWED_PAGES.includes(page)) return;

            const parentPage = PAGE_ALIASES[page];
            const canOpen =
                allowed.includes(page) ||
                (parentPage && allowed.includes(parentPage));

            if (!canOpen) {
                link.hidden = true;
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', filterSidebarNav);
    } else {
        filterSidebarNav();
    }
})();
