# Future Warfare

Web 端兵团作战 + 第一人称战术操控 — 最小可玩原型。

## 运行

```bash
npm install
npm run dev
```

浏览器打开 `http://localhost:5173`。

## 操作

| 操作 | 功能 |
|------|------|
| 左键拖拽 | 框选单位 |
| 左键点击 | 单选单位 |
| 右键 | 移动指令 |
| `F` | 接管选中单位（FPS） |
| `Tab` | 退出 FPS |
| `WASD` | 移动 |
| `Shift` | 冲刺 |
| 鼠标 | 转向 / 射击 |

## 架构概览

```
src/
├── core/           # 游戏主循环、类型
├── ecs/            # 轻量 ECS 世界
├── components/     # Transform, Movement, Health, Combat, Unit...
├── systems/        # 运动、战斗、AI、渲染同步
├── combat/         # 伤害类型与结算公式
├── units/          # 兵种定义与工厂
├── world/          # 分块地图 ChunkManager
├── modes/          # RTS / FPS 双模式
├── input/          # 输入与选区
└── rendering/      # Babylon.js 场景
```

## 单位运动模型

每个单位持有 `Movement` 组件，每帧积分：

- 线速度 `v += a * dt`，钳制 `maxSpeed`
- 角速度 `ω += α * dt`，钳制 `maxAngularSpeed`
- 位置 `p += v * dt`，朝向 `yaw += ω * dt`
- 阻尼系数 `linearDamping` / `angularDamping`

兵种差异见 `src/units/UnitDefinition.ts`。

## 伤害结算

见 `src/combat/DamageCalculator.ts`：

- 距离衰减
- 护甲穿透 → 有效护甲
- 伤害类型（动能 / 爆炸 / 能量）不同减免曲线

## 世界分块

见 `src/world/ChunkManager.ts`：

- 每块 64m × 64m，相机周围动态加载/卸载
- 地形高度由 `sampleTerrainHeight` 生成（可替换为噪声或高度图）
