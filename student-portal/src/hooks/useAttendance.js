import { useCallback, useEffect, useState } from 'react';
import { fetchMyAttendance, fetchMyAttendanceSummary, fetchMyCourseAttendance } from '../api/attendanceApi.js';

/** The student's attendance per course plus the overall summary, loaded together. */
export function useMyAttendance() {
  const [state, setState] = useState({ attendance: null, summary: null, loading: true, error: '' });

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const [attendance, summary] = await Promise.all([fetchMyAttendance(), fetchMyAttendanceSummary()]);
      setState({ attendance, summary, loading: false, error: '' });
    } catch (err) {
      setState({ attendance: null, summary: null, loading: false, error: err.message });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { ...state, reload: load };
}

/** Session-by-session history of one course. Pass `null` to stay idle until the student asks for it. */
export function useCourseAttendanceHistory(courseId) {
  const [state, setState] = useState({ data: null, loading: courseId !== null, error: '' });

  useEffect(() => {
    if (courseId === null) return undefined;
    let cancelled = false;
    setState({ data: null, loading: true, error: '' });
    fetchMyCourseAttendance(courseId)
      .then((data) => !cancelled && setState({ data, loading: false, error: '' }))
      .catch((err) => !cancelled && setState({ data: null, loading: false, error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  return state;
}
