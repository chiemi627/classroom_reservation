import ical from 'node-ical';

// 終了日のない繰り返しを無限に展開しないための上限
const EXPAND_AHEAD_MS = 2 * 366 * 24 * 60 * 60 * 1000;

/**
 * node-ical の VEVENT を、実際に行われる回ごとのイベントに展開する。
 * 削除された回（EXDATE）と個別に変更された回（RECURRENCE-ID）は node-ical が反映する。
 * 繰り返しでないイベントはそのまま 1 件返す。
 */
export function expandRecurrence(event: any, now: Date = new Date()): any[] {
  if (!event.rrule) return [event];

  try {
    return ical
      .expandRecurringEvent(event, {
        // 初回が開始日より前に変更された場合も拾えるよう、下限は設けない
        from: new Date(0),
        to: new Date(now.getTime() + EXPAND_AHEAD_MS),
      })
      .map(instance => {
        const source: any = instance.event;
        const occurrence: Date = instance.isOverride ? source.recurrenceid : instance.start;
        return {
          ...source,
          start: instance.start,
          end: instance.end,
          // 画面側で key に使うため、回ごとに一意にする
          uid: `${event.uid}_${occurrence.toISOString()}`,
        };
      });
  } catch (e) {
    // 1 件の不正なルールでカレンダー全体の更新を止めない
    console.warn('[expandRecurrence] failed; using first occurrence only:', event.uid, e);
    return [event];
  }
}
