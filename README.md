# 行程账本 · 司机费用报销

本机请看 [DEMO.md](DEMO.md)，运行 start-demo.cmd。以下为独立 PostgreSQL 部署说明。

## 本地启动

准备 Deno 2.8 和 PostgreSQL 16。从仓库根目录执行。

```sh
cp -n .env.local.example .env.local
docker compose up -d --wait postgres
deno task build
deno task start
```

打开 <http://127.0.0.1:8001/>。应用启动时执行数据库迁移并创建测试账号。已有本机数据库时，填写 `DATABASE_URL` 并继续使用现有数据库服务。升级已有安装时，保留原来的数据库地址和 `APP_UPLOAD_DIR`，即可继续使用已有账号和文件。

| 测试账号 | 密码 |
| --- | --- |
| `user` | `user-local` |
| `admin` | `admin-local` |
| `user2` | `user2-local` |

在 `.env.local` 设置 `APP_SEED_SECOND_USER=1` 并重启后，可使用 `user2`。

## 模型配置

在 `.env.local` 填写以下变量，然后重启应用。

| 变量 | 用途 |
| --- | --- |
| `LLM_BASE_URL` | OpenAI 兼容接口基址，通常以 `/v1` 结尾 |
| `LLM_API_KEY` | 模型服务密钥 |
| `LLM_TEXT_MODEL` | 文本模型名 |
| `LLM_VISION_MODEL` | 支持图片输入的模型名 |

司机登录后直接填写表单，上传票据即可自动识别。开发时可从 `frontend/src/api.ts` 调用 `recognizeText(message, instructions?)` 和 `recognizeImage(file, instructions?)`。默认结果为包含 `text` 的 JSON 对象。传入 `instructions` 可指定提取字段。缺少配置或调用失败时返回 `null`。

## 开发与检查

`frontend/src/` 是 React 前端，`local/server.ts` 是本地服务入口，`local/migrations/` 存放数据库迁移。

```sh
deno task check
deno task build
deno test --allow-env backend/model_test.ts
```

代码协作约定见 [AGENTS.md](AGENTS.md)。
