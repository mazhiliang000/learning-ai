#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""混元大模型 API 客户端（零第三方依赖，仅标准库）。

支持两种鉴权模式：
  1) tc3    —— 腾讯云 API 3.0 签名 TC3-HMAC-SHA256（子账号 SecretId / SecretKey）
  2) bearer —— 混元 OpenAI 兼容接口（Bearer API Key）

设计约束：
  * 密钥只从环境变量读取，绝不写入磁盘、日志或异常信息。
  * 错误分为「可重试」与「致命」两类，致命错误立即终止，不进入重试循环。
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import random
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

# ---------------------------------------------------------------- 错误分类

# 可重试：限流 / 服务端抖动 / 网络层超时
RETRYABLE_CODES = {
    "RequestLimitExceeded",
    "RequestLimitExceeded.CidTokenLimitExceeded",
    "InternalError",
    "ServiceUnavailable",
}

# 致命：鉴权、权限、参数、额度耗尽 —— 重试无意义且可能放大损失
FATAL_PREFIXES = (
    "AuthFailure",
    "UnauthorizedOperation",
    "InvalidParameter",
    "UnknownParameter",
    "FailedOperation.UserNotRegistered",
    "LimitExceeded",
)
FATAL_EXACT = {
    "RequestLimitExceeded.AllocQuotaRunOut",
}


def classify_error(code: str, http_status: int) -> str:
    """返回 'retry' 或 'fatal'。"""
    if code in FATAL_EXACT:
        return "fatal"
    if any(code.startswith(p) for p in FATAL_PREFIXES):
        return "fatal"
    if http_status in (401, 403, 404):
        return "fatal"
    if code in RETRYABLE_CODES or http_status in (429, 500, 502, 503, 504):
        return "retry"
    return "fatal"


# ---------------------------------------------------------------- 数据结构

@dataclass
class Settings:
    auth_mode: str = "tc3"
    secret_id: str = ""
    secret_key: str = ""
    api_key: str = ""
    region: str = "ap-guangzhou"
    endpoint: str = "hunyuan.tencentcloudapi.com"
    model: str = "hunyuan-lite"
    timeout_seconds: int = 60
    max_retries: int = 3
    base_delay_seconds: float = 1.0
    max_delay_seconds: float = 8.0
    api_version: str = "2023-09-01"

    def credentials_ready(self) -> bool:
        if self.auth_mode == "bearer":
            return bool(self.api_key)
        return bool(self.secret_id and self.secret_key)


@dataclass
class ChatResult:
    ok: bool
    text: str = ""
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    request_id: str = ""
    error_code: str = ""
    error_message: str = ""
    attempts: int = 0
    elapsed_ms: int = 0
    retried: bool = False


# ---------------------------------------------------------------- 工具函数

def mask(value: str, keep: int = 6) -> str:
    """脱敏展示，仅保留首尾少量字符。"""
    if not value:
        return "(未设置)"
    if len(value) <= keep * 2:
        return value[:2] + "*" * max(len(value) - 2, 0)
    return f"{value[:keep]}...{value[-4:]}"


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _hmac(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def build_tc3_headers(
    secret_id: str,
    secret_key: str,
    host: str,
    action: str,
    version: str,
    region: str,
    payload: bytes,
    service: str = "hunyuan",
    timestamp: Optional[int] = None,
) -> Dict[str, str]:
    """构造腾讯云 API 3.0 签名请求头。"""
    ts = timestamp or int(time.time())
    date = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")

    content_type = "application/json; charset=utf-8"
    # 与官方签名示例一致：content-type、host、x-tc-action 三个头参与签名
    canonical_headers = (
        f"content-type:{content_type}\nhost:{host}\nx-tc-action:{action.lower()}\n"
    )
    signed_headers = "content-type;host;x-tc-action"
    hashed_payload = _sha256_hex(payload)

    canonical_request = (
        f"POST\n/\n\n{canonical_headers}\n{signed_headers}\n{hashed_payload}"
    )

    credential_scope = f"{date}/{service}/tc3_request"
    string_to_sign = (
        f"TC3-HMAC-SHA256\n{ts}\n{credential_scope}\n"
        f"{_sha256_hex(canonical_request.encode('utf-8'))}"
    )

    k_date = _hmac(("TC3" + secret_key).encode("utf-8"), date)
    k_service = _hmac(k_date, service)
    k_signing = _hmac(k_service, "tc3_request")
    signature = hmac.new(
        k_signing, string_to_sign.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    return {
        "Authorization": (
            f"TC3-HMAC-SHA256 Credential={secret_id}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        ),
        "Content-Type": content_type,
        "Host": host,
        "X-TC-Action": action,
        "X-TC-Timestamp": str(ts),
        "X-TC-Version": version,
        "X-TC-Region": region,
    }


def build_payload(
    model: str,
    messages: List[Dict[str, str]],
    max_tokens: int,
    temperature: float,
    auth_mode: str,
    stream: bool = False,
) -> bytes:
    """按鉴权模式构造请求体（tc3 用 PascalCase，bearer 用 OpenAI 命名）。"""
    if auth_mode == "bearer":
        body = {
            "model": model,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": stream,
        }
    else:
        # TC3 接口要求消息字段使用 PascalCase；配置项沿用 OpenAI 小写风格，此处统一转换。
        normalized = []
        for m in messages:
            role = m.get("Role", m.get("role", "user"))
            content = m.get("Content", m.get("content", ""))
            normalized.append({"Role": role, "Content": content})
        # 注意：混元 TC3 版 ChatCompletions 不接受 MaxTokens / Temperature
        # （那是 OpenAI 兼容接口的字段），只保留文档列出的参数。
        body = {
            "Model": model,
            "Messages": normalized,
            "Stream": stream,
        }
    return json.dumps(body, ensure_ascii=False).encode("utf-8")


# ---------------------------------------------------------------- 客户端

class HunyuanClient:
    def __init__(self, settings: Settings):
        self.s = settings

    # -- 底层 HTTP
    def _post(self, url: str, payload: bytes, headers: Dict[str, str]) -> Tuple[int, Dict[str, Any]]:
        req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=self.s.timeout_seconds) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return resp.status, json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                parsed = {"_raw": raw[:500]}
            return e.code, parsed
        except Exception as e:  # 网络层：DNS / TLS / 超时
            return 0, {"_network_error": f"{type(e).__name__}: {e}"}

    # -- 单次调用
    def chat_once(
        self,
        messages: List[Dict[str, str]],
        max_tokens: int = 256,
        temperature: float = 0.2,
    ) -> ChatResult:
        started = time.time()
        payload = build_payload(
            self.s.model, messages, max_tokens, temperature, self.s.auth_mode
        )

        if self.s.auth_mode == "bearer":
            url = f"https://{self.s.endpoint}/v1/chat/completions"
            headers = {
                "Authorization": f"Bearer {self.s.api_key}",
                "Content-Type": "application/json",
            }
        else:
            url = f"https://{self.s.endpoint}"
            headers = build_tc3_headers(
                self.s.secret_id,
                self.s.secret_key,
                self.s.endpoint,
                "ChatCompletions",
                self.s.api_version,
                self.s.region,
                payload,
            )

        status, data = self._post(url, payload, headers)
        elapsed = int((time.time() - started) * 1000)

        # 归一化两种响应
        if self.s.auth_mode == "bearer":
            if status == 200 and "choices" in data:
                usage = data.get("usage", {}) or {}
                return ChatResult(
                    ok=True,
                    text=(data["choices"][0].get("message", {}) or {}).get("content", ""),
                    prompt_tokens=int(usage.get("prompt_tokens", 0)),
                    completion_tokens=int(usage.get("completion_tokens", 0)),
                    total_tokens=int(usage.get("total_tokens", 0)),
                    request_id=str(data.get("id", "")),
                    elapsed_ms=elapsed,
                )
            err = data.get("error", {}) or {}
            return ChatResult(
                ok=False,
                error_code=str(err.get("code") or f"HTTP_{status}"),
                error_message=str(err.get("message") or data.get("_network_error") or "")[:300],
                elapsed_ms=elapsed,
            )

        resp = data.get("Response", {}) or {}
        if "Error" in resp:
            err = resp["Error"]
            return ChatResult(
                ok=False,
                error_code=str(err.get("Code", "UnknownError")),
                error_message=str(err.get("Message", ""))[:300],
                request_id=str(resp.get("RequestId", "")),
                elapsed_ms=elapsed,
            )
        usage = resp.get("Usage", {}) or {}
        choices = resp.get("Choices", []) or []
        text = ""
        if choices:
            text = (choices[0].get("Message", {}) or {}).get("Content", "")
        return ChatResult(
            ok=True,
            text=text,
            prompt_tokens=int(usage.get("PromptTokens", 0)),
            completion_tokens=int(usage.get("CompletionTokens", 0)),
            total_tokens=int(usage.get("TotalTokens", 0)),
            request_id=str(resp.get("RequestId", "")),
            elapsed_ms=elapsed,
        )

    # -- 带重试的调用
    def chat(
        self,
        messages: List[Dict[str, str]],
        max_tokens: int = 256,
        temperature: float = 0.2,
    ) -> ChatResult:
        attempt = 0
        last: ChatResult = ChatResult(ok=False)
        while attempt <= self.s.max_retries:
            attempt += 1
            res = self.chat_once(messages, max_tokens, temperature)
            res.attempts = attempt
            res.retried = attempt > 1
            last = res
            if res.ok:
                return res
            if classify_error(res.error_code, 0) == "fatal":
                return res
            if attempt > self.s.max_retries:
                break
            delay = min(
                self.s.base_delay_seconds * (2 ** (attempt - 1)),
                self.s.max_delay_seconds,
            )
            delay *= random.uniform(0.8, 1.2)  # 抖动，避免同步重试打满配额
            time.sleep(delay)
        return last
