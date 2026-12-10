import * as vite from 'vite'; import fs from 'node:fs';
const fn = vite.transformWithOxc ?? vite.transformWithEsbuild;
console.log('using', vite.transformWithOxc ? 'oxc' : vite.transformWithEsbuild ? 'esbuild' : 'none');
for (const f of ['admin-portal/src/pages/users/NewUserPage.jsx','admin-portal/src/components/ChangePasswordForm.jsx','admin-portal/src/api/password.api.js','student-portal/src/api/password.api.js','student-portal/src/components/ChangePasswordForm.jsx','lecturer-portal/src/api/password.api.js','lecturer-portal/src/components/ChangePasswordForm.jsx','lab-teacher-portal/src/api/password.api.js','lab-teacher-portal/src/components/ChangePasswordForm.jsx']) {
  const r = await fn(fs.readFileSync('D:/LLMs_system/' + f, 'utf8'), f.replace(/^/, 'D:/LLMs_system/'), { lang: f.endsWith('.jsx') ? 'jsx' : 'js', jsx: { runtime: 'automatic' }, loader: f.endsWith('.jsx') ? 'jsx' : 'js' }).catch((e) => ({ error: e }));
  console.log(r.error ? 'ERROR    ' : 'compiles ', f, r.error ? String(r.error.message).split('\n')[0] : '');
}
