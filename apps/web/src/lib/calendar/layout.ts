/**
 * 予定の並べ方。
 * - 時刻付き: 重なる予定のかたまりごとに列を割り当てる。表示では後の列を少しずらして重ねる。
 * - 終日の段: 週の中の帯を、重ならないように段 (レーン) に分ける。
 */

export type TimedItem = { id: string; start: number; end: number };
export type PlacedTimed = TimedItem & { column: number; columns: number };

/** 長さが短すぎる予定も、この分数ぶんの高さがあるものとして重なりを見る。 */
const MIN_SPAN = 20;

export function layoutTimed(items: readonly TimedItem[]): PlacedTimed[] {
  const sorted = [...items].sort(
    (a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id),
  );
  const result: PlacedTimed[] = [];
  let cluster: PlacedTimed[] = [];
  let columnsEnd: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const columns = columnsEnd.length;
    for (const item of cluster) item.columns = columns;
    result.push(...cluster);
    cluster = [];
    columnsEnd = [];
  };
  for (const item of sorted) {
    const end = Math.max(item.end, item.start + MIN_SPAN);
    if (cluster.length > 0 && item.start >= clusterEnd) flush();
    let column = columnsEnd.findIndex((value) => value <= item.start);
    if (column < 0) {
      column = columnsEnd.length;
      columnsEnd.push(end);
    } else {
      columnsEnd[column] = end;
    }
    cluster.push({ ...item, column, columns: 1 });
    clusterEnd = Math.max(clusterEnd, end);
  }
  if (cluster.length > 0) flush();
  return result;
}

export type BarItem = { id: string; from: number; to: number };
export type PlacedBar = BarItem & { lane: number };

/**
 * 週の帯を段に分ける。from / to はその週の何日目か (to を含む)。
 * 長い帯を先に上の段へ置く。
 */
export function layoutBars(items: readonly BarItem[]): PlacedBar[] {
  const sorted = [...items].sort(
    (a, b) =>
      a.from - b.from ||
      b.to - b.from - (a.to - a.from) ||
      a.id.localeCompare(b.id),
  );
  const lanes: number[] = [];
  return sorted.map((item) => {
    let lane = lanes.findIndex((end) => end < item.from);
    if (lane < 0) {
      lane = lanes.length;
      lanes.push(item.to);
    } else {
      lanes[lane] = item.to;
    }
    return { ...item, lane };
  });
}

/**
 * 週の中の予定を、日をまたぐ帯も 1 日の予定も同じ段の並びに置く (スマホの月の広げた表示)。
 * 帯 (bars) を先に layoutBars で上の段へ置き、1 日の予定 (singles、渡した順) はその日の
 * 空いている段に上から詰める。同じ予定は週の中で同じ段になる。
 */
export function layoutWeekRows(
  bars: readonly BarItem[],
  singles: readonly { id: string; day: number }[],
): PlacedBar[] {
  const placed = layoutBars(bars);
  const used = Array.from({ length: 7 }, () => new Set<number>());
  for (const bar of placed) {
    for (let day = bar.from; day <= bar.to; day++) used[day]?.add(bar.lane);
  }
  const result = [...placed];
  for (const single of singles) {
    const taken = used[single.day];
    if (!taken) continue;
    let lane = 0;
    while (taken.has(lane)) lane++;
    taken.add(lane);
    result.push({ id: single.id, from: single.day, to: single.day, lane });
  }
  return result;
}

/**
 * 月の表示で、1 つの日の枠に並べられる行の数 (帯の段と時刻付きの予定を合わせた数)。
 * cell は枠の高さ、head は 1 行目までの高さ、foot は下に残す高さ、row は 1 行の高さ (px)。
 * どんなに低くても 1 行 (「ほか n 件」) は出す。
 */
export function monthCellRows(
  cell: number,
  head: number,
  foot: number,
  row: number,
): number {
  return Math.max(1, Math.floor((cell - head - foot) / row));
}

/**
 * 月の表示の 1 つの日に、何を出すか。lanes はその日にかかる帯の段 (0 から)、timed は時刻付きの
 * 予定の数、max は並べられる行の数。時刻付きの予定は、その日のいちばん下の帯の段の下に並べる。
 *
 * すべて入るなら全部出す。入りきらないときだけ、最後の 1 行を「ほか n 件」に使う。
 * 返す lanes はその日に出す帯の段の数 (これより下の段の帯は出さない)、timed は出す時刻付きの
 * 予定の数、hidden は出せなかった予定の数。
 */
export function monthDayRows(
  lanes: readonly number[],
  timed: number,
  max: number,
): { lanes: number; timed: number; hidden: number } {
  const used = lanes.length === 0 ? 0 : Math.max(...lanes) + 1;
  if (used + timed <= max) return { lanes: used, timed, hidden: 0 };
  const room = Math.max(0, max - 1);
  const shownLanes = Math.min(used, room);
  const shownTimed = Math.min(timed, room - shownLanes);
  return {
    lanes: shownLanes,
    timed: shownTimed,
    hidden:
      lanes.filter((lane) => lane >= shownLanes).length + timed - shownTimed,
  };
}
