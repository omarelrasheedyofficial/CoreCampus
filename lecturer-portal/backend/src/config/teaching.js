export { getOwnedSection } from '../modules/lecture-sections/lecture-sections.service.js';

export const TEACHING = Object.freeze({
  kind: 'lecture',
  role: 'lecturer',
  label: 'lecture',
  sectionPath: 'lecture-sections',
  sectionTable: 'lecture_sections',
  sectionColumn: 'lecture_section_id',
  staffColumn: 'lecturer_staff_id',
  allowCourseWideAnnouncements: true,
  includeLabResults: true,
});
