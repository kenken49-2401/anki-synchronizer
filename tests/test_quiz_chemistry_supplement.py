"""Only synthetic fixture content; never commit any real quiz answers here."""
import base64
import gzip
import json
import os
from copy import deepcopy

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from pages_crypto import PackageError
from quiz_explanation_updates import append_chemistry_sections, patch_encrypted_bank, unseal_chemistry_sections


def test_owner_envelope_and_append_without_replacing_history():
    section = {"id": "s-chem-261223-demo", "questions": [
        {"id": "s-chem-261223-demo-q01", "kind": "true-false", "choices": ["正しい", "誤り"],
         "answer": 0, "prompt": "fixture prompt", "explanation": "fixture reason"}]}
    existing = {"id": "old", "questions": [{"id": "old-q1"}]}
    bank = {"banks": {"chemistry.json": {"sections": [existing]}}, "media": {"demo": "image"}}
    key = AESGCM.generate_key(bit_length=256)
    iv = os.urandom(12)
    owner = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    wrapped = owner.public_key().encrypt(key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),
                                                            algorithm=hashes.SHA256(), label=None))
    def envelope(blob):
        return json.dumps({"wrapped": base64.b64encode(wrapped).decode(),
                           "ciphertext": base64.b64encode(blob).decode()}).encode()
    data = iv + AESGCM(key).encrypt(iv, gzip.compress(json.dumps({"sections": [section]}).encode()),
                                    b"quiz-chemistry-supplement-v1")
    assert unseal_chemistry_sections(envelope(data), owner) == [section]
    with pytest.raises(PackageError):
        unseal_chemistry_sections(envelope(data[:-1] + bytes([data[-1] ^ 1])), owner)
    bank_key = AESGCM.generate_key(bit_length=256)
    niv = os.urandom(12)
    original = niv + AESGCM(bank_key).encrypt(niv, gzip.compress(json.dumps(bank).encode()), b"quiz-bank.bin")
    output = patch_encrypted_bank(original, bank_key, b"[]", [section])
    assert b"fixture prompt" not in output
    decoded = json.loads(gzip.decompress(AESGCM(bank_key).decrypt(output[:12], output[12:], b"quiz-bank.bin")))
    assert decoded["banks"]["chemistry.json"]["sections"] == [existing, section]
    assert decoded["media"] == bank["media"]
    append_chemistry_sections(decoded, [section])
    assert len(decoded["banks"]["chemistry.json"]["sections"]) == 2
    conflict = deepcopy(section)
    conflict["questions"][0]["answer"] = 1
    with pytest.raises(PackageError):
        append_chemistry_sections(decoded, [conflict])
