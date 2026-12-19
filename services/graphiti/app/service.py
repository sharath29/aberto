"""The Graphiti-backed operations behind the HTTP routes."""

from __future__ import annotations

import asyncio
import logging
import os
from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4

from anthropic import AsyncAnthropic
from graphiti_core import Graphiti
from graphiti_core.cross_encoder.openai_reranker_client import OpenAIRerankerClient
from graphiti_core.driver.falkordb_driver import FalkorDriver
from graphiti_core.edges import EntityEdge
from graphiti_core.embedder.openai import OpenAIEmbedder, OpenAIEmbedderConfig
from graphiti_core.errors import EdgeNotFoundError
from graphiti_core.llm_client import LLMRuntime, LLMTransport, PromptRoutes
from graphiti_core.llm_client.config import LLMConfig
from graphiti_core.nodes import EntityNode, EpisodeType

from . import logic
from .llm import StructuredAnthropicClient
from .ontology import EDGE_TYPE_MAP, EDGE_TYPES, ENTITY_TYPES, EXTRACTION_INSTRUCTIONS
from .schemas import EpisodeRequest, FactRequest, SearchRequest

log = logging.getLogger("graphiti-service")

EMBEDDING_MODEL = "text-embedding-3-small"
EDGE_MATCH = "()-[e:RELATES_TO {uuid: $uuid}]->()"


class NotFound(Exception):
    """The edge is not in that group."""


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise logic.BadInput(f"not an ISO time: {value}") from exc
    # A time without a zone is read as UTC so graphiti never compares naive and aware datetimes.
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def build_graphiti() -> Graphiti:
    anthropic_key = os.environ.get("ANTHROPIC_API_KEY")
    openai_key = os.environ.get("OPENAI_API_KEY")
    if not anthropic_key or not openai_key:
        raise RuntimeError("ANTHROPIC_API_KEY and OPENAI_API_KEY must both be set")

    # The client asks for JSON with structured outputs (see llm.py), so the current models work.
    model = os.environ.get("GRAPHITI_LLM_MODEL", "claude-opus-5-5")
    small = os.environ.get("GRAPHITI_SMALL_MODEL", "claude-haiku-5-5")
    effort = os.environ.get("GRAPHITI_LLM_EFFORT", "low")

    driver = FalkorDriver(
        host=os.environ.get("FALKORDB_HOST", "localhost"),
        port=int(os.environ.get("FALKORDB_PORT", "6379")),
        username=os.environ.get("FALKORDB_USERNAME") or None,
        password=os.environ.get("FALKORDB_PASSWORD") or None,
    )

    client = StructuredAnthropicClient(
        LLMConfig(api_key=anthropic_key, model=model, small_model=small),
        client=AsyncAnthropic(api_key=anthropic_key, max_retries=2),
        effort=effort,
    )
    transport = LLMTransport(client)
    big = transport.model(model)
    light = transport.model(small)
    # Summaries and timestamp lookups are easy work, so they go to the small model. Extraction and deduplication stay on the big one.
    runtime = LLMRuntime(
        model=big,
        routes=PromptRoutes(
            extract_nodes=PromptRoutes.ExtractNodes(
                extract_summaries_batch=light, extract_entity_summaries_from_episodes=light
            ),
            extract_edges=PromptRoutes.ExtractEdges(extract_timestamps=light, extract_timestamps_batch=light),
            summarize_nodes=light,
        ),
    )

    embedder = OpenAIEmbedder(OpenAIEmbedderConfig(api_key=openai_key, embedding_model=EMBEDDING_MODEL))
    # The reranker is built but search below uses reciprocal rank fusion, so only the OpenAI key is ever needed.
    reranker = OpenAIRerankerClient(config=LLMConfig(api_key=openai_key))
    return Graphiti(graph_driver=driver, llm_runtime=runtime, embedder=embedder, cross_encoder=reranker)


class GraphService:
    def __init__(self, graphiti: Graphiti):
        self.graphiti = graphiti
        self.ready = False
        # Graphiti wants episodes of one group added in order, so writes to a group take turns.
        self._locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self._known_groups: set[str] = set()
        # Verdicts given while a write to the group was running. Confirm and Wrong do not wait for the lock (the seller is waiting on
        # them, and an episode can hold it for a minute), but graphiti re-saves edges it loaded before the click with every property
        # replaced. So the write, once done, gives each verdict made during it again.
        self._verdicts_during_write: dict[str, dict[str, str]] = defaultdict(dict)

    async def start(self) -> None:
        await self.graphiti.build_indices_and_constraints()
        self.ready = True

    async def stop(self) -> None:
        await self.graphiti.close()

    async def check(self) -> None:
        await self.graphiti.driver.health_check()

    # Each group is its own FalkorDB graph, so the driver for a group is a clone pointing at that graph.
    def _driver(self, gid: str):
        return self.graphiti.driver.clone(database=gid)

    async def _ensure_group(self, gid: str) -> None:
        if gid in self._known_groups:
            return
        await self._driver(gid).build_indices_and_constraints()
        self._known_groups.add(gid)

    async def _group_exists(self, gid: str) -> bool:
        return gid in await self.graphiti.driver.client.list_graphs()

    async def _set_edge(self, gid: str, uuid: str, sets: dict[str, object]) -> None:
        clause = ", ".join(f"e.{key} = ${key}" for key in sets)
        await self._driver(gid).execute_query(f"MATCH {EDGE_MATCH} SET {clause}", uuid=uuid, **sets)

    async def _get_edge(self, gid: str, uuid: str) -> EntityEdge:
        # Querying a graph that does not exist would create it empty, so a wrong group id must be refused first.
        if not await self._group_exists(gid):
            raise NotFound(f"edge {uuid} is not in this group")
        try:
            return await self.graphiti.edges.entity.get_by_uuid(uuid, group_id=gid)
        except EdgeNotFoundError as exc:
            raise NotFound(f"edge {uuid} is not in this group") from exc

    async def add_episode(self, req: EpisodeRequest) -> dict:
        gid = logic.to_graph_group_id(req.group_id)
        reference_time = parse_time(req.reference_time) or utc_now()
        async with self._locks[gid], self._keeping_verdicts(gid):
            await self._ensure_group(gid)
            results = await self.graphiti.add_episode(
                name=req.name,
                episode_body=req.body,
                source_description=logic.with_kind_prefix(req.kind, req.source_description),
                reference_time=reference_time,
                source=EpisodeType.text,
                entity_types=ENTITY_TYPES,
                edge_types=EDGE_TYPES,
                edge_type_map=EDGE_TYPE_MAP,
                custom_extraction_instructions=EXTRACTION_INSTRUCTIONS,
                group_id=gid,
            )
            episode_uuid = results.episode.uuid
            for edge in results.edges:
                if not logic.is_new_edge_for(episode_uuid, edge.episodes):
                    continue
                resolved = logic.resolve_new_edge_attributes(edge.attributes, req.default_basis, req.default_source)
                await self._set_edge(gid, edge.uuid, resolved)
                edge.attributes = {**edge.attributes, **resolved}
        return {
            "episode_uuid": episode_uuid,
            "nodes": [logic.flatten_node(node) for node in results.nodes],
            "edges": [logic.flatten_edge(edge) for edge in results.edges],
        }

    async def add_fact(self, req: FactRequest) -> dict:
        gid = logic.to_graph_group_id(req.group_id)
        async with self._locks[gid], self._keeping_verdicts(gid):
            await self._ensure_group(gid)
            existing = await self.graphiti.nodes.entity.get_by_group_ids([gid])
            source = await self._node_for(gid, existing, req.source)
            target = await self._node_for(gid, existing, req.target)
            attributes = {
                "basis": req.basis,
                "confidence": logic.normalize_confidence(req.confidence),
                "source": logic.clean_text(req.source_text),
            }
            edge = EntityEdge(
                group_id=gid,
                source_node_uuid=source.uuid,
                target_node_uuid=target.uuid,
                created_at=utc_now(),
                name=req.relation,
                fact=req.fact,
                valid_at=parse_time(req.valid_at),
                attributes=attributes,
            )
            results = await self.graphiti.add_triplet(source, edge, target)
            saved = next((e for e in results.edges if e.uuid == edge.uuid), None)
            if saved is None:
                # graphiti found the same fact already stored and returned that edge without merging ours. The seller's statement
                # is the better evidence, so its basis, confidence and source are written over the stored ones.
                saved = results.edges[0]
                await self._set_edge(gid, saved.uuid, attributes)
                saved.attributes = {**saved.attributes, **attributes}
        return {"edge": logic.flatten_edge(saved)}

    async def _node_for(self, gid: str, existing: list[EntityNode], end) -> EntityNode:
        """Reuse the node with this name when the group has one, so 'Priya Nair' stays one node."""
        attributes = {k: v for k, v in (end.attributes or {}).items() if v is not None}
        found = logic.find_by_name(existing, end.name)
        if found is not None:
            # Attributes merge onto the node by graphiti, and the type label is added when the node was untyped.
            return EntityNode(
                uuid=found.uuid,
                name=found.name,
                group_id=gid,
                labels=logic.labels_for(end.type),
                attributes=attributes,
            )
        node = EntityNode(name=end.name.strip(), group_id=gid, labels=logic.labels_for(end.type), attributes=attributes)
        # Saving it first means add_triplet finds it by uuid and does not ask the LLM to deduplicate it.
        await self.graphiti.nodes.entity.save(node)
        existing.append(node)
        return node

    async def confirm(self, uuid: str, group_id: str) -> dict:
        return await self._give_verdict(uuid, group_id, "confirm")

    async def reject(self, uuid: str, group_id: str) -> dict:
        return await self._give_verdict(uuid, group_id, "reject")

    async def _give_verdict(self, uuid: str, group_id: str, verdict: str) -> dict:
        gid = logic.to_graph_group_id(group_id)
        await self._write_verdict(gid, uuid, verdict, await self._get_edge(gid, uuid))
        if self._locks[gid].locked():
            self._verdicts_during_write[gid][uuid] = verdict
        return {"edge": logic.flatten_edge(await self._get_edge(gid, uuid))}

    async def _write_verdict(self, gid: str, uuid: str, verdict: str, edge: EntityEdge) -> None:
        updates = logic.confirm_updates(edge) if verdict == "confirm" else logic.reject_updates(edge, utc_now())
        await self._set_edge(gid, uuid, updates)

    @asynccontextmanager
    async def _keeping_verdicts(self, gid: str):
        """Around a write that holds the group's lock: afterwards, give again any verdict the write may have saved over."""
        self._verdicts_during_write.pop(gid, None)
        try:
            yield
        finally:
            pending = self._verdicts_during_write.pop(gid, {})
            for uuid, verdict in pending.items():
                try:
                    edge = await self._get_edge(gid, uuid)
                    wanted = "confirmed" if verdict == "confirm" else "rejected"
                    if (edge.attributes or {}).get("verdict") != wanted:
                        await self._write_verdict(gid, uuid, verdict, edge)
                except NotFound:
                    continue
                except Exception:
                    log.exception("could not give verdict %s on %s again after a write", verdict, uuid)

    async def graph(self, group_id: str) -> dict:
        gid = logic.to_graph_group_id(group_id)
        if not await self._group_exists(gid):
            return {"nodes": [], "edges": [], "episodes": []}
        nodes = await self.graphiti.nodes.entity.get_by_group_ids([gid])
        edges = await self.graphiti.edges.entity.get_by_group_ids([gid])
        episodes = await self.graphiti.nodes.episode.get_by_group_ids([gid])
        records, _, _ = await self._driver(gid).execute_query(
            "MATCH (ep:Episodic)-[:MENTIONS]->(n:Entity) RETURN ep.uuid AS episode, n.uuid AS node"
        )
        mentions: dict[str, list[str]] = defaultdict(list)
        for record in records:
            mentions[record["episode"]].append(record["node"])
        return {
            "nodes": [logic.flatten_node(n) for n in nodes],
            "edges": [logic.flatten_edge(e) for e in edges],
            "episodes": [logic.flatten_episode(ep, mentions.get(ep.uuid, [])) for ep in episodes],
        }

    async def search(self, req: SearchRequest) -> dict:
        gid = logic.to_graph_group_id(req.group_id)
        if not await self._group_exists(gid):
            return {"edges": []}
        found = await self.graphiti.search(req.query, group_ids=[gid], limit=req.limit)
        edges = [logic.flatten_edge(edge) for edge in found.edges]
        # A fact the seller rejected is wrong, so the agent must not recall it.
        return {"edges": [edge for edge in edges if edge["verdict"] != "rejected"]}

    async def delete_group(self, group_id: str) -> None:
        gid = logic.to_graph_group_id(group_id)
        async with self._locks[gid]:
            self._verdicts_during_write.pop(gid, None)
            if await self._group_exists(gid):
                await self.graphiti.driver.client.select_graph(gid).delete()
            self._known_groups.discard(gid)
