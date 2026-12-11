import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';

import {
    generateOTP,
    verifyOTP,
    isEmailVerified
} from './emailOtp.service.js';

const router = Router();

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    keyGenerator: (req) => req.auth.authUserId,
    message: { message: 'Too many verification requests. Please try again in a few minutes.' }
});

router.get('/status', async (req, res, next) => {
    try {
        const verified = await isEmailVerified(req.auth);

        res.json({ verified });
    } catch (error) {
        next(error);
    }
});

router.post('/send', limiter, async (req, res, next) => {
    try {
        await generateOTP(req.auth);

        res.json({
            message: 'Verification code sent'
        });
    } catch (error) {
        next(error);
    }
});

router.post('/verify', limiter, async (req, res, next) => {
    try {
        await verifyOTP(req.auth, req.body?.code);

        res.json({ verified: true });
    } catch (error) {
        next(error);
    }
});

export default router;
