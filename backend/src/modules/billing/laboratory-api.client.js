const AppError = require('../../shared/utils/app-error');
const { getServiceApiKey } = require('../../shared/utils/service-key');

// ==========================================
// MEDILINK BILLING
// LABORATORY API CLIENT
// ==========================================
// The Billing subsystem NEVER connects to the Laboratory MongoDB database.
// All Laboratory data crosses this authenticated HTTP boundary.

function getLaboratoryApiBaseUrl() {
    const configuredUrl = (process.env.LAB_API_BASE_URL || '').trim();

    if (configuredUrl) {
        return configuredUrl.replace(/\/+$/, '');
    }

    const port = Number.parseInt(process.env.PORT, 10) || 3000;

    return `http://127.0.0.1:${port}/api/v1`;
}

async function fetchEligibleLaboratoryCharges(patientId) {
    const serviceApiKey = getServiceApiKey();

    if (!serviceApiKey) {
        throw new AppError(
            'Service-to-service authentication is not configured.',
            503
        );
    }

    const url = `${getLaboratoryApiBaseUrl()}/lab-charges/patient/${encodeURIComponent(patientId)}`;

    let response;

    try {
        response = await fetch(url, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                'x-service-api-key': serviceApiKey,
                'x-service-name': 'billing'
            },
            signal: AbortSignal.timeout(10000)
        });
    } catch (error) {
        throw new AppError(
            'The Laboratory subsystem is unavailable. Please try again later.',
            503
        );
    }

    let body = null;

    try {
        body = await response.json();
    } catch (error) {
        body = null;
    }

    if (response.status === 404) {
        throw new AppError('Patient not found in the Laboratory subsystem.', 404);
    }

    if (!response.ok) {
        const upstreamMessage =
            body && typeof body.message === 'string'
                ? body.message
                : 'The Laboratory subsystem rejected the charge request.';

        // Authentication failures between subsystems are server-side
        // integration problems, not client errors.
        const statusCode =
            response.status === 401 || response.status === 403
                ? 502
                : response.status;

        throw new AppError(upstreamMessage, statusCode);
    }

    if (!body || body.success !== true || !body.data) {
        throw new AppError(
            'The Laboratory subsystem returned an invalid charge response.',
            502
        );
    }

    return body.data;
}

module.exports = {
    getLaboratoryApiBaseUrl,
    fetchEligibleLaboratoryCharges
};
