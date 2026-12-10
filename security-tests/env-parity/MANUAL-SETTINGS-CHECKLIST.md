# Supabase settings to compare by hand (Step 3)

Dashboard = supabase.com/dashboard, open the **production** project, VIEW ONLY. Do not change anything. Write each value in the "Production" column and send me the filled table (no keys, passwords or tokens). Do the same on `campuscore-test` if you can; I'll fill what I can read myself.

| # | Setting | Where | Production | Why it matters |
|---|---|---|---|---|
| 1 | **Minimum password length** and **password requirements** (lower/upper/digits/symbols) | Authentication > Sign In / Providers > Email (or Policies) | | TC-09-API-01: does Auth reject `Abcdef12` and `alllowercase`? |
| 2 | **Prevent use of leaked passwords** | same page (Pro plan feature) | | TC-09 |
| 3 | **Secure password change** (require recent login / current password) | Authentication > Sign In / Providers > Email | | TC-11-API-01 |
| 4 | **Allow new users to sign up** | Authentication > Sign In / Providers | | open sign-up lets anyone create Auth accounts |
| 5 | **Confirm email**, **Secure email change**, **Anonymous sign-ins**, other providers enabled | same | | account-takeover surface |
| 6 | **Time-box user sessions**, **Inactivity timeout**, **Single session per user** | Authentication > Sessions (some plan-gated) | | TC-17 and what `check_session_activity` may rely on |
| 7 | **JWT expiry** and signing keys (asymmetric vs legacy secret) | Project Settings > JWT Keys / API | | TC-12 (test uses 3600 s ES256) |
| 8 | **Auth Hooks** (custom access token, password verification, send email) | Authentication > Hooks | | a hook could implement session/password rules |
| 9 | **Rate limits** (sign-in, token refresh, email, OTP, SMS) | Authentication > Rate Limits | | Groups 02 and 07 |
| 10 | **CAPTCHA / attack protection** | Authentication > Attack Protection | | Groups 01, 07 |
| 11 | **Custom SMTP** on/off, **email OTP expiry/length**, templates | Authentication > Emails (SMTP settings / templates) | | Group 02 (do not copy SMTP credentials) |
| 12 | **Site URL** and **Redirect URLs** | Authentication > URL Configuration | | reset-password flow |
| 13 | **MFA** options | Authentication > Multi-Factor | | session assurance level |
| 14 | **Data API enabled**, **Exposed schemas**, **Extra search path**, **Max rows** | Project Settings > Data API | | what the anon key can reach (Group 05) |
| 15 | **Storage buckets**: name, public/private, file size limit, allowed MIME types; **global upload limit** | Storage | | Group 04. The snapshot already lists buckets; confirm limits |
| 16 | **Storage policies** | Storage > Policies | | also captured by the snapshot (schema `storage`) |
| 17 | **Network restrictions / SSL enforcement** | Project Settings > Database | | Group 06 |
| 18 | **Plan** (Free/Pro) | Organization billing | | explains which settings exist |

## Optional shortcut (read-only API call, run in your own terminal)
Supabase's Management API can return all Auth settings as JSON with one GET. It needs a **personal access token** (Account > Access Tokens). Treat the token as a secret: do not paste it to me, and revoke it afterwards.
```powershell
$h = @{ Authorization = "Bearer $env:SUPABASE_ACCESS_TOKEN" }
Invoke-RestMethod -Headers $h -Uri "https://api.supabase.com/v1/projects/<PRODUCTION_REF>/config/auth" | ConvertTo-Json -Depth 6 | Out-File prod-auth-config.json
```
Before sharing `prod-auth-config.json`, delete these keys: `smtp_pass`, `smtp_user`, `jwt_secret`, any `*_secret`, `*_key`, `hook_*_secrets`, `sms_twilio_*`, `external_*_secret`. I will also scan it and refuse anything that looks like a credential.
