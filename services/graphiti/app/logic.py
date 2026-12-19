"""Pure helpers: group ids, name matching, basis defaults and flattening graphiti-core objects into the API shapes.

Nothing here touches the network or the database, so it is covered by plain unit tests.
"""

from __future__ import annotations

import hashlib
import re
from datetime import datetime
from typing import Any, Iterable, Protocol

ENTITY_TYPES = ("Person", "Team", "Topic", "Company")
BASES = ("known", "inferred", "unknown")
CONVERSATION_KINDS = ("sent_email", "sent_linkedin", "reply", "seller_chat", "outcome")
EPISODE_KINDS = ("finding", "brief", "note") + CONVERSATION_KINDS

class BadInput(Exception):
    """The caller sent something the service cannot use. Only this becomes a 422, so server faults stay 5xx and are retried."""


_VALID_GROUP = re.compile(r"^[A-Za-z0-9_-]+$")


def to_graph_group_id(raw: str) -> str:
    """Return the id graphiti-core accepts for a caller's group id.

    graphiti-core allows ASCII letters, digits, dashes and underscores, so a mission UUID passes through
    untouched. Anything else is made safe, with a short hash so two different raw ids cannot collapse into one group.
    """
    raw = (raw or "").strip()
    if not raw:
        raise BadInput("group_id must not be empty")
    if _VALID_GROUP.match(raw):
        return raw
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", raw)
    return f"{safe}_{hashlib.sha1(raw.encode()).hexdigest()[:8]}"


def normalize_name(name: str) -> str:
    """Case and spacing do not make a different person: 'Priya  Nair' and 'priya nair' are one node."""
    return re.sub(r"\s+", " ", (name or "").strip()).casefold()


class _Named(Protocol):
    name: str


def find_by_name(nodes: Iterable[Any], name: str) -> Any | None:
    """The first node whose name matches, ignoring case and spacing, or None."""
    wanted = normalize_name(name)
    if not wanted:
        return None
    for node in nodes:
        if normalize_name(node.name) == wanted:
            return node
    return None


def entity_type_of(labels: Iterable[str]) -> str:
    """One of our entity types when graphiti classified the node, else 'Entity'.

    graphiti merges labels as a set, so a node can carry two types. Walking our own order keeps the answer the same on every read.
    """
    present = set(labels)
    for entity_type in ENTITY_TYPES:
        if entity_type in present:
            return entity_type
    return "Entity"


def labels_for(entity_type: str) -> list[str]:
    return ["Entity", entity_type]


def normalize_basis(value: Any) -> str | None:
    """The basis in canonical form, or None when the LLM left it empty or wrote something else."""
    if not isinstance(value, str):
        return None
    cleaned = value.strip().lower()
    return cleaned if cleaned in BASES else None


def normalize_confidence(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return max(0.0, min(1.0, float(value)))


def clean_text(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def resolve_new_edge_attributes(
    attributes: dict[str, Any], default_basis: str | None, default_source: str | None
) -> dict[str, Any]:
    """The basis, confidence and source to store on an edge an episode just created.

    A low-confidence finding must never produce known facts, so default_basis 'inferred' wins over whatever the LLM said.
    Otherwise the LLM's basis is kept, and an empty one takes the episode's default, falling back to known.
    """
    basis = normalize_basis(attributes.get("basis"))
    default = normalize_basis(default_basis)
    if default == "inferred":
        basis = "inferred"
    elif basis is None:
        basis = default or "known"
    return {
        "basis": basis,
        "confidence": normalize_confidence(attributes.get("confidence")),
        "source": clean_text(attributes.get("source")) or clean_text(default_source),
    }


RETIRED_BY_REJECTION = "retired_by_rejection"
"""Edge property naming the dates a rejection stamped ("invalid_at,expired_at"), so a later confirmation clears only those."""


def confirm_updates(edge: Any) -> dict[str, Any]:
    """
    What a confirmation writes. A fact the seller rejected earlier comes back to life, but one that a newer fact replaced stays
    replaced: only the dates the rejection itself stamped are cleared, never ones a superseding fact set.
    """
    updates: dict[str, Any] = {"basis": "known", "confidence": 1.0, "verdict": "confirmed"}
    attributes = edge.attributes or {}
    if attributes.get("verdict") == "rejected":
        stamped = [f for f in str(attributes.get(RETIRED_BY_REJECTION) or "").split(",") if f in ("invalid_at", "expired_at")]
        updates.update({field: None for field in stamped})
        updates[RETIRED_BY_REJECTION] = None
    return updates


def reject_updates(edge: Any, now: datetime) -> dict[str, Any]:
    """What a rejection writes. A fact that was already retired keeps the dates it was retired with; the dates it stamps are noted."""
    stamp = now.isoformat()
    stamped = [field for field in ("invalid_at", "expired_at") if getattr(edge, field) is None]
    return {
        "verdict": "rejected",
        "expired_at": iso(edge.expired_at) or stamp,
        "invalid_at": iso(edge.invalid_at) or stamp,
        RETIRED_BY_REJECTION: ",".join(stamped) or None,
    }


def is_new_edge_for(episode_uuid: str, edge_episodes: list[str]) -> bool:
    """True when the episode is the only source of the edge, which means the episode created it."""
    return list(edge_episodes) == [episode_uuid]


def iso(value: datetime | str | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return value.isoformat()


def flatten_edge(edge: Any) -> dict[str, Any]:
    """An EntityEdge as the service's RawEdge: custom attributes lifted to basis, confidence, source and verdict."""
    attributes = edge.attributes or {}
    verdict = attributes.get("verdict")
    return {
        "uuid": edge.uuid,
        "source_uuid": edge.source_node_uuid,
        "target_uuid": edge.target_node_uuid,
        "name": edge.name,
        "fact": edge.fact,
        "basis": normalize_basis(attributes.get("basis")) or "known",
        "confidence": normalize_confidence(attributes.get("confidence")),
        "source": clean_text(attributes.get("source")),
        "verdict": verdict if verdict in ("confirmed", "rejected") else None,
        "valid_at": iso(edge.valid_at),
        "invalid_at": iso(edge.invalid_at),
        "expired_at": iso(edge.expired_at),
        "created_at": iso(edge.created_at),
        "episodes": list(edge.episodes or []),
    }


def flatten_node(node: Any) -> dict[str, Any]:
    return {
        "uuid": node.uuid,
        "name": node.name,
        "type": entity_type_of(node.labels or []),
        "summary": clean_text(node.summary),
        "attributes": dict(node.attributes or {}),
        "created_at": iso(node.created_at),
    }


def flatten_episode(episode: Any, mentions: list[str]) -> dict[str, Any]:
    return {
        "uuid": episode.uuid,
        "name": episode.name,
        "content": episode.content,
        "source_description": episode.source_description,
        "valid_at": iso(episode.valid_at),
        "created_at": iso(episode.created_at),
        "mentions": mentions,
    }


def with_kind_prefix(kind: str, source_description: str) -> str:
    """The app promises source_description starts with the kind; make sure it does."""
    text = (source_description or "").strip()
    return text if text.startswith(kind) else f"{kind}: {text}" if text else kind
