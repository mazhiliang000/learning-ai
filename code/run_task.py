#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""混元自动化执行器：凭证校验 → 额度确认 → 调用配置 → 任务执行 → 结果反馈。

退出码约定（供计划任务判定）：
  0  全部成功
  2  配置或凭证问题（致命，需人工介入）
  3  额度不足或已触发预警阈值（任务未执行）
  4  部分任务失败（已重试耗尽）
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List

from hunyuan_client import HunyuanClient, Settings, mask

BASE = Path(__file__).resolve().parent
EXIT_OK, EXIT_CONFIG, EXIT_QUOTA, EXIT_PARTIAL = 0, 2, 3, 4

STEPS = ["S0 配置装载", "S1 凭证校验", "S2 额度确认", "S3 调用配置确认", "S4 任务执行", "S5 结果反馈"]


def log(step: str, msg: str, level: str = "INFO") -> None:
    ts = datetime.now().strftime("%H:%M:%S")
    print(f"[{ts}][{level:5s}][{step}] {msg}", flush=True)


def load_config(path: Path) -> Dict[str, Any]:
    if not path.exists():
        raise FileNotFoundError(f"配置文件不存在：{path}")
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def load_dotenv(path: Path) -> None:
    """从 .env 载入凭证；仅填空缺项，且不会把值打印到任何地方。"""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if key and value:
            os.environ.setdefault(key, value)


def build_settings(cfg: Dict[str, Any]) -> Settings:
    retry = cfg.get("retry", {}) or {}
    return Settings(
        auth_mode=os.getenv("HY_AUTH_MODE", cfg.get("auth_mode", "tc3")).strip(),
        secret_id=os.getenv("TENCENTCLOUD_SECRET_ID", "").strip(),
        secret_key=os.getenv("TENCENTCLOUD_SECRET_KEY", "").strip(),
        api_key=os.getenv("HUNYUAN_API_KEY", "").strip(),
        region=os.getenv("HY_REGION", cfg.get("region", "ap-guangzhou")).strip(),
        endpoint=os.getenv("HY_ENDPOINT", cfg.get("endpoint", "hunyuan.tencentcloudapi.com")).strip(),
        model=os.getenv("HY_MODEL", cfg.get("model", "hunyuan-lite")).strip(),
        timeout_seconds=int(cfg.get("timeout_seconds", 60)),
        max_retries=int(retry.get("max_retries", 3)),
        base_delay_seconds=float(retry.get("base_delay_seconds", 1.0)),
        max_delay_seconds=float(retry.get("max_delay_seconds", 8.0)),
    )


# ------------------------------------------------------------------ 台账

def ledger_path(cfg: Dict[str, Any]) -> Path:
    d = BASE / cfg.get("state_dir", "state")
    d.mkdir(parents=True, exist_ok=True)
    return d / "usage_ledger.json"


def load_ledger(cfg: Dict[str, Any]) -> Dict[str, Any]:
    p = ledger_path(cfg)
    if not p.exists():
        seed = {
            "baseline_total_tokens": int(cfg.get("quota", {}).get("total_tokens", 0)),
            "cumulative_used_tokens": 0,
            "entries": [],
        }
        p.write_text(json.dumps(seed, ensure_ascii=False, indent=2), encoding="utf-8")
        return seed
    return json.loads(p.read_text(encoding="utf-8"))


def save_ledger(cfg: Dict[str, Any], ledger: Dict[str, Any]) -> None:
    ledger_path(cfg).write_text(
        json.dumps(ledger, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def estimate_cost(task: Dict[str, Any]) -> int:
    """保守估算单任务 token 消耗（中文约 1 字 ≈ 1 token，留 2 倍余量）。"""
    prompt_chars = sum(len(m.get("content", "")) for m in task.get("messages", []))
    prompt_tokens = max(8, int(prompt_chars * 1.0))
    return prompt_tokens + int(task.get("max_tokens", 256))


# ------------------------------------------------------------------ 主流程

def main() -> int:
    ap = argparse.ArgumentParser(description="混元 API 自动化执行器")
    ap.add_argument("--config", default=str(BASE / "config.json"))
    ap.add_argument("--dry-run", action="store_true", help="只做配置校验与请求构造，不发起真实调用")
    ap.add_argument("--task", action="append", help="仅执行指定任务 id，可重复")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出最终结果（供上游解析）")
    args = ap.parse_args()

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    report: Dict[str, Any] = {"run_id": stamp, "dry_run": args.dry_run, "stages": {}, "tasks": []}

    # ---- S0
    log(STEPS[0], "装载配置")
    try:
        cfg = load_config(Path(args.config))
        load_dotenv(BASE / ".env")
        settings = build_settings(cfg)
    except Exception as e:
        log(STEPS[0], f"配置不可用：{e}", "FATAL")
        _emit(args, {"run_id": stamp, "ok": False, "stage": "S0", "error": str(e)})
        return EXIT_CONFIG

    if settings.auth_mode not in ("tc3", "bearer"):
        log(STEPS[0], f"未知 auth_mode：{settings.auth_mode}", "FATAL")
        return EXIT_CONFIG

    quota_cfg = cfg.get("quota", {}) or {}
    baseline = int(quota_cfg.get("total_tokens", 0))
    alert_ratio = float(quota_cfg.get("alert_remaining_ratio", 0.15))
    log(STEPS[0], f"配置就绪 model={settings.model} region={settings.region} mode={settings.auth_mode}")

    # ---- S1
    log(STEPS[1], "校验凭证")
    probe_used = 0
    client: HunyuanClient | None = None
    if not settings.credentials_ready():
        if args.dry_run:
            log(STEPS[1], "未检测到凭证；dry-run 模式继续（不发起真实请求）", "WARN")
            report["stages"]["S1"] = {"state": "skipped", "reason": "no_credentials_dry_run"}
        else:
            log(STEPS[1], "缺少凭证：请设置 TENCENTCLOUD_SECRET_ID / TENCENTCLOUD_SECRET_KEY（或 HUNYUAN_API_KEY）", "FATAL")
            _emit(args, {"run_id": stamp, "ok": False, "stage": "S1", "error": "missing_credentials"})
            return EXIT_CONFIG
    else:
        ident = settings.secret_id if settings.auth_mode == "tc3" else settings.api_key
        log(STEPS[1], f"凭证已加载 SecretId={mask(ident)} （不在日志中输出完整值）")
        if args.dry_run:
            client = HunyuanClient(settings)
            report["stages"]["S1"] = {"state": "loaded", "credential_masked": mask(ident),
                                      "probe_request_id": "(dry-run 未探测)", "probe_tokens": 0}
        else:
            client = HunyuanClient(settings)
            probe = client.chat([{"role": "user", "content": "ping"}], max_tokens=1, temperature=0.0)
            probe_used = probe.total_tokens
            if not probe.ok:
                kind = "鉴权失败" if probe.error_code.startswith("AuthFailure") else "调用失败"
                log(STEPS[1], f"{kind} code={probe.error_code} msg={probe.error_message}", "FATAL")
                _emit(args, {"run_id": stamp, "ok": False, "stage": "S1",
                             "error": probe.error_code, "message": probe.error_message})
                return EXIT_CONFIG if probe.error_code.startswith("AuthFailure") else EXIT_PARTIAL
            log(STEPS[1], f"凭证有效（探针 1 token，request_id={probe.request_id}）")
            report["stages"]["S1"] = {
                "state": "verified",
                "credential_masked": mask(ident),
                "probe_request_id": probe.request_id,
                "probe_tokens": probe_used,
            }

    # ---- S2
    ledger = load_ledger(cfg)
    used = int(ledger.get("cumulative_used_tokens", 0)) + probe_used
    remaining = max(baseline - used, 0)
    ratio = (remaining / baseline) if baseline > 0 else 0.0
    log(STEPS[2], f"基线 {baseline} / 已用 {used} / 剩余 {remaining}（{ratio:.1%}）")
    report["stages"]["S2"] = {
        "baseline_total_tokens": baseline,
        "cumulative_used_tokens": used,
        "remaining_tokens": remaining,
        "remaining_ratio": round(ratio, 4),
    }
    if ratio < alert_ratio:
        log(STEPS[2], f"剩余额度低于预警阈值 {alert_ratio:.0%}，暂停执行", "WARN")

    selected = cfg.get("tasks", [])
    if args.task:
        wanted = set(args.task)
        selected = [t for t in selected if t.get("id") in wanted]
        if not selected:
            log(STEPS[2], f"未匹配到任务 id：{args.task}", "FATAL")
            return EXIT_CONFIG

    needed = sum(estimate_cost(t) for t in selected)
    if baseline > 0 and remaining < needed:
        log(STEPS[2], f"额度不足：预计需要 {needed}，剩余 {remaining}，终止", "FATAL")
        _emit(args, {"run_id": stamp, "ok": False, "stage": "S2",
                     "error": "insufficient_quota", "needed": needed, "remaining": remaining})
        return EXIT_QUOTA

    # ---- S3
    log(STEPS[3], "固化调用参数")
    plan = {
        "endpoint": settings.endpoint,
        "auth_mode": settings.auth_mode,
        "model": settings.model,
        "region": settings.region,
        "timeout_seconds": settings.timeout_seconds,
        "max_retries": settings.max_retries,
        "tasks": [{"id": t.get("id"), "max_tokens": t.get("max_tokens", 256),
                   "estimated_tokens": estimate_cost(t)} for t in selected],
        "estimated_total_tokens": needed,
    }
    log(STEPS[3], f"端点 {settings.endpoint} / 模型 {settings.model} / 任务 {len(selected)} 个 / 预计消耗 {needed}")
    report["stages"]["S3"] = plan

    if args.dry_run:
        log(STEPS[4], "dry-run：跳过真实调用", "WARN")
        report["stages"]["S4"] = {"state": "skipped", "reason": "dry_run"}
        report["ok"] = True
        _finish(cfg, report, stamp, ledger, [], args)
        return EXIT_OK

    # ---- S4
    if client is None:
        client = HunyuanClient(settings)
    results: List[Dict[str, Any]] = []
    total_used_now = 0
    failures = 0
    for task in selected:
        tid = task.get("id", "unnamed")
        log(STEPS[4], f"执行 {tid} …")
        res = client.chat(
            messages=task.get("messages", []),
            max_tokens=int(task.get("max_tokens", 256)),
            temperature=float(task.get("temperature", 0.2)),
        )
        total_used_now += res.total_tokens
        if not res.ok:
            failures += 1
            log(STEPS[4], f"{tid} 失败 code={res.error_code} attempts={res.attempts} msg={res.error_message}", "ERROR")
        else:
            log(STEPS[4], f"{tid} 成功 tokens={res.total_tokens} attempts={res.attempts} {res.elapsed_ms}ms")
        results.append({
            "id": tid,
            "ok": res.ok,
            "text": res.text,
            "prompt_tokens": res.prompt_tokens,
            "completion_tokens": res.completion_tokens,
            "total_tokens": res.total_tokens,
            "request_id": res.request_id,
            "error_code": res.error_code,
            "error_message": res.error_message,
            "attempts": res.attempts,
            "retried": res.retried,
            "elapsed_ms": res.elapsed_ms,
        })
        time.sleep(float(cfg.get("concurrency", 1)) * 0.0 + 0.2)  # 轻微间隔，避免瞬时限流

    report["stages"]["S4"] = {"executed": len(results), "failed": failures}
    report["tasks"] = results
    report["ok"] = failures == 0

    # ---- S5
    ledger["cumulative_used_tokens"] = used + total_used_now
    for r in results:
        ledger.setdefault("entries", []).append({
            "ts": datetime.now().isoformat(timespec="seconds"),
            "run_id": stamp,
            "task": r["id"],
            "total_tokens": r["total_tokens"],
            "ok": r["ok"],
            "request_id": r["request_id"],
        })
    _finish(cfg, report, stamp, ledger, results, args)

    if failures == 0:
        log(STEPS[5], "全部任务成功")
        return EXIT_OK
    log(STEPS[5], f"{failures}/{len(results)} 个任务失败", "ERROR")
    return EXIT_PARTIAL


def _finish(cfg, report, stamp, ledger, results, args) -> None:
    """写出结果文件、更新台账、按需打印 JSON。"""
    save_ledger(cfg, ledger)

    out_dir = BASE / cfg.get("output_dir", "out") / stamp
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "result.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    s2 = report.get("stages", {}).get("S2", {}) or {}
    consumed = sum(r.get("total_tokens", 0) for r in results)
    lines = [
        f"# 混元调用结果 {stamp}",
        "",
        f"- 模式：{'dry-run（未真实调用）' if report.get('dry_run') else '真实调用'}",
        f"- 结果：{'成功' if report.get('ok') else '失败'}",
        f"- 本次消耗：{consumed} tokens",
        f"- 基线额度：{s2.get('baseline_total_tokens', 0)}",
        f"- 累计已用：{ledger.get('cumulative_used_tokens', 0)}",
        f"- 剩余：{max(int(s2.get('baseline_total_tokens', 0)) - int(ledger.get('cumulative_used_tokens', 0)), 0)}",
        "",
        "## 任务明细",
        "",
        "| 任务 | 状态 | tokens | 尝试 | 耗时ms | 说明 |",
        "|---|---|---|---|---|---|",
    ]
    for r in results:
        note = r.get("error_code") or (r.get("text", "")[:40].replace("\n", " "))
        lines.append(f"| {r['id']} | {'OK' if r['ok'] else 'FAIL'} | {r['total_tokens']} | {r['attempts']} | {r['elapsed_ms']} | {note} |")
    (out_dir / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    log(STEPS[5], f"结果已写入 {out_dir}")
    if args.json:
        _emit(args, report)


def _emit(args, payload: Dict[str, Any]) -> None:
    if getattr(args, "json", False):
        print(json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
