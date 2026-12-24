# 司机运输报销演示系统（本地 Web 应用）

## 本地启动

准备 Deno 2.8+ 和 PostgreSQL 16。从仓库根目录（`driver-reimbursement-starter/`）执行。

```sh
cp -n .env.local.example .env.local
docker compose up -d --wait postgres
```

如需验证多司机隔离与双司机 7 单基准，必须在**首次启动空库前**在 `.env.local` 设置 `APP_SEED_SECOND_USER=1`（若首启未开启，第二司机样例会归入 `user`，后补账号不会自动重分配）。

随后按顺序构建前端并启动服务：

```sh
deno task build
deno task start
```

> **注意**：`local/server.ts` 启动时读取构建产物 `local-dist/assets/app.js` 与 `frontend/index.html`。每次修改前端源码后必须先重新执行 `deno task build`，再重启 `deno task start` 才会生效。

打开 <http://127.0.0.1:8001/>。应用启动时自动执行数据库迁移、创建测试账号，并在报销表为空时预置 7 条演示单据与 6 张模拟票据。已有本机数据库时，填写 `DATABASE_URL` 即可复用；做自动化验收或现场演练时，请指向独立的测试数据库和独立的 `APP_UPLOAD_DIR`，避免污染演示库。

| 测试账号 | 密码 | 角色 | 说明 |
| --- | --- | --- | --- |
| `user` | `user-local` | 司机 | 预置 5 单（4 张票据），非草稿合计 ¥ 2,269.50 |
| `user2` | `user2-local` | 司机 | 开启 `APP_SEED_SECOND_USER=1` 后生效，预置 2 单（2 张票据），合计 ¥ 588.00 |
| `admin` | `admin-local` | 财务 | 可审 6 条非草稿单据（6 张票据），合计 ¥ 2,857.50 |

## 模型配置

在 `.env.local` 填写以下变量，然后重启应用。

| 变量 | 用途 |
| --- | --- |
| `LLM_BASE_URL` | OpenAI 兼容接口基址，通常以 `/v1` 结尾 |
| `LLM_API_KEY` | 模型服务密钥 |
| `LLM_TEXT_MODEL` | 文本模型名 |
| `LLM_VISION_MODEL` | 支持图片输入的模型名 |

登录后可在顶部「AI 识别调试」标签页输入文本或选择图片测试识别，或在司机端「拍照 / 新建报销单」弹窗中使用图片识票与一句话填单。缺少配置、超时或调用失败时接口返回 `200 {"result":null}`，表单提示手动填写并保留已上传票据。

## 开发、测试与验收脚本

`frontend/src/` 是 React 前端（含双端工作台、自动同步 Hook 与 AI 填单弹窗），`local/server.ts` 是本地服务入口，`local/migrations/` 存放数据库迁移，`testdata/acceptance_data_tool.ts` 提供测试样本生成与接口验收工具。

```sh
# 静态检查、构建与单元测试
deno task check
deno task build
deno test --allow-env

# 生成测试小票图片（写入 testdata/receipts/）
deno run --allow-env --allow-read --allow-write --allow-ffi testdata/acceptance_data_tool.ts --generate-receipts

# 只读基准核对（不写入业务数据，可安全在演示库复核 7 单 6 票据基准）
deno run --allow-env --allow-net --allow-read testdata/acceptance_data_tool.ts --check-baseline --origin=http://127.0.0.1:8001

# 完整接口验收（请在独立测试库运行；前置不符或基准已变动时在写入前非零退出）
deno run --allow-env --allow-net --allow-read --allow-ffi testdata/acceptance_data_tool.ts --full-acceptance --origin=http://127.0.0.1:8001

# 普通冒烟验收（遇到缺失条件时明确列出跳过项，不会误报全部通过）
deno run --allow-env --allow-net --allow-read --allow-ffi testdata/acceptance_data_tool.ts --smoke-api --origin=http://127.0.0.1:8001
```

> **数据留存说明**：完整验收与冒烟脚本中的已通过/已打款主单及并发审计记录会按业务规则保留在数据库中，不会自动删除；因此写入型验收与现场演练务必使用独立的测试库与附件目录。金额接口同时对字符串与 JSON 数字校验精度，超过两位小数（如 `12.345`）均返回 `400`。

代码协作约定见 [AGENTS.md](AGENTS.md)，完整验收标准见 [ACCEPTANCE_PLAN.md](ACCEPTANCE_PLAN.md)。
