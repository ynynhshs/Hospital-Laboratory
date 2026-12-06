const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../src/modules/core/user.model');
const {
    createUser,
    listUsers,
    setUserStatus,
    ASSIGNABLE_PAGES,
    CHANGEABLE_STATUSES
} = require('../src/modules/users/lab-user.service');

let mongoServer;

const validUserData = {
    username: 'usermgmt01',
    email: 'usermgmt@example.com',
    password: 'StrongPassword@123',
    firstName: 'Alex',
    lastName: 'Rivera',
    role: 'lab_technologist'
};

before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri(), { dbName: 'medilink_user_mgmt_test' });
    await User.init();
});

after(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
});

test('created user can authenticate and lands in the users collection', async () => {
    const user = await createUser({ ...validUserData, username: 'canlogin01', email: 'canlogin@example.com' });

    const inDb = await User.findOne({ username: 'canlogin01' }).select('+passwordHash');
    assert.ok(inDb, 'new user must be stored in the users collection');
    assert.equal(User.collection.name, 'users');
    assert.equal(inDb.status, 'Active');
    assert.ok(inDb.passwordHash.startsWith('$argon2id$'));
    assert.ok(user._id);
});

test('admin can choose the role and which pages the user can access', async () => {
    const user = await createUser({
        ...validUserData,
        username: 'pagerestrict01',
        email: 'pagerestrict@example.com',
        role: 'lab_receptionist',
        allowedPages: ['dashboard.html', 'patients.html']
    });

    assert.equal(user.role, 'lab_receptionist');
    assert.deepEqual(user.allowedPages, ['dashboard.html', 'patients.html']);

    const inDb = await User.findOne({ username: 'pagerestrict01' });
    assert.deepEqual(inDb.allowedPages, ['dashboard.html', 'patients.html']);
});

test('access based on role stores no page restriction', async () => {
    const user = await createUser({
        ...validUserData,
        username: 'rolebased01',
        email: 'rolebased@example.com'
    });

    assert.deepEqual(user.allowedPages, []);
});

test('rejects an unknown page in allowedPages', async () => {
    await assert.rejects(
        createUser({
            ...validUserData,
            username: 'badpage01',
            email: 'badpage@example.com',
            allowedPages: ['not-a-page.html']
        }),
        /Invalid page name/
    );
});

test('rejects a non-array allowedPages value', async () => {
    await assert.rejects(
        createUser({
            ...validUserData,
            username: 'badpage02',
            email: 'badpage2@example.com',
            allowedPages: 'dashboard.html'
        }),
        /allowedPages must be an array/
    );
});

test('rejects an invalid account status', async () => {
    await assert.rejects(
        createUser({ ...validUserData, username: 'badstatus01', email: 'badstatus@example.com', status: 'Deleted' }),
        /Invalid user status/
    );
});

test('rejects a password shorter than 12 characters', async () => {
    await assert.rejects(
        createUser({ ...validUserData, username: 'shortpw01', email: 'shortpw@example.com', password: 'short' }),
        /at least 12 characters/
    );
});

test('listUsers fetches the whole users collection without password hashes', async () => {
    const before = await User.countDocuments({});

    const created = await createUser({
        ...validUserData,
        username: 'listed01',
        email: 'listed@example.com'
    });

    const users = await listUsers();

    assert.ok(Array.isArray(users));
    assert.equal(users.length, before + 1);
    assert.ok(users.some(u => u.username === 'listed01'));
    assert.ok(users.every(u => !('passwordHash' in u)), 'passwordHash must never be returned');

    // Listing is read-only.
    assert.equal(await User.countDocuments({}), before + 1);
    assert.ok(await User.findById(created._id));
});

test('setUserStatus deactivates and reactivates without deleting the user', async () => {
    const created = await createUser({
        ...validUserData,
        username: 'toggle01',
        email: 'toggle@example.com'
    });

    const id = created._id.toString();
    const totalBefore = await User.countDocuments({});

    const inactive = await setUserStatus(id, 'Inactive');
    assert.equal(inactive.status, 'Inactive');
    assert.ok(!('passwordHash' in inactive));

    // Record still exists; nothing was removed.
    const stillThere = await User.findById(id).select('+passwordHash');
    assert.ok(stillThere);
    assert.equal(stillThere.status, 'Inactive');
    assert.equal(await User.countDocuments({}), totalBefore);

    const active = await setUserStatus(id, 'Active');
    assert.equal(active.status, 'Active');
    assert.equal(await User.countDocuments({}), totalBefore);

    // Only safe profile fields changed; identity fields intact.
    const after = await User.findById(id).select('+passwordHash');
    assert.equal(after.username, 'toggle01');
    assert.ok(after.passwordHash.startsWith('$argon2id$'));
});

test('setUserStatus rejects invalid statuses, invalid IDs, and unknown users', async () => {
    const created = await createUser({
        ...validUserData,
        username: 'toggle02',
        email: 'toggle2@example.com'
    });

    await assert.rejects(setUserStatus(created._id.toString(), 'Deleted'), /Invalid user status/);
    await assert.rejects(setUserStatus('not-an-object-id', 'Active'), /Invalid user ID/);
    await assert.rejects(
        setUserStatus(new mongoose.Types.ObjectId().toString(), 'Active'),
        /User not found/
    );

    assert.ok(await User.findById(created._id));
});

test('only Active/Inactive are changeable statuses', () => {
    assert.deepEqual(CHANGEABLE_STATUSES, ['Active', 'Inactive']);
});

test('assignable pages list is exposed and contains real frontend pages', () => {
    assert.ok(ASSIGNABLE_PAGES.includes('dashboard.html'));
    assert.ok(ASSIGNABLE_PAGES.includes('user-management.html'));
    assert.ok(ASSIGNABLE_PAGES.every(p => p.endsWith('.html')));
});
