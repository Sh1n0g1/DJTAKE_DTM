import { useEffect } from 'react';
import { useSession } from '../account/session.ts';
import { closeMenu } from '../components/controls.tsx';
import { redo, save, undo } from '../stores/project.ts';
import { setUI, ui } from '../stores/ui.ts';
import * as A from './actions.ts';
import { recorder } from './recorder.ts';

/** 24章のショートカット。文字入力中・ダイアログ表示中は無効。エディタにフォーカスがある時は編集系を譲る。 */
export function useShortcuts() {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const who = useSession.getState().info; if (who?.mode === 'public' && !who.user) return; // ログイン前のページでは、Enterやスペースを普通に使えるようにする
      const el = e.target as HTMLElement, c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (e.defaultPrevented || e.isComposing || el.closest?.('[data-guide]') && !(c && (k === 'z' || k === 'y'))) return;
      if (c && k === 's') { e.preventDefault(); void save(); return; }
      if (el.closest?.('input:not([type=range]):not([type=checkbox]),textarea,select,[contenteditable]') || ui().dialog || ui().slicerSession) return;
      const own = !!el.closest?.('[data-keys=own]'), typing = !!(window as any).__wfTyping;
      const go = (fn: () => unknown) => { e.preventDefault(); if (!e.repeat) void fn(); };
      if (c) {
        if (k === 'z') return go(e.shiftKey ? redo : undo); if (k === 'y') return go(redo); if (own) return;
        if (k === 'c') { if (getSelection()?.toString()) return; return go(A.copy); }
        if (k === 'v') return go(() => A.paste()); if (k === 'x') return go(A.cut); if (k === 'd') return go(A.duplicate); if (k === 'a') return go(A.selectAll); if (k === 'g') return go(() => e.shiftKey ? A.ungroup() : A.groupTracks());
        return;
      }
      if (e.altKey) return;
      if (k === ' ') { (document.activeElement as HTMLElement)?.tagName === 'BUTTON' && (document.activeElement as HTMLElement).blur(); return go(A.playStop); }
      if (k === 'enter') { if (el.tagName === 'BUTTON') return; return go(A.toStart); }
      if (k === 'escape') { closeMenu(); if (!own) setUI({ clipIds: [], range: null }); return; }
      if (!own && (k === 'delete' || k === 'backspace')) return go(A.removeSelection);
      if (typing || e.shiftKey) return;
      if (k === 'r') return go(() => recorder.state === 'idle' ? recorder.start() : recorder.stop());
      if (k === 'm') return go(() => A.toggle('mute')); if (k === 's') return go(() => A.toggle('solo'));
    };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, []);
}
