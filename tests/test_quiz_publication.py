"""Exercise authenticated quiz publishing with disposable, synthetic assets."""
import base64
import gzip
import hashlib
import json
import os
import shutil

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

import pages_site
from pages_crypto import PackageError, decrypt, encrypt

PASSWORD = "synthetic-authentication-only"


@pytest.mark.parametrize("program_update", [False, True])
def test_quiz_publication_validates_key_and_binds_encrypted_paths(tmp_path, monkeypatch, program_update):
    root = tmp_path / "source"
    shutil.copytree(pages_site.ROOT / "web", root / "web")
    monkeypatch.setattr(pages_site, "ROOT", root)
    key = AESGCM.generate_key(bit_length=256)
    program = AESGCM.generate_key(bit_length=256) if program_update else key
    recipient = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private = recipient.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                      serialization.NoEncryption())

    def wrap(value):
        data = recipient.public_key().encrypt(value, padding.OAEP(
            mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
        return base64.b64encode(data).decode()

    envelope = {"recipient": encrypt({"private": private.decode()}, PASSWORD), "wrapped": wrap(key)}
    expected = {"format": "atlas-access-v1", "quiz": base64.b64encode(key).decode()}
    if program_update:
        envelope["program"] = wrap(program)
        expected["program"] = base64.b64encode(program).decode()
    (root / "quiz-key.json").write_text(json.dumps(envelope))
    for name, file_key in (("quiz-bank.bin", key), ("quiz-code.bin", program)):
        iv = os.urandom(12)
        content = gzip.compress(b"synthetic_private_content")
        (root / "web" / name).write_bytes(iv + AESGCM(file_key).encrypt(iv, content, name.encode()))

    site = tmp_path / "site"
    pages_site.write_snapshot_assets(site, {}, PASSWORD, b"{}", require_quiz=True)
    access = json.loads((site / pages_site.ACCESS_NAME).read_bytes())
    assert decrypt(access, PASSWORD) == expected
    assert not (site / "quiz-key.json").exists()
    for file in site.iterdir():
        data = file.read_bytes()
        assert b"synthetic_private_content" not in data
        assert b"BEGIN PRIVATE KEY" not in data
        assert base64.b64encode(key) not in data
        assert base64.b64encode(program) not in data
        assert PASSWORD.encode() not in data
    bank = root / "web" / "quiz-bank.bin"
    version = hashlib.sha256(bank.read_bytes()).hexdigest()
    assert f'./quiz-bank.bin?v={version}' in (site / "quiz-loader.mjs").read_text()
    assert "quiz" not in pages_site.access_payload("different-test-password")
    with pytest.raises(PackageError):
        pages_site.write_snapshot_assets(tmp_path / "invalid", {}, "different-test-password", b"{}", require_quiz=True)
    bank.write_bytes((root / "web" / "quiz-code.bin").read_bytes())
    with pytest.raises(PackageError):
        pages_site.access_payload(PASSWORD)
