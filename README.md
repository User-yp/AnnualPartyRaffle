# 年会抽奖

面向 Windows 10/11 x64 的离线年会抽奖桌面程序。程序自带 Chromium 运行环境，
运行时不访问互联网，不依赖公司电脑安装 Node.js 或 .NET。

## 当前功能

- 员工奖项、轮数、每轮人数和抽取顺序可配置。
- 支持 UTF-8、UTF-8 BOM 和 GB18030 编码的 CSV 员工名单。
- 员工中奖后从全局员工池移除，不会在后续奖项重复中奖。
- 支持在任意轮次之后插入临时加码奖项，也支持全部奖项结束后临时追加奖项。
- 支持中途重置奖项配置并重新配置；历史中奖名单保留，已中奖员工不会回到抽奖池。
- 70 桌桌号不重复抽取，抽取次数可配置。
- 员工抽奖使用多轨横向随机名片舞台；桌号抽奖使用 2D 圆形球体碰撞舞台。
- 支持独立操作窗口和投影大屏窗口。
- 配置、中奖记录、结果和操作日志自动保存在本机。
- 支持撤销上一轮、重置记录和中奖名单 CSV 导出。
- 导出文件使用 UTF-8 BOM，可直接用 Excel 打开。

## 员工 CSV 格式

```csv
姓名,部门,工号
张三,研发部,10001
李四,市场部,10002
```

姓名和工号不能为空，工号必须唯一。部门为空会显示提醒，但不会阻止导入。

## 开发与构建

```powershell
npm.cmd install
npm.cmd run dev
npm.cmd run check
npm.cmd run build
```

Windows 构建产物：

- `release/win-unpacked/年会抽奖.exe`：解压后的可执行目录。
- `release/transfer/`：整理后的交付目录。
- 压缩包不超过 20 MiB 时，`transfer/` 中保留完整 ZIP 和校验文件。
- 压缩包超过 20 MiB 时，自动拆成 `.zip.001`、`.zip.002` 等分卷，每个不超过
  20 MiB，并提供 `restore-release.cmd` 合并脚本和分卷校验文件。

## 数据位置

Windows 默认数据目录为当前用户的 Electron 应用数据目录，程序内实际使用：

```text
<userData>/lottery-data/state.json
<userData>/lottery-data/backups/
<userData>/lottery-assets/
```

`lottery-assets` 保存从本机选择的背景图片或视频副本。删除程序目录不会自动删除
用户数据；需要清空全部现场数据时，可在系统应用数据目录中删除 `lottery-data`。

## 现场建议

1. 提前导入名单并检查活动预检结果。
2. 使用“打开投影大屏”测试扩展屏和全屏显示。
3. 完成一次不包含正式名单的排练，确认投影、显卡和声音正常。
4. 活动前导出一次当前中奖名单作为额外备份。
5. 正式抽奖后不要直接重置记录，先导出结果和操作日志。

更完整的离线与审核说明见 [docs/审计说明.md](docs/审计说明.md)。

完整业务规则与验收标准见 [docs/需求规格说明书.md](docs/需求规格说明书.md)。

逐页面和逐控件的操作说明见 [docs/功能面详细说明.md](docs/功能面详细说明.md)。

版本变化见 [CHANGELOG.md](CHANGELOG.md)。

## 项目结构

```text
electron/              Electron 主进程、预加载桥接和本地数据保存
src/components/        员工名片流和 2D 桌号碰撞场
src/services/          CSV、抽奖队列、持久化、导出和日志
src/App.vue            主窗口、投影大屏和全部操作界面
docs/                  需求、功能面、审核和第三方组件说明
examples/              员工 CSV 示例
scripts/               Windows 打包与 20 MiB 自动分卷
tests/                  抽奖、插队、重置、撤销和持久化测试
```

`node_modules/`、`dist/` 和 `release*/` 属于本机依赖或构建产物，已由
`.gitignore` 排除，不提交到 Git。正式分卷发布包通过解压后的 `transfer/`
目录单独交付。
