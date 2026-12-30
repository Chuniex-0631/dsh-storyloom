## 织幕 · Storyloom 1.0.1

维护版本，重点提高长期扮演时设定与开场阶段的可靠性。

- 固定事实与明确的 OOC 调整分开保存；普通 OOC 问答不再挤占固定设定。旧存档混合记录原样保留待核对。
- 明确开场即使没有状态栏也能进入第 1 回合；疑似开场可手动确认，无需重新生成。缺栏时明确提示“状态待补”。
- 兼容旧版便携存档。升级前建议导出进度并保留原卡；新档仍为 save_version 2，但不建议用旧版继续编辑。
- 回归测试新增 100 次普通 OOC 会话、旧存档恢复、缺栏开场与中断等场景。

### Windows Desktop（实机待验收）

下载 `dsh-storyloom-1.0.1.tgz`，在 DSH Desktop 的插件管理页添加本地 tgz 路径，启用后重启应用。已安装旧版的玩家请先备份剧情进度，并按需卸载旧插件再安装。不要删除会话和配置。

[Windows 安装与验收清单](https://github.com/Chuniex-0631/dsh-storyloom/blob/v1.0.1/docs/WINDOWS.md)

### Web

在下载目录执行：

```sh
dsh plugin --profile web add ./dsh-storyloom-1.0.1.tgz
dsh web
```

测试基线为 DSH 0.4.0-rc.2、Node.js 24.24.0、pnpm 11.25.0。已使用真实 Web 宿主和离线模拟模型验证，Windows Electron 界面和真实模型输出仍需实机验收。

[使用说明](https://github.com/Chuniex-0631/dsh-storyloom#readme) · [格式与边界](https://github.com/Chuniex-0631/dsh-storyloom/blob/main/docs/FORMATS.md)
