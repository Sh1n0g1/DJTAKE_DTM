/** 進捗(0〜1)から残り秒数を見積もる。曲の途中で重さが変わるため、直近の速さを使う。見積もれない間はnull */
export function makeEta(span = 20000) {
  let a: { t: number; p: number }[] = [];
  return (p: number, now: number): number | null => {
    const last = a[a.length - 1];
    if (p > 0 && (!last || p > last.p)) { a.push({ t: now, p }); while (a.length > 3 && now - a[1].t >= span) a = a.slice(1); }
    const x = a[0], y = a[a.length - 1]; if (!x || y.t - x.t < 1500) return null;
    return Math.max(0, Math.round(((1 - y.p) * (y.t - x.t) / (y.p - x.p) - (now - y.t)) / 1000));
  };
}
