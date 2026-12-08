"""把 PDF 中的原始位图（FlateDecode 压缩的 RGB/Gray）转换为 PNG。

截图型 PDF 常把整页位图以 /FlateDecode + /ColorSpace /DeviceRGB 存储，
而不是 JPEG（DCTDecode）。Node 侧无法直接把裸像素交给 Windows OCR，
因此用 PIL 包装成 PNG 后，复用现有 ocr_windows.py 通道。

stdin: 二进制像素数据
参数: argv[1]=宽度 argv[2]=高度 argv[3]=颜色数(3 或 1)
stdout: PNG 字节
"""
import sys
from io import BytesIO
from PIL import Image


def main():
    if len(sys.argv) < 4:
        sys.stderr.write("usage: raw_image_to_png.py WIDTH HEIGHT CHANNELS\n")
        return 2
    width = int(sys.argv[1])
    height = int(sys.argv[2])
    channels = int(sys.argv[3])
    data = sys.stdin.buffer.read()
    mode = "RGB" if channels == 3 else "L"
    need = width * height * channels
    if len(data) < need:
        sys.stderr.write("pixel data too short: %d < %d\n" % (len(data), need))
        return 2
    img = Image.frombytes(mode, (width, height), data[:need])
    buf = BytesIO()
    img.save(buf, format="PNG")
    sys.stdout.buffer.write(buf.getvalue())
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        sys.stderr.write(str(exc))
        sys.exit(1)
