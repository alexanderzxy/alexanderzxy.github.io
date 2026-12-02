# alexanderzxy — Astrolabe（曜环）个人主页

纯原生、零构建依赖的交互式 3D WebGL2 微粒个人主页，全面采用 **Markdown（`.md`）文件写作模式**，推送到 GitHub Pages 即自动发布。

## 如何自主更新内容（无需任何构建步骤）

所有可编辑内容均集中在 `content/` 目录下，你可以直接**在 GitHub 网页端在线新建/编辑文件**，或本地编辑后 `git push`：

### 1. 发布一篇新笔记
1. 在 `content/notes/` 下新建一个 `.md` 文件（例如 `content/notes/my-new-post.md`），顶部写 YAML 元信息，下方直接写标准 Markdown：
   ```markdown
   ---
   title: 我的第一篇笔记
   category: Graphics
   date: 2026-12-03
   tags: [WebGL, 随笔]
   summary: 一句话简介（会参与站内搜索）。
   ---

   正文直接写标准 **Markdown** 即可：支持 `## 二级标题`（自动生成右侧目录）、`> 引用`（末行写 `— 作者` 自动显示署名）、代码块（自动带一键复制）、图片、链接以及 `||隐藏剧透文本||`。
   ```
2. 打开 `content/index.json`，把文件路径加进 `"notes"` 列表即可（站内会自动按日期倒序排列、自动估算阅读时长、自动更新首页悬浮预览菜单与分类计数）。

### 2. 添加一个新作品
1. 在 `content/projects/` 下新建 `.md` 文件（如 `content/projects/my-tool.md`），包含 `title`、`category`、`date`、`status`、`stack`、`demoUrl`、`repoUrl`、`summary` 元信息及正文说明。
2. 把路径加入 `content/index.json` 的 `"projects"` 列表。

### 3. 修改个人资料与链接
直接编辑 `content/profile.json` 即可更新昵称、简介、技术栈、近况与社交链接。

## 本地预览

```bash
python3 -m http.server 8080
```

打开 `http://localhost:8080`。
