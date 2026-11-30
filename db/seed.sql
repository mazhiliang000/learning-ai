-- 固定基准数据：两家途径企业（已写入云端数据库）
-- 使用 ON CONFLICT 保证重复执行不改变结果
INSERT INTO pathway_companies (company_name, short_name, role, remark)
VALUES ('宁夏蔚莱馨商贸有限公司', '蔚莱馨', '途径企业', '固定登记途径企业')
ON CONFLICT (company_name) DO NOTHING;

INSERT INTO pathway_companies (company_name, short_name, role, remark)
VALUES ('宁夏纬坤寰宸工贸有限公司', '纬坤寰宸', '途径企业', '固定登记途径企业')
ON CONFLICT (company_name) DO NOTHING;

-- 提示：往来单位、历史购销/发票/流水数据不在此处硬编码，
-- 按 data/templates/ 模板整理后经导入流程写入，真实金额不进入 Git。
