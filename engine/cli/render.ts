/** オフラインレンダラ。標準入力でジョブJSONを受け取り、進捗をJSON行で標準出力に書く。
 *  {cmd:"assets", project, definitions?} → {assets:[key], definitions:[id]} (definitionsに必要なIDを渡して再度呼ぶと、実録音源の素材キーも揃う)
 *  {cmd:"render", project, assets:{key:path}, outputs:[{path, tracks?:[id], bypass_master?:bool}], start, end, tail} (start/endはフレーム、tailは秒)
 *  {cmd:"voice", path} → 声の解析(docs/VOCAL.md の VoiceAnalysis)
 *  assetsは元の素材だけを返す。声を編集した素材は、renderの始めに元の素材から作る */
import fs from 'node:fs';
import { Engine, analyzeVoice, baseKey, builtinDefinitions, derivedOf, isDerived, renderDerived, parseWav, projectEndTick, requiredAssets, requiredDefinitions, TempoMap, wavHeader, type Asset, type Project } from '../src/index.ts';

const SR = 48000, B = 128, say = (o: unknown) => { const b = Buffer.from(JSON.stringify(o) + '\n'); for (let p = 0; p < b.length;) p += fs.writeSync(1, b, p); };
const read = (p: string): Asset => { const b = fs.readFileSync(p); return parseWav(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); };
const job = JSON.parse(fs.readFileSync(0, 'utf8'));
const project: Project = job.project;
const definitions = builtinDefinitions(); for (const [id, d] of Object.entries<any>(job.definitions ?? {})) definitions.set(id, d);
if (job.cmd === 'voice') say(analyzeVoice(read(job.path)));
else if (job.cmd === 'assets') say({ assets: requiredAssets(project, definitions).filter(k => !isDerived(k)), definitions: requiredDefinitions(project) });
else {
  const assets = new Map<string, Asset>();
  for (const [k, p] of Object.entries<string>(job.assets)) assets.set(k, read(p));
  for (const k of requiredAssets(project, definitions)) if (isDerived(k)) { const a = assets.get(baseKey(k)), d = derivedOf(k, project); if (a && d) { assets.set(k, renderDerived(a, d)); say({ progress: 0 }); } }
  const start: number = job.start ?? 0, end: number = job.end ?? Math.ceil(new TempoMap(project.tempo_map).toSec(projectEndTick(project)) * SR);
  const len = Math.max(0, end - start), tail = Math.round((job.tail ?? 0) * SR), total = len + tail;
  const missing = new Set<string>(), missingDefs = new Set<string>();
  job.outputs.forEach((o: { path: string; tracks?: string[]; bypass_master?: boolean }, idx: number) => {
    const doc: Project = structuredClone(project);
    doc.loop.enabled = false;
    for (const [id, t] of Object.entries(doc.tracks)) {
      t.monitor = false;
      if (o.tracks) t.solo = o.tracks.includes(id);
      if (o.bypass_master && t.type === 'master') { for (const f of Object.values(t.effects)) f.bypass = true; t.volume_db = 0; t.pan = 0; t.automation = {}; }
    }
    const e = new Engine(SR); e.assets = assets; e.definitions = definitions; e.onMissing = k => missing.add(baseKey(k)); e.onMissingDefinition = k => missingDefs.add(k); e.setProject(doc); e.play(start);
    // 全体の遅延ぶんを余分に回して先頭から捨て、元のタイミングに揃える
    let skip = e.latency, left = total, done = 0, last = 0;
    const fd = fs.openSync(o.path, 'w'); fs.writeSync(fd, wavHeader(total, 2, SR));
    const L = new Float32Array(B), R = new Float32Array(B), CH = 512, out = new Float32Array(B * 2 * CH); let w = 0;
    const flush = () => { if (w) fs.writeSync(fd, new Uint8Array(out.buffer, 0, w * 4)); w = 0; };
    while (left > 0) {
      if (e.playing && e.pos >= end) e.stop();
      const n = e.playing ? Math.min(B, end - e.pos) : B;
      e.process(L, R, n);
      for (let i = 0; i < n && left > 0; i++) { if (skip > 0) { skip--; continue; } out[w++] = L[i]; out[w++] = R[i]; left--; }
      if (w > out.length - B * 2) flush();
      done += n;
      const p = (idx + Math.min(1, done / total)) / job.outputs.length;
      if (p - last > 0.02) { last = p; say({ progress: p }); }
    }
    flush(); fs.closeSync(fd);
  });
  say({ done: true, frames: total, missing: [...missing], missing_definitions: [...missingDefs] });
}
