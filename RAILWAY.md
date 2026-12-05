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

## Client address behind the Railway edge (`CLIENT_IP_SOURCE`, optional, off by default)
The rate limiters and the audit rows use `req.ip`. By default the backend keeps `trust proxy` = 1 (unchanged). Behind Railway the observed chain is `X-Forwarded-For: <client>, <edge address>`, so with hop count 1 `req.ip` is the **edge address** and users share rate-limit buckets and the audit rows hold the edge address.

`CLIENT_IP_SOURCE=x-real-ip` makes `req.ip` the single address in `X-Real-IP`, which Railway's public HTTP edge sets itself (it replaces caller-supplied copies). It uses no proxy address ranges and no hop count (Railway publishes no stable ranges). IPv6 clients keep being limited per /56; audit rows keep the full address. Any other value stops the service from starting; unset it (and restart) to roll back.

**Trust boundary to verify before enabling (Railway: the environment is the trust boundary; there is no signed or mTLS ingress identity):**
1. The service is reached from outside only through Railway's public HTTP edge (generated or custom domain). No **TCP proxy** is configured on it, and no other public ingress path exists.
2. Every service in the same Railway environment that can reach this one over the private network (`*.railway.internal`, which skips the edge and does not sanitise headers) is trusted, or the untrusted ones live in another environment. A caller on the private network can send any `X-Real-IP` and choose its own rate-limit bucket and audit address.
3. Defence in depth in the code: `X-Real-IP` is honoured only if the socket peer is a private/loopback/CGNAT address, and only if it is exactly one valid IP (no list, port, zone, garbage); otherwise `req.ip` is what Express computed.
Evidence and procedure: `security-tests/08-final-report/F-G07-03-REMEDIATION.md`.
