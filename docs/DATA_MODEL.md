# データモデル

## プロジェクト文書
```text
{ id, name, sample_rate, ppq, key, scale,
  tempo_map:[{tick,bpm}], time_signatures:[{tick,num,den}],
  loop:{enabled,start,end}, markers:{id:{tick,name}},
  tracks:{id:{type,name,color,order,height,volume_db,pan,mute,solo,record_arm,monitor,input,output,
              instrument, sampler_id, midi_out,
              effects:{id:{type,order,bypass,mix,params}},
              sends:{id:{target,level_db,pre}},
              automation:{param:[{tick,value}]}}},
  clips:{id:{type:"audio", track_id, media_id, start, offset, length, gain_db, fade_in, fade_out, reverse, stretch, pitch, timebase, muted, effects?:{…トラックと同じ形}}
        |{type:"midi", track_id, start, length, notes:{id:{pitch,start,duration,velocity,lyric?}}, cc:{"64":[{tick,value}],"bend":[…]}}},
  samplers:{id:{name,params,zones:{id:{media_id,start,end,root_note,fine_tune,key_low,key_high,vel_low,vel_high,…}}}} }
```

`lyric` は歌詞の1音分(40文字まで)。空なら項目ごと無い。音には影響しない。
- `start` はTick。オーディオの `offset` / `length` は**元素材の48kHzフレーム(整数)**。`fade_*` は**タイムライン上(ストレッチ後)の48kHzフレーム**。
- 辞書は差分の最小単位。配列(テンポマップ、オートメーション点など)は丸ごと1値として差し替える。
- オートメーションの対象: `volume`(dB) / `pan` / `send:<id>`(dB) / `fx:<effect_id>:<param|mix>` / `inst:<param>`。

## timebase (テンポ変更時のオーディオ)
`position`(既定): 小節位置に追従、長さは不変。`linear`: 絶対時間で固定。`stretch`: 拍に合わせて伸縮。

## SQLiteテーブル
`projects`(現在の文書とrevision) / `transactions`(commands, patch, actor, undone) / `snapshots` / `media` / `jobs` / `presets` / `chat_messages` / `tutorial_projects`(練習プロジェクトの印、レッスン、版、参照ID) / `practice_media`(練習素材と版)。

公開モードの表: `users`(Googleの `sub`、メール、名前、停止、規約の版と同意日時) / `auth`(ログインとトークン。SHA-256のハッシュだけを持つ) / `waitlist`(招待待ちのメールアドレスと日時) / `user_keys`(AnthropicのAPIキー。`/data/secret_key` で暗号化)。
`projects` `media` `jobs` `exports` `presets` `slice_sessions` `recordings` には持ち主の `owner` がある。ローカルモードと公開モードの管理者は `usr_local`、講座の教材など全員で使うものは空文字。古いデータベースには起動時に列を足す。

チュートリアルの進み具合は、サーバーではなくブラウザの `localStorage: waveforge-tutorial` に置く: `{seen, active, demo, results:{レッスン:{version,status,notes,at}}, runs:{レッスン:{version,projectId,refs,step,vars,marks,snaps,base,origin,layout}}}`。`marks` は手順ごとの `self`(自分で操作) / `demo`(見学) / `skip` / `na`(未実施)、`snaps` は手順を始めた時のスナップショットID。

音楽制作講座は `localStorage: waveforge-course` に置く: `{active, runs:{回:{version,projectId,refs,phase,heard,predict,marks,choice,tried,vars,base,slots,carry,origin}}, results:{回:{version,status,choice,tried,at}}, opts}`。練習プロジェクトは `tutorial_projects` を共用し、レッスン欄は `c01`〜`c12`、`ckf`、`chp`。点数は持たない。

作曲講座は `localStorage: waveforge-compose` に置く: `{version, active, run:{projectId,refs,lesson,route,marks,vars,vol,origin}, songs:[{id,name,at,look}], opts}`。練習プロジェクトは全10回で1つ(レッスン欄は `compose`)。残していない版は、ミュートした「下書き」クリップとしてプロジェクトに入る。

patchは `[path, old, new]` の列。逆適用がUndo。確定のたびに保存されるため、保存操作は「保存点」の記録になる。
