"""FP32 greedy evaluation for Bilgeulak, with batch-local key/value caches."""

import torch
from torch.nn import functional as F

LIMIT = 192


def _rotate(x, cos, sin):
    a, z = x.chunk(2, dim=-1)
    return torch.cat((a * cos - z * sin, z * cos + a * sin), dim=-1)


def _decode(model, prefixes):
    device = model.model.embed_tokens.weight.device
    batch = len(prefixes)
    width = max(map(len, prefixes))
    capacity = min(width + LIMIT - 1, model.shape.context)
    if width > capacity:
        raise ValueError("Invalid sequence length")
    rows = torch.arange(batch, device=device)
    lengths = torch.tensor(list(map(len, prefixes)), device=device)
    columns = torch.arange(capacity, device=device)
    tokens = torch.tensor([p + [0] * (width - len(p)) for p in prefixes], device=device)
    cache = torch.zeros((len(model.model.layers), 2, batch, model.shape.kv, capacity, model.shape.head),
                        dtype=torch.float32, device=device)
    done = torch.zeros(batch, dtype=torch.bool, device=device)
    outputs = []
    for step in range(LIMIT):
        end = width + step
        if end > capacity:
            raise ValueError("Invalid sequence length")
        pos = lengths + step - 1
        if step == 0:
            cos, sin = model.cos[:end], model.sin[:end]
            mask = None
        else:
            # Each row overwrites its own first padding slot. Ignore all later slots.
            cos, sin = model.cos[pos, None, None, :], model.sin[pos, None, None, :]
            mask = columns[None, None, None, :end] <= pos[:, None, None, None]
        x = model.model.embed_tokens(tokens)
        for layer_id, layer in enumerate(model.model.layers):
            attn = layer.self_attn
            norm = layer.input_layernorm(x)
            shape = (batch, tokens.size(1), -1, model.shape.head)
            q = _rotate(attn.q_proj(norm).view(shape).transpose(1, 2), cos, sin)
            k = _rotate(attn.k_proj(norm).view(shape).transpose(1, 2), cos, sin)
            v = attn.v_proj(norm).view(shape).transpose(1, 2)
            keys, values = cache[layer_id]
            if step == 0:
                keys[:, :, :end].copy_(k)
                values[:, :, :end].copy_(v)
            else:
                keys[rows, :, pos] = k.squeeze(2)
                values[rows, :, pos] = v.squeeze(2)
                k, v = keys[:, :, :end], values[:, :, :end]
            y = F.scaled_dot_product_attention(q, k, v, attn_mask=mask,
                                               is_causal=step == 0, enable_gqa=True)
            h = x + attn.o_proj(y.transpose(1, 2).reshape_as(x))
            x = h + layer.mlp(layer.post_attention_layernorm(h))
        last = model.model.norm(x[rows, pos] if step == 0 else x[:, 0])
        ids = F.linear(last, model.model.embed_tokens.weight).argmax(-1)
        outputs.append(ids)
        done |= ids == 1
        if bool(done.all()):
            break
        tokens = ids[:, None]
    return torch.stack(outputs, dim=1).tolist()


@torch.inference_mode()
def predict(model, tokenizer, requests):
    """Return decoded text by prompt, or None for missing EOS or emitted BOS."""
    if model.model.embed_tokens.weight.dtype != torch.float32:
        raise ValueError("FP32 weights required")
    encoded = sorted(((key, [0, *tokenizer.encode(key).ids]) for key in requests),
                     key=lambda item: len(item[1]))
    answers = {}
    for offset in range(0, len(encoded), 32):
        items = encoded[offset:offset + 32]
        decoded = _decode(model, [prefix for _, prefix in items])
        for (key, _), output in zip(items, decoded, strict=True):
            val = output[:output.index(1)] if 1 in output else [0]
            answers[key] = tokenizer.decode(val) if 0 not in val else None
        if offset % 320 == 0 or offset + len(items) == len(encoded):
            print(offset + len(items), "/", len(encoded), flush=True)
    return answers
