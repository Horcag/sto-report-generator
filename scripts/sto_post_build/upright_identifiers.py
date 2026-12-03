from typing import Any

MATHML_NS = "http://www.w3.org/1998/Math/MathML"

UPRIGHT_OPERATOR_COMMANDS = {
    r"\arccos",
    r"\arcsin",
    r"\arctan",
    r"\arg",
    r"\cos",
    r"\cosh",
    r"\cot",
    r"\coth",
    r"\csc",
    r"\deg",
    r"\det",
    r"\dim",
    r"\exp",
    r"\gcd",
    r"\hom",
    r"\inf",
    r"\ker",
    r"\lg",
    r"\lim",
    r"\liminf",
    r"\limsup",
    r"\ln",
    r"\log",
    r"\max",
    r"\min",
    r"\Pr",
    r"\sec",
    r"\sin",
    r"\sinh",
    r"\sup",
    r"\tan",
    r"\tanh",
}


def _has_private_use_char(value: str) -> bool:
    return any("\ue000" <= ch <= "\uf8ff" for ch in value)


def normalize_upright_mathml_identifiers(root: Any) -> None:
    """Preserve named operators, multi-character \\mathrm identifiers and \\bmod as upright mtext."""
    mi_tag = f"{{{MATHML_NS}}}mi"
    mo_tag = f"{{{MATHML_NS}}}mo"
    mtext_tag = f"{{{MATHML_NS}}}mtext"
    for identifier in root.iter(mi_tag, mo_tag):
        command = identifier.get("data-latex", "")
        variant = identifier.get("mathvariant", "")
        text = identifier.text or ""
        trimmed = text.strip()
        is_binary_mod = (
            identifier.tag == mo_tag and r"\mmlToken{mo}" in command and trimmed == "mod"
        )
        is_named_operator = (
            command.startswith(r"\operatorname{") or command in UPRIGHT_OPERATOR_COMMANDS
        )
        is_multichar_upright = (
            identifier.tag == mi_tag
            and len(trimmed) > 1
            and not _has_private_use_char(trimmed)
            and variant in {"", "normal"}
        )
        if not (is_binary_mod or is_named_operator or is_multichar_upright):
            continue
        identifier.tag = mtext_tag
        if is_binary_mod:
            identifier.text = "\u00a0mod\u00a0"
