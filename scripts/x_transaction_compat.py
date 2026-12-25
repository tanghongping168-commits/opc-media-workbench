"""Adapt Twikit 2.3.3 to split X asset names/hashes (upstream issue #408).

Reference: iSarabjitDhiman/XClientTransaction commit 2ff8438 constants.py.
This only changes asset parsing; it does not skip transaction generation.
"""

import re
from types import MethodType


class XBootstrapChanged(Exception):
    pass


def asset_url(markup):
    split = re.search(r'''(?:[,\{])\s*(\d+):["']ondemand\.s["']''', markup)
    match = re.search(r'''(?:[,\{])\s*''' + re.escape(split[1]) + r''':["']([0-9a-f]+)["']''', markup) if split else None
    if match is None:
        match = re.search(r'''["']ondemand\.s["']\s*:\s*["']([0-9a-f]+)["']''', markup)
    if match is None:
        raise XBootstrapChanged()
    return f"https://abs.twimg.com/responsive-web/client-web/ondemand.s.{match[1]}a.js"


async def get_indices(self, home_page_response, session, headers):
    import httpx

    response = self.validate_response(home_page_response)
    url = asset_url(str(response))
    # Public JS assets need no login cookies; keep them out of this request.
    async with httpx.AsyncClient(timeout=15) as anonymous:
        script = await anonymous.get(url, headers={"User-Agent": headers["User-Agent"]})
        script.raise_for_status()
    if len(script.content) > 8 * 1024 * 1024:
        raise XBootstrapChanged()
    indices = [int(match[1]) for match in re.finditer(r'''\(\w{1,2}\[(\d{1,2})\],\s*16\)''', script.text)]
    if not indices:
        raise XBootstrapChanged()
    return indices[0], indices[1:]


def apply(client):
    client.client_transaction.get_indices = MethodType(get_indices, client.client_transaction)
