import { Component, lazy, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { Spinner } from './components/Spinner.tsx';
import './index.css';
import { showPlayer } from './phone/device.ts';
const Player = lazy(() => import('./phone/Player.tsx'));
class Boundary extends Component<{ children: ReactNode }, { e: Error | null }> {
  state = { e: null as Error | null }; static getDerivedStateFromError(e: Error) { return { e }; }
  render() { return this.state.e ? <div className="p-6 select-text"><p className="text-rec mb-2">画面の表示中にエラーが発生しました。編集内容はサーバーに保存されています。</p><pre className="num mb-3 whitespace-pre-wrap">{String(this.state.e.stack ?? this.state.e)}</pre><button className="btn" onClick={() => location.reload()}>再読み込み</button></div> : this.props.children; }
}
createRoot(document.getElementById('root')!).render(<Boundary>{showPlayer ? <Suspense fallback={<div className="h-full grid place-items-center"><Spinner size={40} /></div>}><Player /></Suspense> : <App />}</Boundary>);
