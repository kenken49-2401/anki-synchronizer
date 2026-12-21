"""Bounded raster attachments and a minimal card-formatting allowlist."""
from __future__ import annotations
import base64
import hashlib
from html import escape
from html.parser import HTMLParser
from urllib.parse import unquote

MAX_MEDIA_BYTES = 2 * 1024 * 1024
MAX_TOTAL_BYTES = 512 * 1024 * 1024
MAX_MEDIA_FILES = 10_000


def filename(value):
    if not isinstance(value, str):
        return None
    value = unquote(value)
    if not value or len(value) > 255 or any(c in value for c in '/\\:\x00') or value in {'.', '..'}:
        return None
    return value


def raster(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'): return 'image/png'
    if data.startswith(b'\xff\xd8\xff'): return 'image/jpeg'
    if data.startswith((b'GIF87a', b'GIF89a')): return 'image/gif'
    if data.startswith(b'RIFF') and data[8:12] == b'WEBP': return 'image/webp'
    return None


def validate_media(raw):
    if not isinstance(raw, dict) or len(raw) > MAX_MEDIA_FILES:
        raise ValueError('media image count exceeds the supported limit')
    result = {}
    total = 0
    for name, item in raw.items():
        if filename(name) != name or not isinstance(item, dict) or not isinstance(item.get('data'), str):
            raise ValueError('Invalid media attachment')
        if len(item['data']) > (MAX_MEDIA_BYTES + 2) // 3 * 4:
            raise ValueError('Image exceeds 2 MiB')
        try: data = base64.b64decode(item['data'], validate=True)
        except ValueError: raise ValueError('Invalid image encoding') from None
        mime = raster(data)
        total += len(data)
        if not mime or mime != item.get('mime') or len(data) > MAX_MEDIA_BYTES or total > MAX_TOTAL_BYTES:
            raise ValueError('Unsupported or oversized raster image')
        result[name] = {'mime': mime, 'data': item['data'], 'id': hashlib.sha256(data).hexdigest()}
    return result


def _embedded_image(src, media):
    """Convert a data URI to a normal validated attachment, never an HTML URL."""
    header, separator, encoded = src.partition(',')
    header = header.lower()
    if not separator or not header.endswith(';base64'):
        return None
    mime = header[5:-7]
    if mime not in {'image/png', 'image/jpeg', 'image/gif', 'image/webp'}:
        return None
    try:
        item = validate_media({'inline': {'mime': mime, 'data': ''.join(encoded.split())}})['inline']
    except ValueError:
        return None
    name = 'atlas-inline-' + item['id'] + '.' + mime.split('/')[1]
    if name in media:
        return name if media[name]['id'] == item['id'] else None
    if len(media) >= MAX_MEDIA_FILES:
        raise ValueError('media image count exceeds the supported limit')
    media[name] = item
    return name


class RichCard(HTMLParser):
    allowed = {'p', 'div', 'span', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre', 'code'}
    math_tags = {'math', 'mrow', 'mi', 'mn', 'mo', 'mtext', 'mspace', 'mfrac',
                 'msqrt', 'mroot', 'msub', 'msup', 'msubsup', 'munder', 'mover',
                 'munderover', 'mtable', 'mtr', 'mtd', 'semantics'}
    hidden_tags = {'script', 'style', 'iframe', 'object', 'template', 'noscript',
                   'svg', 'audio', 'video', 'annotation', 'annotation-xml'}
    def __init__(self, media=None, answer_only=False):
        super().__init__(convert_charrefs=True)
        # Reference-only scans must not ask AnkiWeb for generated filenames.
        self.media = media
        self.parts = []
        self.hidden = []
        self.in_math = False
        self.answer_only = answer_only
        self.references = set()
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if self.answer_only and not self.hidden and tag == 'hr' and attrs.get('id') == 'answer':
            self.parts.clear()
            self.references.clear()
            self.answer_only = False
            return
        if tag in self.hidden_tags:
            if not self.hidden and tag in {'svg', 'audio', 'video', 'iframe', 'object'}:
                self.parts.append('<span>［表示できないメディア］</span>')
            self.hidden.append(tag)
        elif not self.hidden:
            if tag == 'math':
                self.in_math = True
                self.parts.append('<math>')
            elif self.in_math:
                if tag in self.math_tags:
                    self.parts.append(f'<{tag}>')
            elif tag == 'img':
                src = attrs.get('src') or ''
                if src[:5].lower() == 'data:':
                    name = _embedded_image(src, self.media) if self.media is not None else None
                else:
                    name = filename(src)
                if name:
                    self.references.add(name)
                item = self.media.get(name) if self.media is not None else None
                if item:
                    self.parts.append(f'<img src="./api/media/{item["id"]}" alt="{escape(attrs.get("alt") or "カードの図", quote=True)}" loading="lazy">')
                else:
                    self.parts.append('<span class="missing-media">［画像未取得］</span>')
            elif tag in self.allowed:
                self.parts.append(f'<{tag}>')
    def handle_endtag(self, tag):
        if self.hidden:
            if self.hidden[-1] == tag: self.hidden.pop()
        elif self.in_math:
            if tag in self.math_tags:
                self.parts.append(f'</{tag}>')
            if tag == 'math':
                self.in_math = False
        elif tag in self.allowed and tag not in {'br', 'hr'}:
            self.parts.append(f'</{tag}>')
    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag in self.hidden_tags or (self.in_math and tag in self.math_tags):
            self.handle_endtag(tag)
    def handle_data(self, data):
        if not self.hidden: self.parts.append(escape(data))


def rich(value, media=None, answer_only=False):
    parser = RichCard(media, answer_only)
    parser.feed(value)
    parser.close()
    return ''.join(parser.parts), parser.references
