import { apiRequest } from './client.js';

const id = (value) => encodeURIComponent(value);

export const fetchAttendanceSections = async () => (await apiRequest('/attendance/sections')).sections;

/** { students: [...], nextSessionNumber } */
export const fetchSectionRoster = (sectionId) => apiRequest(`/attendance/sections/${id(sectionId)}/students`);

export const fetchSessions = async (sectionId) =>
  (await apiRequest(`/attendance/sessions?sectionId=${id(sectionId)}`)).sessions;

export const createSession = async ({ sectionId, sessionDate, sessionNumber }) =>
  (await apiRequest('/attendance/sessions', { method: 'POST', body: { sectionId, sessionDate, sessionNumber } })).session;

/** { session, records, corrections, minPercent } */
export const fetchSession = (sessionId) => apiRequest(`/attendance/sessions/${id(sessionId)}`);

export const saveRecords = (sessionId, records) =>
  apiRequest(`/attendance/sessions/${id(sessionId)}/records`, { method: 'PUT', body: { records } });

export const finalizeSession = (sessionId) =>
  apiRequest(`/attendance/sessions/${id(sessionId)}/finalize`, { method: 'POST', body: {} });

export const correctSession = (sessionId, reason, changes) =>
  apiRequest(`/attendance/sessions/${id(sessionId)}/corrections`, { method: 'POST', body: { reason, changes } });

export const cancelSession = (sessionId, reason) =>
  apiRequest(`/attendance/sessions/${id(sessionId)}/cancel`, { method: 'POST', body: { reason } });

export const fetchSectionSummary = (sectionId) => apiRequest(`/attendance/sections/${id(sectionId)}/summary`);

export const fetchStudentAttendance = (sectionId, studentId) =>
  apiRequest(`/attendance/sections/${id(sectionId)}/students/${id(studentId)}`);
