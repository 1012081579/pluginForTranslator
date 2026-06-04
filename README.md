# Context Word Translator

一个 Chrome 扩展：在网页上选择英文单词、短语或句子后，根据上下文推理中文含义，并提供美式英语读音按钮。

## 已实现功能

- 划词后自动弹出翻译浮窗
- 提取选中文本附近的句子和段落上下文
- AI 根据上下文推理单词、短语或整句意思
- 点击 `US` 按钮播放美式英语读音
- 可在设置页开启 OpenAI 上下文 AI 翻译
- 未配置 API Key 时，可使用公开翻译接口和少量本地上下文词义兜底
- 可关闭自动弹窗、限制只处理英文、调整上下文长度

## 安装方式

1. 打开 Chrome，进入 `chrome://extensions/`
2. 开启右上角的“开发者模式”
3. 点击“加载已解压的扩展程序”
4. 选择本目录：`/Users/ziyue.su/Downloads/pluginGoogle`

## 使用方式

1. 在英文网页中选中一个单词、短语或句子
2. 等待浮窗显示中文释义
3. 点击 `US` 按钮播放美式英语读音

## 本地测试

可以打开 `demo.html` 测试一词多义场景。若 Chrome 没有在本地文件页面注入扩展，请进入扩展详情页，打开“允许访问文件网址”。

## AI 翻译设置

打开插件设置页后：

- 开启“启用 AI 上下文翻译”
- AI API 地址默认使用 `https://api.openai.com/v1`
- 填入 OpenAI API Key
- 保持默认模型，或填入你想使用的模型名称

启用后，插件会把选中的文本、所在句子和附近段落发送到 AI 接口，以获得更准确的上下文释义。不会上传整页内容，也不会在输入框、密码框等可编辑区域触发划词翻译。

如果你使用 OpenAI-compatible 服务，可以把 AI API 地址改成对应的 `/v1` 地址。首次保存非 OpenAI 域名时，Chrome 会请求该接口域名的访问权限。

## 文件结构

- `manifest.json`：Chrome 扩展声明文件
- `src/content.js`：网页划词检测、上下文提取、浮窗和读音
- `src/background.js`：翻译请求、AI 调用和兜底逻辑
- `options.html` / `src/options.js`：设置页
- `popup.html` / `src/popup.js`：插件工具栏弹窗
