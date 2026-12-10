import { apiRequest } from './client.js';

// Read-only: students can look at their own attendance and nothing else. The server decides whose it is.
/** { minPercent, courses: [...] } */
export const fetchMyAttendance = () => apiRequest('/attendance/my');

/** { minPercent, courseCount, coursesBelowMinimum, lecture, lab, combined } */
export const fetchMyAttendanceSummary = () => apiRequest('/attendance/my/summary');

/** { course, lecture, lab, combined, history: [...], minPercent, ... } */
export const fetchMyCourseAttendance = (courseId) => apiRequest(`/attendance/my/courses/${encodeURIComponent(courseId)}`);
