import { RRule } from 'rrule';

// 教室予約はすべて日本時間で運用しているため、固定オフセットで計算する（日本に夏時間はない）
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
// 終了日のない繰り返しを無限に展開しないための上限
const EXPAND_AHEAD_MS = 2 * 366 * 24 * 60 * 60 * 1000;

const shift = (date: Date, ms: number) => new Date(date.getTime() + ms);

/**
 * node-ical の VEVENT を、実際に行われる回ごとのイベントに展開する。
 * 繰り返しでないイベントはそのまま 1 件返す。
 *
 * node-ical が作る rrule をそのまま展開すると、UNTIL ちょうどの最終回が落ち、
 * サーバーのタイムゾーンが UTC 以外だと時刻もずれる。そこで日本時間の壁時計を
 * UTC とみなして DTSTART と UNTIL の基準を揃えてから展開し、最後に元へ戻す。
 */
export function expandRecurrence(event: any, now: Date = new Date()): any[] {
  if (!event.rrule) return [event];

  try {
    const { tzid: _tzid, ...options } = event.rrule.origOptions;
    const rule = new RRule({
      ...options,
      dtstart: shift(event.start, JST_OFFSET_MS),
      until: options.until ? shift(options.until, JST_OFFSET_MS) : undefined,
    });

    const durationMs = event.end.getTime() - event.start.getTime();
    const horizon = shift(now, EXPAND_AHEAD_MS + JST_OFFSET_MS);

    // 削除された回（EXDATE）と、個別に変更された回（RECURRENCE-ID）
    const excluded = new Set(
      Object.values(event.exdate ?? {}).map((d: any) => d.getTime())
    );
    const overrides = new Map<number, any>(
      Object.values(event.recurrences ?? {}).map((r: any) => [r.recurrenceid.getTime(), r])
    );

    return rule
      .between(shift(event.start, JST_OFFSET_MS), horizon, true)
      .map(d => shift(d, -JST_OFFSET_MS))
      .filter(start => !excluded.has(start.getTime()))
      .map(start => ({
        ...event,
        start,
        end: shift(start, durationMs),
        ...overrides.get(start.getTime()),
        // 画面側で key に使うため、回ごとに一意にする
        uid: `${event.uid}_${start.toISOString()}`,
      }));
  } catch (e) {
    // 1 件の不正なルールでカレンダー全体の更新を止めない
    console.warn('[expandRecurrence] failed; using first occurrence only:', event.uid, e);
    return [event];
  }
}
