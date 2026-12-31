export interface Exported { id: string; filename: string; url: string; created_at: number; size: number | null; kind: string | null; duration_sec: number | null; project_id: string | null; project_name: string | null }
export type Item = Exported & { rights?: Exported };

/** 「ファイル名_copyrights.txt」を、一緒に作った音声・動画の行にまとめる。権利情報は本体の直後に作られるので、新しい順では本体の1つ前にある。 */
export function pair(rows: Exported[]): Item[] {
  const out: Item[] = [], wait: Exported[] = [];
  for (const r of rows) {
    if (r.kind === 'copyrights') { wait.push(r); continue; }
    const stem = r.filename.replace(/\.[^.]*$/, '').slice(0, 100), i = wait.findIndex(w => w.project_id === r.project_id && w.filename === `${stem}_copyrights.txt`);
    out.push(i < 0 ? r : { ...r, rights: wait.splice(i, 1)[0] });
  }
  return [...out, ...wait].sort((a, b) => b.created_at - a.created_at);
}
/** 見ている人の時間帯での日時。zone を省くとブラウザの設定に従う。 */
export const when = (sec: number, lang: string, zone?: string) => new Intl.DateTimeFormat(lang, { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(sec * 1000);
export const size = (n: number) => n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
export const length = (s: number) => { const n = Math.round(s); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
