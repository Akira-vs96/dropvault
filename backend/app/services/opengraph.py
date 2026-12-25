import asyncio
from dataclasses import dataclass
import ipaddress
import socket
from urllib.parse import urljoin, urlparse
from bs4 import BeautifulSoup
import httpx

MAX_HTML_BYTES = 300_000
MAX_REDIRECTS = 3


@dataclass
class OpenGraphData:
    title: str | None = None
    description: str | None = None
    image: str | None = None
    favicon: str | None = None


def _is_public_ip(ip_str: str) -> bool:
    ip = ipaddress.ip_address(ip_str)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


def _is_http_url(url: str | None) -> bool:
    if not url:
        return False
    try:
        parsed = urlparse(url)
        return parsed.scheme in ("http", "https") and bool(parsed.netloc)
    except Exception:
        return False


def _is_safe_public_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        host = parsed.hostname.lower()
        if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
            return False
        # Fast-path IP literals without DNS lookup
        try:
            return _is_public_ip(host)
        except ValueError:
            pass
        infos = socket.getaddrinfo(host, None)
        if not infos:
            return False
        return all(_is_public_ip(info[4][0]) for info in infos)
    except Exception:
        return False


async def _is_safe_public_url_async(url: str) -> bool:
    try:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        host = parsed.hostname.lower()
        if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
            return False
        try:
            return _is_public_ip(host)
        except ValueError:
            pass
        loop = asyncio.get_running_loop()
        infos = await loop.getaddrinfo(host, None)
        if not infos:
            return False
        return all(_is_public_ip(info[4][0]) for info in infos)
    except Exception:
        return False


async def _read_html_bounded(client: httpx.AsyncClient, url: str) -> tuple[str | None, str | None]:
    """Fetch HTML while validating every redirect target against SSRF and capping body bytes."""
    current_url = url
    for _ in range(MAX_REDIRECTS + 1):
        if not await _is_safe_public_url_async(current_url):
            return None, None
        async with client.stream("GET", current_url) as resp:
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("location")
                if not location:
                    return None, None
                current_url = urljoin(current_url, location)
                continue
            if resp.status_code >= 400:
                return None, None
            content_type = resp.headers.get("content-type", "")
            if "text/html" not in content_type.lower():
                return None, None
            chunks: list[bytes] = []
            total = 0
            async for chunk in resp.aiter_bytes():
                remaining = MAX_HTML_BYTES - total
                if remaining <= 0:
                    break
                chunks.append(chunk[:remaining])
                total += min(len(chunk), remaining)
            encoding = resp.encoding or "utf-8"
            try:
                return b"".join(chunks).decode(encoding, errors="replace"), current_url
            except LookupError:
                return b"".join(chunks).decode("utf-8", errors="replace"), current_url
    return None, None


async def fetch_opengraph(url: str) -> OpenGraphData:
    if not await _is_safe_public_url_async(url):
        return OpenGraphData()

    try:
        async with httpx.AsyncClient(
            timeout=5.0,
            follow_redirects=False,
            headers={"User-Agent": "DropVaultBot/1.0 (+https://dropvault.app)"},
        ) as client:
            html, final_url = await _read_html_bounded(client, url)
            if not html or not final_url:
                return OpenGraphData()
    except Exception:
        return OpenGraphData()

    soup = BeautifulSoup(html, "html.parser")

    def meta(prop: str, attr: str = "property") -> str | None:
        tag = soup.find("meta", attrs={attr: prop})
        if tag and tag.get("content"):
            return str(tag["content"]).strip()[:500]
        return None

    og_title = meta("og:title") or meta("twitter:title", "name")
    if not og_title and soup.title and soup.title.string:
        og_title = soup.title.string.strip()[:300]

    og_desc = meta("og:description") or meta("description", "name") or meta("twitter:description", "name")
    og_image = meta("og:image") or meta("twitter:image", "name")
    if og_image:
        og_image = urljoin(final_url, og_image)
        if not _is_http_url(og_image):
            og_image = None

    favicon = None
    icon_link = soup.find(
        "link",
        rel=lambda r: r
        and any(k in [x.lower() for x in (r if isinstance(r, list) else [r])] for k in ("icon", "shortcut icon", "apple-touch-icon")),
    )
    if icon_link and icon_link.get("href"):
        candidate = urljoin(final_url, str(icon_link["href"]))
        favicon = candidate if _is_http_url(candidate) else None
    else:
        parsed = urlparse(final_url)
        if parsed.scheme in ("http", "https") and parsed.netloc:
            favicon = f"{parsed.scheme}://{parsed.netloc}/favicon.ico"

    return OpenGraphData(
        title=og_title,
        description=og_desc,
        image=og_image,
        favicon=favicon,
    )
