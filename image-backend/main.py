import io
import os
import shutil
import subprocess
import tempfile
import threading
import uuid

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image


app = FastAPI(
    title="Toolverse Image API",
    description="Image processing backend for Toolverse.",
    version="1.0.0",
)

ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "https://toolversee.site",
    "https://www.toolversee.site",
    "https://toolversee.pages.dev",
    "https://localhost",
    "capacitor://localhost",
]

extra_origin = os.getenv("FRONTEND_ORIGIN")
if extra_origin:
    ALLOWED_ORIGINS.append(extra_origin.rstrip("/"))

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS", "HEAD"],
    allow_headers=["*"],
)

MAX_FILE_SIZE = 25 * 1024 * 1024
MAX_PDF_SIZE = 50 * 1024 * 1024

ALLOWED_CONTENT_TYPES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
}


@app.api_route("/", methods=["GET", "HEAD"])
def root():
    return {
        "ok": True,
        "service": "Toolverse Image API",
        "version": "1.0.0",
    }


@app.api_route("/ping", methods=["GET", "HEAD"])
def ping():
    return {
        "ok": True,
        "status": "up",
    }


@app.api_route("/healthz", methods=["GET", "HEAD"])
def healthz():
    return {
        "ok": True,
        "status": "healthy",
        "service": "Toolverse Image API",
    }


_rembg_session = None
_rembg_lock = threading.Lock()


def _get_rembg_session():
    global _rembg_session
    if _rembg_session is None:
        with _rembg_lock:
            if _rembg_session is None:
                from rembg import new_session

                model_name = os.getenv("REMBG_MODEL", "u2netp")
                _rembg_session = new_session(model_name)
    return _rembg_session


@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    return {
        "ok": True,
        "status": "healthy",
        "service": "Toolverse Image API",
        "version": "1.0.0",
        "engine": "rembg",
        "model": os.getenv("REMBG_MODEL", "u2netp"),
    }


@app.post("/api/image/remove-background")
async def remove_background(file: UploadFile = File(...)):
    if not file:
        raise HTTPException(status_code=400, detail="No image file uploaded.")

    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Unsupported image type. Please upload PNG, JPG, JPEG, or WebP.",
        )

    file_bytes = await file.read()

    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")

    if len(file_bytes) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Image is too large. Maximum allowed size is 25 MB.",
        )

    try:
        from rembg import remove

        session = _get_rembg_session()
        output_bytes = remove(file_bytes, session=session)
        # Ensure clean PNG output
        with Image.open(io.BytesIO(output_bytes)) as img:
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            png_bytes = buf.getvalue()
    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=f"Background removal failed on server: {str(error)}",
        )

    original_name = file.filename or f"image-{uuid.uuid4()}.png"
    safe_name = os.path.splitext(original_name)[0]
    output_name = f"{safe_name}-no-bg.png"

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "Content-Disposition": f'attachment; filename="{output_name}"',
            "Cache-Control": "no-store",
        },
    )


def _pdf_settings(quality: float) -> str:
    if quality >= 0.85:
        return "/printer"
    if quality >= 0.6:
        return "/ebook"
    return "/screen"


def _pdf_resolution(quality: float) -> tuple[str, str, str]:
    if quality >= 0.85:
        return ("220", "220", "300")
    if quality >= 0.6:
        return ("150", "150", "200")
    if quality >= 0.35:
        return ("100", "100", "150")
    if quality >= 0.05:
        return ("72", "72", "100")
    # Ultra tier — smallest possible output for tiny targets.
    return ("50", "50", "72")


def _pdf_jpeg_quality(quality: float) -> str | None:
    if quality >= 0.35:
        return None
    if quality >= 0.05:
        return "50"
    return "25"


def _run_gs_compress(
    file_bytes: bytes,
    quality_value: float,
    color_res: str | None = None,
    gray_res: str | None = None,
    mono_res: str | None = None,
    jpeg_q: str | None = None,
) -> bytes | None:
    """Run a single Ghostscript compression pass and return the output bytes,
    or *None* if the pass fails or produces a larger file."""

    pdf_settings = _pdf_settings(quality_value)

    if color_res is None:
        _cr, _gr, _mr = _pdf_resolution(quality_value)
        color_res, gray_res, mono_res = _cr, _gr, _mr

    if jpeg_q is None:
        jpeg_q = _pdf_jpeg_quality(quality_value)

    args = [
        "gs",
        "-sDEVICE=pdfwrite",
        "-dCompatibilityLevel=1.4",
        f"-dPDFSETTINGS={pdf_settings}",
        "-dNOPAUSE",
        "-dQUIET",
        "-dBATCH",
        "-dDetectDuplicateImages=true",
        "-dCompressFonts=true",
        "-dSubsetFonts=true",
        "-dEmbedAllFonts=true",
        "-dAutoRotatePages=/None",
        "-dColorImageDownsampleType=/Bicubic",
        f"-dColorImageResolution={color_res}",
        "-dGrayImageDownsampleType=/Bicubic",
        f"-dGrayImageResolution={gray_res}",
        "-dMonoImageDownsampleType=/Subsample",
        f"-dMonoImageResolution={mono_res}",
        "-dColorImageDownsampleThreshold=1.0",
        "-dGrayImageDownsampleThreshold=1.0",
        "-dMonoImageDownsampleThreshold=1.0",
    ]

    if jpeg_q is not None:
        args += [
            "-dAutoFilterColorImages=false",
            "-dColorImageFilter=/DCTEncode",
            "-dAutoFilterGrayImages=false",
            "-dGrayImageFilter=/DCTEncode",
            f"-dJPEGQ={jpeg_q}",
        ]

    with tempfile.TemporaryDirectory(prefix="toolverse-pdf-") as tmpdir:
        input_path = os.path.join(tmpdir, f"input-{uuid.uuid4().hex}.pdf")
        output_path = os.path.join(tmpdir, f"output-{uuid.uuid4().hex}.pdf")

        with open(input_path, "wb") as handle:
            handle.write(file_bytes)

        args += [f"-sOutputFile={output_path}", input_path]

        try:
            completed = subprocess.run(
                args,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=120,
            )
        except subprocess.TimeoutExpired:
            return None

        if completed.returncode != 0 or not os.path.exists(output_path):
            return None

        with open(output_path, "rb") as handle:
            out = handle.read()

    if not out or len(out) >= len(file_bytes):
        return None

    return out


@app.post("/api/pdf/compress")
async def compress_pdf(
    file: UploadFile = File(...),
    quality: str = Form("0.6"),
    target_size: str = Form("0"),
):
    try:
        quality_value = float(quality)
    except (TypeError, ValueError):
        quality_value = 0.6

    try:
        target_bytes = int(float(target_size))
    except (TypeError, ValueError):
        target_bytes = 0

    if not file:
        raise HTTPException(status_code=400, detail="PDF file is required.")

    file_bytes = await file.read()

    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF is empty.")

    if len(file_bytes) > MAX_PDF_SIZE:
        raise HTTPException(
            status_code=413,
            detail="PDF is too large. Maximum allowed size is 50 MB.",
        )

    original_name = file.filename or "document.pdf"
    lower_name = original_name.lower()
    content_type = (file.content_type or "").lower()

    if content_type != "application/pdf" and not lower_name.endswith(".pdf"):
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Please upload a PDF file.",
        )

    if not file_bytes.startswith(b"%PDF"):
        raise HTTPException(
            status_code=400,
            detail="That file is not a valid PDF.",
        )

    if not shutil.which("gs"):
        raise HTTPException(
            status_code=500,
            detail="Ghostscript is not installed on the image backend.",
        )

    # ------------------------------------------------------------------
    # When a target_size is provided, iteratively try increasingly
    # aggressive Ghostscript settings until the output fits or we run
    # out of options.  Each tier lowers resolution and JPEG quality.
    # ------------------------------------------------------------------
    if target_bytes > 0:
        tiers = [
            # (quality, color_res, gray_res, mono_res, jpeg_q_override)
            (0.85, "220", "220", "300", None),
            (0.6,  "150", "150", "200", None),
            (0.35, "100", "100", "150", None),
            (0.1,  "72",  "72",  "100", "50"),
            (0.04, "50",  "50",  "72",  "25"),
            (0.01, "36",  "36",  "50",  "15"),
            (0.01, "24",  "24",  "36",  "10"),
            (0.01, "18",  "18",  "24",  "5"),
        ]

        best: bytes | None = None

        for q, cr, gr, mr, jq in tiers:
            result = _run_gs_compress(
                file_bytes,
                quality_value=q,
                color_res=cr,
                gray_res=gr,
                mono_res=mr,
                jpeg_q=jq,
            )
            if result is not None:
                if best is None or len(result) < len(best):
                    best = result
                if len(result) <= target_bytes:
                    break

        compressed_bytes = best
    else:
        # Legacy single-pass path (no target size requested).
        compressed_bytes = _run_gs_compress(file_bytes, quality_value)

    base = os.path.splitext(os.path.basename(original_name))[0] or "document"
    output_name = f"{base}-compressed.pdf"

    # Never return a larger file.
    payload = (
        compressed_bytes
        if compressed_bytes and len(compressed_bytes) < len(file_bytes)
        else file_bytes
    )

    return Response(
        content=payload,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{output_name}"',
            "X-Original-Size": str(len(file_bytes)),
            "X-Compressed-Size": str(len(payload)),
            "X-Compression-Used": (
                "compressed" if len(payload) < len(file_bytes) else "original"
            ),
            "Cache-Control": "no-store",
        },
    )
