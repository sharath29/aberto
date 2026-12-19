"""The kinds of things and relations Aberto records, as pydantic models graphiti-core hands to the LLM.

Graphiti reads each model's docstring as the description of the type and each field's description as the
instruction for filling it, so the wording here is part of the behaviour.
"""

from pydantic import BaseModel, Field


class Person(BaseModel):
    """A named individual at the target account or in its orbit, such as a buyer, a champion or a blocker."""

    title: str | None = Field(None, description="The person's job title, e.g. 'Staff Engineer'. Only what the text states.")
    role: str | None = Field(
        None,
        description="Their part in the deal in the seller's terms, e.g. potential_champion, blocker, economic_buyer, user. Leave empty when unclear.",
    )


class Team(BaseModel):
    """A group inside a company, such as a department or a squad."""


class Topic(BaseModel):
    """A subject, project, product, initiative or concern that people at the account care about or own."""


class Company(BaseModel):
    """An organisation: the target account itself, its customers, partners or competitors."""


# Every edge type carries the same three fields, so the graph can say how sure it is and why.
class EdgeBase(BaseModel):
    basis: str | None = Field(
        None,
        description=(
            "'known' when a source states this fact outright (an email, a reply, the seller, a public page). "
            "'inferred' when it is a guess drawn from titles, tone or context. Leave empty only if you cannot tell."
        ),
    )
    confidence: float | None = Field(None, description="How sure you are, from 0 to 1. Use 0.9 or more for stated facts and 0.5 or less for guesses.")
    source: str | None = Field(
        None,
        description=(
            "Where the fact came from, in two to four words and no full stop, e.g. \"Priya's reply\", 'Guessed from titles', "
            "'LinkedIn profile'. Never repeat the fact itself here; leave it empty if the text does not say."
        ),
    )


class REPORTS_TO(EdgeBase):
    """The first person or team reports to the second: they are managed by them or sit below them in the org chart."""


class MEMBER_OF(EdgeBase):
    """A person or team belongs to a team or company, without being its leader."""


class LEADS(EdgeBase):
    """A person heads a team, a company or an initiative: manager, director, VP or owner of the group."""


class WORKS_AT(EdgeBase):
    """A person is employed by a company. Use this for employment, not for who manages whom."""


class CHAMPIONS(EdgeBase):
    """A person or team actively advocates for the seller's product, a topic or a project inside the account."""


class OWNS(EdgeBase):
    """A person or team is accountable for a topic, project, budget or system."""


class INTRODUCED(EdgeBase):
    """The first person introduced, referred or connected the seller to the second person."""


class CAN_BLOCK(EdgeBase):
    """A person or team can stop, delay or veto a deal, a project or another person's decision (security, legal, procurement, budget)."""


class MENTIONS(EdgeBase):
    """The first entity talked about the second in a conversation without a stronger relation applying."""


EDGE_TYPES: dict[str, type[BaseModel]] = {
    "REPORTS_TO": REPORTS_TO,
    "MEMBER_OF": MEMBER_OF,
    "LEADS": LEADS,
    "WORKS_AT": WORKS_AT,
    "CHAMPIONS": CHAMPIONS,
    "OWNS": OWNS,
    "INTRODUCED": INTRODUCED,
    "CAN_BLOCK": CAN_BLOCK,
    "MENTIONS": MENTIONS,
}

ENTITY_TYPES: dict[str, type[BaseModel]] = {
    "Person": Person,
    "Team": Team,
    "Topic": Topic,
    "Company": Company,
}

# Which relations may join which kinds of node. The Entity pair is the fallback for nodes the LLM left untyped.
EDGE_TYPE_MAP: dict[tuple[str, str], list[str]] = {
    ("Person", "Person"): ["REPORTS_TO", "INTRODUCED", "CHAMPIONS", "CAN_BLOCK", "MENTIONS"],
    ("Person", "Team"): ["MEMBER_OF", "LEADS", "REPORTS_TO", "OWNS", "CHAMPIONS", "CAN_BLOCK", "MENTIONS"],
    ("Person", "Company"): ["WORKS_AT", "LEADS", "CHAMPIONS", "CAN_BLOCK", "MENTIONS"],
    ("Person", "Topic"): ["OWNS", "LEADS", "CHAMPIONS", "CAN_BLOCK", "MENTIONS"],
    ("Team", "Company"): ["MEMBER_OF", "OWNS", "MENTIONS"],
    ("Team", "Team"): ["REPORTS_TO", "MEMBER_OF", "MENTIONS"],
    ("Team", "Topic"): ["OWNS", "CHAMPIONS", "CAN_BLOCK", "MENTIONS"],
    ("Company", "Topic"): ["OWNS", "MENTIONS"],
    ("Entity", "Entity"): list(EDGE_TYPES.keys()),
}

EXTRACTION_INSTRUCTIONS = (
    "This graph is a sales rep's memory of one target account. 'The seller' or 'Aberto' is the person selling, not an entity to record. "
    "Prefer Person, Team, Topic and Company nodes over generic ones. Record who works where, who reports to whom, who leads or owns what, "
    "who champions or could block the deal, and who introduced whom. Fill basis with 'known' only for facts a source states; "
    "a role or reporting line that is only guessed from titles or tone is 'inferred'. Never invent a person who is not named."
)
