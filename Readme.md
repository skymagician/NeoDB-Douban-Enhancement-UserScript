# NeoDB Douban Enhancement

A userscript that connects Douban (豆瓣) with [NeoDB](https://neodb.social) and adds filtering and sorting to NeoDB collections.

**Install:** [NeoDB-Douban-Enhancement.user.js](https://raw.githubusercontent.com/skymagician/NeoDB-Douban-Enhancement-UserScript/main/NeoDB-Douban-Enhancement.user.js) (Tampermonkey / Violentmonkey / Safari Userscripts)

## 功能

### 豆瓣条目页（书 / 影 / 音 / 游戏 / 舞台剧，含移动版）
- **NeoDB 按钮**：查询 NeoDB 是否已收录。已收录的直达条目并显示评分，如「NeoDB ★9.2（5人）」；未收录的跳转后由 NeoDB 自动导入。
- **同步标记到 NeoDB**：如果你在豆瓣标记过，会把状态、评分（5 星 → 10 分）、短评、标记日期填入 NeoDB 的标记表单，需要你检查后手动保存。NeoDB 上已有的短评不会被覆盖。
- **书籍页**：附带 Anna's Archive、Z-Library 搜索链接。

### NeoDB
- **条目页**：书籍附 Anna's Archive / Z-Library 搜索链接，影视附 CaT / 阿里盘搜链接。
- **收藏单**：
  - 按 全部 / 已标记 / 未标记 筛选（需登录）；
  - 按 年份 / 评分 / 评分人数 / 标题 升序或降序排序；
  - 一键「加载全部 N 页」，让筛选和排序覆盖整个收藏单。

### 设置（脚本管理器菜单）
- **设置 NeoDB 实例地址**：默认 `https://neodb.social`。
- **设置 Anna's / Z-Library 域名**：镜像域名经常被查封或转卖，失效时在这里修改即可。默认 `annas-archive.gl`、`zh.z-library.sk`。

Safari Userscripts 不支持脚本菜单，需要改设置时请直接修改脚本顶部的常量。

## 致谢
合并自以下两个 MIT 协议脚本，并做了重写与修复：
- [豆瓣条目跳转NeoDB条目](https://greasyfork.org/scripts/469658)
- [neodb 收藏单 筛选、排序](https://greasyfork.org/scripts/494732)（作者 lesslsmore）

## License
MIT
