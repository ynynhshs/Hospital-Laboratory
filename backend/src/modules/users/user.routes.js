const express = require('express');

const {
    listUsersController,
    getUserOptions,
    createUserController,
    setUserStatusController
} = require('./user.controller');
const { requireAuth, authorizeRoles } = require('../../middleware/auth.middleware');

const router = express.Router();

// User management is restricted to laboratory administrators.
// Every route requires an authenticated active lab_admin account.
router.use(requireAuth, authorizeRoles('lab_admin'));

// Fetch the complete list of users from the shared users collection.
router.get('/', listUsersController);

// Options for the user-creation form (roles, statuses, assignable pages).
router.get('/options', getUserOptions);

// Create a new laboratory user (inserts into the shared users collection).
router.post('/', createUserController);

// Activate or deactivate a user. No user record is ever deleted.
router.patch('/:id/status', setUserStatusController);

// NOTE: intentionally no DELETE route. Deactivation replaces deletion;
// nothing is removed from any database collection.

module.exports = router;
