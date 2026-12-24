# Wersja lokalna offline: dane przechowywane są bezpośrednio w lokalnym pliku SQLite,
# dzięki czemu nie wymagają biblioteki cryptography ani zewnętrznych kluczy szyfrowania.


def encrypt_field(value: str) -> str:
    if value is None:
        return ""
    return str(value)


def decrypt_field(value: str) -> str:
    if value is None:
        return ""
    return str(value)


def encrypt_optional(value: str | None) -> str:
    return encrypt_field(value or "")


def decrypt_optional(value: str | None) -> str:
    return decrypt_field(value or "")
