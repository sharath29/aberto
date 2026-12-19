from datetime import datetime, timezone

import pytest
from graphiti_core.edges import EntityEdge
from graphiti_core.nodes import EntityNode, EpisodicNode, EpisodeType

from app import logic
from app.ontology import EDGE_TYPE_MAP, EDGE_TYPES, ENTITY_TYPES

NOW = datetime(2026, 12, 19, 10, 0, tzinfo=timezone.utc)


def make_edge(**overrides):
    fields = dict(
        uuid="e1",
        group_id="g",
        source_node_uuid="a",
        target_node_uuid="b",
        created_at=NOW,
        name="WORKS_AT",
        fact="Priya works at Northwind",
        episodes=["ep1"],
        attributes={},
    )
    fields.update(overrides)
    return EntityEdge(**fields)


def test_group_id_uuid_passes_through():
    raw = "3f2b8c1e-9d4a-4e6b-8a1f-0c2d3e4f5a6b"
    assert logic.to_graph_group_id(raw) == raw


def test_group_id_unsafe_characters_are_replaced_without_collisions():
    a = logic.to_graph_group_id("mission 1/a")
    b = logic.to_graph_group_id("mission 1.a")
    assert a != b
    assert a.startswith("mission_1_a_")
    assert all(c.isalnum() or c in "_-" for c in a)


def test_group_id_empty_is_rejected():
    with pytest.raises(logic.BadInput):
        logic.to_graph_group_id("  ")


def test_names_match_ignoring_case_and_spacing():
    node = EntityNode(name="Priya Nair", group_id="g")
    assert logic.find_by_name([node], "  priya   NAIR ") is node
    assert logic.find_by_name([node], "Marcus Webb") is None
    assert logic.find_by_name([node], "") is None


def test_entity_type_of():
    assert logic.entity_type_of(["Entity", "Person"]) == "Person"
    assert logic.entity_type_of(["Entity"]) == "Entity"
    assert logic.entity_type_of([]) == "Entity"


def test_basis_missing_defaults_to_known():
    out = logic.resolve_new_edge_attributes({}, None, None)
    assert out == {"basis": "known", "confidence": None, "source": None}


def test_basis_missing_takes_episode_default():
    assert logic.resolve_new_edge_attributes({}, "unknown", None)["basis"] == "unknown"


def test_inferred_default_forces_inferred_over_llm_known():
    out = logic.resolve_new_edge_attributes({"basis": "known", "confidence": 0.95}, "inferred", "Aberto's research")
    assert out["basis"] == "inferred"
    assert out["source"] == "Aberto's research"


def test_llm_basis_is_kept_when_default_is_not_inferred():
    assert logic.resolve_new_edge_attributes({"basis": " Inferred "}, "known", None)["basis"] == "inferred"


def test_llm_source_beats_default_source_and_junk_is_dropped():
    out = logic.resolve_new_edge_attributes({"basis": "maybe", "confidence": "high", "source": "Priya's reply"}, None, "x")
    assert out == {"basis": "known", "confidence": None, "source": "Priya's reply"}


def test_confidence_is_clamped():
    assert logic.normalize_confidence(7) == 1.0
    assert logic.normalize_confidence(-1) == 0.0
    assert logic.normalize_confidence(True) is None


def test_new_edge_detection():
    assert logic.is_new_edge_for("ep1", ["ep1"])
    assert not logic.is_new_edge_for("ep1", ["ep0", "ep1"])


def test_flatten_edge_lifts_attributes():
    edge = make_edge(attributes={"basis": "inferred", "confidence": 0.4, "source": "Guessed from titles", "verdict": "rejected"})
    flat = logic.flatten_edge(edge)
    assert flat["basis"] == "inferred"
    assert flat["confidence"] == 0.4
    assert flat["source"] == "Guessed from titles"
    assert flat["verdict"] == "rejected"
    assert flat["source_uuid"] == "a" and flat["target_uuid"] == "b"
    assert flat["episodes"] == ["ep1"]
    assert flat["invalid_at"] is None


def test_flatten_edge_without_attributes_is_known():
    flat = logic.flatten_edge(make_edge())
    assert flat["basis"] == "known"
    assert flat["verdict"] is None and flat["source"] is None


def test_flatten_edge_dates_are_iso_strings():
    flat = logic.flatten_edge(make_edge(valid_at=NOW, expired_at=NOW))
    assert flat["valid_at"] == NOW.isoformat()
    assert flat["expired_at"] == NOW.isoformat()


def test_flatten_node_and_episode():
    node = EntityNode(name="Priya Nair", group_id="g", labels=["Entity", "Person"], summary="", attributes={"title": "Staff Engineer"}, created_at=NOW)
    flat = logic.flatten_node(node)
    assert flat["type"] == "Person" and flat["summary"] is None
    assert flat["attributes"] == {"title": "Staff Engineer"}
    episode = EpisodicNode(
        name="Reply", group_id="g", source=EpisodeType.text, source_description="reply: Priya", content="hi", valid_at=NOW, created_at=NOW
    )
    assert logic.flatten_episode(episode, ["n1"])["mentions"] == ["n1"]


def test_kind_prefix():
    assert logic.with_kind_prefix("reply", "reply: Priya Nair via email") == "reply: Priya Nair via email"
    assert logic.with_kind_prefix("reply", "Priya Nair via email") == "reply: Priya Nair via email"
    assert logic.with_kind_prefix("brief", "") == "brief"


def test_ontology_is_consistent():
    assert set(ENTITY_TYPES) == set(logic.ENTITY_TYPES)
    assert set(EDGE_TYPES) == {"REPORTS_TO", "MEMBER_OF", "LEADS", "WORKS_AT", "CHAMPIONS", "OWNS", "INTRODUCED", "CAN_BLOCK", "MENTIONS"}
    for names in EDGE_TYPE_MAP.values():
        assert set(names) <= set(EDGE_TYPES)
    for model in EDGE_TYPES.values():
        assert {"basis", "confidence", "source"} <= set(model.model_fields)
        assert not {"basis", "confidence", "source"} & set(EntityEdge.model_fields)


def test_person_fields_do_not_collide_with_graphiti_node_fields():
    from graphiti_core.utils.ontology_utils.entity_types_utils import validate_entity_types

    assert validate_entity_types(ENTITY_TYPES)


def test_entity_type_is_stable_when_a_node_holds_two_types():
    assert logic.entity_type_of(["Entity", "Topic", "Company"]) == "Topic"
    assert logic.entity_type_of(["Company", "Topic", "Entity"]) == "Topic"


def test_reject_keeps_dates_of_an_edge_that_was_already_retired():
    edge = make_edge(invalid_at=NOW, expired_at=NOW)
    later = datetime(2026, 12, 20, tzinfo=timezone.utc)
    updates = logic.reject_updates(edge, later)
    assert updates["verdict"] == "rejected"
    assert updates["invalid_at"] == NOW.isoformat()
    assert updates["expired_at"] == NOW.isoformat()


def test_reject_stamps_a_live_edge():
    updates = logic.reject_updates(make_edge(), NOW)
    assert updates["invalid_at"] == updates["expired_at"] == NOW.isoformat()


def test_confirm_revives_a_rejected_edge_but_not_a_replaced_one():
    live = make_edge()
    rejected = make_edge(attributes={"verdict": "rejected", **logic.reject_updates(live, NOW)}, invalid_at=NOW, expired_at=NOW)
    revived = logic.confirm_updates(rejected)
    assert revived["invalid_at"] is None and revived["expired_at"] is None
    assert revived[logic.RETIRED_BY_REJECTION] is None
    replaced = make_edge(invalid_at=NOW, expired_at=NOW)
    assert "invalid_at" not in logic.confirm_updates(replaced)


def test_confirm_after_reject_keeps_a_replaced_edge_replaced():
    # A newer fact replaced this one, then the seller rejected it, then confirmed it: it must stay replaced.
    replaced = make_edge(invalid_at=NOW, expired_at=NOW)
    later = datetime(2026, 12, 20, tzinfo=timezone.utc)
    rejection = logic.reject_updates(replaced, later)
    assert rejection[logic.RETIRED_BY_REJECTION] is None
    rejected = make_edge(attributes={"verdict": "rejected", **rejection}, invalid_at=NOW, expired_at=NOW)
    confirmed = logic.confirm_updates(rejected)
    assert "invalid_at" not in confirmed and "expired_at" not in confirmed
    assert confirmed["verdict"] == "confirmed"


def test_reject_notes_only_the_dates_it_stamps():
    half = make_edge(invalid_at=NOW)
    assert logic.reject_updates(half, NOW)[logic.RETIRED_BY_REJECTION] == "expired_at"
    assert logic.reject_updates(make_edge(), NOW)[logic.RETIRED_BY_REJECTION] == "invalid_at,expired_at"


def test_outcomes_and_notes_are_accepted_episodes():
    from app.schemas import EpisodeRequest

    for kind in ("outcome", "note"):
        req = EpisodeRequest(group_id="m", name="Win · Dec 19", body="The deal moved forward.", kind=kind, source_description=f"{kind}: x", reference_time="2026-12-19T10:00:00Z")
        assert req.kind == kind
    assert "outcome" in logic.CONVERSATION_KINDS and "note" in logic.EPISODE_KINDS and "note" not in logic.CONVERSATION_KINDS
