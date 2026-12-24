# 司机垫付费用报销

司机在手机上发送费用说明和票据照片，核对提取结果后提交。财务在电脑上审核，完成线下打款后手动标记已付款。支持高速费、停车费、油费和电费，每张报销单对应一笔费用，附一张 JPEG、PNG 或 WebP 票据照片，最大 10 MiB。

## 本地运行

准备 Deno 2.8 和 PostgreSQL 16。从仓库根目录在 PowerShell 执行。

```powershell
if (-not (Test-Path .env.local)) { Copy-Item .env.local.example .env.local }
docker compose up -d --wait postgres
deno task build
deno task start
```

打开 <http://127.0.0.1:8001/>。已有本机数据库时可设置 `DATABASE_URL`，跳过 Docker 命令。升级已有安装时，沿用数据库和 `APP_UPLOAD_DIR`，应用会自动应用增量迁移。

| 本地测试角色 | 用户名 | 密码 |
| --- | --- | --- |
| 司机 | `user` | `user-local` |
| 财务 | `admin` | `admin-local` |
| 第二位司机 | `user2` | `user2-local` |

在 `.env.local` 设置 `APP_SEED_SECOND_USER=1` 并重启后，本地可创建第二位测试司机。设置 `APP_SEED_TEST_ACCOUNTS=0` 可关闭全部测试账号。

## 百炼识别

在服务端 `.env.local` 配置 `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_TEXT_MODEL` 和 `LLM_VISION_MODEL`。示例使用百炼北京兼容接口、`qwen-plus` 和 `qwen3-vl-plus`。其他地域或业务空间应填入对应地址。模型服务会收到待识别的文本或图片。如果没有识别结果，司机仍可手动填写报销信息。[阿里云百炼视觉接口说明](https://www.alibabacloud.com/help/zh/model-studio/qwen-vl-compatible-with-openai)

## 本版业务规则

- 查重范围为同一司机的全部状态，按费用类型、费用日期、运单号和金额比对，排除正在修改的原单。
- 待审核和被拒绝的原单可修改。财务提交时校验单据版本，司机先保存后，财务必须刷新再决定。财务先通过审核后，司机的旧页面会收到更新提示。
- 财务日期筛选使用费用发生日期。审核结果、拒绝原因与付款状态通过司机的站内通知查看。
- 收款信息和线下打款由财务现有流程负责。系统保存操作人、状态和处理时间。

## 公司环境

接入公司身份源需要公司提供登录协议、账号标识和财务授权映射。当前会话使用本地账号。在与公司身份系统联调前，可用本地角色验证业务流程。

手机跨设备访问时，将应用部署在 HTTPS 反向代理后，设置 `APP_PUBLIC_ORIGIN` 为 HTTPS 域名（末尾不带斜杠），代理转发到本机服务并保留原始 `Host` 请求头。配置该变量后自动跳过测试账号初始化。部署使用独立数据库，避免复用已有测试账号的数据库。代理应允许上传最大 10 MiB 的请求正文。

```powershell
deno task check
deno task build
deno test --allow-env backend/model_test.ts
```
