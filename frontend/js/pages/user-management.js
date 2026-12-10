// ==========================================
// MEDILINK LABORATORY
// USER MANAGEMENT JAVASCRIPT
// ==========================================

(function () {
    'use strict';

    // ------------------------------------------------------------------
    // Elements
    // ------------------------------------------------------------------
    const appLayout = document.getElementById('appLayout');
    const sidebarToggle = document.getElementById('sidebarToggle');
    const sidebarOverlay = document.getElementById('sidebarOverlay');
    const logoutButton = document.getElementById('logoutButton');

    const userNameElement = document.getElementById('userName');
    const userRoleElement = document.getElementById('userRole');
    const userAvatarElement = document.getElementById('userAvatar');

    const createUserForm = document.getElementById('createUserForm');
    const createUserButton = document.getElementById('createUserButton');
    const createUserMessage = document.getElementById('createUserMessage');

    const roleSelect = document.getElementById('role');

    const pagesPicker = document.getElementById('pagesPicker');
    const pagesChecklist = document.getElementById('pagesChecklist');
    const selectAllPagesButton = document.getElementById('selectAllPages');
    const clearAllPagesButton = document.getElementById('clearAllPages');

    const refreshUsersButton = document.getElementById('refreshUsersButton');
    const usersTableBody = document.getElementById('usersTableBody');
    const usersMessage = document.getElementById('usersMessage');

    // ------------------------------------------------------------------
    // Fallbacks (used if /users/options cannot be reached)
    // ------------------------------------------------------------------
    const FALLBACK_ROLES = [
        'lab_admin',
        'lab_receptionist',
        'lab_technologist',
        'result_verifier',
        'requesting_clinician',
        'billing_admin',
        'billing_staff'
    ];

    const FALLBACK_PAGES = [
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

    const ROLE_NAMES = {
        lab_admin: 'Laboratory Administrator',
        lab_receptionist: 'Laboratory Receptionist',
        lab_technologist: 'Laboratory Technologist',
        result_verifier: 'Result Verifier',
        requesting_clinician: 'Requesting Clinician',
        billing_admin: 'Billing Administrator',
        billing_staff: 'Billing Staff'
    };

    const PAGE_LABELS = {
        'dashboard.html': 'Dashboard',
        'patients.html': 'Patient Records',
        'test-catalog.html': 'Test Catalog',
        'laboratory-requests.html': 'Laboratory Requests',
        'request-details.html': 'Request Details',
        'specimen-management.html': 'Specimen Management',
        'processing-worklist.html': 'Processing Worklist',
        'result-entry.html': 'Result Entry',
        'result-verification.html': 'Result Verification',
        'laboratory-history.html': 'Laboratory History',
        'reports.html': 'Reports & Analytics',
        'audit-logs.html': 'Audit Trail',
        'change-password.html': 'Change Password',
        'user-management.html': 'User Management'
    };

    let currentUser = null;

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------
    function escapeHtml(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatRole(role) {
        if (ROLE_NAMES[role]) return ROLE_NAMES[role];
        return String(role || '')
            .split('_')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    function formatPageLabel(page) {
        return PAGE_LABELS[page] || page;
    }

    function formatDate(value) {
        if (!value) return '—';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '—';
        return date.toLocaleString();
    }

    function showMessage(element, text, isError) {
        if (!element) return;
        element.textContent = text;
        element.classList.toggle('is-error', Boolean(isError));
        element.classList.toggle('is-success', !isError);
        element.hidden = false;
    }

    function clearMessage(element) {
        if (!element) return;
        element.hidden = true;
        element.textContent = '';
    }

    // ------------------------------------------------------------------
    // Session + admin guard
    // ------------------------------------------------------------------
    function displayUserInformation(user) {
        const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim()
            || user.username || user.email || 'User';
        if (userNameElement) userNameElement.textContent = fullName;
        if (userRoleElement) userRoleElement.textContent = formatRole(user.role);
        if (userAvatarElement) userAvatarElement.textContent = fullName.charAt(0).toUpperCase();
    }

    async function verifyAdminSession() {
        try {
            currentUser = await window.MediLinkAuth.getCurrentUser();
            displayUserInformation(currentUser);

            // Only laboratory administrators may manage users.
            if (currentUser.role !== 'lab_admin') {
                window.location.replace('dashboard.html');
                return false;
            }

            return true;
        } catch (error) {
            console.error('User management authentication failed:', error);
            if (error.status === 401) {
                window.location.replace('login.html');
                return false;
            }
            window.MediLinkModal.alert('Unable to verify your account. Please check your connection and refresh the page.');
            return false;
        }
    }

    // ------------------------------------------------------------------
    // Sidebar logic
    // ------------------------------------------------------------------
    function openSidebar() {
        if (!appLayout || !sidebarToggle) return;
        appLayout.classList.add('sidebar-open');
        sidebarToggle.setAttribute('aria-expanded', 'true');
        sidebarToggle.setAttribute('aria-label', 'Close navigation');
    }

    function closeSidebar() {
        if (!appLayout || !sidebarToggle) return;
        appLayout.classList.remove('sidebar-open');
        sidebarToggle.setAttribute('aria-expanded', 'false');
        sidebarToggle.setAttribute('aria-label', 'Open navigation');
    }

    if (sidebarToggle) {
        sidebarToggle.addEventListener('click', () => {
            const isOpen = appLayout.classList.contains('sidebar-open');
            isOpen ? closeSidebar() : openSidebar();
        });
    }

    if (sidebarOverlay) sidebarOverlay.addEventListener('click', closeSidebar);
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeSidebar(); });
    document.querySelectorAll('.sidebar-nav .nav-link').forEach(link => link.addEventListener('click', closeSidebar));

    // ------------------------------------------------------------------
    // Logout logic
    // ------------------------------------------------------------------
    if (logoutButton) {
        logoutButton.addEventListener('click', async () => {
            const confirmLogout = await window.MediLinkModal.confirm('Are you sure you want to log out of MediLink?');
            if (!confirmLogout) return;
            logoutButton.disabled = true;
            logoutButton.textContent = 'Logging Out...';
            try {
                await window.MediLinkAuth.logout();
                window.location.replace('login.html');
            } catch (error) {
                console.error('Logout failed:', error);
                window.MediLinkModal.alert(error.message || 'Unable to log out. Please try again.');
                logoutButton.disabled = false;
                logoutButton.textContent = 'Logout';
            }
        });
    }

    // ------------------------------------------------------------------
    // Options loading (roles + assignable pages)
    // ------------------------------------------------------------------
    function renderRoles(roles) {
        if (!roleSelect) return;

        const list = Array.isArray(roles) && roles.length ? roles : FALLBACK_ROLES;

        roleSelect.innerHTML = '';

        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.disabled = true;
        placeholder.selected = true;
        placeholder.textContent = 'Select a role…';
        roleSelect.appendChild(placeholder);

        list.forEach(role => {
            const option = document.createElement('option');
            option.value = role;
            option.textContent = formatRole(role);
            roleSelect.appendChild(option);
        });
    }

    function renderPagesChecklist(pages) {
        if (!pagesChecklist) return;

        const list = Array.isArray(pages) && pages.length ? pages : FALLBACK_PAGES;

        pagesChecklist.innerHTML = '';

        list.forEach(page => {
            const label = document.createElement('label');
            label.className = 'page-check';

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.name = 'allowedPages';
            checkbox.value = page;

            const text = document.createElement('span');
            text.textContent = formatPageLabel(page);

            label.appendChild(checkbox);
            label.appendChild(text);
            pagesChecklist.appendChild(label);
        });
    }

    async function loadOptions() {
        try {
            const response = await window.MediLinkAPI.request('/users/options', { method: 'GET' });
            const data = response.data || {};
            renderRoles(data.roles);
            renderPagesChecklist(data.pages);
        } catch (error) {
            console.error('Unable to load user options:', error);
            renderRoles(FALLBACK_ROLES);
            renderPagesChecklist(FALLBACK_PAGES);
        }
    }

    // ------------------------------------------------------------------
    // Access mode toggle
    // ------------------------------------------------------------------
    function accessMode() {
        const checked = document.querySelector('input[name="accessMode"]:checked');
        return checked ? checked.value : 'role';
    }

    function syncAccessMode() {
        if (!pagesPicker) return;
        pagesPicker.hidden = accessMode() !== 'pages';
    }

    document.querySelectorAll('input[name="accessMode"]').forEach(input => {
        input.addEventListener('change', syncAccessMode);
    });

    if (selectAllPagesButton) {
        selectAllPagesButton.addEventListener('click', () => {
            pagesChecklist.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = true; });
        });
    }

    if (clearAllPagesButton) {
        clearAllPagesButton.addEventListener('click', () => {
            pagesChecklist.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = false; });
        });
    }

    // ------------------------------------------------------------------
    // Create user
    // ------------------------------------------------------------------
    function selectedPages() {
        if (!pagesChecklist) return [];
        return Array.from(pagesChecklist.querySelectorAll('input[type="checkbox"]:checked'))
            .map(cb => cb.value);
    }

    if (createUserForm) {
        createUserForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            clearMessage(createUserMessage);

            const formData = new FormData(createUserForm);

            const payload = {
                firstName: String(formData.get('firstName') || '').trim(),
                lastName: String(formData.get('lastName') || '').trim(),
                username: String(formData.get('username') || '').trim(),
                email: String(formData.get('email') || '').trim(),
                password: String(formData.get('password') || ''),
                role: String(formData.get('role') || ''),
                status: String(formData.get('status') || 'Active')
            };

            // Basic client-side validation mirrors server-side checks.
            if (!payload.firstName || !payload.lastName || !payload.username || !payload.email) {
                showMessage(createUserMessage, 'First name, last name, username, and email are required.', true);
                return;
            }
            if (!payload.role) {
                showMessage(createUserMessage, 'Please choose a role for the user.', true);
                return;
            }
            if (payload.password.length < 12) {
                showMessage(createUserMessage, 'Temporary password must be at least 12 characters.', true);
                return;
            }

            if (accessMode() === 'pages') {
                const allowedPages = selectedPages();
                if (allowedPages.length === 0) {
                    showMessage(createUserMessage, 'Select at least one page, or choose access based on role.', true);
                    return;
                }
                payload.allowedPages = allowedPages;
            } else {
                payload.allowedPages = [];
            }

            if (createUserButton) createUserButton.disabled = true;

            try {
                const response = await window.MediLinkAPI.request('/users', {
                    method: 'POST',
                    body: payload
                });

                const created = response.data && response.data.user;
                showMessage(
                    createUserMessage,
                    `User "${created ? created.username : payload.username}" created successfully. They can now log in with their username or email and temporary password.`,
                    false
                );

                createUserForm.reset();
                syncAccessMode();

                await loadUsers();
            } catch (error) {
                console.error('Unable to create user:', error);
                showMessage(createUserMessage, error.message || 'Unable to create user.', true);
            } finally {
                if (createUserButton) createUserButton.disabled = false;
            }
        });
    }

    // Reset should also restore access-mode visibility.
    if (createUserForm) {
        createUserForm.addEventListener('reset', () => {
            window.setTimeout(() => {
                syncAccessMode();
                clearMessage(createUserMessage);
            }, 0);
        });
    }

    // ------------------------------------------------------------------
    // Users list
    // ------------------------------------------------------------------
    function renderUsers(users) {
        if (!usersTableBody) return;

        usersTableBody.innerHTML = '';

        if (!users.length) {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td colspan="8" class="empty-table-message">No users found in the users collection.</td>';
            usersTableBody.appendChild(tr);
            return;
        }

        users.forEach(user => {
            const tr = document.createElement('tr');

            const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || '—';
            const status = user.status || 'Pending';

            let statusClass = 'is-pending';
            if (status === 'Active') statusClass = 'is-active';
            else if (status === 'Inactive') statusClass = 'is-inactive';

            const allowedPages = Array.isArray(user.allowedPages) ? user.allowedPages : [];
            const accessHtml = allowedPages.length
                ? escapeHtml(allowedPages.map(formatPageLabel).join(', '))
                : 'Role-based access';

            const isSelf = currentUser && String(user._id) === String(currentUser.id || currentUser._id);

            tr.innerHTML = `
                <td>${escapeHtml(fullName)}</td>
                <td>${escapeHtml(user.username || '')}</td>
                <td>${escapeHtml(user.email || '')}</td>
                <td>${escapeHtml(formatRole(user.role))}</td>
                <td class="access-cell">${accessHtml}</td>
                <td><span class="status-badge ${statusClass}">${escapeHtml(status)}</span></td>
                <td>${escapeHtml(formatDate(user.createdAt))}</td>
                <td class="row-actions">
                    <button type="button"
                        class="btn ${status === 'Active' ? 'btn-outline' : 'btn-success'} btn-small js-set-status"
                        data-user-id="${escapeHtml(user._id)}"
                        data-status="${status === 'Active' ? 'Inactive' : 'Active'}">
                        ${status === 'Active' ? 'Deactivate' : 'Activate'}
                    </button>
                </td>
            `;

            tr.querySelectorAll('.js-set-status').forEach(button => {
                button.addEventListener('click', () => setUserStatus(
                    button.getAttribute('data-user-id'),
                    button.getAttribute('data-status'),
                    button
                ));
            });

            // Keep self-identification available for potential guards.
            tr.dataset.self = isSelf ? 'true' : 'false';

            usersTableBody.appendChild(tr);
        });
    }

    async function loadUsers() {
        clearMessage(usersMessage);

        try {
            const response = await window.MediLinkAPI.request('/users', { method: 'GET' });
            const users = (response.data && response.data.users) || [];
            renderUsers(users);
        } catch (error) {
            console.error('Unable to load users:', error);
            showMessage(usersMessage, error.message || 'Unable to load users.', true);
            if (usersTableBody) {
                usersTableBody.innerHTML =
                    '<tr><td colspan="8" class="empty-table-message">Unable to load users.</td></tr>';
            }
        }
    }

    async function setUserStatus(userId, status, button) {
        if (!userId) return;

        const confirmMessage = status === 'Inactive'
            ? 'Deactivate this user? They will no longer be able to log in. The account is not deleted.'
            : 'Activate this user? They will be able to log in again.';

        if (!(await window.MediLinkModal.confirm(confirmMessage))) return;

        if (button) button.disabled = true;

        try {
            await window.MediLinkAPI.request(`/users/${encodeURIComponent(userId)}/status`, {
                method: 'PATCH',
                body: { status }
            });

            await loadUsers();
        } catch (error) {
            console.error('Unable to change user status:', error);
            showMessage(usersMessage, error.message || 'Unable to change user status.', true);
            if (button) button.disabled = false;
        }
    }

    if (refreshUsersButton) {
        refreshUsersButton.addEventListener('click', () => loadUsers());
    }

    // ------------------------------------------------------------------
    // Initialize
    // ------------------------------------------------------------------
    async function initialize() {
        const isAdmin = await verifyAdminSession();
        if (!isAdmin) return;

        await loadOptions();
        await loadUsers();
        syncAccessMode();
    }

    initialize();

})();
