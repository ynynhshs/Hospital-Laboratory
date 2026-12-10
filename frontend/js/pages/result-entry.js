(function () {
    'use strict';

    // 1. Elements
    const appLayout = document.getElementById('appLayout');
    const sidebarToggle = document.getElementById('sidebarToggle');
    const sidebarOverlay = document.getElementById('sidebarOverlay');
    const logoutButton = document.getElementById('logoutButton');

    const worklistTableBody = document.getElementById('resultWorklistTableBody');
    const worklistRecordCount = document.getElementById('resultWorklistRecordCount');
    const refreshResultWorklistButton = document.getElementById('refreshResultWorklistButton');
    const resultWorklistSearch = document.getElementById('resultWorklistSearch');

    // Form Elements
    const resultEntryForm = document.getElementById('resultEntryForm');
    const resultFormStatus = document.getElementById('resultFormStatus');
    const resultRequestNumber = document.getElementById('resultRequestNumber');
    const resultPatientName = document.getElementById('resultPatientName');
    const resultTestName = document.getElementById('resultTestName');
    const resultSpecimenType = document.getElementById('resultSpecimenType');
    const resultSpecimenCode = document.getElementById('resultSpecimenCode');
    const resultCompletedDate = document.getElementById('resultCompletedDate');
    const resultUnit = document.getElementById('resultUnit');
    const resultReferenceRange = document.getElementById('resultReferenceRange');
    const resultValue = document.getElementById('resultValue');
    const resultRemarks = document.getElementById('resultRemarks');
    const resultGeneralNotes = document.getElementById('resultGeneralNotes');
    const clearResultFormButton = document.getElementById('clearResultFormButton');
    const submitResultButton = document.getElementById('submitResultButton');

    // State variables
    let awaitingResults = [];
    let selectedTestData = null;

    // 2. Load Data
    function formatDateTime(value) {
        if (!value) return 'Not available';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return 'Not available';
        return date.toLocaleString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    async function loadAwaitingResults() {
        try {
            const response = await window.MediLinkAPI.request('/results/awaiting', { method: 'GET' });
            awaitingResults = response.data.awaiting || [];
            renderTable();
            await updateSummaryCounts();
        } catch (error) {
            console.error('Failed to load awaiting results:', error);
            worklistTableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color: red;">Error: ${error.message}</td></tr>`;
        }
    }

    // 3. Render Table
    function renderTable() {
        worklistTableBody.replaceChildren();

        const searchTerm = resultWorklistSearch.value.toLowerCase();

        const filtered = awaitingResults.filter(row => {
            return String(row.requestNumber || '').toLowerCase().includes(searchTerm) ||
                   String(row.patientName || '').toLowerCase().includes(searchTerm) ||
                   String(row.testName || '').toLowerCase().includes(searchTerm);
        });

        if (filtered.length === 0) {
            worklistTableBody.innerHTML = `
                <tr>
                    <td colspan="7">
                        <div class="empty-state">
                            <div class="empty-state-icon">✎</div>
                            <h3 class="empty-state-title">No tests awaiting result entry</h3>
                            <p class="empty-state-description">Completed laboratory tests eligible for result entry will appear here.</p>
                        </div>
                    </td>
                </tr>`;
            worklistRecordCount.textContent = 'No laboratory tests available.';
            return;
        }

        filtered.forEach(row => {
            const tr = document.createElement('tr');
            
            // Highlight returned rows in red
            if (row.isReturned) {
                tr.style.backgroundColor = 'rgba(239, 68, 68, 0.05)';
            }

            const statusBadge = row.isReturned 
                ? `<span class="badge badge-danger">CORRECTION</span>`
                : `<span class="badge badge-pending">AWAITING ENTRY</span>`;

            tr.innerHTML = `
                <td>${row.requestNumber}</td>
                <td>${row.patientName}</td>
                <td>${row.testName}</td>
                <td>${row.specimenType}</td>
                <td>${row.completedAt ? formatDateTime(row.completedAt) : 'N/A'}</td>
                <td>${statusBadge}</td>
                <td><button class="btn btn-secondary btn-small enter-result-btn">${row.isReturned ? 'Correct' : 'Enter Result'}</button></td>
            `;

            tr.querySelector('.enter-result-btn').addEventListener('click', () => {
                selectRow(row);
            });

            worklistTableBody.appendChild(tr);
        });

        worklistRecordCount.textContent = `Showing ${filtered.length} of ${awaitingResults.length} laboratory tests.`;
    }

    // 4. Update Summary Counts
    async function updateSummaryCounts() {
        document.getElementById('awaitingResultCount').textContent = awaitingResults.length;

        // Count recorded results by status from the Results module (laboratory_results).
        let draft = 0;
        let pendingVerification = 0;
        let released = 0;
        try {
            const response = await window.MediLinkAPI.request('/results', { method: 'GET' });
            const results = response.data.results || [];
            results.forEach(r => {
                if (r.status === 'draft') draft++;
                else if (r.status === 'pending_verification') pendingVerification++;
                else if (r.status === 'released' || r.status === 'verified') released++;
            });
        } catch (error) {
            // Leave counts at zero if results cannot be loaded.
        }

        document.getElementById('draftResultCount').textContent = draft;
        document.getElementById('pendingVerificationCount').textContent = pendingVerification;
        document.getElementById('releasedResultCount').textContent = released;
    }

    // 5. Select Row & Populate Form
    function selectRow(row) {
        selectedTestData = row;

        resultRequestNumber.value = row.requestNumber;
        resultPatientName.value = row.patientName;
        resultTestName.value = row.testName;
        resultSpecimenType.value = row.specimenType || 'N/A';
        if (resultSpecimenCode) resultSpecimenCode.value = row.specimenCode || 'N/A';
        if (resultCompletedDate) resultCompletedDate.value = formatDateTime(row.completedAt);
        resultUnit.value = row.unit || '';
        resultReferenceRange.value = row.referenceRange || '';

        // Show correction warning if returned
        let warningBox = document.getElementById('correctionWarning');
        if (row.isReturned) {
            if (!warningBox) {
                warningBox = document.createElement('div');
                warningBox.id = 'correctionWarning';
                warningBox.className = 'alert alert-danger';
                warningBox.style.marginBottom = '20px';
                warningBox.style.color = '#991b1b';
                warningBox.style.backgroundColor = '#fee2e2';
                warningBox.style.padding = '15px';
                warningBox.style.borderRadius = '8px';
                warningBox.style.border = '1px solid #f87171';
                
                // Insert it right above the form grid
                const formSection = resultEntryForm.querySelector('.result-form-section');
                resultEntryForm.insertBefore(warningBox, formSection);
            }
            warningBox.innerHTML = `
                <strong>Returned for Correction!</strong><br>
                <strong>Verifier Remarks:</strong> ${row.verificationRemarks}<br>
                <small>Previous Value: ${row.previousValue}</small>
            `;
            resultValue.value = row.previousValue; 
        } else {
            if (warningBox) warningBox.remove();
            resultValue.value = ''; 
        }

        // Enable fields
        resultValue.disabled = false;
        resultRemarks.disabled = false;
        resultGeneralNotes.disabled = false;
        submitResultButton.disabled = false;

        resultFormStatus.textContent = row.isReturned ? 'Correction Required' : 'Entering Result';
        resultFormStatus.className = row.isReturned ? 'badge badge-danger' : 'badge badge-info';

        document.querySelector('.result-entry-card').scrollIntoView({ behavior: 'smooth' });
    }

    // 6. Submit Form
    if (resultEntryForm) {
        resultEntryForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            if (!selectedTestData) {
                window.MediLinkModal.alert('Please select a test from the worklist first.');
                return;
            }

            const resultVal = resultValue.value.trim();
            if (!resultVal) {
                window.MediLinkModal.alert('Please enter the test result value.');
                return;
            }

            submitResultButton.disabled = true;
            submitResultButton.textContent = 'Saving...';

            try {
                await window.MediLinkAPI.request('/results', {
                    method: 'POST',
                    body: {
                        requestId: selectedTestData.requestId,
                        testId: selectedTestData.testId,
                        testName: selectedTestData.testName,
                        patientId: selectedTestData.patientId,
                        specimenId: selectedTestData.specimenId,
                        resultValue: resultVal,
                        unit: resultUnit.value,
                        referenceRange: resultReferenceRange.value,
                        remarks: resultRemarks.value || resultGeneralNotes.value
                    }
                });

                window.MediLinkModal.alert(selectedTestData.isReturned ? 'Corrected result resubmitted successfully!' : 'Result submitted successfully!');
                clearForm();
                await loadAwaitingResults(); 

            } catch (error) {
                window.MediLinkModal.alert('Failed to save result: ' + error.message);
            } finally {
                submitResultButton.disabled = false;
                submitResultButton.textContent = 'Submit for Verification';
            }
        });
    }

    // 7. Clear Form
    function clearForm() {
        if (resultEntryForm) resultEntryForm.reset();
        selectedTestData = null;
        
        const warningBox = document.getElementById('correctionWarning');
        if (warningBox) warningBox.remove();

        resultValue.disabled = true;
        resultRemarks.disabled = true;
        resultGeneralNotes.disabled = true;
        submitResultButton.disabled = true;
        resultFormStatus.textContent = 'No Test Selected';
        resultFormStatus.className = 'badge badge-neutral';
    }

    if (clearResultFormButton) {
        clearResultFormButton.addEventListener('click', clearForm);
    }

    // 8. Filter & Refresh
    if (resultWorklistSearch) {
        resultWorklistSearch.addEventListener('input', renderTable);
    }
    if (refreshResultWorklistButton) {
        refreshResultWorklistButton.addEventListener('click', loadAwaitingResults);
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
            await loadAwaitingResults();
        } catch (error) {
            if (error.status === 401) window.location.replace('login.html');
        }
    }
    init();

})();