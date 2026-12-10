
 
// ==========================================
// MEDILINK LABORATORY
// LABORATORY REQUESTS JAVASCRIPT
// API-INTEGRATED VERSION
// ==========================================

(function () {
    'use strict';

    // ==========================================
    // 1. GET PAGE ELEMENTS
    // ==========================================

    const appLayout = document.getElementById('appLayout');
    const sidebarToggle = document.getElementById('sidebarToggle');
    const sidebarOverlay = document.getElementById('sidebarOverlay');
    const logoutButton = document.getElementById('logoutButton');

    const requestSearch = document.getElementById('requestSearch');
    const requestStatusFilter = document.getElementById('requestStatusFilter');
    const requestPriorityFilter = document.getElementById('requestPriorityFilter');
    const resetRequestFiltersButton =
        document.getElementById('resetRequestFiltersButton');

    const createRequestButton =
        document.getElementById('createRequestButton');

    const tableBody =
        document.getElementById('laboratoryRequestsTableBody');

    const recordCount =
        document.getElementById('requestRecordCount');

    const requestNotice =
        document.querySelector('.request-notice');

    const totalRequestsCount =
        document.getElementById('totalRequestsCount');

    const pendingRequestsCount =
        document.getElementById('pendingRequestsCount');

    const inProgressRequestsCount =
        document.getElementById('inProgressRequestsCount');

    const completedRequestsCount =
        document.getElementById('completedRequestsCount');

    const userNameElement =
        document.querySelector('.topbar-user .user-name');

    const userRoleElement =
        document.querySelector('.topbar-user .user-role');

    const userAvatarElement =
        document.querySelector('.topbar-user .user-avatar');

    // Create pagination container.
    let paginationContainer =
        document.getElementById('requestPagination');

    if (!paginationContainer && recordCount?.parentElement) {
        paginationContainer = document.createElement('div');

        paginationContainer.id = 'requestPagination';
        paginationContainer.className = 'pagination';

        recordCount.parentElement.insertAdjacentElement(
            'afterend',
            paginationContainer
        );
    }

    // ==========================================
    // 2. PAGE STATE
    // ==========================================

    const PAGE_LIMIT = 10;

    let currentUser = null;
    let currentPage = 1;
    let currentTotalPages = 0;
    let searchTimer = null;
    let latestLoadId = 0;

    // ==========================================
    // 3. USER INFORMATION
    // ==========================================

    function formatUserRole(role) {
        const roleNames = {
            lab_admin: 'Laboratory Administrator',
            lab_receptionist: 'Laboratory Receptionist',
            lab_technologist: 'Laboratory Technologist',
            result_verifier: 'Result Verifier',
            requesting_clinician: 'Requesting Clinician'
        };

        return roleNames[role] || 'Laboratory Personnel';
    }

    function displayUserInformation(user) {
        const fullName = [
            user.firstName,
            user.lastName
        ].filter(Boolean).join(' ') || user.username || user.email;

        if (userNameElement) {
            userNameElement.textContent = fullName;
        }

        if (userRoleElement) {
            userRoleElement.textContent =
                formatUserRole(user.role);
        }

        if (userAvatarElement) {
            userAvatarElement.textContent =
                fullName.charAt(0).toUpperCase();
        }
    }

    // ==========================================
    // 4. TABLE DISPLAY HELPERS
    // ==========================================

    function createTableCell(value) {
        const cell = document.createElement('td');

        cell.textContent = value ?? 'Not available';

        return cell;
    }

    function displayTableMessage(message, description = '') {
        if (!tableBody) return;

        tableBody.replaceChildren();

        const row = document.createElement('tr');
        const cell = document.createElement('td');

        cell.colSpan = 8;

        const emptyState = document.createElement('div');
        emptyState.className = 'empty-state';

        const heading = document.createElement('h3');

        heading.className = 'empty-state-title';
        heading.textContent = message;

        emptyState.appendChild(heading);

        if (description) {
            const paragraph = document.createElement('p');

            paragraph.className = 'empty-state-description';
            paragraph.textContent = description;

            emptyState.appendChild(paragraph);
        }

        cell.appendChild(emptyState);
        row.appendChild(cell);

        tableBody.appendChild(row);
    }

    function formatPatientName(patient) {
        if (!patient) {
            return 'Unknown Patient';
        }

        if (patient.fullName) {
            return patient.fullName;
        }

        return [
            patient.firstName,
            patient.middleName,
            patient.lastName,
            patient.suffix
        ].filter(Boolean).join(' ') || patient.name || patient.patientName || 'Unknown Patient';
    }

    function formatRequestedBy(user) {
        if (!user) {
            return 'Unknown User';
        }

        return [
            user.firstName,
            user.lastName
        ].filter(Boolean).join(' ') || user.username || 'Unknown User';
    }

    function formatRequestDate(dateValue) {
        if (!dateValue) {
            return 'Not available';
        }

        const date = new Date(dateValue);

        if (Number.isNaN(date.getTime())) {
            return 'Not available';
        }

        return date.toLocaleString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    function formatStatus(status) {
        return String(status || '')
            .replace(/_/g, ' ')
            .replace(/\b\w/g, (character) => character.toUpperCase());
    }

    let catalogPriceMap = new Map();

    async function ensurePriceMap() {
        if (catalogPriceMap.size > 0 || !window.MediLinkLabPrices) {
            return catalogPriceMap;
        }

        try {
            catalogPriceMap = await window.MediLinkLabPrices.loadAllPrices();
        } catch (error) {
            console.error('Laboratory price loading failed:', error);
            catalogPriceMap = new Map();
        }

        return catalogPriceMap;
    }

    // Sum the per-test prices of a laboratory request. Captured snapshots
    // are authoritative; the current catalog price is used only for legacy
    // requests that never captured a price.
    function getRequestTotalCentavos(request) {
        if (!Array.isArray(request?.tests)) {
            return 0;
        }

        return request.tests.reduce((total, requestedTest) => {
            const snapshot = requestedTest?.testSnapshot || {};
            let unitPrice;

            if (snapshot.priceCapturedAt && Number.isInteger(snapshot.unitPriceCentavos)) {
                unitPrice = snapshot.unitPriceCentavos;
            } else {
                const fallback = requestedTest?.test
                    ? catalogPriceMap.get(String(requestedTest.test))
                    : null;

                unitPrice = fallback
                    ? fallback.priceCentavos
                    : (Number.isInteger(snapshot.unitPriceCentavos) ? snapshot.unitPriceCentavos : 0);
            }

            return total + unitPrice;
        }, 0);
    }

    function formatPrice(centavos) {
        if (window.MediLinkLabPrices) {
            return window.MediLinkLabPrices.formatCentavos(centavos);
        }

        return `PHP ${((Number(centavos) || 0) / 100).toFixed(2)}`;
    }

    // ==========================================
    // 5. STATUS AND PRIORITY STYLING
    // ==========================================

    function getStatusBadgeClass(status) {
        const statusClasses = {
            draft: 'badge-neutral',
            submitted: 'badge-pending',
            accepted: 'badge-info',
            in_progress: 'badge-progress',
            partially_completed: 'badge-progress',
            completed: 'badge-completed',
            cancelled: 'badge-cancelled'
        };

        return statusClasses[status] || 'badge-neutral';
    }

    function getPriorityClass(priority) {
        const allowedPriorities = [
            'routine',
            'urgent',
            'stat'
        ];

        if (!allowedPriorities.includes(priority)) {
            return 'priority-routine';
        }

        return `priority-${priority}`;
    }

    // ==========================================
    // 6. DISPLAY LABORATORY REQUESTS
    // ==========================================

    function displayRequests(requests) {
        if (!tableBody) return;

        tableBody.replaceChildren();

        if (!requests.length) {
            displayTableMessage(
                'No laboratory requests found.',
                'Try changing your search or filter selections.'
            );

            return;
        }

        requests.forEach((request) => {
            const row = document.createElement('tr');

            row.dataset.requestRow = 'true';

            // Request Number
            row.appendChild(
                createTableCell(request.requestNumber)
            );

            // Patient
            row.appendChild(
                createTableCell(
                    formatPatientName(request.patient)
                )
            );

            // Requesting Clinician
            row.appendChild(
                createTableCell(
                    formatRequestedBy(request.requestedBy)
                )
            );

            // Requested Date
            row.appendChild(
                createTableCell(
                    formatRequestDate(request.createdAt)
                )
            );

            // Number of Tests
            row.appendChild(
                createTableCell(
                    Array.isArray(request.tests)
                        ? request.tests.length
                        : 0
                )
            );

            // Total Price (sum of the captured test-price snapshots)
            row.appendChild(
                createTableCell(
                    formatPrice(getRequestTotalCentavos(request))
                )
            );

            // Priority
            const priorityCell = document.createElement('td');

            const priorityLabel = document.createElement('span');

            priorityLabel.className =
                getPriorityClass(request.priority);

            priorityLabel.textContent =
                String(request.priority || 'routine').toUpperCase();

            priorityCell.appendChild(priorityLabel);
            row.appendChild(priorityCell);

            // Request Status
            const statusCell = document.createElement('td');

            const statusBadge = document.createElement('span');

            statusBadge.className =
                `badge ${getStatusBadgeClass(request.status)}`;

            statusBadge.textContent =
                formatStatus(request.status);

            statusCell.appendChild(statusBadge);
            row.appendChild(statusCell);

            // Actions
            const actionCell = document.createElement('td');

            const actionGroup = document.createElement('div');

            actionGroup.className = 'request-action-group';

            const viewButton = document.createElement('button');

            viewButton.type = 'button';

            viewButton.className =
                'request-action-button request-action-view';

            viewButton.textContent = 'View Details';

            viewButton.dataset.action = 'view-details';
            viewButton.dataset.requestId = request._id;

            actionGroup.appendChild(viewButton);
            actionCell.appendChild(actionGroup);
            row.appendChild(actionCell);

            tableBody.appendChild(row);
        });
    }

    // ==========================================
    // 7. REQUEST PAGINATION
    // ==========================================

    function createPaginationButton(
        label,
        page,
        disabled,
        active = false
    ) {
        const button = document.createElement('button');

        button.type = 'button';
        button.className = 'btn btn-secondary btn-small';
        button.textContent = label;
        button.disabled = disabled;

        if (active) {
            button.classList.add('active');

            button.setAttribute(
                'aria-current',
                'page'
            );
        }

        button.addEventListener('click', () => {
            loadRequests(page);
        });

        return button;
    }

    function displayPagination() {
        if (!paginationContainer) return;

        paginationContainer.replaceChildren();

        if (currentTotalPages <= 1) {
            return;
        }

        paginationContainer.appendChild(
            createPaginationButton(
                'Previous',
                currentPage - 1,
                currentPage <= 1
            )
        );

        let startPage = Math.max(
            1,
            currentPage - 2
        );

        let endPage = Math.min(
            currentTotalPages,
            startPage + 4
        );

        startPage = Math.max(
            1,
            endPage - 4
        );

        for (
            let page = startPage;
            page <= endPage;
            page++
        ) {
            paginationContainer.appendChild(
                createPaginationButton(
                    String(page),
                    page,
                    false,
                    page === currentPage
                )
            );
        }

        paginationContainer.appendChild(
            createPaginationButton(
                'Next',
                currentPage + 1,
                currentPage >= currentTotalPages
            )
        );
    }

    // ==========================================
    // 8. LOAD LABORATORY REQUESTS FROM API
    // ==========================================

    async function loadRequests(page = 1) {
        const loadId = ++latestLoadId;

        currentPage = page;

        displayTableMessage(
            'Loading laboratory requests...',
            'Retrieving records from the MediLink database.'
        );

        if (recordCount) {
            recordCount.textContent = 'Loading records...';
        }

        if (paginationContainer) {
            paginationContainer.replaceChildren();
        }

        const query = new URLSearchParams({
            page: String(page),
            limit: String(PAGE_LIMIT)
        });

        const search = requestSearch?.value.trim() || '';
        const status = requestStatusFilter?.value || '';
        const priority = requestPriorityFilter?.value || '';

        if (search) {
            query.set('search', search);
        }

        if (status) {
            query.set('status', status);
        }

        if (priority) {
            query.set('priority', priority);
        }

        try {
            const response = await window.MediLinkAPI.request(
                `/lab-requests?${query.toString()}`,
                {
                    method: 'GET'
                }
            );

            // Ignore outdated search requests.
            if (loadId !== latestLoadId) {
                return;
            }

            const result = response.data;

            const requests = result.requests || [];
            const pagination = result.pagination;

            await ensurePriceMap();

            displayRequests(requests);

            currentPage = pagination.page;
            currentTotalPages = pagination.totalPages;

            if (recordCount) {
                recordCount.textContent =
                    pagination.total === 0
                        ? 'No laboratory requests found.'
                        : `${pagination.total} laboratory request(s) found. ` +
                          `Page ${pagination.page} of ${pagination.totalPages}.`;
            }

            displayPagination();

            if (requestNotice) {
                requestNotice.hidden = true;
            }

        } catch (error) {
            if (loadId !== latestLoadId) {
                return;
            }

            console.error(
                'Laboratory request loading failed:',
                error
            );

            displayTableMessage(
                'Unable to load laboratory requests.',
                error.message
            );

            if (recordCount) {
                recordCount.textContent =
                    'Unable to retrieve laboratory requests.';
            }

            if (error.status === 401) {
                window.location.replace('login.html');
            }
        }
    }

    // ==========================================
    // 9. SUMMARY CARD COUNTS
    // ==========================================

    async function getRequestCount(status = '') {
        const query = new URLSearchParams({
            page: '1',
            limit: '1'
        });

        if (status) {
            query.set('status', status);
        }

        const response = await window.MediLinkAPI.request(
            `/lab-requests?${query.toString()}`,
            {
                method: 'GET'
            }
        );

        return response.data.pagination.total;
    }

    async function refreshSummaryCards() {
        try {
            const [
                total,
                drafts,
                submitted,
                accepted,
                inProgress,
                partiallyCompleted,
                completed
            ] = await Promise.all([
                getRequestCount(),
                getRequestCount('draft'),
                getRequestCount('submitted'),
                getRequestCount('accepted'),
                getRequestCount('in_progress'),
                getRequestCount('partially_completed'),
                getRequestCount('completed')
            ]);

            if (totalRequestsCount) {
                totalRequestsCount.textContent = total;
            }

            if (pendingRequestsCount) {
                pendingRequestsCount.textContent =
                    drafts + submitted + accepted;
            }

            if (inProgressRequestsCount) {
                inProgressRequestsCount.textContent =
                    inProgress + partiallyCompleted;
            }

            if (completedRequestsCount) {
                completedRequestsCount.textContent = completed;
            }

        } catch (error) {
            console.error(
                'Laboratory request summary loading failed:',
                error
            );

            if (error.status === 401) {
                window.location.replace('login.html');
                return;
            }

            if (totalRequestsCount) totalRequestsCount.textContent = '—';
            if (pendingRequestsCount) pendingRequestsCount.textContent = '—';
            if (inProgressRequestsCount) inProgressRequestsCount.textContent = '—';
            if (completedRequestsCount) completedRequestsCount.textContent = '—';
        }
    }

    // ==========================================
    // 10. SEARCH AND FILTER EVENTS
    // ==========================================

    if (requestSearch) {
        requestSearch.addEventListener('input', () => {
            clearTimeout(searchTimer);

            searchTimer = setTimeout(() => {
                loadRequests(1);
            }, 350);
        });
    }

    if (requestStatusFilter) {
        requestStatusFilter.addEventListener(
            'change',
            () => loadRequests(1)
        );
    }

    if (requestPriorityFilter) {
        requestPriorityFilter.addEventListener(
            'change',
            () => loadRequests(1)
        );
    }

    // ==========================================
    // 11. RESET SEARCH AND FILTERS
    // ==========================================

    if (resetRequestFiltersButton) {
        resetRequestFiltersButton.addEventListener('click', () => {
            if (requestSearch) {
                requestSearch.value = '';
            }

            if (requestStatusFilter) {
                requestStatusFilter.value = '';
            }

            if (requestPriorityFilter) {
                requestPriorityFilter.value = '';
            }

            clearTimeout(searchTimer);

            loadRequests(1);
        });
    }

        // ==========================================
    // 12. CREATE REQUEST MODAL LOGIC
    // ==========================================

    const createRequestModal = document.getElementById('createRequestModal');
    const closeModalButton = document.getElementById('closeModalButton');
    const cancelModalButton = document.getElementById('cancelModalButton');
    const modalSearchPatientBtn = document.getElementById('modalSearchPatientBtn');
    const modalPatientSearch = document.getElementById('modalPatientSearch');
    const modalPatientResults = document.getElementById('modalPatientResults');
    const selectedPatientDisplay = document.getElementById('selectedPatientDisplay');
    const selectedPatientName = document.getElementById('selectedPatientName');
    const selectedPatientCode = document.getElementById('selectedPatientCode');
    const submitRequestBtn = document.getElementById('submitRequestBtn');

    let selectedPatientId = null;
    let currentPriceMap = new Map();

    async function populateRequestingClinicians() {
        const group = document.getElementById('requestingClinicianGroup');
        const select = document.getElementById('modalRequestingClinician');
        if (!group || !select) return;

        const role = currentUser && currentUser.role;
        // Only lab admins can list users (GET /users is admin-only).
        const staffCreator = role === 'lab_admin';
        group.hidden = !staffCreator;
        if (!staffCreator) return;

        select.innerHTML = '<option value="">Loading clinicians...</option>';
        try {
            const res = await window.MediLinkAPI.request('/users', { method: 'GET' });
            const users = (res.data && res.data.users) || [];
            const clinicians = users.filter(u =>
                u.role === 'requesting_clinician' && u.status === 'Active'
            );

            if (clinicians.length === 0) {
                select.innerHTML = '<option value="">No active requesting clinicians found</option>';
                return;
            }

            select.innerHTML = '<option value="">Select a requesting clinician...</option>';
            clinicians.forEach(u => {
                const opt = document.createElement('option');
                opt.value = u._id || u.id;
                const name = `${u.firstName || ''} ${u.lastName || ''}`.trim();
                opt.textContent = name ? `${name} (${u.username || ''})`.replace(/\s*\(\)$/, '') : (u.username || u.email || opt.value);
                select.appendChild(opt);
            });
        } catch (error) {
            select.innerHTML = '<option value="">Unable to load clinicians</option>';
        }
    }

    function updateSelectedTestTotal() {
        const totalElement = document.getElementById('modalTestTotal');
        if (!totalElement) return;

        let totalCentavos = 0;

        document.querySelectorAll('.modal-test-checkbox:checked').forEach((checkbox) => {
            const price = currentPriceMap.get(String(checkbox.value));
            if (price) totalCentavos += price.priceCentavos;
        });

        totalElement.textContent = `Selected total: ${formatPrice(totalCentavos)}`;
    }

        if (createRequestButton && createRequestModal) {
        createRequestButton.addEventListener('click', async () => {
            createRequestModal.hidden = false;
            
            // Reset modal state
            if (modalPatientSearch) modalPatientSearch.value = '';
            if (selectedPatientDisplay) selectedPatientDisplay.hidden = true;
            if (submitRequestBtn) submitRequestBtn.disabled = true;
            selectedPatientId = null;

            // Show the latest patient records so a patient can be picked
            // even without typing a search term.
            loadPatientSuggestions();

            // Populate requesting-clinician picker for staff creators.
            populateRequestingClinicians();

            // Load the test catalog together with its prices.
            const testListContainer = document.getElementById('modalTestList');
            const totalElement = document.getElementById('modalTestTotal');
            testListContainer.innerHTML = '<p style="color: #888; margin: 0;">Loading available tests...</p>';
            if (totalElement) totalElement.textContent = 'Selected total: ₱0.00';

            try {
                const [testResponse, prices] = await Promise.all([
                    window.MediLinkAPI.request('/test-catalog?limit=100', { method: 'GET' }),
                    window.MediLinkLabPrices
                        ? window.MediLinkLabPrices.loadAllPrices().catch(() => new Map())
                        : Promise.resolve(new Map())
                ]);

                const tests = testResponse.data.tests || [];
                currentPriceMap = prices;

                if (tests.length === 0) {
                    testListContainer.innerHTML = '<p style="color: red; margin: 0;">No active tests found in the catalog. Please add tests first.</p>';
                    return;
                }

                testListContainer.innerHTML = ''; // Clear loading text

                tests.forEach(test => {
                    const label = document.createElement('label');

                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.value = test._id;
                    checkbox.className = 'modal-test-checkbox';

                    const textSpan = document.createElement('span');
                    textSpan.className = 'test-text';
                    const tCode = test.testCode || test.code || 'N/A';
                    const tName = test.testName || test.name || 'Unknown Test';
                    textSpan.textContent = `${tCode} - ${tName}`;

                    const price = currentPriceMap.get(String(test._id));
                    const priceSpan = document.createElement('span');
                    priceSpan.className = 'modal-test-price';
                    priceSpan.textContent = price
                        ? formatPrice(price.priceCentavos)
                        : 'No price';

                    checkbox.addEventListener('change', updateSelectedTestTotal);

                    label.appendChild(checkbox);
                    label.appendChild(textSpan);
                    label.appendChild(priceSpan);

                    testListContainer.appendChild(label);
                });

            } catch (error) {
                testListContainer.innerHTML = `<p style="color: red; margin: 0;">Failed to load tests: ${error.message}</p>`;
            }
        });
    }

    function closeRequestModal() {
        if (createRequestModal) createRequestModal.hidden = true;
    }

    if (closeModalButton) closeModalButton.addEventListener('click', closeRequestModal);
    if (cancelModalButton) cancelModalButton.addEventListener('click', closeRequestModal);

    // ==========================================
    // 12b. PATIENT PICKER (CREATE REQUEST MODAL)
    // ==========================================

    function showPatientPickerMessage(message, isError = false) {
        if (!modalPatientResults) return;

        modalPatientResults.replaceChildren();

        const paragraph = document.createElement('p');

        paragraph.style.margin = '0';
        paragraph.style.color = isError ? 'red' : '#888';
        paragraph.textContent = message;

        modalPatientResults.appendChild(paragraph);
    }

    function selectPatient(patient, selectedRow) {
        if (!patient) return;

        selectedPatientId = patient._id;

        if (selectedPatientName) {
            selectedPatientName.textContent = formatPatientName(patient);
        }

        if (selectedPatientCode) {
            selectedPatientCode.textContent =
                `(${patient.patientId || patient.patientCode || 'N/A'})`;
        }

        if (selectedPatientDisplay) {
            selectedPatientDisplay.hidden = false;
        }

        if (submitRequestBtn) {
            submitRequestBtn.disabled = false;
        }

        modalPatientResults?.querySelectorAll('tbody tr').forEach((row) => {
            row.classList.toggle('is-selected', row === selectedRow);
        });
    }

    // Render patients as a compact, clickable table. Used both for the
    // default patient list and for search results.
    function renderPatientPickerTable(patients, emptyMessage) {
        if (!modalPatientResults) return;

        modalPatientResults.replaceChildren();

        if (!Array.isArray(patients) || patients.length === 0) {
            showPatientPickerMessage(emptyMessage);
            return;
        }

        const table = document.createElement('table');

        table.className = 'patient-picker-table';

        const headerRow = document.createElement('tr');

        ['Patient ID', 'Patient Name', 'Sex', 'Contact', ''].forEach((label) => {
            const headerCell = document.createElement('th');
            headerCell.textContent = label;
            headerRow.appendChild(headerCell);
        });

        const thead = document.createElement('thead');
        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tableBody = document.createElement('tbody');

        patients.forEach((patient) => {
            const row = document.createElement('tr');

            if (String(patient._id) === String(selectedPatientId)) {
                row.classList.add('is-selected');
            }

            [
                patient.patientId || patient.patientCode || 'N/A',
                formatPatientName(patient),
                patient.sex || 'N/A',
                patient.contactNo || patient.contactNumber || 'N/A'
            ].forEach((value) => {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.appendChild(cell);
            });

            const actionCell = document.createElement('td');
            const selectButton = document.createElement('button');

            selectButton.type = 'button';
            selectButton.className = 'btn btn-secondary btn-small';
            selectButton.textContent = 'Select';
            selectButton.addEventListener('click', (event) => {
                event.stopPropagation();
                selectPatient(patient, row);
            });

            actionCell.appendChild(selectButton);
            row.appendChild(actionCell);

            row.addEventListener('click', () => selectPatient(patient, row));

            tableBody.appendChild(row);
        });

        table.appendChild(tableBody);
        modalPatientResults.appendChild(table);
    }

    // Show the most recent patient records so a user can pick a patient
    // without typing a search term.
    async function loadPatientSuggestions() {
        if (!modalPatientResults) return;

        showPatientPickerMessage('Loading patients...');

        try {
            const response = await window.MediLinkAPI.request(
                '/patients?page=1&limit=5',
                { method: 'GET' }
            );

            renderPatientPickerTable(
                response.data?.patients || [],
                'No patient records found.'
            );
        } catch (error) {
            showPatientPickerMessage(
                `Unable to load patients: ${error.message}`,
                true
            );
        }
    }

    if (modalSearchPatientBtn) {
        modalSearchPatientBtn.addEventListener('click', async () => {
            const searchTerm = modalPatientSearch.value.trim();

            // With no search term, fall back to browsing the latest records.
            if (!searchTerm) {
                loadPatientSuggestions();
                return;
            }

            showPatientPickerMessage('Searching patients...');

            try {
                const response = await window.MediLinkAPI.request(
                    `/patients?search=${encodeURIComponent(searchTerm)}&limit=10`,
                    { method: 'GET' }
                );

                renderPatientPickerTable(
                    response.data?.patients || [],
                    'No matching patients found.'
                );

            } catch (error) {
                showPatientPickerMessage(
                    `Error: ${error.message}`,
                    true
                );
            }
        });
    }

    if (modalPatientSearch) {
        modalPatientSearch.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                modalSearchPatientBtn?.click();
            }
        });
    }

        if (submitRequestBtn) {
        submitRequestBtn.addEventListener('click', async () => {
            if (!selectedPatientId) return;

            // Gather selected tests
            const checkboxes = document.querySelectorAll('.modal-test-checkbox:checked');
            const selectedTests = Array.from(checkboxes).map(cb => cb.value);

            if (selectedTests.length === 0) {
                window.MediLinkModal.alert('Please select at least one laboratory test.');
                return;
            }

            submitRequestBtn.textContent = 'Submitting...';
            submitRequestBtn.disabled = true;

            try {
                // We are now passing the array of selected test IDs!
                                
                // Lab admins create requests on behalf of a requesting clinician;
                // clinicians create under their own account.
                const creatorRole = currentUser && currentUser.role;
                const creatorId = currentUser._id || currentUser.id;
                let requestingClinicianId;

                if (creatorRole === 'requesting_clinician') {
                    requestingClinicianId = creatorId;
                } else if (creatorRole === 'lab_admin') {
                    const clinicianSelect = document.getElementById('modalRequestingClinician');
                    requestingClinicianId = clinicianSelect ? clinicianSelect.value : '';

                    if (!requestingClinicianId) {
                        window.MediLinkModal.alert('Please select a requesting clinician.');
                        submitRequestBtn.textContent = 'Submit Request';
                        submitRequestBtn.disabled = false;
                        return;
                    }
                } else {
                    requestingClinicianId = creatorId;
                }

                const payload = {
                    patientId: selectedPatientId,
                    priority: document.getElementById('modalPriority').value,
                    clinicalNotes: document.getElementById('modalNotes').value,
                    testIds: selectedTests,
                    requestingClinicianId,
                    createdBy: creatorId
                };

                await window.MediLinkAPI.request('/lab-requests', {
                    method: 'POST',
                    body: payload
                });

                window.MediLinkModal.alert('Laboratory request created successfully!');
                closeRequestModal();
                loadRequests(1); // Reload the table
                refreshSummaryCards();

            } catch (error) {
                window.MediLinkModal.alert('Failed to create request: ' + error.message);
                submitRequestBtn.textContent = 'Submit Request';
                submitRequestBtn.disabled = false;
            }
        });
    }

    // ==========================================
    // 13. VIEW REQUEST DETAILS
    // ==========================================

    if (tableBody) {
        tableBody.addEventListener('click', (event) => {

            const viewButton = event.target.closest(
                '[data-action="view-details"]'
            );

            if (
                !viewButton ||
                !tableBody.contains(viewButton)
            ) {
                return;
            }

            const requestId =
                viewButton.dataset.requestId?.trim();

            if (!requestId) {
                window.MediLinkModal.alert(
                    'The laboratory request identifier is missing.'
                );

                return;
            }

            window.location.href =
                `request-details.html?requestId=${encodeURIComponent(requestId)}`;
        });
    }

    // ==========================================
    // 14. MOBILE SIDEBAR
    // ==========================================

    function openSidebar() {
        if (!appLayout || !sidebarToggle) return;

        appLayout.classList.add('sidebar-open');

        sidebarToggle.setAttribute(
            'aria-expanded',
            'true'
        );

        sidebarToggle.setAttribute(
            'aria-label',
            'Close navigation'
        );
    }

    function closeSidebar() {
        if (!appLayout || !sidebarToggle) return;

        appLayout.classList.remove('sidebar-open');

        sidebarToggle.setAttribute(
            'aria-expanded',
            'false'
        );

        sidebarToggle.setAttribute(
            'aria-label',
            'Open navigation'
        );
    }

    if (sidebarToggle) {
        sidebarToggle.addEventListener('click', () => {
            const isOpen =
                appLayout.classList.contains('sidebar-open');

            if (isOpen) {
                closeSidebar();
            } else {
                openSidebar();
            }
        });
    }

    if (sidebarOverlay) {
        sidebarOverlay.addEventListener(
            'click',
            closeSidebar
        );
    }

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            closeSidebar();
        }
    });

    document.querySelectorAll(
        '.sidebar-nav .nav-link'
    ).forEach((link) => {
        link.addEventListener('click', closeSidebar);
    });

    // ==========================================
    // 15. LOGOUT
    // ==========================================

    if (logoutButton) {
        logoutButton.addEventListener('click', async () => {

            const confirmed = await window.MediLinkModal.confirm(
                'Are you sure you want to log out of MediLink?'
            );

            if (!confirmed) return;

            logoutButton.disabled = true;
            logoutButton.textContent = 'Logging Out...';

            try {
                await window.MediLinkAuth.logout();

                window.location.replace('login.html');

            } catch (error) {
                console.error('Logout failed:', error);

                window.MediLinkModal.alert(
                    error.message || 'Unable to log out.'
                );

                logoutButton.disabled = false;
                logoutButton.textContent = 'Logout';
            }
        });
    }

    // ==========================================
    // 16. INITIALIZE LABORATORY REQUESTS PAGE
    // ==========================================

    async function initializeLaboratoryRequestsPage() {
        try {
            // Verify the authenticated session.
            currentUser =
                await window.MediLinkAuth.getCurrentUser();

            // Display actual user information.
            displayUserInformation(currentUser);

            // Retrieve database records and summary counts.
            await Promise.all([
                loadRequests(1),
                refreshSummaryCards()
            ]);

        } catch (error) {
            console.error(
                'Laboratory Requests authentication failed:',
                error
            );

            if (error.status === 401) {
                window.location.replace('login.html');
                return;
            }

            window.MediLinkModal.alert(
                error.message ||
                'Unable to initialize the Laboratory Requests page.'
            );
        }
    }

    initializeLaboratoryRequestsPage();

})();
