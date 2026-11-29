# 吾唱 · i歌霸歌源插件

适用于 **吾唱（WuSing）** 电视端 KTV 的独立歌源插件，提供 **i歌霸** 曲库的歌曲检索、歌手目录、分类榜单、在线取址点播以及可选的账号登录功能。

- **适用宿主**：吾唱 WuSing（支持独立歌源插件的电视端版本）
- **版本说明**：本插件采用独立仓库维护，首次正式发布版本为 `v1.0.0`

---

## 版本规格选择

每次正式发布均提供以下三个插件包，请根据电视端的网络环境与存储需求**三选一**安装：

| 插件包文件名 | 目录模式说明 | 适用场景 | 最低宿主版本 |
| --- | --- | --- | --- |
| `igeba-online.ktvsp` | **纯在线版**：只查询在线目录，包体轻量，不含离线曲库 | 网络稳定、希望尽量少占电视存储空间 | 支持插件 SDK 6 及以上 |
| `igeba-combined.ktvsp` | **合并版（推荐）**：内置本地曲库快照，可在设置中自由切换「在线」或「本地歌库」，默认在线 | 既想日常看最新在线榜，又希望弱网时可手动切到本地查歌 | 支持插件 SDK 6 及以上 |
| `igeba-local.ktvsp` | **纯本地版**：内置本地曲库快照，始终使用本地查询，不可切回在线 | 仅需离线浏览曲库列表、不希望目录请求走网络 | 支持插件 SDK 9 及以上 |

> [!NOTE]
> 「本地歌库」指的是**歌曲目录（歌名、歌手、榜单）离线可查**，并非把歌曲音视频打包进插件；未缓存到本地的歌曲在点播时仍需要联网播放。

---

## 功能与界面介绍

### 1. 歌源开关与目录入口
安装并开启后，进入电视端 **「设置 → 歌源与存储 → 歌源 → i歌霸」**，可以按需控制该歌源参与哪些页面：
- **启用**：控制是否启用当前歌源；停用后不再参与目录查询，不影响已保存到本地或 U 盘的歌曲。
- **用于搜索**：开启后，在搜索面板和综合搜索中可检索 i歌霸 曲库（支持歌名、歌手、拼音首字母及语种筛选）。
- **用于歌手**：开启后，「歌手」页面及搜索结果中的歌曲行头像可显示该歌源提供的歌手信息与头像。
- **显示的榜单**：可单独勾选或隐藏「热歌榜」等各分类榜单。
- **目录模式**（仅合并版）：可在「在线」与「本地歌库」之间手动切换，切换即时生效且不打断当前正在唱的歌曲，选择状态会自动记住。

### 2. 游客使用与账号登录
- **免登录游客点歌**：无需登录即可直接使用搜索、歌手目录、榜单浏览以及允许游客播放的曲目。
- **账号登录界面**：在歌源详情页点击 **「登录」** 弹出表单，使用遥控器输入 i歌霸 账号与密码（密码全程掩码显示）。
- **登录状态展示**：登录成功后弹窗自动关闭，原「登录」行变为 **「登录信息 · 已登录：昵称」**；再次点开可查看当前登录状态，或点击 **「退出登录」** 恢复游客访问。
- **隐私与会话说明**：插件不会把密码或登录凭据写入本地磁盘，登录状态仅在当前运行期间保留；退出登录、停用、更新插件或重启应用后需重新登录。

### 3. 点歌馆、歌手分类与播放
- **歌手分类浏览**：支持按「大陆男」「大陆女」「港台男」「港台女」「组合」「欧美」「日韩」「中国组合」「外国组合」分类浏览歌手与歌曲。
- **点播与权限**：点播时自动获取可用播放地址并配合宿主边下边播或加载播放；当前插件仅提供在线点播授权，不提供离线保存能力。

---

## 安装与更新方法

### 在电视端安装插件
1. 若使用的是**已预装本插件**的吾唱安装包，首次打开默认已启用，无需手动下载安装。
2. 如需通过直链安装，请前往 **「设置 → 歌源与存储 → 歌源 → 安装歌源插件」**（试用第三方未预置信任的自签包需先开启「插件开发者模式」）。
3. 输入公开 Release 的直链地址（以 GitHub Release 为例，将 `OWNER/REPO` 替换为实际仓库路径）：
   - 合并版：`https://github.com/OWNER/REPO/releases/latest/download/igeba-combined.ktvsp`
   - 纯在线版：`https://github.com/OWNER/REPO/releases/latest/download/igeba-online.ktvsp`
   - 纯本地版：`https://github.com/OWNER/REPO/releases/latest/download/igeba-local.ktvsp`
4. 在确认页面核对插件名称、版本与发布者信息后确认安装，随后在歌源列表开启「启用」即可使用。

> [!TIP]
> 请使用 `releases/latest/download/...` 或具体版本号的附件直链，不要填写 Release 网页地址或需要登录的临时附件链接。

### 更新插件与切换规格
- **常规更新**：安装成功后客户端会记住下载直链，后续只需在歌源详情页末尾点击 **「更新插件」** 即可自动检查并升级到更高版本，原有歌源配置会保留。
- **切换规格**：如果想从「纯在线版」换成「合并版」或「纯本地版」，请在详情页使用 **「切换规格」** 并输入新规格对应的直链地址，确认后即可原地替换并更新记录的下载地址（无需先卸载，切换后若已登录需重新登录一次）。

---

## 开发者构建与发布参考

### 环境与本地构建
需要 **Node.js ≥ 18**，在项目根目录执行：

```powershell
# 安装依赖并运行单元测试
npm.cmd ci --ignore-scripts
npm.cmd test

# 生成测试签名私钥（仅在仓库外生成并妥善保管）
npx.cmd --no-install ktv-song-source keygen path\to\qa-key.pem

# 打包全部三种规格的测试插件（输出目录不可已存在）
npm.cmd run build:all -- path\to\qa-key.pem dist\qa-01

# 仅打包单一规格（可选 local / online / combined，默认 combined）
npm.cmd run build -- path\to\qa-key.pem dist\igeba-online.ktvsp online

# 校验插件包签名与内容
npx.cmd --no-install ktv-song-source verify dist\qa-01\igeba-local.ktvsp <公钥SHA256指纹>
```

### 正式发布与目录更新
- **本地正式签名**：使用发布者私钥生成正式包。此方式不需要把私钥上传至 GitHub：
  ```powershell
  npm.cmd run build:release -- path\to\publisher.pem dist\release-v1.0.0 v1.0.0
  ```
- **更新本地目录快照**（可选）：如需基于新的曲库快照重建 `src/assets/catalog.sqlite.gz`，可运行：
  ```powershell
  python src/export-catalog.py <参考数据库或快照文件> src/assets/catalog.sqlite.gz
  ```

### GitHub Actions 自动发布

`.github/workflows/plugin.yml` 在推送和 PR 时运行测试并打包三个 QA 版本。正式发布前，在 GitHub 的 `plugin-release` Environment 中将部署限制为可信的 `v*` 标签，并设置变量 `PLUGIN_DISTRIBUTION_APPROVED=true`。

- **推标签自动签名发布**：确认允许托管签名后，设置 Environment 变量 `PLUGIN_SIGNING_MODE=github` 和 Environment Secret `PLUGIN_SIGNING_KEY`（与 `release.json` 指纹匹配的 PEM 私钥）。推送 `v1.0.0` 后，工作流自动签名在线版、本地版和合并版，创建 Release 草稿，核验后发布。
- **本地签名后自动发布**：不设置 `PLUGIN_SIGNING_MODE`，将本地签好的三个 `.ktvsp` 上传至同名标签的 Release 草稿。若标签已经推送，上传后重跑工作流，再由工作流校验和发布。已有草稿时，工作流不会覆盖其附件。

私钥不要提交到仓库；更换发布者指纹会阻止已安装的旧签名插件原地升级。首个正式版本为 `v1.0.0`，以后使用递增的 `vMAJOR.MINOR.PATCH` 标签。

### 目录结构

```text
wusing-igeba/
├── .github/workflows/plugin.yml   # 自动测试与正式 Release 校验流程
├── src/
│   ├── manifest.json              # 插件清单、能力声明与歌手分类配置
│   ├── index.js                   # 搜索、歌手、榜单、取址与登录界面逻辑
│   ├── vocal-layouts.json         # 已确认曲目/声道原伴唱布局规则
│   ├── build.cjs                  # 多规格打包与签名脚本
│   ├── export-catalog.py          # 本地 SQLite 曲库快照导出脚本
│   ├── pilot.test.cjs             # 插件单元测试
│   └── assets/catalog.sqlite.gz   # 内置离线曲库快照（合并版/本地版使用）
├── release.json                   # 插件 ID、发布者指纹与发布包名映射
└── package.json                   # 依赖与构建脚本定义
```
