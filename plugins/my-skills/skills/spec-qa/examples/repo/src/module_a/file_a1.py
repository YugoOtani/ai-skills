from module_b.file_b1 import run
from module_b.types import TypeA


def handle(line):
    name, _, rest = line.partition(" ")
    if name not in COMMANDS:
        return f"unknown: {name}"

    request = parse(rest)
    items = run(request)
    return "\n".join(item.name for item in items)


def parse(rest):
    words = rest.split()
    limit = None
    if words and words[0].startswith("limit:"):
        limit = int(words.pop(0).removeprefix("limit:"))

    return TypeA(name=" ".join(words), limit=limit)


def add(line):
    request = parse(line)
    save(request.name)
