"""Offline local Qdrant index. No remote embedding API, listening socket or GPU."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from qdrant_client import QdrantClient, models
from tokenizers import Tokenizer

HOME = Path(sys.executable).parents[2]
COLLECTION = "bge_small_zh_v15_v1"
FILES = {
    "model_quantized.onnx": "15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc",
    "tokenizer.json": "48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26",
}


def encoder():
    for name, digest in FILES.items():
        if hashlib.sha256((HOME / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f"unexpected digest for {name}")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    model = ort.InferenceSession(str(HOME / "model_quantized.onnx"), opts,
                                 providers=["CPUExecutionProvider"])
    tokenizer = Tokenizer.from_file(str(HOME / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=384)
    tokenizer.enable_padding()

    def embed(texts):
        batch = tokenizer.encode_batch(texts)
        feeds = {k: np.array([getattr(t, field) for t in batch], dtype=np.int64)
                 for k, field in (("input_ids", "ids"), ("attention_mask", "attention_mask"),
                                  ("token_type_ids", "type_ids"))}
        cls = model.run(None, feeds)[0][:, 0, :]
        return (cls / np.linalg.norm(cls, axis=1, keepdims=True)).tolist()
    return embed


def handle(request):
    key = request["key"]
    if len(key) != 64 or not all(c in "0123456789abcdef" for c in key):
        raise ValueError("invalid scope")
    client = QdrantClient(path=str(HOME / "indexes" / key))
    try:
        if not client.collection_exists(COLLECTION):
            client.create_collection(COLLECTION, vectors_config=models.VectorParams(
                size=512, distance=models.Distance.COSINE))
        current = {}
        offset = None
        while True:
            points, offset = client.scroll(COLLECTION, limit=512, offset=offset,
                                           with_vectors=False, with_payload=True)
            current.update((p.id, p.payload["digest"]) for p in points)
            if offset is None:
                break
        docs = {d["id"]: d for d in request["docs"]}
        changed = [d for k, d in docs.items() if current.get(k) != d["digest"]]
        query = request.get("query")
        if changed or query:
            embed = encoder()
        changed.sort(key=lambda d: len(d["text"]))
        for start in range(0, len(changed), 12):
            part = changed[start:start+12]
            vectors = embed([d["text"] for d in part])
            client.upsert(COLLECTION, points=[
                models.PointStruct(id=d["id"], vector=v, payload={"digest": d["digest"]})
                for d, v in zip(part, vectors)])
        removed = list(current.keys() - docs.keys())
        if removed:
            client.delete(COLLECTION, points_selector=models.PointIdsList(points=removed))
        hits = []
        if query:
            vector = embed(["为这个句子生成表示以用于检索相关文章：" + query])[0]
            allowed = [d["id"] for d in docs.values() if d["include"]]
            if allowed:
                hits = [p.id for p in client.query_points(
                    COLLECTION, query=vector, limit=60, with_payload=False,
                    query_filter=models.Filter(must=[models.HasIdCondition(has_id=allowed)])
                ).points]
        return dict(count=len(docs), updated=len(changed), removed=len(removed), hits=hits)
    finally:
        client.close()


if __name__ == "__main__":
    print(json.dumps(handle(json.load(sys.stdin.buffer))))
