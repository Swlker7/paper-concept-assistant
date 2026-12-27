#!/usr/bin/env python3
"""Extract text from PDF bytes on stdin and print one JSON document on stdout.

This helper is invoked by the plugin with DSH's bundled Python runtime. It never
writes the PDF or extracted text to disk.
"""
from __future__ import annotations

import io
import json
import sys


def emit(payload: dict) -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    except Exception:
        pass
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def fail(code: str, message: str) -> None:
    emit({"ok": False, "code": code, "message": message})


def main() -> None:
    try:
        data = sys.stdin.buffer.read()
    except Exception as exc:  # pragma: no cover - defensive
        fail("read-error", f"读取 PDF 数据失败：{exc}")
        return
    if not data:
        fail("corrupt", "PDF 解析失败，请检查文件是否完整后再试。")
        return

    try:
        from pypdf import PdfReader
    except Exception:
        fail(
            "dependency-missing",
            "缺少 PDF 解析依赖 pypdf。请使用 DSH 的运行时 Python，或在插件配置中设置 pythonPath。",
        )
        return

    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception:
        fail("corrupt", "PDF 解析失败，请检查文件是否完整后再试。")
        return

    try:
        if getattr(reader, "is_encrypted", False):
            try:
                decrypted = reader.decrypt("")
            except Exception:
                decrypted = 0
            if not decrypted:
                fail("encrypted", "这篇 PDF 已加密，无法提取文本。请提供未加密版本或粘贴论文文本。")
                return
    except Exception:
        fail("corrupt", "PDF 解析失败，请检查文件是否完整后再试。")
        return

    try:
        page_objects = list(reader.pages)
    except Exception:
        fail("corrupt", "PDF 解析失败，请检查文件是否完整后再试。")
        return
    if len(page_objects) == 0:
        fail("empty", "PDF 没有页面，无法解析。")
        return

    pages: list[str] = []
    warnings: list[str] = []
    for index, page in enumerate(page_objects, start=1):
        try:
            text = page.extract_text() or ""
        except Exception:
            text = ""
            warnings.append(f"第 {index} 页文本提取失败，已跳过。")
        pages.append(text)

    metadata_title = None
    try:
        metadata = reader.metadata
        title = getattr(metadata, "title", None) if metadata is not None else None
        if title:
            metadata_title = str(title).strip() or None
    except Exception:
        metadata_title = None

    emit({
        "ok": True,
        "pages": pages,
        "metadataTitle": metadata_title,
        "warnings": warnings,
    })


if __name__ == "__main__":
    main()
