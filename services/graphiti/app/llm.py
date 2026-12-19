"""A Claude client for graphiti-core that asks for JSON with structured outputs instead of a forced tool call.

graphiti-core's AnthropicClient gets structured data by forcing a tool call (tool_choice type "tool"). Claude Opus 5.5 and
Claude Sonnet 5.5 reject forced tool calls with a 400, so this client sends the response model's JSON schema as
output_config.format and reads the JSON back from the text block. It works the same on every current model.
"""

from __future__ import annotations

import json
import logging
import typing

import anthropic
from anthropic import transform_schema
from graphiti_core.llm_client.anthropic_client import AnthropicClient
from graphiti_core.llm_client.config import ModelSize
from graphiti_core.llm_client.errors import RateLimitError, RefusalError
from graphiti_core.prompts.models import Message
from pydantic import BaseModel

log = logging.getLogger("graphiti-service")

# Models that accept the server-side refusal fallback. Claude Haiku 5.5 has none, so it is sent without it.
FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"}
FALLBACK_BETA = "server-side-fallback-2026-07-01"
# Thinking counts against max_tokens, so leave room for it on top of the JSON itself.
MIN_MAX_TOKENS = 16000


def json_format(response_model: type[BaseModel] | None) -> dict[str, typing.Any] | None:
    """The output_config.format for a response model, with the schema made acceptable to structured outputs."""
    if response_model is None:
        return None
    return {"type": "json_schema", "schema": transform_schema(response_model)}


def first_text(content: typing.Iterable[typing.Any]) -> str | None:
    for block in content:
        if getattr(block, "type", None) == "text":
            return block.text
    return None


class StructuredAnthropicClient(AnthropicClient):
    """AnthropicClient with structured outputs in place of forced tool calls."""

    def __init__(self, *args: typing.Any, effort: str = "low", **kwargs: typing.Any):
        super().__init__(*args, **kwargs)
        # Extraction is well specified work, so low effort keeps each of graphiti's many calls quick.
        self.effort = effort

    async def _generate_response(
        self,
        messages: list[Message],
        response_model: type[BaseModel] | None = None,
        max_tokens: int | None = None,
        model_size: ModelSize = ModelSize.medium,
        *,
        model: str | None,
    ) -> tuple[dict[str, typing.Any], int, int]:
        system = messages[0].content
        turns = [{"role": m.role, "content": m.content} for m in messages[1:]]
        effective_model: str = model or self.model
        output_config: dict[str, typing.Any] = {"effort": self.effort}
        fmt = json_format(response_model)
        if fmt is not None:
            output_config["format"] = fmt
        else:
            # No schema to hold the model to: say so in the prompt and pull the object out of the text.
            system = f"{system}\n\nReply with a single JSON object and nothing else."
        extra: dict[str, typing.Any] = {}
        if effective_model in FALLBACK_MODELS:
            extra = {"betas": [FALLBACK_BETA], "fallbacks": "default"}

        try:
            result = await self.client.beta.messages.create(
                model=effective_model,
                max_tokens=max(max_tokens or self.max_tokens, MIN_MAX_TOKENS),
                system=system,
                messages=typing.cast(typing.Any, turns),
                output_config=typing.cast(typing.Any, output_config),
                **extra,
            )
        except anthropic.RateLimitError as e:
            raise RateLimitError(f"Rate limit exceeded. Please try again later. Error: {e}") from e

        usage = getattr(result, "usage", None)
        input_tokens = getattr(usage, "input_tokens", 0) or 0
        output_tokens = getattr(usage, "output_tokens", 0) or 0

        if result.stop_reason == "refusal":
            raise RefusalError(f"Claude declined to extract from this text: {getattr(result, 'stop_details', None)}")
        if result.stop_reason == "max_tokens":
            raise ValueError("The model ran out of tokens before finishing the JSON")
        text = first_text(result.content)
        if text is None:
            raise ValueError(f"No text in the model's reply: {result.content}")
        if fmt is not None:
            # Structured outputs guarantee the text is JSON that matches the schema.
            return json.loads(text), input_tokens, output_tokens
        return self._extract_json_from_text(text), input_tokens, output_tokens
