(function () {
    'use strict';

    // 1. Elements
    const appLayout = document.getElementById('appLayout');
    const sidebarToggle = document.getElementById('sidebarToggle');
    const sidebarOverlay = document.getElementById('sidebarOverlay');
    const logoutButton = document.getElementById('logoutButton');

    const verificationTableBody = document.getElementById('verificationTableBody');
    const verificationRecordCount = document.getElementById('verificationRecordCount');
    const refreshVerificationButton = document.getElementById('refreshVerificationButton');
    const verificationSearch = document.getElementById('verificationSearch');
    const verificationStatusFilter = document.getElementById('verificationStatusFilter');
    const resetVerificationFiltersButton = document.getElementById('resetVerificationFiltersButton');

    // Form Elements
    const reviewRequestNumber = document.getElementById('reviewRequestNumber');
    const reviewPatientName = document.getElementById('reviewPatientName');
    const reviewTestName = document.getElementById('reviewTestName');
    const reviewEnteredBy = document.getElementById('reviewEnteredBy');
    const reviewSpecimenCode = document.getElementById('reviewSpecimenCode');
    const reviewSubmittedDate = document.getElementById('reviewSubmittedDate');
    const reviewResultComponentsBody = document.getElementById('reviewResultComponentsBody');
    const verificationRemarks = document.getElementById('verificationRemarks');
    const verificationFormStatus = document.getElementById('verificationFormStatus');
    const clearVerificationButton = document.getElementById('clearVerificationButton');

    const verifyResultButton = document.getElementById('verifyResultButton');
    const releaseResultButton = document.getElementById('releaseResultButton');
    const returnResultButton = document.getElementById('returnResultButton');

    const verificationHistoryBody = document.getElementById('verificationHistoryBody');

    // State
    let allResults = [];
    let worklistResults = [];
    let selectedResult = null;

    const STATUS_FILTER_MAP = {
        'Pending Verification': 'pending_verification',
        'Verified': 'verified',
        'Released': 'released',
        'Returned for Correction': 'returned_for_correction'
    };

    const STATUS_LABELS = {
        pending_verification: 'Pending Verification',
        verified: 'Verified',
        released: 'Released',
        returned_for_correction: 'Returned for Correction',
        amended: 'Amended'
    };

    // 2. Helpers
    function formatUserName(user) {
        if (!user) return 'Unknown';
        if (typeof user === 'string') return user;

        return user.fullName ||
            user.username ||
            [user.firstName, user.lastName].filter(Boolean).join(' ') ||
            'Unknown';
    }

    function formatDate(value) {
        if (!value) return '—';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '—';
        return date.toLocaleString();
    }

    function statusBadgeClass(status) {
        if (status === 'pending_verification') return 'badge badge-pending';
        if (status === 'verified') return 'badge badge-info';
        if (status === 'released') return 'badge badge-success';
        if (status === 'returned_for_correction') return 'badge badge-danger';
        if (status === 'amended') return 'badge badge-neutral';
        return 'badge badge-neutral';
    }

    // 3. Fetch Results from API
    async function loadResults() {
        try {
            const response = await window.MediLinkAPI.request('/results', { method: 'GET' });
            allResults = response.data.results || [];

            // Pending results are reviewed; verified results await release.
            worklistResults = allResults.filter(r =>
                ['pending_verification', 'verified'].includes(r.status)
            );

            renderTable();
            renderHistory();
            updateSummaryCounts();
        } catch (error) {
            console.error('Failed to load results:', error);
            verificationTableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color: red;">Error: ${error.message}</td></tr>`;
        }
    }

    // 4. Render Worklist
    function renderTable() {
        verificationTableBody.replaceChildren();

        const searchTerm = verificationSearch ? verificationSearch.value.toLowerCase() : '';
        const selectedStatus = verificationStatusFilter
            ? (STATUS_FILTER_MAP[verificationStatusFilter.value] || '')
            : '';

        const filtered = worklistResults.filter(r => {
            const patientName = r.patientId ? `${r.patientId.firstName} ${r.patientId.lastName}` : 'Unknown';
            const reqNo = r.requestId ? r.requestId.requestNumber : 'N/A';

            const matchesSearch =
                reqNo.toLowerCase().includes(searchTerm) ||
                patientName.toLowerCase().includes(searchTerm) ||
                String(r.testName || '').toLowerCase().includes(searchTerm);

            const matchesStatus = !selectedStatus || r.status === selectedStatus;

            return matchesSearch && matchesStatus;
        });

        if (filtered.length === 0) {
            verificationTableBody.innerHTML = `
                <tr>
                    <td colspan="7">
                        <div class="empty-state">
                            <div class="empty-state-icon">✓</div>
                            <h3 class="empty-state-title">No results awaiting review</h3>
                            <p class="empty-state-description">Submitted and verified laboratory results will appear here.</p>
                        </div>
                    </td>
                </tr>`;
            verificationRecordCount.textContent = 'No laboratory results available.';
            return;
        }

        filtered.forEach(res => {
            const tr = document.createElement('tr');

            const patientName = res.patientId ? `${res.patientId.firstName} ${res.patientId.lastName}` : 'Unknown';
            const enteredBy = formatUserName(res.enteredBy);
            const reqNo = res.requestId ? res.requestId.requestNumber : 'N/A';
            const dateStr = new Date(res.createdAt).toLocaleDateString();

            const statusText = res.status === 'verified' ? 'VERIFIED' : 'PENDING';

            tr.innerHTML = `
                <td>${reqNo}</td>
                <td>${patientName}</td>
                <td>${res.testName}</td>
                <td>${enteredBy}</td>
                <td>${dateStr}</td>
                <td><span class="${statusBadgeClass(res.status)}">${statusText}</span></td>
                <td><button class="btn btn-secondary btn-small review-btn">Review</button></td>
            `;

            tr.querySelector('.review-btn').addEventListener('click', () => selectRow(res));
            verificationTableBody.appendChild(tr);
        });

        verificationRecordCount.textContent = `Showing ${filtered.length} result(s) awaiting review or release.`;
    }

    // 5. Verification and release history
    function renderHistory() {
        if (!verificationHistoryBody) return;

        const history = allResults
            .filter(r => ['verified', 'released', 'amended', 'returned_for_correction'].includes(r.status))
            .sort((a, b) => {
                const aDate = new Date(a.releasedAt || a.verifiedAt || a.updatedAt || a.createdAt);
                const bDate = new Date(b.releasedAt || b.verifiedAt || b.updatedAt || b.createdAt);
                return bDate - aDate;
            });

        verificationHistoryBody.replaceChildren();

        if (history.length === 0) {
            const row = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = 7;
            cell.textContent = 'No verification or release history yet.';
            row.appendChild(cell);
            verificationHistoryBody.appendChild(row);
            return;
        }

        history.forEach(res => {
            const row = document.createElement('tr');

            const values = [
                formatDate(res.releasedAt || res.verifiedAt || res.updatedAt),
                res.requestId ? res.requestId.requestNumber : 'N/A',
                res.testName,
                formatUserName(res.enteredBy),
                formatUserName(res.verifiedBy),
                formatUserName(res.releasedBy)
            ];

            values.forEach(value => {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.appendChild(cell);
            });

            const statusCell = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = statusBadgeClass(res.status);
            badge.textContent = STATUS_LABELS[res.status] || res.status;
            statusCell.appendChild(badge);
            row.appendChild(statusCell);

            verificationHistoryBody.appendChild(row);
        });
    }

    // 6. Update Summary Cards
    function updateSummaryCounts() {
        const countByStatus = (status) =>
            allResults.filter(r => r.status === status).length;

        document.getElementById('pendingVerificationCount').textContent = countByStatus('pending_verification');
        document.getElementById('verifiedResultsCount').textContent = countByStatus('verified');
        document.getElementById('releasedResultsCount').textContent = countByStatus('released');
        document.getElementById('returnedResultsCount').textContent = countByStatus('returned_for_correction');
    }

    // 7. Select a Row and Populate Form
    function selectRow(res) {
        selectedResult = res;

        const patientName = res.patientId ? `${res.patientId.firstName} ${res.patientId.lastName}` : 'Unknown';
        const enteredBy = formatUserName(res.enteredBy);
        const reqNo = res.requestId ? res.requestId.requestNumber : 'N/A';

        reviewRequestNumber.value = reqNo;
        reviewPatientName.value = patientName;
        reviewTestName.value = res.testName;
        reviewEnteredBy.value = enteredBy;
        if (reviewSpecimenCode) reviewSpecimenCode.value = res.specimenId ? res.specimenId.specimenCode : 'N/A';
        reviewSubmittedDate.value = formatDate(res.createdAt);

        // Approved values preserved during verification take precedence.
        const resultValue = res.verifiedResultValue ?? res.resultValue;
        const unit = res.verifiedUnit ?? res.unit;
        const referenceRange = res.verifiedReferenceRange ?? res.referenceRange;

        // --- FLAG CALCULATION LOGIC ---
        let flag = '—';
        let flagColor = 'inherit';
        const val = parseFloat(resultValue);

        if (!isNaN(val) && referenceRange) {
            const rangeParts = String(referenceRange).split('-');
            if (rangeParts.length === 2) {
                const min = parseFloat(rangeParts[0]);
                const max = parseFloat(rangeParts[1]);
                if (!isNaN(min) && !isNaN(max)) {
                    if (val < min) { flag = 'Low'; flagColor = '#3b82f6'; }
                    else if (val > max) { flag = 'High'; flagColor = '#ef4444'; }
                    else { flag = 'Normal'; flagColor = '#10b981'; }
                }
            }
        }

        reviewResultComponentsBody.innerHTML = `
            <tr>
                <td>${res.testName}</td>
                <td><strong>${resultValue ?? '—'}</strong></td>
                <td>${unit || '—'}</td>
                <td>${referenceRange || '—'}</td>
                <td><span style="color: ${flagColor}; font-weight: 700;">${flag}</span></td>
            </tr>
        `;

        const isPending = res.status === 'pending_verification';
        const isVerified = res.status === 'verified';

        verificationRemarks.disabled = !isPending;

        verifyResultButton.disabled = !isPending;
        releaseResultButton.disabled = !isVerified;
        if (returnResultButton) returnResultButton.disabled = !isPending;

        if (verificationFormStatus) {
            verificationFormStatus.textContent =
                res.status === 'verified' ? 'Verified - Awaiting Release' :
                res.status === 'pending_verification' ? 'Pending Verification' :
                (STATUS_LABELS[res.status] || res.status);

            verificationFormStatus.className = statusBadgeClass(res.status);
        }

        document.querySelector('.verification-review-card').scrollIntoView({ behavior: 'smooth' });
    }

    // 8. Verify Action
    async function verifySelectedResult() {
        if (!selectedResult || selectedResult.status !== 'pending_verification') return;

        const confirmVerify = await window.MediLinkModal.confirm('Verify this result? It will still need to be released afterwards.');
        if (!confirmVerify) return;

        const currentResult = selectedResult;

        verifyResultButton.disabled = true;
        releaseResultButton.disabled = true;
        if (returnResultButton) returnResultButton.disabled = true;
        verifyResultButton.textContent = 'Verifying...';

        try {
            await window.MediLinkAPI.request(`/results/${currentResult._id}/verify`, { method: 'PATCH' });
            window.MediLinkModal.alert('Result verified successfully. It is ready for release.');
            clearForm();
            await loadResults();
        } catch (error) {
            window.MediLinkModal.alert('Failed to verify result: ' + error.message);
            selectRow(currentResult);
        } finally {
            verifyResultButton.textContent = 'Verify Result';
        }
    }

    // 9. Release Action
    async function releaseSelectedResult() {
        if (!selectedResult || selectedResult.status !== 'verified') return;

        const confirmRelease = await window.MediLinkModal.confirm('Release this verified result to the requesting clinician?');
        if (!confirmRelease) return;

        const currentResult = selectedResult;

        verifyResultButton.disabled = true;
        releaseResultButton.disabled = true;
        if (returnResultButton) returnResultButton.disabled = true;
        releaseResultButton.textContent = 'Releasing...';

        try {
            await window.MediLinkAPI.request(`/results/${currentResult._id}/release`, { method: 'PATCH' });
            window.MediLinkModal.alert('Result released successfully.');
            clearForm();
            await loadResults();
        } catch (error) {
            window.MediLinkModal.alert('Failed to release result: ' + error.message);
            selectRow(currentResult);
        } finally {
            releaseResultButton.textContent = 'Release Result';
        }
    }

    if (verifyResultButton) verifyResultButton.addEventListener('click', verifySelectedResult);
    if (releaseResultButton) releaseResultButton.addEventListener('click', releaseSelectedResult);

    // 10. Return for Correction Action
    if (returnResultButton) {
        returnResultButton.addEventListener('click', async () => {
            if (!selectedResult) return;

            const remarks = verificationRemarks.value.trim();
            if (!remarks) {
                window.MediLinkModal.alert('Please enter a reason in the Review Remarks box before returning the result.');
                return;
            }

            const confirmReturn = await window.MediLinkModal.confirm('Return this result to the technologist for correction?');
            if (!confirmReturn) return;

            returnResultButton.disabled = true;
            verifyResultButton.disabled = true;
            releaseResultButton.disabled = true;
            returnResultButton.textContent = 'Returning...';

            try {
                await window.MediLinkAPI.request(`/results/${selectedResult._id}/return`, {
                    method: 'PATCH',
                    body: { remarks }
                });

                window.MediLinkModal.alert('Result returned for correction successfully.');
                clearForm();
                await loadResults();
            } catch (error) {
                window.MediLinkModal.alert('Failed to return result: ' + error.message);
                selectRow(selectedResult);
            } finally {
                returnResultButton.textContent = 'Return for Correction';
            }
        });
    }

    // 11. Clear Form
    function clearForm() {
        selectedResult = null;

        [reviewRequestNumber, reviewPatientName, reviewTestName, reviewEnteredBy, reviewSpecimenCode, reviewSubmittedDate]
            .forEach(element => { if (element) element.value = ''; });

        reviewResultComponentsBody.innerHTML = '<tr><td colspan="5">No result details available.</td></tr>';

        verificationRemarks.value = '';
        verificationRemarks.disabled = true;

        verifyResultButton.disabled = true;
        releaseResultButton.disabled = true;
        if (returnResultButton) {
            returnResultButton.disabled = true;
            returnResultButton.textContent = 'Return for Correction';
        }
        verifyResultButton.textContent = 'Verify Result';
        releaseResultButton.textContent = 'Release Result';

        if (verificationFormStatus) {
            verificationFormStatus.textContent = 'No Result Selected';
            verificationFormStatus.className = 'badge badge-neutral';
        }
    }

    if (clearVerificationButton) clearVerificationButton.addEventListener('click', clearForm);
    if (refreshVerificationButton) refreshVerificationButton.addEventListener('click', loadResults);
    if (verificationSearch) verificationSearch.addEventListener('input', renderTable);
    if (verificationStatusFilter) verificationStatusFilter.addEventListener('change', renderTable);
    if (resetVerificationFiltersButton) {
        resetVerificationFiltersButton.addEventListener('click', () => {
            if (verificationSearch) verificationSearch.value = '';
            if (verificationStatusFilter) verificationStatusFilter.value = '';
            renderTable();
        });
    }

    // Sidebar & Logout
    if (sidebarToggle) sidebarToggle.addEventListener('click', () => appLayout.classList.toggle('sidebar-open'));
    if (sidebarOverlay) sidebarOverlay.addEventListener('click', () => appLayout.classList.remove('sidebar-open'));
    if (logoutButton) {
        logoutButton.addEventListener('click', async () => {
            if (await window.MediLinkModal.confirm('Log out?')) {
                await window.MediLinkAuth.logout();
                window.location.replace('login.html');
            }
        });
    }

    // Initialize
    // Display the authenticated user's real identity and role.
    function displayUserInformation(user) {
        const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || 'System User';
        const nameEl = document.getElementById('userName');
        const roleEl = document.getElementById('userRole');
        const avatarEl = document.getElementById('userAvatar');
        if (nameEl) nameEl.textContent = fullName;
        if (roleEl) roleEl.textContent = (window.MediLinkRoles ? window.MediLinkRoles.formatRole(user.role) : user.role) || 'Laboratory Personnel';
        if (avatarEl) avatarEl.textContent = fullName.charAt(0).toUpperCase();
    }

    async function init() {
        try {
            const user = await window.MediLinkAuth.getCurrentUser();
            displayUserInformation(user);
            clearForm();
            await loadResults();
        } catch (error) {
            if (error.status === 401) window.location.replace('login.html');
        }
    }
    init();

})();
