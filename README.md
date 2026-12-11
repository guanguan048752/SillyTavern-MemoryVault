# 记忆库（剧情总结）· SillyTavern-MemoryVault

把 [LittleWhiteBox](https://github.com/RT15548/LittleWhiteBox) 里的**剧情总结 / 记忆库**整套搬出来，做成一个独立的酒馆（SillyTavern）扩展。小白板、小白OS（信息/任务/地图/经济…）、变量管理器、绘图、TTS、电子书这些全部不带。

> Based on LittleWhiteBox by biex（Apache-2.0，见 LICENSE / NOTICE）。此仓库只保留剧情总结子系统，并做了独立化封装。

## 保留了什么

原版的核心机制一个没删：

- **剧情总结**：把未总结的楼层交给模型，整理成事件、人物、世界记录、关键词、人物弧光、事实三元组，写入 `chat_metadata`。
- **向量召回**（要开才有）：切块、嵌入、向量库落盘，回复前按当前话题召回最相关的原文片段，和摘要一起注入。中文分词用 jieba WASM，随扩展打包。三套模型各自独立配置：**锚点模型**（抽 L0 记忆锚点）、**向量模型**（embedding）、**重排模型**（rerank），都是 OpenAI 兼容的 `baseURL + key + 模型名`，默认硅基流动。
- **记忆提交与回滚**：`memory-commit` 的提交/发布/失效流程、总结历史与「回退最近一次」都在。
- **维护调度**：记忆维护任务、缓存失效、按向量进度隐藏楼层、失败重试。
- **面板**：剧情时间线、人物名册与档案、关系图、世界记录、别名、搜索、分页、手动编辑、导入导出、设置（总结规则/模型/向量/提示词/外观）。
- **隐藏已总结楼层**、注入深度、注入角色、文本过滤规则等原版设置项。

## 安装

```
cd SillyTavern/public/scripts/extensions/third-party
git clone https://github.com/guanguan048752/SillyTavern-MemoryVault.git
```

或在酒馆「扩展 → 安装扩展」里填仓库地址。刷新页面。

## 用法

1. 正常聊天，攒二十楼左右。
2. 点任意楼层消息右侧的**折线图图标**（剧情总结）打开面板。
3. 面板右上角 `总结`，处理还没总结过的楼层；`回退` 撤销最近一次。
4. 想自动跑，在面板 `设置 → 总结规则` 勾选「启用自动总结」。
5. 想让 AI 记得更细，在 `设置 → 向量召回` 打开向量检索（需要先在「总结模型」里指定嵌入模型/预设）。

## 数据

和原版完全一致，存在当前聊天的：

```
chat_metadata.extensions.LittleWhiteBox.storySummary
```

所以：

- 之前用小白X 总结过的聊天，装上这个扩展可以直接接着用；
- 配套的《私讯》酒馆助手脚本读的也是这个位置，能直接读到这里的记忆；
- 想搬走，面板 `数据管理` 里有导出。

## 和原版的差别

- 只有剧情总结，没有小白X 的其他功能，也不加载它们的设置页。
- `总结模型` 支持两种：**酒馆当前连接**（用你正在聊的模型），或**直连供应商**（OpenAI / Claude / Gemini / 任意 OpenAI 兼容端点）。三个官方 SDK 已打进 `index.js`，直连模式可直接填 URL + KEY + 模型名。
- 不要和小白X 同时启用：两边都会往每条消息上挂「剧情总结」按钮，会看到两个。

## 目录

```
index.js                  打包后的宿主逻辑（剧情总结 + 依赖 + 三家供应商 SDK，4.1MB）
modules/story-summary/    面板 HTML / CSS
dist/                     面板前端构建产物（apps/story-summary + shared chunk）
libs/                     jieba 分词 WASM 等运行期动态加载的库
core/build-assets.js      面板资源解析
```

宿主逻辑由 `modules/story-summary/story-summary.js` 及其依赖用 esbuild 打成单文件，酒馆接口（`script.js` / `extensions.js` / `utils.js` 等）保持外部引用，路径按扩展目录深度对齐。

## 许可证

Apache License 2.0，附原作者署名要求，见 [LICENSE](./LICENSE) 与 [NOTICE](./NOTICE)。