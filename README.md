# 硅粒购销台账 · 版本与数据中枢

本仓库为硅粒购销居间业务建立可持续的云端存储与追踪机制，采用「代码版本化 + 结构化数据云端化 + 资料归档化」三层结构。

## 三层职责

| 层 | 载体 | 追踪内容 |
|---|---|---|
| 版本层 | GitHub 私有仓库 | 代码、配置、数据库结构、规则文档、模板 |
| 数据层 | WorkBuddy 云服务（PostgreSQL + RLS） | 采购/销售、往来单位、发票、银行流水、附件索引、变更审计 |
| 资料层 | 本地 `knowledge/` + WorkBuddy 资料库 | 合同、票面影像、对账单、口径说明等非结构化材料 |

## 目录

```
config/      云连接配置示例与本地配置（本地配置不入库）
db/          建表脚本、种子数据、迁移记录
data/        导出件（不入库）与导入模板（入库）
docs/        方案评估、版本规则、数据模型、资料库结构、补充信息清单
knowledge/   资料归档镜像目录
src/         业务代码（现有/后续 HTML 平台）
scripts/     同步与校验脚本
```

## 关键口径（不可人工覆盖）

- 结算金额 = 实际吨位 × 单价
- 未开票金额 = 已付金额 − 已开票金额

两项均由数据库生成列自动计算，详见 `docs/03-数据模型字段.md`。

## 云端环境

- 应用名称：硅粒购销台账
- 应用标识：`wbapp_rRXmOKex82p6nEnJJcrEwh`
- 连接参数模板：`config/cloud.example.json`
- 连接参数本机文件：`config/cloud.local.json`（已忽略）

## 远端状态

本地 `main` 分支基线提交已完成，远端地址已指向 GitHub 私有仓库 `mazhiliang000/silicon-ledger`。当前连接器缺少仓库创建权限（HTTP 403），远端仓库尚未建立、代码尚未推送。获得授权或提供已有空仓库地址后执行：

```bash
git push -u origin main
```

## 开始使用

1. 阅读 `docs/01-方案评估与架构.md` 与 `docs/02-版本与数据记录规则.md`。
2. 将 `config/cloud.example.json` 复制为 `config/cloud.local.json` 并填入连接参数。
3. 按 `data/templates/` 中的模板整理历史台账，再按 `docs/05-补充信息清单.md` 提供导入所需信息。
4. 所有结构变更先修改 `db/schema.sql`，再按 `db/migrations/README.md` 记录迁移。
