import { apiRequest } from './client.js';

export async function fetchMyEnrollments() {
  const { enrollments } = await apiRequest('/enrollments/me');
  return enrollments;
}
