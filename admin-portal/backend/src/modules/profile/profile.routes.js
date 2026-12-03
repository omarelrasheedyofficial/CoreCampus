import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireEmailOtp } from '../../middleware/emailOtp.middleware.js';
import { getProfile, updateProfile } from './profile.controller.js';

const router = Router();

router.use(authenticate, requireEmailOtp);
router.get('/', getProfile);
router.patch('/', updateProfile);

export default router;
