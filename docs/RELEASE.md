## 织幕 · Storyloom 1.0.0

为 DeepSeek Harness 的 Web 会话加入 SillyTavern 读卡、按卡建档、常驻状态、世界书与存档。内置一张原创示例卡《潮汐邮局》。

下载本页的 `dsh-storyloom-1.0.0.tgz`，在下载目录执行以下命令。

```sh
dsh plugin --profile web add ./dsh-storyloom-1.0.0.tgz
dsh web
```

如已启动 DSH，请重启。选择已配置模型的普通会话，输入 `/loom demo`。新局首答只给问卷，填完即可开场。纯出戏消息使用 `OOC：`，导出进度使用 `/loom save`。

测试基线为 DSH 0.4.0-rc.2、Node.js 24.24.0、pnpm 11.25.0。插件会将扮演文本交给 DSH 当前模型。请用可信卡片，谨慎分享存档。

[使用说明](https://github.com/Chuniex-0631/dsh-storyloom#readme) · [格式与边界](https://github.com/Chuniex-0631/dsh-storyloom/blob/main/docs/FORMATS.md)
