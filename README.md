# DeepSeek 回答发送到思源

Tampermonkey 用户脚本：在 DeepSeek 对话页每条 AI 回答下方添加「思源」按钮，一键把回答转为 Markdown 发送到思源笔记；支持多选多条回答批量发送，同一对话再次发送会追加到同一篇思源文档。

## 安装

1. 浏览器安装 Tampermonkey（篡改猴）。
2. 点击安装脚本：[DeepSeek 回答发送到思源.js](https://raw.githubusercontent.com/Fly1018/deepseek-userscript/main/DeepSeek%20%E5%9B%9E%E7%AD%94%E5%8F%91%E9%80%81%E5%88%B0%E6%80%9D%E6%BA%90.js)（在 Tampermonkey 中确认安装）。
3. 打开 [chat.deepseek.com](https://chat.deepseek.com/) 对话页即可使用。

## 首次配置

- 点击任意回答下方操作栏的「思源」按钮（或右键该按钮 / 篡改猴菜单「思源同步设置」）。
- 填写思源 API token（思源 → 设置 → 关于 → 复制 API token）。
- 选择笔记本，父文档路径默认 `DeepSeek`（留空则保存到笔记本根目录）。
- 点击保存。

## 功能

- **单条发送**：每条 AI 回答的操作栏新增「思源」按钮，点击即发送。
- **同一对话追加**：同一次 DeepSeek 对话再次发送会追加到同一篇思源文档，用分隔线隔开；标题改名也能认回原文档。
- **多选批量发送**：点击页面右下角「多选」→ 每条回答出现「选择」→ 勾选多条 → 「发送到思源」，一次追加多条回答。
- **Markdown 转换**：支持标题、列表、引用、代码块、表格、公式、链接、加粗/斜体/删除线、图片等。
- 自动附带来源、对话标题和链接。

## 说明

- 依赖思源内核 HTTP API，默认地址 `http://127.0.0.1:6806`，需要思源桌面端运行。
- 如需修改思源地址，可在脚本中调整 `SIYUAN_BASE`。
- 配置保存在 `chat.deepseek.com` 的 localStorage 中（`ds-siyuan-cfg`、`ds-siyuan-doc-map`）。
