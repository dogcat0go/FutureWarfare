import { Game } from './core/Game';
import { GameToast } from './ui/GameToast';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
if (!canvas) throw new Error('Canvas #game-canvas not found');

const toast = new GameToast();
const game = new Game(canvas);

try {
  if (new URLSearchParams(location.search).has('crowd')) game.startCrowd();
  else game.start();
} catch (err) {
  console.error('[main] 启动失败:', err);
  toast.error('启动失败，请查看控制台');
}
