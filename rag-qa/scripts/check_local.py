"""Run from the project root with python -m scripts.check_local."""
import os
import gc
import io
import time
from PIL import Image
import tempfile
from unittest.mock import patch

import fitz
from fastapi.testclient import TestClient


def main():
    with tempfile.TemporaryDirectory() as root:
        os.environ.update(DATA_DIR=root, DB_PATH=root + "/test.db",
                          VECTOR_STORAGE_PATH=root + "/vectors",
                          DOCUMENT_STORAGE_PATH=root + "/files",
                          HF_HUB_OFFLINE="1", OPENROUTER_API_KEY="")
        from app.main import app
        from app import providers

        with TestClient(app) as c, patch.object(
            providers, "_get_openrouter", side_effect=AssertionError("Unexpected cloud call")
        ) as cloud:
            credentials = dict(email="local@example.test", password="Test-only-2026")
            c.post("/auth/register", json=credentials).raise_for_status()
            c.put("/auth/me/privacy-mode", json={"enabled": True}).raise_for_status()
            status = c.get("/health/providers").json()["ollama"]
            print(status, flush=True)
            assert status["model_installed"]
            ids = []
            for city in ["Paris", "London"]:
                with fitz.open() as pdf:
                    page = pdf.new_page()
                    page.insert_text((50, 60), f"The {city} office opening time is 9 AM.", fontsize=18)
                    if city == "London":
                        scan = page.get_pixmap(dpi=180).tobytes("png")
                        pdf.new_page().insert_image(pdf[1].rect, stream=scan)
                        pdf.delete_page(0)
                    response = c.post("/documents/upload", files={"file": (city+".pdf", pdf.tobytes(), "application/pdf")})
                response.raise_for_status()
                assert response.json()["status"] == "ready", response.json()
                ids.append(response.json()["doc_id"])
            print("Two PDFs indexed", flush=True)
            with patch("app.main._enrich_document"):
                for fmt in ["JPEG", "PNG", "WEBP"]:
                    image = io.BytesIO()
                    Image.open(io.BytesIO(scan)).save(image, fmt)
                    start = time.perf_counter()
                    upload = c.post("/documents/upload?upload_id=test", files={"file": ("office."+fmt.lower(), image.getvalue())})
                    upload.raise_for_status()
                    doc = upload.json()
                    print(fmt, round(time.perf_counter()-start, 2), "seconds to ready", flush=True)
                    assert doc["status"] == "ready" and doc["extracted_via"] == "ocr"
                    url = "/documents/"+doc["doc_id"]
                    assert c.get(url+"/file").content.startswith(b"%PDF")
                    assert "London" in c.get(url+"/pages/1/evidence").text
                    if fmt == "JPEG":
                        ids[1] = doc["doc_id"]
                    else:
                        c.delete(url).raise_for_status()
                        assert c.get(url).status_code == 404
                blank = io.BytesIO()
                Image.new("RGB", (320, 240), "white").save(blank, "PNG")
                for data in [blank.getvalue(), b"invalid"]:
                    assert c.post("/documents/upload", files={"file": ("bad.png", data)}).status_code == 422
            for path in ["", "/documents", "/conversations", "/study/progress",
                         "/documents/"+ids[0]+"/file", "/documents/"+ids[0]+"/suggested-questions"]:
                c.get(path).raise_for_status()
            for path, body in [("/comparisons", {"document_ids":ids}),
                               ("/documents/"+ids[0]+"/timeline", {}),
                               ("/documents/"+ids[0]+"/extract", {})]:
                result = c.post(path, json=body)
                result.raise_for_status()
                print(path, list(result.json()), flush=True)
            request = dict(document_ids=ids, question="What is the opening time of the Paris and London offices?", mode="question_answer")
            start = time.perf_counter()
            stream = c.post("/ask/stream", json=request)
            print("Answer seconds", round(time.perf_counter()-start, 2), flush=True)
            stream.raise_for_status()
            assert "event: done" in stream.text and "event: token" in stream.text
            history = "/conversations/" + stream.headers["x-conversation-id"] + "/messages"
            messages = c.get(history).json()
            answer = messages[-1]
            print(answer["content"], flush=True)
            assert "9" in answer["content"] and answer["provider"] == "ollama", messages
            content = answer["content"].lower()
            assert all(city in content for city in ("paris", "london"))
            assert not any(s in content for s in ("do not provide", "not found", "no information", "not mentioned"))
            assert {source["doc_id"] for source in answer["sources"]} == set(ids)
            study = c.post("/study/generate", json=dict(document_ids=ids, kind="flashcards", count=1))
            study.raise_for_status()
            assert study.json()["items"], study.json()
            c.post("/auth/logout").raise_for_status()
            c.post("/auth/register", json={**credentials, "email":"other@example.test"}).raise_for_status()
            assert c.get(history).status_code == c.get("/documents/"+ids[0]).status_code == 404
            cloud.assert_not_called()
            print("Local streaming, history and account isolation passed")
        from app import db
        db.get_conn().close()
        gc.collect()


if __name__ == "__main__":
    main()
