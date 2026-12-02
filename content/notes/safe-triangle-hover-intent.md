---
title: 安全三角与延迟意图：好菜单为何从不打断你
category: Systems
date: 2026-06-15
updated: 2026-06-19
tags: [微交互, Safe Triangle, 前端工程]
summary: 实现桌面端双栏悬浮预览菜单时，如何用几何向量叉积判断指针意图，彻底告别斜向移动误触切换分类的挫败感。
---

在首页将光标悬停在底部的 `Notes` 或 `Projects` 上，上方会浮起一块毛玻璃双栏预览面板：左栏是分类列表，右栏是文章或作品快捷入口。如果你把鼠标从左侧某个分类**斜向右上方**移向右侧的文章标题，却发现经过其他分类时右栏瞬间跳走了——那一定是最令人抓狂的交互体验。

## 用三点围成一个保护区

解决这个问题的经典几何算法叫 **Safe Triangle（安全三角）**：以光标上一次的位置 `A`、右侧子面板的左上角 `B` 与左下角 `C` 构成一个三角形。只要光标下一帧的坐标仍落在该三角形内部，就说明用户正直奔右侧子菜单而去，此时我们暂缓切换左侧分类。

```javascript
function pointInTriangle(p, a, b, c) {
  const sign = (p1, p2, p3) =>
    (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const d1 = sign(p, a, b);
  const d2 = sign(p, b, c);
  const d3 = sign(p, c, a);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}
```

## 140ms 展开与 240ms 宽容收起

配合 `140ms` 的悬停确认延迟（防止鼠标路过 Dock 时误弹菜单）以及 `240ms` 的离开宽容窗口，整套交互在手感上会变得极其「懂事」：快扫而过时波澜不惊，刻意停驻时应声而现。
