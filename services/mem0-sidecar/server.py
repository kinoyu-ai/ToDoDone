import asyncio
import json
import os
import re
import threading
from pathlib import Path
from typing import Any, Optional

import httpx
import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastembed import TextEmbedding
from mem0 import Memory
from pydantic import BaseModel, Field

HOST = os.environ.get("MEM0_HOST", "127.0.0.1")
PORT = int(os.environ.get("MEM0_PORT", "3771"))
DATA_DIR = Path(os.environ.get("MEM0_DATA_DIR", str(Path(__file__).resolve().parents[2] / "data")))
QDRANT_PATH = str(DATA_DIR / "mem0_qdrant")
HISTORY_DB_PATH = str(DATA_DIR / "mem0_history.db")
EMBED_MODEL = os.environ.get(
    "MEM0_EMBED_MODEL",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
)
EMBED_DIMS = int(os.environ.get("MEM0_EMBED_DIMS", "384"))
DEFAULT_LLM_BASE_URL = os.environ.get("MEM0_LLM_BASE_URL", "http://127.0.0.1:8083/v1").rstrip("/")
DEFAULT_LLM_MODEL = os.environ.get("MEM0_LLM_MODEL", "inkling-2-mini")
GATEWAY_KEY_PATH = Path(os.environ.get("LLM_GATEWAY_KEY_PATH", "/etc/llm-gateway/primary_key"))

DATA_DIR.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("OPENAI_API_KEY", "local-mem0-proxy")
os.environ.setdefault("MEM0_TELEMETRY", "False")

app = FastAPI(title="ToDoDone Mem0 Sidecar", version="1.0.0")

state_lock = threading.Lock()
mem_lock = threading.Lock()

runtime_llm = {
    "base_url": DEFAULT_LLM_BASE_URL,
    "model": DEFAULT_LLM_MODEL,
    "api_key": os.environ.get("MEM0_LLM_API_KEY", ""),
}

embedder_instance: Optional[TextEmbedding] = None
memory_instance: Optional[Memory] = None
active_memory_model: str = DEFAULT_LLM_MODEL


def is_local_gateway(base_url: str) -> bool:
    u = base_url.lower()
    return "127.0.0.1:8083" in u or "localhost:8083" in u


def resolve_upstream_api_key(base_url: str, configured_key: str) -> str:
    key = (configured_key or "").strip()
    if key:
        return key
    if is_local_gateway(base_url) and GATEWAY_KEY_PATH.exists():
        try:
            return GATEWAY_KEY_PATH.read_text(encoding="utf-8").strip()
        except Exception:
            return ""
    return ""


def strip_reasoning_and_fences(text: str, expect_json: bool) -> str:
    if not text:
        return text
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE).strip()
    if "</think>" in cleaned:
        cleaned = cleaned.split("</think>")[-1].strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", cleaned, flags=re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    if expect_json:
        # Ensure clean JSON object if the model added prose before/after braces
        try:
            json.loads(cleaned)
            return cleaned
        except Exception:
            start = cleaned.find("{")
            end = cleaned.rfind("}")
            if start != -1 and end > start:
                candidate = cleaned[start : end + 1]
                try:
                    json.loads(candidate)
                    return candidate
                except Exception:
                    pass
    return cleaned


def get_embedder() -> TextEmbedding:
    global embedder_instance
    if embedder_instance is None:
        with state_lock:
            if embedder_instance is None:
                embedder_instance = TextEmbedding(model_name=EMBED_MODEL)
    return embedder_instance


def build_mem0_config(model_name: str) -> dict[str, Any]:
    return {
        "version": "v1.1",
        "history_db_path": HISTORY_DB_PATH,
        "vector_store": {
            "provider": "qdrant",
            "config": {
                "collection_name": "todoo_memories",
                "path": QDRANT_PATH,
                "on_disk": True,
                "embedding_model_dims": EMBED_DIMS,
            },
        },
        "embedder": {
            "provider": "openai",
            "config": {
                "model": EMBED_MODEL,
                "openai_base_url": f"http://127.0.0.1:{PORT}/internal/embed/v1",
                "api_key": "local-fastembed",
                "embedding_dims": EMBED_DIMS,
            },
        },
        "llm": {
            "provider": "openai",
            "config": {
                "model": model_name or DEFAULT_LLM_MODEL,
                "openai_base_url": f"http://127.0.0.1:{PORT}/internal/llm/v1",
                "api_key": "local-llm-proxy",
                "temperature": 0.1,
                "max_tokens": 1200,
            },
        },
    }


def get_memory() -> Memory:
    global memory_instance, active_memory_model
    target_model = runtime_llm["model"] or DEFAULT_LLM_MODEL
    if memory_instance is None:
        with mem_lock:
            if memory_instance is None:
                # Warm embedder before initializing Qdrant collection
                get_embedder()
                active_memory_model = target_model
                memory_instance = Memory.from_config(build_mem0_config(target_model))
    return memory_instance


def normalize_memory_list(raw: Any) -> list[dict[str, Any]]:
    items = raw.get("results", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
    out: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        text = str(item.get("memory") or item.get("text") or "").strip()
        if not text:
            continue
        out.append(
            {
                "id": str(item.get("id") or ""),
                "memory": text,
                "score": float(item["score"]) if isinstance(item.get("score"), (int, float)) else None,
                "userId": item.get("user_id"),
                "agentId": item.get("agent_id"),
                "metadata": item.get("metadata") if isinstance(item.get("metadata"), dict) else {},
                "createdAt": item.get("created_at"),
                "updatedAt": item.get("updated_at"),
            }
        )
    return out


# ---------------------------------------------------------------------------
# Internal OpenAI-compatible Bridges (used by Mem0 SDK in-process)
# ---------------------------------------------------------------------------


@app.post("/internal/embed/v1/embeddings")
async def internal_embeddings(request: Request) -> JSONResponse:
    body = await request.json()
    raw_input = body.get("input", "")
    if isinstance(raw_input, str):
        texts = [raw_input]
    elif isinstance(raw_input, list):
        texts = [str(x) for x in raw_input]
    else:
        texts = [str(raw_input)]

    def _embed() -> list[list[float]]:
        emb = get_embedder()
        return [vec.tolist() for vec in emb.embed(texts)]

    vectors = await asyncio.to_thread(_embed)
    data = [
        {"object": "embedding", "index": idx, "embedding": vec}
        for idx, vec in enumerate(vectors)
    ]
    return JSONResponse(
        {
            "object": "list",
            "data": data,
            "model": body.get("model", EMBED_MODEL),
            "usage": {"prompt_tokens": 0, "total_tokens": 0},
        }
    )


@app.post("/internal/llm/v1/chat/completions")
async def internal_llm_chat(request: Request) -> JSONResponse:
    body = await request.json()
    base_url = (runtime_llm["base_url"] or DEFAULT_LLM_BASE_URL).rstrip("/")
    model = runtime_llm["model"] or body.get("model") or DEFAULT_LLM_MODEL
    api_key = resolve_upstream_api_key(base_url, runtime_llm["api_key"])

    expect_json = bool(
        isinstance(body.get("response_format"), dict)
        and body["response_format"].get("type") in ("json_object", "json_schema")
    )

    payload: dict[str, Any] = {
        "model": model,
        "messages": body.get("messages", []),
        "temperature": body.get("temperature", 0.1),
        "stream": False,
    }
    if "max_tokens" in body and body["max_tokens"]:
        payload["max_tokens"] = body["max_tokens"]
    if "response_format" in body and body["response_format"]:
        payload["response_format"] = body["response_format"]

    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    url = f"{base_url}/chat/completions"
    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(url, json=payload, headers=headers)
        if resp.status_code in (400, 422) and "response_format" in payload:
            # Retry without response_format for local OpenAI-compatible servers that reject it
            payload.pop("response_format", None)
            resp = await client.post(url, json=payload, headers=headers)

    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"Upstream LLM HTTP {resp.status_code}: {resp.text[:300]}")

    data = resp.json()
    choices = data.get("choices") or []
    for ch in choices:
        msg = ch.get("message")
        if isinstance(msg, dict) and isinstance(msg.get("content"), str):
            msg["content"] = strip_reasoning_and_fences(msg["content"], expect_json=expect_json)
    return JSONResponse(data)


# ---------------------------------------------------------------------------
# Public Sidecar API for ToDoDone Server
# ---------------------------------------------------------------------------


class ConfigPatch(BaseModel):
    llmBaseUrl: Optional[str] = None
    llmModel: Optional[str] = None
    llmApiKey: Optional[str] = None


class SearchRequest(BaseModel):
    query: str
    user_id: str = "default"
    agent_id: Optional[str] = None
    limit: int = Field(default=6, ge=1, le=30)


class AddMemoryRequest(BaseModel):
    messages: Any
    user_id: str = "default"
    agent_id: Optional[str] = None
    metadata: Optional[dict[str, Any]] = None
    infer: bool = True


@app.on_event("startup")
async def on_startup() -> None:
    # Preload embedder & Mem0 Qdrant store asynchronously after port binds so internal bridge is ready
    async def _warm() -> None:
        await asyncio.sleep(0.3)
        try:
            await asyncio.to_thread(get_memory)
            print(f"[mem0-sidecar] Ready (embed={EMBED_MODEL}, qdrant={QDRANT_PATH})", flush=True)
        except Exception as exc:
            print(f"[mem0-sidecar] Warmup deferred: {exc}", flush=True)

    asyncio.create_task(_warm())


@app.get("/health")
async def health() -> dict[str, Any]:
    total = 0
    ready = False
    error_text = None
    try:
        def _count() -> int:
            m = get_memory()
            with mem_lock:
                res = m.get_all(filters={"user_id": "default"}, top_k=2000)
            return len(normalize_memory_list(res))

        total = await asyncio.to_thread(_count)
        ready = True
    except Exception as exc:
        error_text = str(exc)

    return {
        "ok": ready,
        "ready": ready,
        "provider": "mem0-oss",
        "embedderModel": EMBED_MODEL,
        "llmModel": runtime_llm["model"],
        "llmBaseUrl": runtime_llm["base_url"],
        "totalMemories": total,
        "error": error_text,
    }


@app.post("/config")
async def update_config(patch: ConfigPatch) -> dict[str, Any]:
    with state_lock:
        if patch.llmBaseUrl is not None and patch.llmBaseUrl.strip():
            runtime_llm["base_url"] = patch.llmBaseUrl.strip().rstrip("/")
        if patch.llmModel is not None and patch.llmModel.strip():
            runtime_llm["model"] = patch.llmModel.strip()
        if patch.llmApiKey is not None:
            runtime_llm["api_key"] = patch.llmApiKey.strip()
    return {
        "ok": True,
        "llmBaseUrl": runtime_llm["base_url"],
        "llmModel": runtime_llm["model"],
    }


@app.get("/memories")
async def list_memories(
    user_id: str = Query(default="default"),
    agent_id: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=1000),
) -> dict[str, Any]:
    def _run() -> list[dict[str, Any]]:
        m = get_memory()
        filters: dict[str, Any] = {"user_id": user_id}
        if agent_id:
            filters["agent_id"] = agent_id
        with mem_lock:
            raw = m.get_all(filters=filters, top_k=limit)
        return normalize_memory_list(raw)

    results = await asyncio.to_thread(_run)
    return {"results": results}


@app.post("/memories/search")
async def search_memories(req: SearchRequest) -> dict[str, Any]:
    query = req.query.strip()
    if not query:
        return {"results": []}

    def _run() -> list[dict[str, Any]]:
        m = get_memory()
        filters: dict[str, Any] = {"user_id": req.user_id}
        if req.agent_id:
            filters["agent_id"] = req.agent_id
        with mem_lock:
            raw = m.search(query, top_k=req.limit, filters=filters, threshold=0.1)
        return normalize_memory_list(raw)

    results = await asyncio.to_thread(_run)
    return {"results": results}


@app.post("/memories/add")
async def add_memories(req: AddMemoryRequest) -> dict[str, Any]:
    def _run() -> dict[str, Any]:
        m = get_memory()
        kwargs: dict[str, Any] = {
            "user_id": req.user_id,
            "infer": req.infer,
        }
        if req.agent_id:
            kwargs["agent_id"] = req.agent_id
        if req.metadata:
            kwargs["metadata"] = req.metadata

        with mem_lock:
            try:
                raw = m.add(req.messages, **kwargs)
                return {"results": normalize_memory_list(raw), "inferred": req.infer, "raw": raw}
            except Exception as exc:
                if req.infer:
                    # Graceful fallback: store concise text directly without LLM extraction
                    fallback_text = _extract_fallback_text(req.messages)
                    if fallback_text:
                        kwargs["infer"] = False
                        raw = m.add(fallback_text, **kwargs)
                        return {
                            "results": normalize_memory_list(raw),
                            "inferred": False,
                            "fallbackReason": str(exc)[:180],
                        }
                raise

    try:
        res = await asyncio.to_thread(_run)
        return {"ok": True, **res}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


def _extract_fallback_text(messages: Any) -> str:
    if isinstance(messages, str):
        return messages.strip()[:500]
    if isinstance(messages, list):
        parts = []
        for item in messages:
            if isinstance(item, dict) and item.get("content"):
                parts.append(str(item["content"]).strip())
            elif isinstance(item, str) and item.strip():
                parts.append(item.strip())
        return " / ".join(parts)[:500]
    return ""


@app.delete("/memories/{memory_id}")
async def delete_memory(memory_id: str) -> dict[str, Any]:
    def _run() -> None:
        m = get_memory()
        with mem_lock:
            m.delete(memory_id)

    await asyncio.to_thread(_run)
    return {"ok": True}


@app.delete("/memories")
async def delete_all_memories(
    user_id: str = Query(default="default"),
    agent_id: Optional[str] = Query(default=None),
) -> dict[str, Any]:
    def _run() -> None:
        m = get_memory()
        kwargs: dict[str, Any] = {"user_id": user_id}
        if agent_id:
            kwargs["agent_id"] = agent_id
        with mem_lock:
            m.delete_all(**kwargs)

    await asyncio.to_thread(_run)
    return {"ok": True}


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")
