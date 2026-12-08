-- 硅粒购销台账 · 数据库结构
-- 目标环境：WorkBuddy 云服务 PostgreSQL（应用 wbapp_rRXmOKex82p6nEnJJcrEwh）
-- 执行方式：每条语句单独执行；结构变更通过 db/migrations/ 记录版本。
-- owner_id 由服务端 auth.uid() 填充，客户端不得提交，RLS 强制按 owner 隔离。

-- 1. 途径企业字典（公共只读，固定基准数据）
CREATE TABLE IF NOT EXISTS pathway_companies (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_name TEXT NOT NULL UNIQUE,
  short_name TEXT,
  unified_social_credit_code TEXT,
  role TEXT NOT NULL DEFAULT '途径企业',
  is_active BOOLEAN NOT NULL DEFAULT true,
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE pathway_companies IS '固定途径企业字典，公共只读，仅运维通过迁移写入';

-- 2. 往来单位（供应商/客户）
CREATE TABLE IF NOT EXISTS counterparties (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('供应商','客户','其他')),
  contact_person TEXT,
  phone TEXT,
  tax_no TEXT,
  bank_account TEXT,
  address TEXT,
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name),
  UNIQUE (id, owner_id)
);
COMMENT ON TABLE counterparties IS '往来单位主数据，按 owner 隔离';

-- 3. 购销台账（采购/销售同表，以 direction 区分）
-- 结算金额 = 实际吨位 × 单价；未开票金额 = 已付金额 − 已开票金额（生成列，不可人工覆盖）
CREATE TABLE IF NOT EXISTS trade_records (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  direction TEXT NOT NULL CHECK (direction IN ('采购','销售')),
  doc_no TEXT NOT NULL,
  biz_date DATE NOT NULL,
  counterparty_id BIGINT,
  pathway_company_id BIGINT REFERENCES pathway_companies(id),
  product_name TEXT NOT NULL DEFAULT '硅粒',
  contract_tons NUMERIC(18,4),
  actual_tons NUMERIC(18,4) NOT NULL DEFAULT 0,
  unit_price NUMERIC(18,4) NOT NULL DEFAULT 0,
  settlement_amount NUMERIC(18,2) GENERATED ALWAYS AS (ROUND(actual_tons * unit_price, 2)) STORED,
  paid_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  invoiced_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  uninvoiced_amount NUMERIC(18,2) GENERATED ALWAYS AS (ROUND(paid_amount - invoiced_amount, 2)) STORED,
  status TEXT NOT NULL DEFAULT '执行中',
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, direction, doc_no),
  UNIQUE (id, owner_id),
  FOREIGN KEY (counterparty_id, owner_id) REFERENCES counterparties (id, owner_id)
);
COMMENT ON TABLE trade_records IS '采购与销售台账；两项金额为生成列，保证口径一致';

-- 4. 发票记录
CREATE TABLE IF NOT EXISTS invoices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  invoice_no TEXT NOT NULL,
  invoice_code TEXT,
  invoice_date DATE NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('进项','销项')),
  seller_name TEXT,
  buyer_name TEXT,
  amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(18,2) GENERATED ALWAYS AS (ROUND(amount + tax_amount, 2)) STORED,
  trade_id BIGINT,
  pathway_company_id BIGINT REFERENCES pathway_companies(id),
  status TEXT NOT NULL DEFAULT '已开具',
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, invoice_no)
);
COMMENT ON TABLE invoices IS '进项/销项发票记录，价税合计为生成列';

-- 5. 银行流水
CREATE TABLE IF NOT EXISTS bank_transactions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  txn_date DATE NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('收','付')),
  amount NUMERIC(18,2) NOT NULL,
  own_account TEXT,
  counterparty_name TEXT,
  summary TEXT,
  trade_id BIGINT,
  pathway_company_id BIGINT REFERENCES pathway_companies(id),
  match_status TEXT NOT NULL DEFAULT '未匹配',
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE bank_transactions IS '银行收付流水，可与购销记录关联对账';

-- 6. 附件索引（文件本体存云服务存储，库内仅存索引）
CREATE TABLE IF NOT EXISTS attachments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  file_name TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT,
  file_size BIGINT,
  sha256 TEXT,
  related_type TEXT,
  related_id BIGINT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE attachments IS '发票影像、合同、回单等文件的索引，不存二进制内容';

-- 7. 数据变更审计（只增不改不删）
CREATE TABLE IF NOT EXISTS record_changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  table_name TEXT NOT NULL,
  record_id BIGINT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('INSERT','UPDATE','DELETE')),
  changes JSONB,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE record_changes IS '追加式数据变更日志，记录字段前后值';

-- RLS 与授权：两道门必须同时满足
ALTER TABLE pathway_companies ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.pathway_companies TO authenticated, anon;
DROP POLICY IF EXISTS p_pathway_companies_read ON pathway_companies;
CREATE POLICY p_pathway_companies_read ON pathway_companies FOR SELECT TO authenticated, anon USING (true);

ALTER TABLE counterparties ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.counterparties TO authenticated, anon;
DROP POLICY IF EXISTS p_counterparties_owner_all ON counterparties;
CREATE POLICY p_counterparties_owner_all ON counterparties FOR ALL TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

ALTER TABLE trade_records ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trade_records TO authenticated, anon;
DROP POLICY IF EXISTS p_trade_records_owner_all ON trade_records;
CREATE POLICY p_trade_records_owner_all ON trade_records FOR ALL TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.invoices TO authenticated, anon;
DROP POLICY IF EXISTS p_invoices_owner_all ON invoices;
CREATE POLICY p_invoices_owner_all ON invoices FOR ALL TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

ALTER TABLE bank_transactions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bank_transactions TO authenticated, anon;
DROP POLICY IF EXISTS p_bank_transactions_owner_all ON bank_transactions;
CREATE POLICY p_bank_transactions_owner_all ON bank_transactions FOR ALL TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.attachments TO authenticated, anon;
DROP POLICY IF EXISTS p_attachments_owner_all ON attachments;
CREATE POLICY p_attachments_owner_all ON attachments FOR ALL TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

ALTER TABLE record_changes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.record_changes TO authenticated, anon;
DROP POLICY IF EXISTS p_record_changes_select ON record_changes;
CREATE POLICY p_record_changes_select ON record_changes FOR SELECT TO authenticated, anon USING (owner_id = auth.uid());
DROP POLICY IF EXISTS p_record_changes_insert ON record_changes;
CREATE POLICY p_record_changes_insert ON record_changes FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());
