#!/usr/bin/env python3
import argparse
import json
import sys

from argostranslate import translate

try:
    import opencc
except Exception:
    opencc = None


FROM_CODE = "en"
TO_CODE = "zt"

DEFAULT_DICTIONARY = [
    {"source": "Galaxy AI", "target": "Galaxy AI", "mode": "preserve"},
    {"source": "Circle to Search", "target": "一圈即搜", "mode": "replace"},
    {"source": "Samsung Account", "target": "Samsung Account", "mode": "preserve"},
    {"source": "One UI", "target": "One UI", "mode": "preserve"},
    {"source": "Galaxy Store", "target": "Galaxy Store", "mode": "preserve"},
    {"source": "SmartThings", "target": "SmartThings", "mode": "preserve"},
]

TERM_FIXES = {
    "水龍頭": "輕觸",
    "竊聽": "輕觸",
    "設定值": "設定",
    "設定值。": "設定。",
    "銀河AI": "Galaxy AI",
    "銀河 AI": "Galaxy AI",
    "圓圈搜索": "一圈即搜",
    "圓圈搜尋": "一圈即搜",
    "搜尋圈": "一圈即搜",
    "薩姆森帳戶": "Samsung Account",
    "三星賬戶": "Samsung Account",
    "一個UI": "One UI",
    "銀河商店": "Galaxy Store",
    "智能物": "SmartThings",
    "顯示器": "顯示",
}


def find_translation():
    installed_languages = translate.get_installed_languages()
    from_lang = next((lang for lang in installed_languages if lang.code == FROM_CODE), None)
    to_lang = next((lang for lang in installed_languages if lang.code == TO_CODE), None)
    if not from_lang or not to_lang:
        return None, installed_languages
    return from_lang.get_translation(to_lang), installed_languages


def traditionalize(text):
    if opencc is None:
        return text
    try:
        converter = opencc.OpenCC("s2twp")
        return converter.convert(text)
    except Exception:
        return text


def restore_terms(text):
    output = text
    for source, target in TERM_FIXES.items():
        output = output.replace(source, target)
    return output


def normalize_dictionary(entries):
    normalized = []
    for item in DEFAULT_DICTIONARY + list(entries or []):
        source = str(item.get("source", "")).strip()
        mode = "preserve" if item.get("mode") == "preserve" else "replace"
        target = source if mode == "preserve" else str(item.get("target", "")).strip()
        if source and target:
            normalized.append({"source": source, "target": target, "source_lower": source.lower()})
    return sorted(normalized, key=lambda entry: len(entry["source"]), reverse=True)


def split_by_dictionary(text, dictionary):
    lower_text = text.lower()
    pieces = []
    index = 0
    while index < len(text):
        matched = None
        for entry in dictionary:
            if lower_text.startswith(entry["source_lower"], index):
                matched = entry
                break
        if matched:
            pieces.append(("term", matched["target"]))
            index += len(matched["source"])
            continue

        next_index = len(text)
        for entry in dictionary:
            found = lower_text.find(entry["source_lower"], index + 1)
            if found != -1:
                next_index = min(next_index, found)
        pieces.append(("translate", text[index:next_index]))
        index = next_index
    return pieces


def translate_with_dictionary(translator, text, dictionary):
    pieces = split_by_dictionary(text, dictionary)
    output = []
    for kind, value in pieces:
        if kind == "term":
            output.append(value)
        elif value.strip():
            output.append(translator.translate(value))
        else:
            output.append(value)
    return "".join(output)


def health():
    translator, languages = find_translation()
    print(json.dumps({
        "ready": translator is not None,
        "installedLanguages": [{"code": lang.code, "name": lang.name} for lang in languages],
        "message": "Install translate-en_zt Argos model to enable offline translation." if translator is None else "ready",
    }, ensure_ascii=False))


def translate_batch():
    translator, _languages = find_translation()
    if translator is None:
        raise SystemExit("Missing Argos English to Traditional Chinese model.")

    payload = json.load(sys.stdin)
    if isinstance(payload, list):
        texts = payload
        dictionary = normalize_dictionary([])
    else:
        texts = payload.get("texts", [])
        dictionary = normalize_dictionary(payload.get("dictionary", []))

    output = []
    for text in texts:
        source = str(text)
        translated = translate_with_dictionary(translator, source, dictionary)
        output.append(restore_terms(traditionalize(translated)))

    print(json.dumps(output, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--health", action="store_true")
    args = parser.parse_args()

    if args.health:
        health()
    else:
        translate_batch()


if __name__ == "__main__":
    main()
