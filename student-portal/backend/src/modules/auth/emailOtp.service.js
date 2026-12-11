import { randomInt, createHmac } from 'node:crypto';
import { createSupabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../middleware/error.middleware.js';
import { sendOTPEmail } from './email.service.js';

function hashCode(identity, code) {
    if (!process.env.OTP_SECRET) {
        throw new AppError('Email verification is temporarily unavailable.', 503);
    }

    return createHmac('sha256', process.env.OTP_SECRET)
        .update(`${identity.authUserId}:${identity.sessionId}:${code}`)
        .digest('hex');
}

export async function generateOTP(identity) {
    if (!identity.trustedEmail || !process.env.MAILJET_API_KEY ||
        !process.env.MAILJET_API_SECRET || !process.env.SMTP_EMAIL) {
        throw new AppError('Email delivery is temporarily unavailable.', 503);
    }

    const code = String(randomInt(0, 1000000))
        .padStart(6, '0');

    const { data, error } = await createSupabaseAdmin()
        .rpc('issue_email_otp', {
            p_session: identity.sessionId,
            p_user: identity.authUserId,
            p_hash: hashCode(identity, code)
        });


    if (error) throw new AppError('Email verification is temporarily unavailable.', 503);
    if (data !== true) {
        throw new AppError(
            'Code already sent, session verified or limit reached.',
            429
        );
    }

    try {
        await sendOTPEmail(identity.trustedEmail, code);
    } catch {
        throw new AppError('Unable to send verification email. Please try again later.', 503);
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


    if (error) throw new AppError('Email verification is temporarily unavailable.', 503);
    if (data !== true) {
        throw new AppError(
            'Incorrect or expired verification code.',
            400
        );
    }
}

export async function isEmailVerified(identity) {

    const { data, error } = await createSupabaseAdmin()
        .from('login_email_otp')
        .select('verified_at')
        .eq('session_id', identity.sessionId)
        .eq('auth_user_id', identity.authUserId)
        .maybeSingle();

    if (error) throw new AppError('Email verification is temporarily unavailable.', 503);

    return Boolean(data?.verified_at);
}
