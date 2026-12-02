---
title: 在浏览器里用 200 行写一个开普勒轨道模拟器
category: Graphics
date: 2026-08-22
updated: 2026-08-25
tags: [物理模拟, Velocity Verlet, 天体力学]
summary: 为什么点击释放的星尘流星不会越转越飞出去？聊聊辛积分（Velocity Verlet）与软化引力势在交互粒子中的妙用。
---

在首页的 3D 舞台上随意点击，你会看到一束拖着细密星尘尾迹的流星沿着行星环平面优雅滑行。它们并非预设好的贝塞尔曲线，而是实时受中心引力场驱动的物理粒子。

## 显式欧拉法的能量漂移

如果你直接用最直观的显式欧拉法更新位置与速度，几秒钟后就会发现本该稳定绕转的流星不断向外螺旋甩出——因为显式欧拉每一步都在偷偷向系统注入虚假动能。

## Velocity Verlet 辛积分

改用二阶 **Velocity Verlet** 积分后，系统具备时间可逆性与长期能量守恒特性。即便帧率偶有波动，轨道依然保持圆润平滑的椭圆弧线：

```javascript
// Softened Newtonian acceleration (epsilon prevents singularity)
function accel(x, y, z, mu = 3.2, eps2 = 0.36) {
  const r2 = x * x + y * y + z * z + eps2;
  const invR3 = -mu / (r2 * Math.sqrt(r2));
  return [x * invR3, y * invR3, z * invR3];
}

// One Velocity Verlet step
p.x += p.vx * dt + 0.5 * ax * dt * dt;
p.y += p.vy * dt + 0.5 * ay * dt * dt;
p.z += p.vz * dt + 0.5 * az * dt * dt;
const [ax2, ay2, az2] = accel(p.x, p.y, p.z);
p.vx += 0.5 * (ax + ax2) * dt;
p.vy += 0.5 * (ay + ay2) * dt;
p.vz += 0.5 * (az + az2) * dt;
```

## 切向注入速度与尾迹插值

当鼠标点击落在环面某点 `P` 时，我们取垂直于径向向量与环面法线的叉积作为初速度方向，并赋予略低于或略高于第一宇宙速度 `√(μ/r)` 的微扰。这样每一次点击都会诞生一条独一无二的偏心椭圆轨道。
