import type { CalendarEvent } from '../types/calendar';

type CalendarApiResponse = {
  value?: CalendarEvent[];
  fetchedAt?: number;
  error?: string;
  details?: string;
  manualRefresh?: boolean;
};

export async function fetchCalendarApi(options?: { manualRefresh?: boolean }) {
  const manualRefresh = options?.manualRefresh ?? false;
  const params = new URLSearchParams();

  if (manualRefresh) {
    params.set('manualRefresh', '1');
  }

  const query = params.toString();
  const response = await fetch(`/api/public-calendar${query ? `?${query}` : ''}`, {
    cache: 'no-store'
  });
  const rawText = await response.text();

  let data: CalendarApiResponse | null = null;

  try {
    data = rawText ? JSON.parse(rawText) as CalendarApiResponse : {};
  } catch {
    if (!response.ok) {
      throw new Error('サーバーで一時的なエラーが発生しました。しばらくしてから再読み込みしてください。');
    }

    throw new Error('カレンダーデータの形式が不正です。しばらくしてから再読み込みしてください。');
  }

  if (!response.ok) {
    throw new Error(data?.error || 'カレンダーの取得に失敗しました');
  }

  return data ?? {};
}