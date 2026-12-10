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

## Shared rate limiting (Redis)
All four backends keep their rate-limit counters (API 600, upload 40, auth 10 per 15 minutes, Admin OTP 15) in one Redis service so limits survive restarts and are shared by every instance of a portal. Counters of different portals do not mix (key prefix `cc:rl:<portal>:<limiter>:`).

1. Add a **Redis** service to the Railway project (with a volume).
2. On each of the four backend services add the variable `REDIS_URL=${{Redis.REDIS_URL}}` (reference variable, Railway private network `redis.railway.internal`). Do not copy the password into the repository or into `VITE_*` variables.
3. Without `REDIS_URL` the limiters fall back to the old per-process memory (a warning is logged in production).
4. If Redis is unreachable the limiters fail open (requests are served and an error is logged), so a Redis outage does not take the portals down.
