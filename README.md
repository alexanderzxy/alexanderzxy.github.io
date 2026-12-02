# Vesper — Astrolabe（曜环）个人主页导引台

纯原生、零构建依赖的交互式 3D WebGL2 微粒个人主页导引台，采用 **Markdown（`.md`）按需懒加载写作模式**，内置全局 `⌘K` 快捷导引、90/10 配色代码高亮、图片灯箱、按需 KaTeX 数学公式与自动 RSS 订阅源。

## 如何自主更新内容

### 方式一：直接丢 `.md` 文件（GitHub Action 自动同步索引与 RSS）
1. 在 `content/notes/` 下新建 `.md` 文件（写标准 YAML Frontmatter + Markdown 正文）并提交。
2. 仓库内的 GitHub Action（`.github/workflows/sync-content.yml`）会自动运行 `scripts/build-index.mjs`，生成最新的 `content/index.json`、`rss.xml` 和 `sitemap.xml`。
3. 如在本地批量更新，也可以直接运行一次：
   ```bash
   node scripts/build-index.mjs
   ```

### 方式二：修改个人资料
直接编辑 `content/profile.json` 即可更新昵称、简介、技术栈、近况与社交链接。

## 支持的 Markdown 扩展语法
- `## 二级标题`：自动生成桌面端右侧浮动目录
- ```` ```glsl / js / rust / python ````：自动触发 90/10 配色语法高亮与一键复制
- `> 引用`（末行写 `— 作者`）：切换无边框楷体排版与冰川青装饰引号
- `||隐藏文本||`：模糊隐藏，悬停或点击揭示
- `$E = mc^2$` / `$$...$$`：检测到公式时自动按需加载 KaTeX 渲染
- `![说明](图片路径)`：支持点击平滑放大灯箱预览

## 本地预览

```bash
python3 -m http.server 8080
```
