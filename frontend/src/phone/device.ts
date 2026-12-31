/** スマホかどうか。指で操作し、画面の短い辺が600px未満のもの。タブレットは編集画面のまま */
export const isPhone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
const KEY = 'waveforge-phone-editor';   // このタブの間だけ、編集画面を選んだことを覚える
export const showPlayer = isPhone && !sessionStorage.getItem(KEY);
export const openEditor = () => { sessionStorage.setItem(KEY, '1'); location.reload(); };
export const openPlayer = () => { sessionStorage.removeItem(KEY); location.reload(); };
// 編集画面はPCの幅で並べ、指で拡大して使えるようにする
if (isPhone && !showPlayer) document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=1280');
