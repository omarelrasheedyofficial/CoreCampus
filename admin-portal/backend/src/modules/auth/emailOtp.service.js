import { randomInt, createHmac } from 'node:crypto';
import { createSupabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../middleware/error.middleware.js';
import { sendOTPEmail } from './email.service.js';

function hashCode(identity, code) {
    if (!process.env.OTP_SECRET) {
        throw new Error('OTP_SECRET is missing');
    }

    return createHmac('sha256', process.env.OTP_SECRET)
        .update(`${identity.authUserId}:${identity.sessionId}:${code}`)
        .digest('hex');
}

// FIX-04: seconds of OTP cooldown left for the user (0 = none). Never fails the request: if the DB function is not
// there yet (app deployed before migration 005) the old messages are used.
async function lockSeconds(identity) {
    try {
        const { data, error } = await createSupabaseAdmin().rpc('email_otp_lock_seconds', { p_user: identity.authUserId });
        return error ? 0 : Number(data) || 0;
    } catch {
        return 0;
    }
}

function lockedError(seconds) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return new AppError(`Too many incorrect verification codes. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`, 429);
}

export async function isEmailVerified(identity) {
    const { data, error } = await createSupabaseAdmin()
        .from('login_email_otp')
        .select('verified_at')
        .eq('session_id', identity.sessionId)
        .eq('auth_user_id', identity.authUserId)
        .maybeSingle();

    if (error) throw error;

    return Boolean(data?.verified_at);
}

export async function generateOTP(identity) {
    const code = String(randomInt(0, 1000000))
        .padStart(6, '0');

    const { data, error } = await createSupabaseAdmin()
        .rpc('issue_email_otp', {
            p_session: identity.sessionId,
            p_user: identity.authUserId,
            p_hash: hashCode(identity, code)
        });

    if (error) throw error;

    if (!data) {
        const locked = await lockSeconds(identity);
        if (locked > 0) {
            console.warn('[OTP] issue refused (user locked out after repeated incorrect codes)');
            throw lockedError(locked);
        }
        console.warn('[OTP] issue refused (already sent <60s ago, 5 sends used, or session verified)');
        throw new AppError(
            'Code already sent, session verified or limit reached.',
            429
        );
    }

    try {
        await sendOTPEmail(identity.trustedEmail, code);
        console.log('[OTP] verification email sent');
    } catch (err) {
        console.error('[OTP] sending verification email failed:', err.message);
        throw err;
    }
}

export async function verifyOTP(identity, code) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        throw new AppError('Enter a six-digit code.', 400);
    }

    const { data, error } = await createSupabaseAdmin()
        .rpc('verify_email_otp', {
            p_session: identity.sessionId,
            p_user: identity.authUserId,
            p_hash: hashCode(identity, code)
        });

    if (error) throw error;

    if (!data) {
        const locked = await lockSeconds(identity);
        if (locked > 0) throw lockedError(locked);
        throw new AppError(
            'Incorrect or expired verification code.',
            400
        );
    }
}