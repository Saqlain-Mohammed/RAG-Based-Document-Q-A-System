"""Download and check the English OCR and embedding assets during setup."""
import hashlib
from pathlib import Path
from urllib.request import urlopen

from app.vectorstore import embed


def main():
    output = Path("data/eng.traineddata")
    expected = "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2"
    if not output.exists():
        with urlopen("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata", timeout=60) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("Unexpected OCR language file. Verify the upstream version.")
        output.parent.mkdir(exist_ok=True)
        output.write_bytes(data)
    print("Embedding check", embed(["Document search"]).shape)


if __name__ == "__main__":
    main()
