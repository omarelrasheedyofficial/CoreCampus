import { supabase } from './supabaseClient.js';

async function request(path, method = 'GET', body) {

    const { data } = await supabase.auth.getSession();

    const token = data.session?.access_token;

    if (!token) {
        throw new Error('You are not signed in.');
    }

    const response = await fetch(
        `/api/auth/email-otp/${path}`,
        {
            method,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: body ? JSON.stringify(body) : undefined
        }
    );

    const result = await response.json();

    if (!response.ok) {
        throw new Error(
            result.message || 'Verification request failed.'
        );
    }

    return result;
}
export function sendOTP() {
    return request('send', 'POST');
}

export function verifyOTP(code) {
    return request('verify', 'POST', { code });
}

export function getEmailOtpStatus() {
    return request('status');
}