"""Windows 内置中文 OCR：从 stdin 读取图像字节，stdout 输出按行排列的文字。

仅用于「图片型 PDF / 扫描件」的兜底识别。依赖随工程附带的 winrt_libs；
非 Windows 或缺少语言包时以非 0 退出，Node 侧据此降级为明确提示。
"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "winrt_libs"))


async def recognize(data):
    from winrt.windows.globalization import Language
    from winrt.windows.graphics.imaging import BitmapDecoder
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.storage.streams import DataWriter, InMemoryRandomAccessStream

    stream = InMemoryRandomAccessStream()
    writer = DataWriter(stream)
    writer.write_bytes(data)
    await writer.store_async()
    stream.seek(0)

    decoder = await BitmapDecoder.create_async(stream)
    bitmap = await decoder.get_software_bitmap_async()
    engine = OcrEngine.try_create_from_language(Language("zh-Hans-CN"))
    if engine is None:
        raise RuntimeError("Windows 未安装简体中文 OCR 语言包")
    result = await engine.recognize_async(bitmap)
    return "\n".join(line.text for line in result.lines)


def main():
    data = sys.stdin.buffer.read()
    if not data:
        sys.stderr.write("empty image\n")
        return 2
    text = asyncio.run(recognize(data))
    sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001 - 错误信息回传 Node 侧展示
        sys.stderr.write(str(exc))
        sys.exit(1)
