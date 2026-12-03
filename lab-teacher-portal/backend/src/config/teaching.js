export { getOwnedSection } from '../modules/lab-sections/lab-sections.service.js';

export const TEACHING = Object.freeze({
  kind: 'lab',
  role: 'lab_teacher',
  label: 'lab',
  sectionPath: 'lab-sections',
  sectionTable: 'lab_sections',
  sectionColumn: 'lab_section_id',
  staffColumn: 'lab_teacher_staff_id',
  allowCourseWideAnnouncements: false,
  includeLabResults: false,
});
