import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireRole } from '../../middleware/role.middleware.js';
import { TEACHING } from '../../config/teaching.js';
import {
  cancelSession,
  correctSession,
  createSession,
  finalizeSession,
  getSectionStudents,
  getSectionSummary,
  getSession,
  getStudentDetail,
  listSections,
  listSessions,
  saveRecords,
} from './attendance.controller.js';

const router = Router();

// Only this portal's teaching role (lecturer or lab teacher). Section-level ownership is checked in the service.
router.use(authenticate, requireRole(TEACHING.role));

router.get('/sections', listSections);
router.get('/sections/:id/students', getSectionStudents);
router.get('/sections/:id/summary', getSectionSummary);
router.get('/sections/:id/students/:studentId', getStudentDetail);

router.post('/sessions', createSession);
router.get('/sessions', listSessions);
router.get('/sessions/:id', getSession);
router.put('/sessions/:id/records', saveRecords);
router.post('/sessions/:id/finalize', finalizeSession);
router.post('/sessions/:id/corrections', correctSession);
router.post('/sessions/:id/cancel', cancelSession);

export default router;
