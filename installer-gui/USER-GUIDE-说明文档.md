# BlueCode 用户手册（说明文档）

本文件用于承接原先 `USER-GUIDE.md` 的详细说明语义，供排障和深入配置时查阅。  
当前对外默认入口文档为精简版 `USER-GUIDE.md`（仅保留安装、启动、卸载、更新与 sandbox 策略）。

## 详细资料入口

- CLI 详细安装与参数说明：`installer-gui/INSTALL-CLI.md`
- 预安装与闭环说明：`docs/preinstall-closure.md`
- 打包与发布行为：`scripts/pack-release.cmd`
- Windows 安装器行为：`installer-gui/BluecodeEnv.iss`

## 建议维护方式

- 面向普通用户的“操作步骤”仅维护在 `USER-GUIDE.md`
- 面向实施/排障/研发的“原理与细节”维护在本说明文档及以上详细文件
- 后续新增复杂说明时，优先写入本文件，避免再次膨胀精简指南
