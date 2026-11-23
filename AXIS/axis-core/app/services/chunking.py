"""Document text -> chunks. Splits on headings first (so a rule stays with its section), then by size."""
import io
import re

MAX_CHARS = 1500
MIN_CHARS = 80


def extract_text(name: str, data: bytes) -> str:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext == "md":
        return data.decode("utf-8", errors="replace")
    if ext == "pdf":
        from pypdf import PdfReader

        r = PdfReader(io.BytesIO(data))
        return "\n\n".join((p.extract_text() or "") for p in r.pages)
    if ext == "docx":
        from docx import Document

        d = Document(io.BytesIO(data))
        out = []
        for p in d.paragraphs:
            t = p.text.strip()
            if not t:
                continue
            style = (p.style.name or "").lower() if p.style is not None else ""
            m = re.match(r"heading (\d)", style)
            out.append(("#" * int(m.group(1)) + " " + t) if m else t)
        return "\n\n".join(out)
    raise ValueError("unsupported file type")


def chunk_text(text: str) -> list[dict]:
    """-> [{'text', 'section'}] where section is the nearest heading ('§ Heading') or ''."""
    text = text.replace("\r\n", "\n")
    sections: list[tuple[str, str]] = []
    heading, buf = "", []
    for line in text.split("\n"):
        if re.match(r"^\s{0,3}#{1,6}\s+\S", line):
            if "".join(buf).strip():
                sections.append((heading, "\n".join(buf)))
            heading, buf = re.sub(r"^\s*#+\s*", "", line).strip(), []
        else:
            buf.append(line)
    if "".join(buf).strip():
        sections.append((heading, "\n".join(buf)))

    chunks: list[dict] = []
    for head, body in sections:
        paras = [p.strip() for p in re.split(r"\n\s*\n", body) if p.strip()]
        cur = ""
        for p in paras:
            while len(p) > MAX_CHARS:  # one giant paragraph: cut at a sentence end if possible
                cut = p.rfind(". ", 0, MAX_CHARS)
                cut = cut + 1 if cut > MIN_CHARS else MAX_CHARS
                if cur:
                    chunks.append({"text": cur, "section": head})
                    cur = ""
                chunks.append({"text": p[:cut].strip(), "section": head})
                p = p[cut:].strip()
            if len(cur) + len(p) + 2 > MAX_CHARS and cur:
                chunks.append({"text": cur, "section": head})
                cur = p
            else:
                cur = f"{cur}\n\n{p}" if cur else p
        if cur:
            chunks.append({"text": cur, "section": head})
    return [c for c in chunks if len(c["text"]) >= MIN_CHARS or c["section"]]
