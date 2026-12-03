import * as authService from './auth.service.js';
import * as passwordService from './password.service.js';

export function getMe(req, res) {
  res.status(200).json({
    success: true,
    user: { ...authService.getCurrentUser(req.user), mustChangePassword: req.auth.mustChangePassword },
  });
}

export async function changePassword(req, res) {
  await passwordService.changePassword(req.user, req.auth, req.body);
  res.status(200).json({ success: true, message: 'Password changed.' });
}

export async function reportFailedLogin(req, res) {
  await authService.recordFailedLogin(req.body, req.ip);
  res.status(204).end();
}
