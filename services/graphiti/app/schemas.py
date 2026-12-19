"""Request and response bodies of the HTTP API. The response shapes match src/graph/types.ts in the app."""

from typing import Any, Literal

from pydantic import BaseModel, Field

Basis = Literal["known", "inferred", "unknown"]
EntityType = Literal["Person", "Team", "Topic", "Company"]
EpisodeKind = Literal["finding", "brief", "sent_email", "sent_linkedin", "reply", "seller_chat", "outcome", "note"]


class RawNode(BaseModel):
    uuid: str
    name: str
    type: str
    summary: str | None
    attributes: dict[str, Any]
    created_at: str | None


class RawEdge(BaseModel):
    uuid: str
    source_uuid: str
    target_uuid: str
    name: str
    fact: str
    basis: Basis
    confidence: float | None
    source: str | None
    verdict: Literal["confirmed", "rejected"] | None
    valid_at: str | None
    invalid_at: str | None
    expired_at: str | None
    created_at: str | None
    episodes: list[str]


class RawEpisode(BaseModel):
    uuid: str
    name: str
    content: str
    source_description: str
    valid_at: str | None
    created_at: str | None
    mentions: list[str]


class RawGraph(BaseModel):
    nodes: list[RawNode]
    edges: list[RawEdge]
    episodes: list[RawEpisode]


class EpisodeRequest(BaseModel):
    group_id: str = Field(min_length=1, max_length=200)
    name: str = Field(max_length=500)
    body: str = Field(min_length=1, max_length=100_000)
    kind: EpisodeKind
    source_description: str = Field(max_length=2000)
    reference_time: str = Field(max_length=64)
    default_basis: Basis | None = None
    default_source: str | None = Field(None, max_length=1000)


class EpisodeResponse(BaseModel):
    episode_uuid: str
    nodes: list[RawNode]
    edges: list[RawEdge]


class FactEnd(BaseModel):
    name: str = Field(min_length=1, max_length=500)
    type: EntityType
    attributes: dict[str, Any] | None = None


class FactRequest(BaseModel):
    group_id: str = Field(min_length=1, max_length=200)
    source: FactEnd
    target: FactEnd
    relation: str = Field(min_length=1, max_length=200)
    fact: str = Field(min_length=1, max_length=2000)
    basis: Basis
    confidence: float | None = None
    source_text: str | None = Field(None, max_length=1000)
    valid_at: str | None = Field(None, max_length=64)


class EdgeResponse(BaseModel):
    edge: RawEdge


class VerdictRequest(BaseModel):
    group_id: str = Field(min_length=1, max_length=200)


class SearchRequest(BaseModel):
    group_id: str = Field(min_length=1, max_length=200)
    query: str = Field(min_length=1, max_length=2000)
    limit: int = Field(10, ge=1, le=100)


class SearchResponse(BaseModel):
    edges: list[RawEdge]
