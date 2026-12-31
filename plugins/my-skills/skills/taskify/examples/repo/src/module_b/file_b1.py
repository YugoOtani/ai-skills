from module_c.file_c1 import load_all


def run(request):
    found = load_all()
    found = [item for item in found if request.name in item.name]

    found.sort(key=lambda item: item.id)
    return found[:request.limit]
