# 司机垫付费用报销

司机在手机端通过聊天发送费用描述和凭证照片，系统自动识别并回填费用类型、金额、费用日期、报销人、车牌号和运单号；司机核对补齐后提交，财务在电脑端按待审核、审核未通过、待付款、已付款分类审核、查看票据并在线下打款后标记已付款。审核通过、审核不通过（含原因）和已付款时，司机收到站内通知。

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

## 角色与使用

- 司机（`user` / `user2`）：登录后进入聊天面板，发送费用描述或凭证照片，助手识别后生成核对卡片，补齐必填项并确认提交；顶部「记录」查看本人记录、修改或重新提交，顶部「通知」查看审核与付款通知，新通知也会实时出现在聊天中。
- 财务（`admin`）：登录后在「财务审核工作台」查看全部司机的报销单，按司机、费用类型和费用日期筛选；审核不通过必须填写拒绝原因，线下打款后手动标记已付款。

## 模型配置

在 `.env.local` 填写以下变量，然后重启应用。示例默认接入阿里云百炼（DashScope）OpenAI 兼容接口：`LLM_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1`，文本模型 `qwen-plus`，多模态模型 `qwen3-vl-plus`。

| 变量 | 用途 |
| --- | --- |
| `LLM_BASE_URL` | OpenAI 兼容接口基址，通常以 `/v1` 结尾 |
| `LLM_API_KEY` | 模型服务密钥 |
| `LLM_TEXT_MODEL` | 文本模型名 |
| `LLM_VISION_MODEL` | 支持图片输入的模型名 |

登录后可在「识别验证」输入文本或选择图片。开发时可从 `frontend/src/api.ts` 调用 `recognizeText(message, instructions?)` 和 `recognizeImage(file, instructions?)`。默认结果为包含 `text` 的 JSON 对象。传入 `instructions` 可指定提取字段。缺少配置或调用失败时返回 `null`。

## 开发与检查

`frontend/src/` 是 React 前端，`local/server.ts` 是本地服务入口，`local/migrations/` 存放数据库迁移。

```sh
deno task check
deno task build
deno test --allow-env backend/model_test.ts backend/reimbursement_test.ts
```

代码协作约定见 [AGENTS.md](AGENTS.md)。
