from dataclasses import dataclass
import ipaddress
import socket
from urllib.parse import urljoin, urlparse
from bs4 import BeautifulSoup
import httpx


@dataclass
class OpenGraphData:
    title: str | None = None
    description: str | None = None
    image: str | None = None
    favicon: str | None = None


def _is_safe_public_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        host = parsed.hostname.lower()
        if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
            return False
        # Resolve IP and reject private/loopback/link-local/reserved ranges (SSRF guard)
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            ip_str = info[4][0]
            ip = ipaddress.ip_address(ip_str)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False
        return True
    except Exception:
        return False


async def fetch_opengraph(url: str) -> OpenGraphData:
    if not _is_safe_public_url(url):
        return OpenGraphData()

    try:
        async with httpx.AsyncClient(
            timeout=5.0,
            follow_redirects=True,
            max_redirects=3,
            headers={"User-Agent": "DropVaultBot/1.0 (+https://dropvault.app)"},
        ) as client:
            resp = await client.get(url)
            if resp.status_code >= 400:
                return OpenGraphData()
            content_type = resp.headers.get("content-type", "")
            if "text/html" not in content_type.lower():
                return OpenGraphData()
            html = resp.text[:300_000]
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
        og_image = urljoin(url, og_image)

    favicon = None
    icon_link = soup.find("link", rel=lambda r: r and any(k in [x.lower() for x in (r if isinstance(r, list) else [r])] for k in ("icon", "shortcut icon", "apple-touch-icon")))
    if icon_link and icon_link.get("href"):
        favicon = urljoin(url, str(icon_link["href"]))
    else:
        parsed = urlparse(url)
        favicon = f"{parsed.scheme}://{parsed.netloc}/favicon.ico"

    return OpenGraphData(
        title=og_title,
        description=og_desc,
        image=og_image,
        favicon=favicon,
    )
