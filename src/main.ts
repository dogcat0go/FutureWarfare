import { Game } from './core/Game';
import { GameToast } from './ui/GameToast';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
if (!canvas) {
  throw new Error('Canvas #game-canvas not found');
}

const toast = new GameToast();
const game = new Game(canvas);

void (async () => {
  try {
    await game.init();
    game.start();
  } catch (err) {
    console.error('[main] 游戏初始化失败:', err);
    toast.error('游戏初始化失败，请查看控制台');
  }
})();
