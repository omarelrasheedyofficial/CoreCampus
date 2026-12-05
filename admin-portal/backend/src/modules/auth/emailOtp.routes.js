import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRateLimitStore } from '../../config/redis.js';
import { failClosed } from '../../config/security.js';
import {
    generateOTP,
    verifyOTP,
    isEmailVerified
} from './emailOtp.service.js';

const router = Router();

const limiter = failClosed(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    keyGenerator: (req) => req.auth.authUserId,
    store: createRateLimitStore('otp'),
    passOnStoreError: false // Redis outage: the OTP routes are refused with 503 (fail closed)
}), 'otp');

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
        res.json({ message: 'Verification code sent' });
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
