import { Game } from './core/Game';
import { GameToast } from './ui/GameToast';
import { verifyPublishedAssets } from './boot/assetGate';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
if (!canvas) throw new Error('Canvas #game-canvas not found');

const toast = new GameToast();
const game = new Game(canvas);

try {
  const gate = await verifyPublishedAssets();
  if (!gate.ok) {
    toast.error(gate.reason ?? '资源校验失败');
  } else {
    game.start();
  }
} catch (err) {
  console.error('[main] 启动失败:', err);
  toast.error('启动失败，请查看控制台');
}
