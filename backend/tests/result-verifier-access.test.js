const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../src/modules/core/user.model');
const Patient = require('../src/modules/core/patient.model');
const Result = require('../src/modules/results/result.model');
const LaboratoryRequest = require('../src/modules/lab-requests/laboratory-request.model');

const { hashPassword } = require('../src/shared/utils/password');
const { enforcePageAccess } = require('../src/middleware/auth.middleware');

const TEST_PASSWORD = 'VerifierTest@123';
const SESSION_SECRET = 'test-session-secret-at-least-32-characters-long';

let mongoServer;
let httpServer;
let baseUrl;

let verifier;
let admin;
let technologist;
let receptionist;
let clinician;
let patient;

let verifierCookie;
let adminCookie;
let technologistCookie;
let receptionistCookie;
let clinicianCookie;

let verifierLoginBody;

// ==========================================
// HTTP HELPERS
// ==========================================

async function login(username, password) {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: username, password })
    });

    let body = null;
    try {
        body = await response.json();
    } catch (error) {
        body = null;
    }

    const setCookie = response.headers.get('set-cookie');
    const cookie = setCookie ? setCookie.split(';')[0] : null;

    return { response, body, cookie };
}

async function apiRequest(cookie, method, endpoint, body) {
    const headers = { Accept: 'application/json' };

    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const response = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
    });

    let responseBody = null;
    try {
        responseBody = await response.json();
    } catch (error) {
        responseBody = null;
    }

    return { response, body: responseBody };
}

// ==========================================
// PAGE ACCESS HELPERS
// ==========================================

function createMockResponse() {
    return {
        statusCode: null,
        body: null,
        redirectPath: null,
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; },
        redirect(path) { this.redirectPath = path; return this; }
    };
}

function checkPageAccess(role, allowedPages, page) {
    const req = {
        user: { role, allowedPages },
        path: `/pages/${page}`
    };
    const res = createMockResponse();

    let nextCalled = false;

    enforcePageAccess(req, res, () => {
        nextCalled = true;
    });

    return { nextCalled, res };
}

// ==========================================
// SETUP
// ==========================================

before(async () => {
    mongoServer = await MongoMemoryServer.create();

    await mongoose.connect(mongoServer.getUri(), {
        dbName: 'medilink_result_verifier_test'
    });

    await Promise.all([
        User.init(),
        Patient.init(),
        Result.init(),
        LaboratoryRequest.init()
    ]);

    const passwordHash = await hashPassword(TEST_PASSWORD);

    const createUser = (data) => User.create({
        passwordHash,
        passwordVersion: 0,
        status: 'Active',
        ...data
    });

    [verifier, admin, technologist, receptionist, clinician] = await Promise.all([
        createUser({ employeeId: 'TEST-VER-01', firstName: 'Dev', lastName: 'Verifier', username: 'test_verifier', email: 'test_verifier@example.com', role: 'result_verifier' }),
        createUser({ employeeId: 'TEST-ADM-01', firstName: 'Lab', lastName: 'Admin', username: 'test_admin', email: 'test_admin@example.com', role: 'lab_admin' }),
        createUser({ employeeId: 'TEST-TEC-01', firstName: 'Lab', lastName: 'Tech', username: 'test_tech', email: 'test_tech@example.com', role: 'lab_technologist' }),
        createUser({ employeeId: 'TEST-REC-01', firstName: 'Lab', lastName: 'Reception', username: 'test_reception', email: 'test_reception@example.com', role: 'lab_receptionist' }),
        createUser({ employeeId: 'TEST-CLN-01', firstName: 'Requesting', lastName: 'Clinician', username: 'test_clinician', email: 'test_clinician@example.com', role: 'requesting_clinician' })
    ]);

    patient = await Patient.create({
        patientId: 'PAT-VER-001',
        firstName: 'Test',
        lastName: 'Patient',
        birthDate: new Date('1990-01-01'),
        sex: 'Male'
    });

    process.env.SESSION_SECRET = SESSION_SECRET;

    // The Express app is loaded only after the database connection exists.
    const app = require('../src/app');

    await new Promise((resolve) => {
        httpServer = app.listen(0, '127.0.0.1', resolve);
    });

    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

    const verifierLogin = await login('test_verifier', TEST_PASSWORD);
    verifierCookie = verifierLogin.cookie;
    verifierLoginBody = verifierLogin.body;

    adminCookie = (await login('test_admin', TEST_PASSWORD)).cookie;
    technologistCookie = (await login('test_tech', TEST_PASSWORD)).cookie;
    receptionistCookie = (await login('test_reception', TEST_PASSWORD)).cookie;
    clinicianCookie = (await login('test_clinician', TEST_PASSWORD)).cookie;
});

beforeEach(async () => {
    await Promise.all([
        Result.deleteMany({}),
        LaboratoryRequest.deleteMany({})
    ]);
});

after(async () => {
    if (httpServer) {
        await new Promise((resolve) => httpServer.close(resolve));
    }

    await mongoose.disconnect();

    if (mongoServer) {
        await mongoServer.stop();
    }
});

// ==========================================
// RESULT HELPERS
// ==========================================

async function createPendingResult(overrides = {}) {
    return Result.create({
        requestId: new mongoose.Types.ObjectId(),
        testId: new mongoose.Types.ObjectId(),
        testName: 'Complete Blood Count',
        patientId: patient._id,
        resultValue: '5.2',
        unit: '10^9/L',
        referenceRange: '4.0-11.0',
        enteredBy: technologist._id,
        status: 'pending_verification',
        ...overrides
    });
}

// ==========================================
// 1. LOGIN AND ROLE
// ==========================================

test('the Result Verifier can log in with the result_verifier role', () => {
    assert.ok(verifierCookie);
    assert.equal(verifierLoginBody.data.user.role, 'result_verifier');
    assert.equal(verifierLoginBody.data.user.username, 'test_verifier');
});

// ==========================================
// 2. ALLOWED RESULT VERIFICATION APIs
// ==========================================

test('the Result Verifier can access Result Verification APIs', async () => {
    const { response } = await apiRequest(verifierCookie, 'GET', '/api/v1/results');

    assert.equal(response.status, 200);
});

test('the Result Verifier can verify a pending result', async () => {
    const result = await createPendingResult();

    const { response, body } = await apiRequest(
        verifierCookie,
        'PATCH',
        `/api/v1/results/${result._id}/verify`
    );

    assert.equal(response.status, 200);

    const stored = await Result.findById(result._id);

    assert.equal(stored.status, 'verified');
    assert.equal(String(stored.verifiedBy), verifier._id.toString());
    assert.ok(stored.verifiedAt instanceof Date);
    assert.equal(stored.verifiedResultValue, '5.2');
    assert.equal(stored.verifiedUnit, '10^9/L');
    assert.equal(stored.verifiedReferenceRange, '4.0-11.0');
    assert.equal(body.data.result.status, 'verified');
});

test('the Result Verifier can release a verified result', async () => {
    const result = await createPendingResult({
        status: 'verified',
        verifiedBy: verifier._id,
        verifiedAt: new Date()
    });

    const { response } = await apiRequest(
        verifierCookie,
        'PATCH',
        `/api/v1/results/${result._id}/release`
    );

    assert.equal(response.status, 200);

    const stored = await Result.findById(result._id);

    assert.equal(stored.status, 'released');
    assert.equal(String(stored.releasedBy), verifier._id.toString());
    assert.ok(stored.releasedAt instanceof Date);
});

test('verification and release remain separate statuses and actions', async () => {
    const result = await createPendingResult();

    await apiRequest(verifierCookie, 'PATCH', `/api/v1/results/${result._id}/verify`);

    let stored = await Result.findById(result._id);
    assert.equal(stored.status, 'verified');

    await apiRequest(verifierCookie, 'PATCH', `/api/v1/results/${result._id}/release`);

    stored = await Result.findById(result._id);
    assert.equal(stored.status, 'released');
});

test('the Result Verifier cannot release an unverified result', async () => {
    const result = await createPendingResult();

    const { response } = await apiRequest(
        verifierCookie,
        'PATCH',
        `/api/v1/results/${result._id}/release`
    );

    assert.equal(response.status, 409);

    const stored = await Result.findById(result._id);
    assert.equal(stored.status, 'pending_verification');
});

test('the Result Verifier can amend a released result through the auditable workflow', async () => {
    const result = await createPendingResult({
        status: 'released',
        verifiedBy: verifier._id,
        verifiedAt: new Date(),
        releasedBy: verifier._id,
        releasedAt: new Date()
    });

    const { response, body } = await apiRequest(
        verifierCookie,
        'POST',
        `/api/v1/results/${result._id}/amendments`,
        {
            resultValue: '6.1',
            reason: 'Typographical correction.',
            // The backend must ignore client-supplied configuration.
            unit: 'HACKED',
            referenceRange: '0-999'
        }
    );

    assert.equal(response.status, 201);

    const original = await Result.findById(result._id);
    assert.equal(original.status, 'amended');
    assert.equal(original.resultValue, '5.2');

    const amendment = await Result.findById(body.data.result._id);
    assert.equal(amendment.status, 'pending_verification');
    assert.equal(amendment.resultValue, '6.1');
    assert.equal(amendment.unit, '10^9/L');
    assert.equal(amendment.referenceRange, '4.0-11.0');
    assert.equal(String(amendment.amendsResultId), result._id.toString());
});

// ==========================================
// 3. DENIED APIs
// ==========================================

test('the Result Verifier cannot access Result Entry APIs', async () => {
    const awaiting = await apiRequest(verifierCookie, 'GET', '/api/v1/results/awaiting');
    assert.equal(awaiting.response.status, 403);

    const submit = await apiRequest(verifierCookie, 'POST', '/api/v1/results', {
        requestId: new mongoose.Types.ObjectId().toString(),
        testId: new mongoose.Types.ObjectId().toString(),
        testName: 'Complete Blood Count',
        patientId: patient._id.toString(),
        resultValue: '5.2'
    });
    assert.equal(submit.response.status, 403);
});

test('the Result Verifier cannot create laboratory requests', async () => {
    const { response } = await apiRequest(verifierCookie, 'POST', '/api/v1/lab-requests', {
        patientId: patient._id.toString()
    });

    assert.equal(response.status, 403);
});

test('the Result Verifier cannot manage specimens or laboratory tests', async () => {
    assert.equal((await apiRequest(verifierCookie, 'GET', '/api/v1/specimens')).response.status, 403);
    assert.equal((await apiRequest(verifierCookie, 'POST', '/api/v1/specimens', {})).response.status, 403);
    assert.equal((await apiRequest(verifierCookie, 'POST', '/api/v1/test-catalog', {})).response.status, 403);

    const testId = new mongoose.Types.ObjectId().toString();
    assert.equal((await apiRequest(verifierCookie, 'PATCH', `/api/v1/test-catalog/${testId}`, {})).response.status, 403);
});

test('the Result Verifier cannot access user administration, pricing management, or billing APIs', async () => {
    assert.equal((await apiRequest(verifierCookie, 'GET', '/api/v1/users')).response.status, 403);

    const testId = new mongoose.Types.ObjectId().toString();
    assert.equal((await apiRequest(verifierCookie, 'PATCH', `/api/v1/lab-prices/${testId}`, { priceCentavos: 100 })).response.status, 403);

    assert.equal((await apiRequest(verifierCookie, 'GET', '/api/v1/billing/dashboard')).response.status, 403);
});

// ==========================================
// 4. RELEASED REPORTS FOR CLINICIANS
// ==========================================

test('released reports are available to the requesting clinician for their own requests', async () => {
    const ownRequest = await LaboratoryRequest.create({
        requestNumber: 'LAB-CLIN-ACCESS-001',
        patient: patient._id,
        requestedBy: clinician._id,
        createdBy: clinician._id,
        priority: 'routine',
        status: 'submitted',
        tests: [],
        activities: []
    });

    const otherRequest = await LaboratoryRequest.create({
        requestNumber: 'LAB-CLIN-ACCESS-002',
        patient: patient._id,
        requestedBy: technologist._id,
        createdBy: technologist._id,
        priority: 'routine',
        status: 'submitted',
        tests: [],
        activities: []
    });

    const ownReleased = await createPendingResult({
        requestId: ownRequest._id,
        status: 'released',
        verifiedBy: verifier._id,
        verifiedAt: new Date(),
        releasedBy: verifier._id,
        releasedAt: new Date()
    });

    await createPendingResult({
        requestId: otherRequest._id,
        status: 'released',
        verifiedBy: verifier._id,
        verifiedAt: new Date(),
        releasedBy: verifier._id,
        releasedAt: new Date()
    });

    const { response, body } = await apiRequest(clinicianCookie, 'GET', '/api/v1/results');

    assert.equal(response.status, 200);
    assert.equal(body.data.results.length, 1);
    assert.equal(body.data.results[0]._id, ownReleased._id.toString());

    const released = await apiRequest(clinicianCookie, 'GET', '/api/v1/results/released');
    assert.equal(released.response.status, 200);
    assert.equal(released.body.data.results.length, 1);
});

// ==========================================
// 5. EXISTING ROLES KEEP THEIR PERMISSIONS
// ==========================================

test('existing administrator, technologist, receptionist, and clinician permissions still work', async () => {
    assert.equal((await apiRequest(adminCookie, 'GET', '/api/v1/users')).response.status, 200);
    assert.equal((await apiRequest(technologistCookie, 'GET', '/api/v1/results/awaiting')).response.status, 200);
    assert.equal((await apiRequest(receptionistCookie, 'GET', '/api/v1/lab-requests')).response.status, 200);
    assert.equal((await apiRequest(clinicianCookie, 'GET', '/api/v1/results')).response.status, 200);

    const clinicianResultEntry = await apiRequest(clinicianCookie, 'POST', '/api/v1/results', {});
    assert.equal(clinicianResultEntry.response.status, 403);

    const receptionistVerify = await apiRequest(receptionistCookie, 'PATCH', `/api/v1/results/${new mongoose.Types.ObjectId()}/verify`);
    assert.equal(receptionistVerify.response.status, 403);
});

// ==========================================
// 6. UNAUTHENTICATED ACCESS
// ==========================================

test('unauthenticated requests receive 401', async () => {
    const { response } = await apiRequest(null, 'GET', '/api/v1/results');

    assert.equal(response.status, 401);
});

// ==========================================
// 7. PAGE ACCESS RESTRICTIONS
// ==========================================

test('the Result Verifier page access is limited to the verification workspace', () => {
    const allowedPages = [
        'dashboard.html',
        'result-verification.html',
        'laboratory-history.html',
        'laboratory-requests.html',
        'request-details.html',
        'patients.html',
        'change-password.html'
    ];

    for (const page of allowedPages) {
        const { nextCalled } = checkPageAccess('result_verifier', [], page);
        assert.equal(nextCalled, true, `${page} should be allowed.`);
    }

    const deniedPages = [
        'specimen-management.html',
        'processing-worklist.html',
        'result-entry.html',
        'test-catalog.html',
        'user-management.html',
        'audit-logs.html',
        'reports.html'
    ];

    for (const page of deniedPages) {
        const { nextCalled, res } = checkPageAccess('result_verifier', [], page);
        assert.equal(nextCalled, false, `${page} should be denied.`);
        assert.ok(res.statusCode === 403 || res.redirectPath, `${page} should be blocked.`);
    }
});

test('other roles keep their existing page access', () => {
    for (const role of ['lab_technologist', 'lab_receptionist', 'requesting_clinician']) {
        const { nextCalled } = checkPageAccess(role, [], 'specimen-management.html');
        assert.equal(nextCalled, true, `${role} should keep access.`);
    }

    const admin = checkPageAccess('lab_admin', [], 'user-management.html');
    assert.equal(admin.nextCalled, true);
});
