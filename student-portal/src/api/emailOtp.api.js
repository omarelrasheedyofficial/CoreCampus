import { apiRequest } from './client.js';

const PATH = '/auth/email-otp';

export function sendOTP() {
  return apiRequest(`${PATH}/send`, { method: 'POST' });
}

export function verifyOTP(code) {
  return apiRequest(`${PATH}/verify`, { method: 'POST', body: { code } });
}

export function getEmailOtpStatus() {
  return apiRequest(`${PATH}/status`);
}
