# WordCraft 科研版

桌面快捷方式启动独立的 Windows 编辑器，右侧自动打开「科研工作台」。关闭侧栏后可从「开始」选项卡的「科研工作台」按钮重新打开。DSH Desktop 在后台处理对话、模型任务和文稿历史。

打开论文项目 `paper` 目录内的 DOCX，点击「连接文稿」。已有文稿对话可继续使用。首次关联项目时，侧栏会显示准备关联的目录。手动保存后，侧栏自动同步当前文稿。采用修改时继续使用 DSH 管理的工作副本，历史可恢复到以前的已保存版本。全文翻译沿用独立英文 Word 的采用流程。

## Windows 构建

本版使用 [WordCraft 原生任务窗格分支](https://github.com/storytold/wordcraft/pull/2586)，源代码固定在 `74eaa3184f2408b1fe76f210075370b913916551`。安装 Windows SDK、MSVC C++ 编译工具、Rust 和 WebView2 Runtime。前端复用现有工作台的构建依赖。

```powershell
./wordcraft-research/build-native.ps1 -Checkout ./_scratch/tmp/wordcraft-research-build
```

程序安装在 `%LOCALAPPDATA%\Programs\WordCraftResearch`。启动器使用独立的 `%APPDATA%\WordCraftResearch` 配置目录。WordCraft 控制端口为本机 `17982`。支持 WordCraft MCP 的客户端可使用同一 `WORDCRAFT_PROFILE_DIR`，通过 `wordcraft-cli mcp --connect 127.0.0.1:17982` 连接。DSH 与内嵌页面通过本地命名管道交换请求。
