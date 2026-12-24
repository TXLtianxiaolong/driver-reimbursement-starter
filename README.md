# 本地 Web 应用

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

登录后展开页面底部「识别验证（开发工具）」可输入文本或选择图片。开发时可从 `frontend/src/api.ts` 调用 `recognizeText(message, instructions?)` 和 `recognizeImage(file, instructions?)`。默认结果为包含 `text` 的 JSON 对象。传入 `instructions` 可指定提取字段。缺少配置或调用失败时返回 `null`。报销页面本身的手动填写、上传、审核与付款流程不调用模型。

## 开发与检查

`frontend/src/` 是 React 前端，`local/server.ts` 是本地服务入口，`local/migrations/` 存放数据库迁移。

```sh
deno task check
deno task build
deno test --allow-env backend/model_test.ts
```

代码协作约定见 [AGENTS.md](AGENTS.md)。

## 报销 API 集成测试

将环境变量 `TEST_DATABASE_URL` 指向本机专用 PostgreSQL 测试库，测试账号需要创建 schema 的权限。在仓库根目录运行以下命令。

```sh
deno task build
deno run -A tests/reimbursement.integration.js
```

脚本使用随机 schema、临时附件目录和本机端口，结束时清理。整批回滚测试会故意让第二笔写入失败，预期服务端会输出一次 `PostgresError`。

## 报销浏览器端到端回归（阶段 4–6）

需要本机 Playwright 浏览器（已缓存 Chromium 时可直接运行），以及本机 `TEST_DATABASE_URL`：

```sh
deno task build
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable deno run -A tests/reimbursement.browser.ts
```

脚本通过 `playwright-core` 驱动真实 Chromium，使用随机 schema、临时附件和独立本机端口。司机 A、司机 B、财务分别登录，验证手动提交、重复提醒、并发冲突、驳回重提、付款、账号隔离、通知和时间线。聊天流程还覆盖图文冲突、逐笔核对、共享票据、组合筛选及识别失败后的手动补录。

测试通过应用的文字和图片识别接口调用本机模拟模型服务，不使用真实模型密钥。测试会模拟一次图片识别服务返回 503。结束时清理测试 schema 与临时文件，关键截图输出到 `test-results/stage56/`。
