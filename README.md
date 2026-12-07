# 司机垫付费用报销

从 [司机报销需求-5W1H.md](司机报销需求-5W1H.md) 开始。项目提供本地登录、司机和财务入口、PostgreSQL、私有票据上传与预览，以及文字和票据识别。司机聊天、草稿与确认提交、历史记录、财务审核和付款登记是本次开发内容。

## 本地启动

准备 Deno 2.8 和 PostgreSQL 16。以下命令用 Docker Compose 启动数据库，全部从仓库根目录执行。

```sh
cp -n .env.local.example .env.local
docker compose up -d --wait postgres
deno task build
deno task start
```

打开 <http://127.0.0.1:8001/>。数据库迁移和测试账号会在启动时建立。已有本机 PostgreSQL 时，可创建专用空库，填入 `.env.local` 的 `DATABASE_URL`，跳过 Compose 命令。验证手机布局时，可用浏览器的设备模拟。

| 角色 | 用户名 | 本地测试密码 |
| --- | --- | --- |
| 司机 | `driver` | `driver-local` |
| 财务 | `finance` | `finance-local` |
| 第二位司机 | `driver2` | `driver2-local` |

在 `.env.local` 设置 `APP_SEED_SECOND_DRIVER=1` 后重启，可启用第二位司机。建议用不同浏览器会话测试各角色。数据库卷与 `.local-data/receipts` 分别保留数据库和上传原件。

## 验证模型识别

把老师提供的模型配置填入本机 `.env.local`，然后重启应用。该文件被 Git 忽略。

| 变量 | 填写内容 |
| --- | --- |
| `LLM_BASE_URL` | OpenAI 兼容接口基址，通常以 `/v1` 结尾 |
| `LLM_API_KEY` | 模型服务密钥 |
| `LLM_TEXT_MODEL` | 文本模型名 |
| `LLM_VISION_MODEL` | 支持图片输入的模型名 |

登录后进入「识别验证」。输入「昨天付了 180 元高速费」，检查费用类型、金额和对应日期。上传 [合成停车票](examples/parking-receipt-test.jpg)，检查停车费、15 元和 2026-12-07。模型缺少配置或调用失败时，识别接口返回 `{ "result": null }`，仍可启动应用和开发业务。

## 开发入口

| 位置 | 用途 |
| --- | --- |
| `frontend/src/DriverChat.tsx` | 司机报销聊天页面 |
| `frontend/src/Records.tsx` | 司机历史记录和财务后台 |
| `frontend/src/api.ts` | 浏览器请求，以及可直接调用的识别和附件函数 |
| `local/server.ts` | 接入报销业务 API |
| `backend/model.ts` | 可直接使用的识别逻辑 |
| `local/session.ts` | 登录账号和财务权限查询 |
| `local/migrations/` | 在这里追加报销业务表的 SQL 迁移 |

文字识别 `recognizeText(message, draft?)` 返回识别字段、回复和意图。票据识别 `recognizeReceipt(file)` 返回候选字段，浏览器会先把图片缩到识别接口允许的大小。字段金额使用整数分。原件上传 `uploadAttachment(file)` 返回附件 ID，业务代码用 ID 绑定报销单。现有附件预览只向上传者开放，财务查看已提交票据时，需要在报销流程里从有权查看的单据校验访问。

运行 `deno task check` 做 lint 和类型检查，运行 `deno test --allow-env backend/model_test.ts` 检查模型接口行为。代码协作约定见 [AGENTS.md](AGENTS.md)。
