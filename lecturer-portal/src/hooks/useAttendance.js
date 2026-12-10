import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAttendanceSections,
  fetchSectionRoster,
  fetchSectionSummary,
  fetchSession,
  fetchSessions,
  fetchStudentAttendance,
} from '../api/attendanceApi.js';

/**
 * Loads data with loading / error state and a reload() that keeps the old data on screen while refreshing.
 * Pass `null` as the key to stay idle (nothing selected yet). Stale responses are ignored.
 */
function useLoader(load, key) {
  const [state, setState] = useState({ data: null, loading: key !== null, error: '' });
  const latest = useRef(0);

  const run = useCallback(
    async ({ silent = false } = {}) => {
      if (key === null) {
        setState({ data: null, loading: false, error: '' });
        return null;
      }
      const ticket = ++latest.current;
      if (!silent) setState((s) => ({ ...s, loading: true, error: '' }));
      try {
        const data = await load(key);
        if (ticket === latest.current) setState({ data, loading: false, error: '' });
        return data;
      } catch (err) {
        if (ticket === latest.current) setState((s) => ({ data: silent ? s.data : null, loading: false, error: err.message }));
        return null;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  useEffect(() => {
    run();
    return () => {
      latest.current += 1;
    };
  }, [run]);

  const setData = useCallback((data) => setState({ data, loading: false, error: '' }), []);
  return { ...state, reload: run, setData };
}

export const useAttendanceSections = () => useLoader(fetchAttendanceSections, 'sections');

/** { students, nextSessionNumber } for the section, or null while no section is selected. */
export const useSectionRoster = (sectionId) => useLoader(fetchSectionRoster, sectionId ?? null);

export const useSessions = (sectionId) => useLoader(fetchSessions, sectionId ?? null);

/** { session, records, corrections, minPercent } */
export const useSessionDetail = (sessionId) => useLoader(fetchSession, sessionId ?? null);

export const useSectionSummary = (sectionId) => useLoader(fetchSectionSummary, sectionId ?? null);

export function useStudentAttendance(sectionId, studentId) {
  const key = sectionId && studentId ? `${sectionId}:${studentId}` : null;
  return useLoader((k) => {
    const [section, student] = k.split(':');
    return fetchStudentAttendance(section, student);
  }, key);
}
