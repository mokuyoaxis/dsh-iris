# 发布与确认

从源码仓库运行发布工具。推送 `v<package.json version>` 标签会触发 [Release 工作流](https://github.com/mokuyoaxis/dsh-iris/blob/main/.github/workflows/release.yml)。本机准备候选和测试不会推送标签或发起发布。`alpha`、`beta`、`rc` 分别使用同名 npm 渠道与 GitHub 预发布，稳定版才更新 `latest`。

## 0.4.x 日期版号

自 2027 年 1 月 1 日起，这项规则仅适用于 Iris `0.4.x`。发行说明展示四位月日 `MMDD`。npm 使用符合 SemVer 的数字补丁号，去掉 `MMDD` 开头的零，保留中间和末尾的零。Git 标签在 npm 版本前加 `v`。

| 发行日期示例 | 日期版号 | npm 版本 | Git 标签 |
| --- | --- | --- | --- |
| 1 月 1 日 | `0.4.0101` | `0.4.101` | `v0.4.101` |
| 9 月 10 日 | `0.4.0910` | `0.4.910` | `v0.4.910` |
| 10 月 1 日 | `0.4.1001` | `0.4.1001` | `v0.4.1001` |

`package.json`、锁文件中的项目版本、`lib/client.js` 的 `IRIS_CLIENT_VERSION`、安装命令和发行说明文件名均使用 npm 版本。以第一行为例，`scripts/release-notes.mjs` 读取 `docs/releases/0.4.101.md`，或在 [CHANGELOG](../CHANGELOG.md) 中查找 `## [0.4.101]`。已有的 `0.4.0` 和 DSH 宿主版本保持原样。

发行前核对新版本高于上一正式版，并确认 npm 版本和 Git 标签尚未占用。月日不含年份，同日再次发版或跨年时可能重复或倒序，遇到这种情况先单独确定版本号。

## 两个任务

`release` 检查凭据、安装锁定依赖、执行完整测试并打包，绑定准确版本、Git提交、文件名、大小、SHA-256与npm SHA-512 integrity。它创建带归档及 `iris-release-package.json` 的GitHub草稿，先上传 `npm-upload-intent.json`，npm接受后保存 `npm-upload-accepted.json`，再公布Release。附件使用独立名称且不覆盖；草稿阶段完成回执，兼容公开发行不可变的仓库设置。

`verify-publication` 从上游任务输出取得同一清单，只读核对准确版本、integrity与dist-tag。总预算10分钟，间隔最多10秒，每次npm查询的fetch预算15秒且禁止内部重试，外部进程期限不超过剩余总预算。404、渠道延迟和暂时网络错误可以等待；认证失败、无效响应或版本/摘要不符立即失败。12分钟任务期限包含Node准备与报告上传，不扩大查询预算。

GitHub允许[重跑失败或指定任务](https://docs.github.com/en/actions/how-tos/manage-workflow-runs)。只有确认失败时，重跑该确认任务即可；它不重新安装依赖、执行测试、打包或上传。任务之间传递[输出](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/pass-job-outputs)，确认不需要npm发布凭据。

## 上传中断与重跑

- 注册表已有相同版本和integrity：沿原清单接回；有草稿时补接受证据并公布，不再次上传。
- 有相同清单的接受回执，但注册表暂不可见：不再次上传，继续只读确认。
- 只有上传意图，注册表也不可见：返回 `IRIS_RELEASE_SUBMISSION_UNKNOWN`，保留草稿和附件；稍后核对原版本。若后来出现匹配版本，重跑原发布任务可按注册表证据接回。持续不可见时须人工核对原上传结果，不自动抹掉意图或换包再传。
- 已有清单、回执或归档不符，或公开Release缺少必要记录：明确失败，保留原证据，不覆盖附件或npm版本。

`gh release upload --clobber` 会先删除原附件，见[官方命令说明](https://cli.github.com/manual/gh_release_upload)。本流程不用该选项，也不把查询失败一律解释为版本不存在。每次尝试另存工作流artifact，确认失败和上传结果分开报告。

## 验证边界

`tests/release-publication.mjs` 使用受控命令和虚拟时间覆盖延迟、超时、认证/网络失败、摘要不符、回执失败与受理未知。`tests/release-publication-cli.mjs` 在POSIX运行实际工作流Shell及prepare/publish/verify CLI，仅替换外部gh/npm命令与本地提交查询；Windows仍运行独立的元数据和发布状态测试。模拟不证明GitHub编排、真实OIDC、npm Token、注册表可见性或平台CI已成功。

候选还需同一源码的完整测试、实际 npm 归档消费者与公共类型、Chromium 十组场景（总览、凭据、视频、调度、视觉、视觉定位、摘要、本地工具、0.3.3/0.3.5/0.3.6/0.4 全链路与作品库跨页搜索、创作与提示词编辑），以及最终提交的 Ubuntu/Windows 最低/当前 Node 22 CI。真实账号/GPU 另列，不拿旧发行或受控服务结果代替。本页流程从 0.3.0-beta.2 使用，历史实发结果见 [0.3.0](releases/0.3.0.md) 至 [0.3.10](releases/0.3.10.md) 及 0.4 预发布说明。`0.4.0` 发布时还用同一归档复验了 9 版 DSH 宿主矩阵（`0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.5`、`0.4.0-alpha.1`–`alpha.3`、`0.4.0-rc.1`–`rc.2` 与 `0.4.1-alpha.1`），范围见 [0.4.0 发行说明](releases/0.4.0.md)、[支持范围](BETA_SCOPE.md) 与 [0.4 升级指南](UPGRADING_0.4.md)。

正式版的元数据应为 `NPM_DIST_TAG=latest`、`RELEASE_PRERELEASE=false`。本地准备、测试或 main 推送均不代表已发布；正式 tag 需绑定通过检查的准确提交。推 tag 前重新核对远端版本/tag、归档与授权，推 tag 后核对独立发布确认及同一包的 integrity，不把旧版本的渠道/归档当作新版本证据。
