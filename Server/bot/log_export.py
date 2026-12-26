import asyncio
import ipaddress
import json
import re
from datetime import datetime

import aiohttp


def _time(v):
    if not isinstance(v, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z", v):
        return None
    try:
        datetime.fromisoformat(v[:-1] + "+00:00")
        return v
    except ValueError:
        return None


def _number(v, minimum=0, maximum=2**53-1):
    return v if type(v) is int and minimum <= v <= maximum else None


def _id(v, length):
    return v if isinstance(v, str) and re.fullmatch(f"[0-9a-f]{{{length}}}", v) else None


def _ip(v):
    if not isinstance(v, str) or len(v)>45 or "%" in v:
        return None
    try:
        ip = ipaddress.ip_address(v)
        return ip.ipv4_mapped if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped else ip
    except ValueError:
        return None


def coverage():
    return {"maxRecords":500,"retentionHours":24,"scope":"observed-since-update","ipSource":"socket-peer"}


def project_summary(value):
    summary = value if isinstance(value, dict) else {}
    buckets = summary.get("buckets") if isinstance(summary.get("buckets"), list) else []
    kinds = summary.get("kindCounts") if isinstance(summary.get("kindCounts"), dict) else {}
    return {"kindCounts": {k:_number(kinds.get(k),0,500) for k in ("agent","chat","dump")},
            "observedSince": _time(summary.get("observedSince")), "truncated": summary.get("truncated") is True,
            "buckets": [{"start":r["start"],"count":r["count"]} for r in buckets[:24] if isinstance(r,dict)
                        and _time(r.get("start")) and _number(r.get("count"),0,500) is not None]}

def project(data):
    if not isinstance(data, dict) or not isinstance(data.get("records"), list):
        raise ValueError("Invalid request activity")
    records = []
    for row in data["records"][:100]:
        if not isinstance(row, dict):
            continue
        at, identity = _time(row.get("at")), _id(row.get("id"), 24)
        if not at or not identity or row.get("type") not in ("agent", "chat", "dump") or row.get("outcome") not in ("finished", "interrupted"):
            continue
        ip = _ip(row.get("peerIp"))
        records.append({"id": identity, "at": at, "type": row["type"], "outcome": row["outcome"],
                        "status": _number(row.get("status"),100,599) if row["outcome"]=="finished" else None, "durationMs": _number(row.get("durationMs")),
                        "sizeBytes": _number(row.get("sizeBytes")), "peerIp": str(ip) if ip else None,
                        "dumpId": _id(row.get("dumpId"),32) if row["type"]=="dump" else None})
    return {"records": records, "matchCount": _number(data.get("matchCount"),0,500), "nextCursor": _id(data.get("nextCursor"),24), "cursorExpired": data.get("cursorExpired") is True,
            "coverage": coverage(), "summary": project_summary(data.get("summary"))}


def document(data):
    safe = project(data)
    rows = []
    for r in safe["records"]:
        ip = _ip(r["peerIp"])
        network = ipaddress.ip_network((ip,24 if ip.version==4 else 48), strict=False) if ip else None
        rows.append({**{k:r[k] for k in ("at","type","outcome","status","durationMs","sizeBytes")},
                     "peerNetwork":str(network) if network else None})
    report = {"schema":"mse-request-activity-v1","scope":"Most recent observed agent, chat and dump requests (up to 100).",
              "ipPolicy":"Direct socket peer, possibly a proxy. IPv4 /24 and IPv6 /48 only. No full IPs.",
              "coverage":safe["coverage"],"observedSince":safe["summary"]["observedSince"],"truncated":safe["summary"]["truncated"],
              "count":len(rows),"records":rows}
    content = json.dumps(report,ensure_ascii=True,sort_keys=True,indent=2).encode("utf-8")
    if len(content)>96*1024:
        raise ValueError("Report too large")
    return content, len(rows)


def configured(keys):
    return type(getattr(keys,"owner",None)) is int and keys.owner>0 and isinstance(getattr(keys,"token",None),str) and bool(re.fullmatch(r"[0-9]{1,16}:[A-Za-z0-9_-]{20,128}",keys.token))


class DeliveryError(Exception):
    def __init__(self, uncertain=False):
        self.uncertain = uncertain
        super().__init__("Telegram delivery unconfirmed" if uncertain else "Telegram did not accept the report")


async def send_document(keys, content):
    if not configured(keys) or not isinstance(content,bytes) or len(content)>96*1024:
        raise DeliveryError()
    form = aiohttp.FormData()
    form.add_field("chat_id",str(keys.owner))
    form.add_field("protect_content","true")
    form.add_field("document",content,filename="mse-request-activity.json",content_type="application/json")
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=12,connect=4),trust_env=False) as session:
            async with session.post("https://api.telegram.org/bot"+keys.token+"/sendDocument",data=form,allow_redirects=False) as resp:
                if 400<=resp.status<500:
                    raise DeliveryError()
                if resp.status!=200:
                    raise DeliveryError(True)
                body=bytearray()
                async for part in resp.content.iter_chunked(4096):
                    body.extend(part)
                    if len(body)>32768:
                        raise DeliveryError(True)
                data=json.loads(body)
                if isinstance(data,dict) and data.get("ok") is False:
                    raise DeliveryError()
                msg=data.get("result") if isinstance(data,dict) else None
                chat=msg.get("chat") if isinstance(msg,dict) else None
                doc=msg.get("document") if isinstance(msg,dict) else None
                if not (isinstance(data,dict) and data.get("ok") is True and isinstance(chat,dict) and chat.get("type")=="private"
                        and type(chat.get("id")) is int and chat.get("id")==keys.owner and _number(msg.get("message_id"),1) and isinstance(doc,dict)
                        and isinstance(doc.get("file_id"),str) and bool(doc["file_id"].strip())
                        and ("file_name" not in doc or doc["file_name"]=="mse-request-activity.json")):
                    raise DeliveryError(True)
    except (aiohttp.ClientError,asyncio.TimeoutError,ValueError,OSError):
        raise DeliveryError(True) from None
