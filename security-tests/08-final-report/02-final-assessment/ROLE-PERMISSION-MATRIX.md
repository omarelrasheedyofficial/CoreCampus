# Role and permission matrix (generated from the route sources)

Generated: 2026-12-06T09:17:32.681Z by `08-final-report/scripts/gen-final-docs.mjs`, by reading each portal's `app.js` and `*.routes.js`. It lists which role the route middleware requires (`requireRole`) and whether `authenticate` is applied. It shows what the code declares; whether the declaration holds at runtime is established by the authorization tests of Groups 01-03 (see TEST-COVERAGE-SUMMARY.md and FINAL-SECURITY-ASSESSMENT.md). Ownership checks inside controllers (IDOR) are not visible here.

## 1. Roles per portal

| Portal | Role required for its own routes |
|---|---|
| Admin Portal | ADMIN |
| Student Portal | STUDENT |
| Lecturer Portal | LECTURER |
| Lab Teacher Portal | LAB_TEACHER |

Each backend serves one role; a token of another role gets 403 on that portal's role-protected routes (verified in Groups 01 and 02).

## 2. Declared routes

### Admin Portal (36 routes found)

| Method | Path | Authentication | Role required | Extra limiter |
|---|---|---|---|---|
| GET | `/api/auth/email-otp/status` | yes | any authenticated user | - |
| POST | `/api/auth/email-otp/send` | yes | any authenticated user | - |
| POST | `/api/auth/email-otp/verify` | yes | any authenticated user | - |
| GET | `/api/auth/me` | yes | any authenticated user | - |
| POST | `/api/auth/password` | yes | any authenticated user | authLimiter |
| POST | `/api/auth/login-failed` | no | - | authLimiter |
| GET | `/api/profile` | yes | any authenticated user | - |
| PATCH | `/api/profile` | yes | any authenticated user | - |
| GET | `/api/dashboard/summary` | yes | ADMIN | - |
| GET | `/api/users/lookup/staff` | yes | ADMIN | - |
| GET | `/api/users/lookup/students` | yes | ADMIN | - |
| GET | `/api/users` | yes | ADMIN | - |
| POST | `/api/users` | yes | ADMIN | - |
| GET | `/api/users/:userId` | yes | ADMIN | - |
| PATCH | `/api/users/:userId` | yes | ADMIN | - |
| PATCH | `/api/users/:userId/status` | yes | ADMIN | - |
| POST | `/api/users/:userId/password-reset` | yes | ADMIN | - |
| PUT | `/api/users/:userId/roles` | yes | ADMIN | - |
| PUT | `/api/users/:userId/student-profile` | yes | ADMIN | - |
| PUT | `/api/users/:userId/staff-profile` | yes | ADMIN | - |
| GET | `/api/roles` | yes | ADMIN | - |
| GET | `/api/semesters` | yes | ADMIN | - |
| POST | `/api/semesters` | yes | ADMIN | - |
| PUT | `/api/semesters/:semesterId` | yes | ADMIN | - |
| DELETE | `/api/semesters/:semesterId` | yes | ADMIN | - |
| GET | `/api/courses/:courseId/sections` | no | - | - |
| POST | `/api/courses/:courseId/sections/:kind` | no | - | - |
| PUT | `/api/sections/:kind/:sectionId` | no | - | - |
| DELETE | `/api/sections/:kind/:sectionId` | no | - | - |
| GET | `/api/courses/:courseId/enrollments` | no | - | - |
| POST | `/api/courses/:courseId/enrollments` | no | - | - |
| PUT | `/api/enrollments/:enrollmentId` | no | - | - |
| GET | `/api/courses` | yes | ADMIN | - |
| POST | `/api/courses` | yes | ADMIN | - |
| GET | `/api/courses/:courseId` | yes | ADMIN | - |
| PUT | `/api/courses/:courseId` | yes | ADMIN | - |

### Student Portal (13 routes found)

| Method | Path | Authentication | Role required | Extra limiter |
|---|---|---|---|---|
| GET | `/api/auth/me` | yes | any authenticated user | - |
| POST | `/api/auth/password` | yes | any authenticated user | authLimiter |
| POST | `/api/auth/login-failed` | no | - | authLimiter |
| GET | `/api/profile` | yes | any authenticated user | - |
| PATCH | `/api/profile` | yes | any authenticated user | - |
| GET | `/api/enrollments/me` | yes | STUDENT | - |
| GET | `/api/courses/:courseId/materials` | no | - | - |
| GET | `/api/materials/:materialId/download` | no | - | - |
| PUT | `/api/assignments/:assignmentId/submission` | no | - | uploadLimiter |
| GET | `/api/assignments/:assignmentId/submission/download` | no | - | - |
| GET | `/api/courses/:courseId` | yes | STUDENT | - |
| GET | `/api/assignments` | yes | STUDENT | - |
| GET | `/api/announcements` | yes | STUDENT | - |

### Lecturer Portal (21 routes found)

| Method | Path | Authentication | Role required | Extra limiter |
|---|---|---|---|---|
| GET | `/api/auth/me` | yes | any authenticated user | - |
| POST | `/api/auth/password` | yes | any authenticated user | authLimiter |
| POST | `/api/auth/login-failed` | no | - | authLimiter |
| GET | `/api/profile` | yes | any authenticated user | - |
| PATCH | `/api/profile` | yes | any authenticated user | - |
| GET | `/api/lecture-sections/:sectionId/materials` | no | - | - |
| POST | `/api/lecture-sections/:sectionId/materials` | no | - | uploadLimiter |
| PATCH | `/api/materials/:materialId` | no | - | - |
| DELETE | `/api/materials/:materialId` | no | - | - |
| GET | `/api/materials/:materialId/download` | no | - | - |
| GET | `/api/assignments/:assignmentId` | no | - | - |
| PUT | `/api/assignments/:assignmentId` | no | - | - |
| DELETE | `/api/assignments/:assignmentId` | no | - | - |
| GET | `/api/assignments/:assignmentId/submissions` | no | - | - |
| GET | `/api/submissions/:submissionId/download` | no | - | - |
| PUT | `/api/submissions/:submissionId/grade` | no | - | - |
| PUT | `/api/announcements/:announcementId` | no | - | - |
| DELETE | `/api/announcements/:announcementId` | no | - | - |
| GET | `/api/lecture-sections/mine` | yes | LECTURER | - |
| GET | `/api/lecture-sections/:sectionId` | yes | LECTURER | - |
| GET | `/api/lecture-sections/:sectionId/students` | yes | LECTURER | - |

### Lab Teacher Portal (21 routes found)

| Method | Path | Authentication | Role required | Extra limiter |
|---|---|---|---|---|
| GET | `/api/auth/me` | yes | any authenticated user | - |
| POST | `/api/auth/password` | yes | any authenticated user | authLimiter |
| POST | `/api/auth/login-failed` | no | - | authLimiter |
| GET | `/api/profile` | yes | any authenticated user | - |
| PATCH | `/api/profile` | yes | any authenticated user | - |
| GET | `/api/lab-sections/:sectionId/materials` | no | - | - |
| POST | `/api/lab-sections/:sectionId/materials` | no | - | uploadLimiter |
| PATCH | `/api/materials/:materialId` | no | - | - |
| DELETE | `/api/materials/:materialId` | no | - | - |
| GET | `/api/materials/:materialId/download` | no | - | - |
| GET | `/api/assignments/:assignmentId` | no | - | - |
| PUT | `/api/assignments/:assignmentId` | no | - | - |
| DELETE | `/api/assignments/:assignmentId` | no | - | - |
| GET | `/api/assignments/:assignmentId/submissions` | no | - | - |
| GET | `/api/submissions/:submissionId/download` | no | - | - |
| PUT | `/api/submissions/:submissionId/grade` | no | - | - |
| PUT | `/api/announcements/:announcementId` | no | - | - |
| DELETE | `/api/announcements/:announcementId` | no | - | - |
| GET | `/api/lab-sections/mine` | yes | LAB_TEACHER | - |
| GET | `/api/lab-sections/:sectionId` | yes | LAB_TEACHER | - |
| GET | `/api/lab-sections/:sectionId/students` | yes | LAB_TEACHER | - |

Public routes (no `authenticate`) are expected to be limited to `/api/health` and the authentication helper routes; the health route is defined in `app.js` and is not listed above.
