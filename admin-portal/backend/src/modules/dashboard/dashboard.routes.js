import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireEmailOtp } from '../../middleware/emailOtp.middleware.js';
import { requireRole, ROLES } from '../../middleware/role.middleware.js';
import { getSummary } from './dashboard.controller.js';

const router = Router();

router.use(authenticate, requireEmailOtp, requireRole(ROLES.ADMIN));
router.get('/summary', getSummary);

export default router;
