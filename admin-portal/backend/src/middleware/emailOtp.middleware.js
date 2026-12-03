import { isEmailVerified } from '../modules/auth/emailOtp.service.js';
import { AppError } from './error.middleware.js';

export async function requireEmailOtp(req, res, next) {
    try {
        if (!req.auth?.authUserId || !req.auth?.sessionId) {
            throw new AppError('Authentication required.', 401);
        }

        const verified = await isEmailVerified(req.auth);

        if (!verified) {
            throw new AppError(
                'Email verification required.',
                403
            );
        }

        next();
    } catch (error) {
        next(error);
    }
}
