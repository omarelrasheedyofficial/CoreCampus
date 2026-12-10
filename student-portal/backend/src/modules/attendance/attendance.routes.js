import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireRole, ROLES } from '../../middleware/role.middleware.js';
import { getMyAttendance, getMyCourseAttendance, getMySummary } from './attendance.controller.js';

const router = Router();

// Read-only by design: students have no write endpoint for attendance at all.
router.use(authenticate, requireRole(ROLES.STUDENT));

router.get('/my', getMyAttendance);
router.get('/my/summary', getMySummary);
router.get('/my/courses/:id', getMyCourseAttendance);

export default router;
