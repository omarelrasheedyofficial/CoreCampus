export const THIS_PORTAL_ROLE = 'admin';
export const THIS_PORTAL_NAME = 'Administrator Portal';

function toUrl(value) {
  if (!value) return value;
  return /^https?:\/\//.test(value) ? value : `https://${value}`;
}

export const PORTALS = [
  { role: 'student', label: 'Student Portal', url: toUrl(import.meta.env.VITE_STUDENT_PORTAL_URL) },
  { role: 'lecturer', label: 'Lecturer Portal', url: toUrl(import.meta.env.VITE_LECTURER_PORTAL_URL) },
  { role: 'lab_teacher', label: 'Lab Teacher Portal', url: toUrl(import.meta.env.VITE_LAB_TEACHER_PORTAL_URL) },
  { role: 'admin', label: 'Administrator Portal', url: window.location.origin },
];

export const ROLE_LABELS = {
  student: 'Student',
  lecturer: 'Lecturer',
  lab_teacher: 'Lab Teacher',
  admin: 'Administrator',
};

export function otherPortalsFor(roles = []) {
  return PORTALS.filter((p) => p.role !== THIS_PORTAL_ROLE && p.url && roles.includes(p.role));
}
