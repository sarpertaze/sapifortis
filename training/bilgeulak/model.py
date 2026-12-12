"""Bilgeulak v1 decoder. PyTorch weights use the split-half Llama RoPE convention."""
import json
from dataclasses import dataclass

import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.checkpoint import checkpoint


@dataclass(frozen=True)
class Shape:
    vocab: int
    layers: int
    width: int
    ff: int
    heads: int
    kv: int
    context: int

    @property
    def head(self):
        return self.width // self.heads

    def hf(self):
        return dict(architectures=["LlamaForCausalLM"], model_type="llama", vocab_size=self.vocab,
                    num_hidden_layers=self.layers, hidden_size=self.width, intermediate_size=self.ff,
                    num_attention_heads=self.heads, num_key_value_heads=self.kv, head_dim=self.head,
                    hidden_act="silu", attention_bias=False, mlp_bias=False, max_position_embeddings=self.context,
                    rms_norm_eps=1e-5, rope_theta=10000.0, bos_token_id=0, eos_token_id=1, tie_word_embeddings=True)


FULL = Shape(16384, 8, 768, 2048, 12, 4, 2048)
TINY = Shape(384, 2, 256, 512, 4, 2, 256)
SPECIAL = ["<|bos|>", "<|eos|>"]


def compact(value):
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    if "<|" in text or "|>" in text:
        raise ValueError("Reserved control delimiter")
    return text


def prompt(text, context=None):
    data = {"text": text}
    if context is not None:
        data["context"] = context
    return "Request: " + compact(data) + "\nProposal: "


class Attention(nn.Module):
    def __init__(self, s):
        super().__init__()
        self.s = s
        self.q_proj = nn.Linear(s.width, s.width, bias=False)
        self.k_proj = nn.Linear(s.width, s.kv * s.head, bias=False)
        self.v_proj = nn.Linear(s.width, s.kv * s.head, bias=False)
        self.o_proj = nn.Linear(s.width, s.width, bias=False)

    def forward(self, x, cos, sin):
        b, t, d = x.shape

        def rotate(y):
            a, z = y.chunk(2, dim=-1)
            return torch.cat([a * cos - z * sin, z * cos + a * sin], dim=-1).to(y.dtype)

        def split(y):
            return y.view(b, t, -1, self.s.head).transpose(1, 2)

        q, k, v = rotate(split(self.q_proj(x))), rotate(split(self.k_proj(x))), split(self.v_proj(x))
        y = F.scaled_dot_product_attention(q, k, v, is_causal=True, enable_gqa=True)
        return self.o_proj(y.transpose(1, 2).reshape(b, t, d))


class MLP(nn.Module):
    def __init__(self, s):
        super().__init__()
        self.gate_proj = nn.Linear(s.width, s.ff, bias=False)
        self.up_proj = nn.Linear(s.width, s.ff, bias=False)
        self.down_proj = nn.Linear(s.ff, s.width, bias=False)

    def forward(self, x):
        return self.down_proj(F.silu(self.gate_proj(x)) * self.up_proj(x))


class Block(nn.Module):
    def __init__(self, s):
        super().__init__()
        self.input_layernorm = nn.RMSNorm(s.width, eps=1e-5)
        self.post_attention_layernorm = nn.RMSNorm(s.width, eps=1e-5)
        self.self_attn = Attention(s)
        self.mlp = MLP(s)

    def forward(self, x, cos, sin):
        h = x + self.self_attn(self.input_layernorm(x), cos, sin)
        return h + self.mlp(self.post_attention_layernorm(h))


class Model(nn.Module):
    def __init__(self, shape):
        super().__init__()
        self.shape = s = shape
        self.model = nn.Module()
        self.model.embed_tokens = nn.Embedding(s.vocab, s.width)
        self.model.layers = nn.ModuleList(Block(s) for _ in range(s.layers))
        self.model.norm = nn.RMSNorm(s.width, eps=1e-5)
        for param in self.parameters():
            if param.ndim > 1:
                nn.init.normal_(param, std=0.02)
        freq = 1.0 / (10000 ** (torch.arange(0, s.head, 2, dtype=torch.float32) / s.head))
        pos = torch.outer(torch.arange(s.context, dtype=torch.float32), freq)
        self.register_buffer("cos", pos.cos(), persistent=False)
        self.register_buffer("sin", pos.sin(), persistent=False)

    def forward(self, ids):
        n = ids.size(1)
        if not 0 < n <= self.shape.context:
            raise ValueError("Invalid sequence length")
        x = self.model.embed_tokens(ids)
        for layer in self.model.layers:
            args = (x, self.cos[:n], self.sin[:n])
            x = checkpoint(layer, *args, use_reentrant=False) if self.training and x.is_cuda else layer(*args)
        return F.linear(self.model.norm(x), self.model.embed_tokens.weight)
