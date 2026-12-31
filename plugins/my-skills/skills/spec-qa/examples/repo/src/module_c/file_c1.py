from module_c.types import TypeB


def load_all():
    rows = read_file()
    return [restore(row) for row in rows]


def restore(row):
    return TypeB(id=row["id"], name=row["name"])


def save(name):
    rows = read_file()
    rows.append({"id": len(rows) + 1, "name": name})
    write_file(rows)
