from openai import OpenAI
from app.config import OPENROUTER_API_KEY, OPENROUTER_BASE_URL, LLM_MODEL, TOP_K
from app.vectorstore import retrieve

_client: OpenAI | None = None


def _get_client() -> OpenAI:
    global _client
    if _client is None:
        _client = OpenAI(api_key=OPENROUTER_API_KEY, base_url=OPENROUTER_BASE_URL)
    return _client


SYSTEM_PROMPT = """You are a helpful assistant that answers questions about documents.
You will be given relevant excerpts from a document and a user question.
Answer ONLY based on the provided context. If the context doesn't contain enough information to answer, say so clearly.
Always cite which part of the context supports your answer."""


def answer(doc_id: str, question: str) -> dict:
    chunks = retrieve(doc_id, question, TOP_K)
    if not chunks:
        return {"answer": "No content found for this document.", "sources": []}

    context_block = "\n\n---\n\n".join(
        f"[Excerpt {i+1}]\n{chunk}" for i, chunk in enumerate(chunks)
    )
    user_message = f"""Context from the document:

{context_block}

Question: {question}"""

    client = _get_client()
    response = client.chat.completions.create(
        model=LLM_MODEL,
        max_tokens=1024,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_message},
        ],
    )

    return {
        "answer": response.choices[0].message.content,
        "sources": chunks,
        "usage": {
            "input_tokens": response.usage.prompt_tokens,
            "output_tokens": response.usage.completion_tokens,
        },
    }
