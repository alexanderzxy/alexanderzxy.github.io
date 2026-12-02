---
title: 为什么粒子系统的「干净」比「数量」更难
category: Graphics
date: 2026-11-18
updated: 2026-11-24
tags: [WebGL2, Bloom, GLSL, 抗锯齿]
summary: 从单像素荧光闪烁与 Kawase 网格噪点出发，拆解面积守恒高斯点精灵与 13-tap Karis Average 降采样泛光管线。
---

在浏览器里渲染十几万颗微粒，如今已经不算稀奇。只要把顶点塞进一块交错布局的 `VBO`，开启加法混合（Additive Blending），屏幕立刻就能亮起一片浩瀚星海。但只要你静下心来观察十秒钟，很多 WebGL 粒子作品都会露出同一个破绽：**画面边缘或高亮聚集处会时不时蹦出闪烁的方块噪点与颗粒抖动**。

## 闪烁噪点从何而来

这些被称为 *Fireflies（萤火虫伪影）* 或 *Kawase 网格斑点* 的 Bug，通常由三个原因叠加诱发：

- **亚像素闪烁（Sub-pixel Shimmering）**：当大量 `gl_PointSize ≈ 1.0` 的微粒缓慢旋转时，光斑中心在像素边界之间跳动，导致某一帧落入像素中心而骤亮，下一帧滑出像素中心而熄灭。
- **半精度浮点溢出（RGBA16F Spike）**：多颗粒子叠加或距离计算缺少 `epsilon` 保护时，HDR 亮度瞬间飙升，甚至产生 `NaN / Inf` 污染整个后处理缓冲。
- **稀疏降采样欠采样（Sparse Tap Aliasing）**：普通的 4-tap Dual Kawase 模糊在面对极亮孤立像素时，会直接把该像素的脉冲响应放大成 3×3 的棋盘格亮斑。

> 真正高级的暗夜粒子场景，不是靠堆砌像素数量炫技，而是让每一颗微粒在静止与运动时都保持如丝绸般稳定的能量守恒。
> — 渲染管线设计手记

## 面积守恒的高斯点精灵

解决亚像素闪烁的办法很优雅：永远不要绘制小于 `2.2px` 的裸点。当透视投影算出的粒子直径过小时，我们将 `gl_PointSize` 钳制在安全下限，同时按照面积比 `(idealSize / clampedSize)²` 等比例衰减其发射亮度。这样粒子既能平滑跨像素滑行，又不会失去远景星尘的细腻度。

```glsl
// Area-conserving soft point size (zero sub-pixel snapping)
float rawSize = (aSize * uScale) / max(depth, 0.35);
float minSize = 2.25 * uDpr;
float finalSize = max(rawSize, minSize);

// Preserve total perceived energy when clamped
float areaRatio = clamp(rawSize / finalSize, 0.0, 1.0);
vEnergy = aBrightness * (areaRatio * areaRatio);
gl_PointSize = clamp(finalSize, minSize, 26.0 * uDpr);
```

## 13-Tap Karis Average 与渐进泛光

在后处理泛光（Bloom）阶段，本主页摒弃了容易产生方格脉冲的稀疏 Kawase 采样，改用物理渲染中经典的 **13-tap 重叠盒式降采样**，并在第一级 Mip 降采样时施加 *Karis 亮度倒数加权*（`w = 1 / (1 + luma)`），同时在提取阶段设置柔和的亮度软膝与上限钳制。

一个小彩蛋：你在首页按下 <kbd>R</kbd> 可以丝滑复位星环视角，按下 <kbd>Space</kbd> 可以冻结轨道瞬间仔细检视每一颗微粒的边缘——||哪怕放大到极限，也不会出现一颗闪烁的方格噪点||。

## 用微小抖动抹平深空色带

暗夜背景（`#060A12`）与微弱大气光晕之间往往只有 6 到 10 个 8-bit 灰阶。如果不做处理，高素质显示器上会出现明显的同心圆断层（Banding）。在最终 ACES Filmic 色调映射之后叠加幅值为 `±0.75 / 255` 的三角分布噪点抖动（Triangular Dithering），就能让夜空呈现出接近胶片的丝绒质感。
