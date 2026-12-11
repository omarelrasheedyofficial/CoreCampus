import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { testConnection } from './config/db.js';
import { apiLimiter, securityHeaders } from './config/security.js';
import { errorHandler, notFound } from './middleware/error.middleware.js';
import authRoutes from './modules/auth/auth.routes.js';
import emailOtpRoutes from './modules/auth/emailOtp.routes.js';
import { authenticate } from './middleware/auth.middleware.js';
import { requireEmailOtp } from './middleware/emailOtp.middleware.js';
import { requireRole, ROLES } from './middleware/role.middleware.js';
import profileRoutes from './modules/profile/profile.routes.js';
import enrollmentsRoutes from './modules/enrollments/enrollments.routes.js';
import coursesRoutes from './modules/courses/courses.routes.js';
import materialsRoutes from './modules/materials/materials.routes.js';
import assignmentsRoutes from './modules/assignments/assignments.routes.js';
import submissionsRoutes from './modules/submissions/submissions.routes.js';
import announcementsRoutes from './modules/announcements/announcements.routes.js';
import attendanceRoutes from './modules/attendance/attendance.routes.js';

const app = express();

app.disable('x-powered-by');
if (env.isProduction) app.set('trust proxy', 1);
app.use(securityHeaders());
app.use(cors({ origin: env.clientUrl || false }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', apiLimiter);

app.get('/api/health', async (req, res) => {
  await testConnection();
  res.json({ success: true, message: 'CampusCore Student Portal API is running.' });
});

app.use('/api/auth/email-otp', authenticate, requireRole(ROLES.STUDENT), emailOtpRoutes);
app.use('/api/auth', authRoutes);
app.use('/api', authenticate, requireEmailOtp);
app.use('/api/profile', profileRoutes);
app.use('/api/enrollments', enrollmentsRoutes);
app.use('/api', materialsRoutes);
app.use('/api', submissionsRoutes);
app.use('/api/courses', coursesRoutes);
app.use('/api/assignments', assignmentsRoutes);
app.use('/api/announcements', announcementsRoutes);
app.use('/api/attendance', attendanceRoutes);

app.use('/api', notFound);

const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*path}', (req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

app.use(errorHandler);

export default app;
