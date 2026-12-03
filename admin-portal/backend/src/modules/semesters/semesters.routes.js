import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireEmailOtp } from '../../middleware/emailOtp.middleware.js';
import { requireRole, ROLES } from '../../middleware/role.middleware.js';
import * as c from './semesters.controller.js';

const router = Router();

router.use(authenticate, requireEmailOtp, requireRole(ROLES.ADMIN));

router.get('/', c.listSemesters);
router.post('/', c.createSemester);
router.put('/:semesterId', c.updateSemester);
router.delete('/:semesterId', c.deleteSemester);

export default router;
