import { useState, useEffect, useRef } from 'react';
import type { CalendarEvent } from '../types/calendar';
import { fetchCalendarApi } from '../utils/fetchCalendarApi';


export const useCalendarEvents = (currentDate: Date) => {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetched, setLastFetched] = useState<number | null>(null);
  const hasHandledInitialLoad = useRef(false);

  const fetchEvents = async (options?: { manualRefresh?: boolean }) => {
    const manualRefresh = options?.manualRefresh ?? false;

    setError(null);
    if (manualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const data = await fetchCalendarApi({ manualRefresh });
      setEvents(data.value || []);
      setLastFetched(typeof data.fetchedAt === 'number' ? data.fetchedAt : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知のエラー');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    const navigationEntry = window.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const shouldManualRefresh = !hasHandledInitialLoad.current && navigationEntry?.type === 'reload';

    hasHandledInitialLoad.current = true;
    void fetchEvents({ manualRefresh: shouldManualRefresh });
  }, [currentDate]);

  return {
    events,
    loading,
    refreshing,
    error,
    lastFetched,
    refreshEvents: () => fetchEvents({ manualRefresh: true })
  };
  
}