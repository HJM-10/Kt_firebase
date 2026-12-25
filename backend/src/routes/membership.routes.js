const express = require('express');
const router = express.Router();
const { authenticate, requireAdmin } = require('../middleware/auth');
const { getMyMembership, getAllMemberships, purchaseMembership } = require('../controllers/membership.controller');

router.use(authenticate);

router.get('/my', getMyMembership);
router.post('/purchase', purchaseMembership);

const members = require('../controllers/membership.controller');
router.get('/', requireAdmin, getAllMemberships);
router.get('/verify', requireAdmin, members.verify);
router.post('/manage', requireAdmin, members.manage);
router.patch('/:id/access', requireAdmin, members.access);

module.exports = router;
