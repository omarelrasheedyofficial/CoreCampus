import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { changePassword, getMe, reportFailedLogin } from './auth.controller.js';
import { authLimiter } from '../../config/security.js';

const router = Router();

router.get('/me', authenticate, getMe);
router.post('/password', authLimiter, authenticate, changePassword);
router.post('/login-failed', authLimiter, reportFailedLogin);

export default router;
