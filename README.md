<p align="center">
  <img src="docs/cover.svg" width="100%" alt="织幕 · Storyloom | 在 DeepSeek Harness 中使用 SillyTavern 角色卡">
</p>

<h1 align="center">织幕 · Storyloom</h1>
<p align="center"><strong>在 DeepSeek Harness 的对话中读卡、建档、扮演和续玩。</strong></p>
<p align="center">
  <img alt="DSH Web" src="https://img.shields.io/badge/DSH_Web-0.4.0--rc.2-154754?style=flat-square">
  <img alt="Windows Desktop tested" src="https://img.shields.io/badge/Windows_Desktop-0.4.0--rc.2_tested-1c7669?style=flat-square">
  <a href="https://github.com/Chuniex-0631/dsh-storyloom/releases/latest"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/Chuniex-0631/dsh-storyloom?label=Storyloom&amp;color=1c7669&amp;style=flat-square"></a>
  <a href="https://github.com/Chuniex-0631/dsh-storyloom/actions/workflows/check.yml"><img alt="GitHub Actions" src="https://img.shields.io/github/actions/workflow/status/Chuniex-0631/dsh-storyloom/check.yml?branch=main&amp;label=Tests&amp;style=flat-square"></a>
  <img alt="Cards" src="https://img.shields.io/badge/Cards-JSON_%C2%B7_PNG_%C2%B7_CHARX-bc7440?style=flat-square">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-24.22.3%2B-345568?style=flat-square">
</p>
<p align="center">
  <a href="https://github.com/Chuniex-0631/dsh-storyloom/releases/latest">下载插件</a> · <a href="#安装">安装</a> · <a href="#第一局">第一局</a> · <a href="#命令">命令</a> · <a href="docs/FORMATS.md">格式与边界</a> · <a href="docs/DEVELOPMENT.md">开发与验证</a> · <a href="CHANGELOG.md">更新记录</a>
</p>

> 铜铃响过两声。岑汐用手肘挡住风，把一个干燥的信封推到灯下。
>
> “小林，这是你的字吗？”
>
> 信封上的邮戳，是明天。

这是内置角色卡 [《潮汐邮局》](examples/tidepost.json) 的开场。你决定怎么回应。织幕把角色设定、可触发的世界书、上一次状态和剧情检查点交给当前会话的模型，让它扮演人物和世界。

## 安装

需要已安装的 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness)、可用的模型和 pnpm。实测组合为 **DSH 0.4.0-rc.2 / Node.js 24.24.0 / pnpm 11.25.0**。先在终端运行 `dsh --version` 确认宿主版本。

### Windows 桌面端

桌面端使用独立的 desktop profile。推荐在 DSH Desktop 的插件页添加发行版 tgz 的本地绝对路径，启用后重启。**v1.0.1 已通过 DSH 0.4.0-rc.2 Web 宿主自动测试及同版本 Windows Desktop 用户实机验收（2026-12-31）。** 其他桌面系统和宿主版本尚未验证。 详细安装、升级和验收步骤见 [Windows 桌面端指南](docs/WINDOWS.md)。

### Web 安装正式版

下载 [dsh-storyloom-1.0.1.tgz](https://github.com/Chuniex-0631/dsh-storyloom/releases/download/v1.0.1/dsh-storyloom-1.0.1.tgz)，保持压缩包原样，进入下载目录后执行以下命令。[发布说明和校验文件](https://github.com/Chuniex-0631/dsh-storyloom/releases/tag/v1.0.1)可在 GitHub 查阅。

```sh
dsh plugin --profile web add ./dsh-storyloom-1.0.1.tgz
dsh web
```

### 从 GitHub 安装开发版

已安装 Git 且可通过 HTTPS 访问 GitHub 时，也可直接从默认分支安装。

```sh
dsh plugin --profile web add github:Chuniex-0631/dsh-storyloom
dsh web
```

选择一种安装方式即可。已经打开 Web 服务时，先关闭旧进程再重启。插件按 DSH 配置安装，以上命令使用 `web`。不需要 Python、SillyTavern 服务或额外的 API 密钥。模型费用与数据处理取决于你在 DSH 中选择的提供方。

## 第一局

1. **选一张卡。** 新建普通会话，选择工作区与模型，展开输入框上方的 **织幕**。可点 **体验《潮汐邮局》**，也可以直接发送 `/loom demo`。
2. **填写问卷。** 首次模型回复只介绍已知前提和必要问题。已有信息直接沿用，多个开场会列出编号。你可以用自然语言回复，例如「叫我小林，来寄一封没有地址的信，选开场 1」。
3. **进入剧情。** 设定足够时，模型在同一条回复中先确认再开场。对白、动作与场景按卡片风格呈现。你保留自己角色的决定权。
4. **随时调整。** 纯出戏消息不结算。需要一边修改一边行动时，把两部分分行写清楚。

```text
OOC：偏好：对白短一些，不要替我做决定。
IC：我把信封翻过来，看背面有没有落款。
```

### 用自己的卡

在 **选择角色卡与资料** 中一次多选一张原卡和可选的世界书、Persona、存档或 JSONL 记录。也可以在会话输入框附原文件，随 `/loom` 发送。PNG 被转码后可能只剩图像，优先使用织幕自己的文件选择器。

### 状态与记忆

每个剧情回复的结尾保留一个 Markdown 状态栏。织幕把它同步到输入框上方，折叠时仍能看到当前回合和最近状态。模型漏写标准标题时标记“状态待补”，有前次状态则显示前次。明确 IC 开场不依赖状态栏；若没有明确标记而出现疑似剧情，可在确认真实开场后点“确认已开场”，不会重新生成。开场记作第 1 回合，纯 OOC、命令和中断的生成不会消耗回合。

约每 10 个剧情回合提醒模型合并一次 `OOC：剧情记忆检查点`，重要转折可提前。没有检测到检查点时会继续提醒。模型可能漏写或误记，关键事实用 `/loom note` 固定；持久调整使用 `OOC：修订：内容` 或 `OOC：偏好：内容`。普通 OOC 问答不会挤占固定设定。原本混合的旧存档记录保留为待核对资料。

## 命令

| 输入 | 用途 |
| --- | --- |
| `/loom` | 查看帮助，附原卡时导入 |
| `/loom demo` | 体验内置原创角色卡 |
| `/loom status` | 查看当前阶段、回合、状态和记忆位置 |
| `/loom note 款项已结清` | 固定一条本局事实，不当作角色台词 |
| `/loom accept-opening` | 仅当待判定的回复确已开场时，手动确认，不调用模型 |
| `/loom pause` · `/loom resume` | 暂停或恢复，保持当前停点 |
| `/loom save` | 在会话中生成可复制的 JSON 进度，Web 面板可直接下载 |
| `/loom off` | 退出本局，解除此会话的扮演规则和工具限制 |

**换会话续玩**时，在新会话中同时选择原卡、原有外置世界书与 `.storyloom.json`。系统核对卡名及可用版本，停在原场景等待行动。建议保留不同节点的进度文件，按需从旧档另开分支。当前局未退出时，新卡不会覆盖已有进度。

## 兼容性与隐私

- 支持常用 Character Card V1 / V2 / V3、PNG 的 `ccv3` 和 `chara`、CHARX 根目录 `card.json`、内嵌和独立世界书。每次最多 10 个文件，合计不超过 16 MiB。
- 只读取文本设定。不会运行卡内脚本、正则扩展或动态 HTML，不下载远程素材。复杂插件变量、递归世界书、自动检定与完整酒馆前端有兼容差异，详见[支持范围](docs/FORMATS.md)。
- 仅导入过角色卡的会话启用扮演约束。插件会在本局隐藏继承的编程工具，并拒绝本局模型的工具执行。仍建议为扮演单独使用空工作区，勿将敏感代码和陌生卡片放在同一对话中。
- 导入资料保存在 DSH 宿主。角色资料、已激活词条和进度文本会进入模型上下文及会话记录。导出文件可包含玩家设定、OOC 调整与近期对白，请在分享前自行检查。`/loom off` 不删除历史或本地数据。

## 卸载

```sh
dsh plugin --profile web remove dsh-storyloom
```

重启 DSH 生效。建议先导出重要进度。常见问题与重新打包方式见 [开发与验证](docs/DEVELOPMENT.md)。

---

Storyloom is an independent community plugin for DeepSeek Harness. It reads SillyTavern character cards and uses your selected model. It is not affiliated with either upstream project.
