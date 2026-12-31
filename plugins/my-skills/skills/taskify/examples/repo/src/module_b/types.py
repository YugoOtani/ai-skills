from dataclasses import dataclass


@dataclass
class TypeA:
    name: str
    limit: int | None = None
