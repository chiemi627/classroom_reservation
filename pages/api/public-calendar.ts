// pages/api/public-calendar.ts
import type { NextApiRequest, NextApiResponse } from 'next';
import calendarStore from '../../utils/calendarStore';

export const config = {
  maxDuration: 60,
};

// iCalのイベント型定義
interface ICalEvent {
  type: string;
  uid: string;
  summary: string;
  start: Date;
  end: Date;
  location?: string;
  description?: string;
  source?: string;
}

type CalendarEvent = {
  id: string;
  subject: string;
  room: string;
  start: {
    dateTime: string;
    timeZone: string;
  };
  end: {
    dateTime: string;
    timeZone: string;
  };
  location?: {
    displayName: string;
  };
  description?: string;
};

type RefreshResult = {
  ok: boolean;
  count?: number;
  error?: string;
  keptPrevious?: boolean;
};

let lastManualRefreshStartedAt = 0;
const MANUAL_REFRESH_COOLDOWN_MS = 15_000;
const MANUAL_REFRESH_WAIT_MS = 45_000;

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    // カレンダーのURL
    const calendarUrl = process.env.PUBLIC_CALENDAR_URL;

    if (!calendarUrl) {
      return res.status(400).json({ error: "カレンダーURLが設定されていません" });
    }

    // ストア初期化（同期 fetch を非同期に変更）
    await calendarStore.initStore(calendarUrl);

    const manualRefreshParam = Array.isArray(req.query.manualRefresh) ? req.query.manualRefresh[0] : req.query.manualRefresh;
    const wantManualRefresh = manualRefreshParam === '1' || String(manualRefreshParam).toLowerCase() === 'true';

    if (wantManualRefresh) {
      const now = Date.now();
      const canStartManualRefresh = now - lastManualRefreshStartedAt >= MANUAL_REFRESH_COOLDOWN_MS;

      if (canStartManualRefresh) {
        lastManualRefreshStartedAt = now;
        const timeoutMs = Math.min(Number(process.env.CALENDAR_FETCH_TIMEOUT_MS ?? 120000), MANUAL_REFRESH_WAIT_MS);
        const refreshPromise = calendarStore.fetchAndStore(calendarUrl, { timeoutMs, retries: 1 }) as Promise<RefreshResult>;
        const timeoutPromise = new Promise<RefreshResult>(resolve => setTimeout(() => resolve({ ok: false, error: 'manual-refresh-timeout' }), timeoutMs));
        const refreshResult = await Promise.race([refreshPromise, timeoutPromise]);

        if (!refreshResult.ok && calendarStore.getEvents().length === 0) {
          throw new Error(refreshResult.error || 'カレンダーの更新に失敗しました');
        }
      }
    }

    // 強制更新フラグがあれば認証して同期で fetchAndStore を実行する
    const refreshParam = Array.isArray(req.query.refresh) ? req.query.refresh[0] : req.query.refresh;
    const wantRefresh = refreshParam === '1' || String(refreshParam).toLowerCase() === 'true';
    if (wantRefresh) {
      const headerToken = Array.isArray(req.headers['x-refresh-token']) ? req.headers['x-refresh-token'][0] : req.headers['x-refresh-token'];
      const queryToken = Array.isArray(req.query.token) ? req.query.token[0] : req.query.token;
      const providedToken = (headerToken ?? queryToken) as string | undefined;
      const expectedToken = process.env.CALENDAR_REFRESH_TOKEN;
      if (!expectedToken) {
        return res.status(500).json({ error: 'CALENDAR_REFRESH_TOKEN not configured on server' });
      }
      if (!providedToken || providedToken !== expectedToken) {
        return res.status(401).json({ error: 'Unauthorized: invalid refresh token' });
      }

      const timeoutMs = Number(Array.isArray(req.query.fetchTimeoutMs) ? req.query.fetchTimeoutMs[0] : req.query.fetchTimeoutMs) || Number(process.env.CALENDAR_FETCH_TIMEOUT_MS ?? 120000);
      const retries = Number(Array.isArray(req.query.fetchRetries) ? req.query.fetchRetries[0] : req.query.fetchRetries) || Number(process.env.CALENDAR_FETCH_RETRIES ?? 3);

      // デフォルトでは即時応答（バックグラウンドで更新）を返す。
      // 長時間ブロッキングして同期で待ちたい場合はクエリに `wait=1` を付け、かつ環境変数 `ALLOW_BLOCKING_REFRESH=1` を設定する必要があります。
      const waitParam = Array.isArray(req.query.wait) ? req.query.wait[0] : req.query.wait;
      const wantBlocking = waitParam === '1' || String(waitParam).toLowerCase() === 'true';
      const allowBlocking = process.env.ALLOW_BLOCKING_REFRESH === '1';

      if (wantBlocking && allowBlocking) {
        try {
          const r = await calendarStore.fetchAndStore(calendarUrl, { timeoutMs, retries });
          if (!r.ok) {
            return res.status(500).json({ error: 'Refresh failed', details: r.error });
          }
          return res.status(200).json({ refreshed: true, count: r.count, fetchedAt: calendarStore.getLastFetched() });
        } catch (e) {
          console.error('Forced refresh threw:', e);
          return res.status(500).json({ error: 'Forced refresh threw an exception' });
        }
      }

      // 非同期実行パス: バックグラウンドで fetchAndStore を開始して即時 202 を返す
      (async () => {
        try {
          const r = await calendarStore.fetchAndStore(calendarUrl, { timeoutMs, retries });
          if (!r.ok) console.error('[public-calendar] background refresh failed', r.error);
          else console.log('[public-calendar] background refresh succeeded, count=', r.count);
        } catch (e) {
          console.error('[public-calendar] background refresh threw:', e);
        }
      })();

      return res.status(202).json({ accepted: true, note: 'Refresh started in background' });
    }

    // キャッシュが空ならバックグラウンドで更新トリガだけ行う（ブロッキング禁止）
    const events = calendarStore.getEvents();
    if (!wantManualRefresh && (!events || events.length === 0)) {
      // 非同期で更新を起動するが await はしない
      (async () => {
        try {
          const timeoutMs = Number(process.env.CALENDAR_FETCH_TIMEOUT_MS ?? 120000); // デフォルト120秒
          const retries = Number(process.env.CALENDAR_FETCH_RETRIES ?? 3);
          await calendarStore.fetchAndStore(calendarUrl, { timeoutMs, retries });
          console.log('[public-calendar] background fetchAndStore finished');
        } catch (e) {
          console.warn('[public-calendar] background fetchAndStore failed', e);
        }
      })();
    }
    // ここで即座に現在のキャッシュ（空でも）を返す

    // まずはストアからイベントを取得
    let formatedevents = calendarStore.getEvents();

    // もしキャッシュが空なら、短時間だけ同期的にフェッチを試みる（Vercel の一時ファイルや初回起動で空になるため）
    if (!wantManualRefresh && (!formatedevents || formatedevents.length === 0)) {
      try {
  const timeoutMs = 10_000; // 10秒で打ち切る
  const fetchPromise = calendarStore.fetchAndStore(calendarUrl, { timeoutMs, retries: 1 });
        const timeoutPromise = new Promise(resolve => setTimeout(() => resolve({ ok: false, error: 'timeout' }), timeoutMs));
        // @ts-ignore
        const r = await Promise.race([fetchPromise, timeoutPromise]);
        if (r && (r as any).ok) {
          formatedevents = calendarStore.getEvents();
        } else {
          console.warn('Synchronous fetchAndStore did not complete or failed:', r);
        }
      } catch (e) {
        console.error('Synchronous fetchAndStore threw:', e);
      }
    }

    // クエリから start / end（ISO 文字列）を受け取り、範囲でフィルタする
    const { start: startQuery, end: endQuery } = req.query;

    const parseDateQuery = (q: any): Date | null => {
      if (!q) return null;
      const s = Array.isArray(q) ? q[0] : q;
      const t = Date.parse(String(s));
      if (isNaN(t)) return null;
      return new Date(t);
    };

    const startDate = parseDateQuery(startQuery);
    const endDate = parseDateQuery(endQuery);

    if ((startQuery && !startDate) || (endQuery && !endDate)) {
      return res.status(400).json({ error: 'start または end クエリが ISO 日付形式ではありません' });
    }

    const filtered = formatedevents.filter(ev => {
      const evStart = new Date(ev.start.dateTime);
      const evEnd = new Date(ev.end.dateTime);

      // イベントがクエリ期間と一切重複しない場合は除外
      if (startDate && evEnd < startDate) return false;
      if (endDate && evStart > endDate) return false;
      return true;
    });

    res.status(200).json({ value: filtered, fetchedAt: calendarStore.getLastFetched(), manualRefresh: wantManualRefresh });

  } catch (error) {
    console.error('Calendar fetch error:', error);
    res.status(500).json({ 
      error: "カレンダーの取得に失敗しました",
      details: error instanceof Error ? error.message : '未知のエラー'
    });
  }
}