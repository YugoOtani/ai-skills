"""ファイルの種類に合うコメントの記号を選ぶ"""
import re

SLASH, HASH, DASH = ["//"], ["#"], ["--"]
SEMICOLON, PERCENT, QUOTE = [";"], ["%"], ['"']
MARKUP, STAR = ["<!--", "-->"], ["/*", "*/"]

BY_EXTENSION = {
    **dict.fromkeys("rs js jsx mjs cjs ts tsx mts cts go java kt kts swift c h cc cpp cxx hpp m mm cs scala dart php "
                    "proto zig v sol gradle groovy fs fsx scss sass less jsonc json5 prisma glsl wgsl".split(), SLASH),
    **dict.fromkeys("py pyi rb rake sh bash zsh fish yml yaml toml pl pm r jl ex exs nix tf tfvars hcl mk cmake "
                    "graphql gql ps1 conf cfg env properties cr nim awk bzl bazel".split(), HASH),
    **dict.fromkeys("sql hs lua elm adb ads vhd vhdl".split(), DASH),
    **dict.fromkeys("lisp cl clj cljs cljc edn el scm rkt asm ini".split(), SEMICOLON),
    **dict.fromkeys("erl hrl tex sty m4".split(), PERCENT),
    **dict.fromkeys("html htm xml svg xhtml md mdx vue svelte astro".split(), MARKUP),
    "css": STAR, "ml": ["(*", "*)"], "mli": ["(*", "*)"], "vim": QUOTE,
    "erb": ["<%#", "%>"], "ejs": ["<%#", "%>"], "jinja": ["{#", "#}"], "j2": ["{#", "#}"], "hbs": ["{{!--", "--}}"],
}
BY_NAME = {**dict.fromkeys(["makefile", "dockerfile", "gemfile", "rakefile", "justfile", "cmakelists.txt", "procfile",
                            ".gitignore", ".dockerignore", ".env", "build", "workspace"], HASH), "go.mod": SLASH, "jenkinsfile": SLASH}
# 1つのファイルに複数の言語が入るもの。範囲の前で最後に開いた <script> <style> を見る
MIXED = {"html", "htm", "vue", "svelte", "astro"}
SECTION = re.compile(r"<(/?)(script|style)\b[^>]*>", re.I)


def extension_of(name):
    return name.rsplit(".", 1)[-1] if "." in name else ""


def section_mark(lines_before):
    tags = SECTION.findall("\n".join(lines_before))
    if not tags or tags[-1][0]:
        return MARKUP
    return SLASH if tags[-1][1].lower() == "script" else STAR


def mark_for(path, lines_before):
    """コメントの記号 [始め, 終わり]。知らない種類なら None"""
    name = path.rsplit("/", 1)[-1].lower()
    if name in BY_NAME or name.split(".")[0] in ("dockerfile", "makefile"):
        return BY_NAME.get(name, HASH)
    if extension_of(name) in MIXED:
        return section_mark(lines_before)
    return BY_EXTENSION.get(extension_of(name))
