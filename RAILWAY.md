# Deploying to Railway

One Railway service per portal (student, lecturer, lab-teacher, admin). Each service's Express backend also serves its built frontend.

For each portal:
1. New Project > Deploy from GitHub repo (one service per portal, same repo).
2. Service Settings > Source > **Root Directory**: `student-portal` (or `lecturer-portal`, `lab-teacher-portal`, `admin-portal`). The `railway.json` inside it sets build/start/health check.
3. Settings > Networking > **Generate Domain**.
4. Variables (same for all four): `NODE_ENV=production`, `DB_SSL=true`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Railway sets `PORT` itself.
5. Cross-portal links (replaces Render's `fromService`), using Railway reference variables, e.g. on the student service:
   - `VITE_LECTURER_PORTAL_URL=${{campuscore-lecturer.RAILWAY_PUBLIC_DOMAIN}}`
   - `VITE_LAB_TEACHER_PORTAL_URL=${{campuscore-lab-teacher.RAILWAY_PUBLIC_DOMAIN}}`
   - `VITE_ADMIN_PORTAL_URL=${{campuscore-admin.RAILWAY_PUBLIC_DOMAIN}}`
   Name each service `campuscore-student`, `campuscore-lecturer`, `campuscore-lab-teacher`, `campuscore-admin`. `VITE_*` values are baked in at build time, so deploy the other services first, then redeploy.
