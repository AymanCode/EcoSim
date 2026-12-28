"""Lightweight size estimates for the two Groq GPT-OSS request profiles."""

import re


GROQ_GPT_OSS_OUTPUT_TOKENS = 1536
# The 8,000 TPM limit includes completions. Keep margin for the chat template
# and estimation error, plus a separate allowance for one retry correction.
GROQ_GPT_OSS_INPUT_TOKENS = 6000
CORRECTION_TOKEN_RESERVE = 160
CORRECTION_BYTE_RESERVE = 256  # Escaped correction text and its two leading newlines.
GROQ_GPT_OSS_REPORT_TOKENS = GROQ_GPT_OSS_INPUT_TOKENS - CORRECTION_TOKEN_RESERVE
_TOKEN_PARTS = re.compile(r"[A-Za-z]+|[0-9]{1,3}|[^\x00-\x7f]+|[^\w\s\x80-\U0010ffff]+|_|\s+")


def uses_groq_gpt_oss(provider: str, model: str) -> bool:
    return provider == "groq" and model in {"openai/gpt-oss-20b", "openai/gpt-oss-120b"}


def estimate_tokens(text: str) -> int:
    """Approximate JSON-heavy input without a production tokenizer."""
    total = 0
    for part in _TOKEN_PARTS.findall(text):
        if not part.isascii():
            total += len(part.encode("utf-8"))
        elif part[0].isalpha():
            total += (len(part) + 4) // 5
        elif part[0].isdigit():
            total += 1
        elif part != " ":
            total += (len(part) + 1) // 2
    return total
