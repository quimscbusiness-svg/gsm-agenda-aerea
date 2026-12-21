"""Lee las dos ramas de GSM Aéreo. Solo salen referencias, etapas, rutas e hitos."""
import argparse
import datetime as dt
import email
from email import policy
import io
import json
import os
from pathlib import Path
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

from pypdf import PdfReader

BRANCHES = {"00_EXPORT": "X", "01_IMPORT": "I"}
STAGES = {
    "X": {"01": "prep", "02": "draft", "03": "fsu", "04": "customs", "05": "prealert",
          "06": "invoice", "08": "tracking", "09": "pod", "11": "pending", "99": "issue"},
    "I": {"01": "prep", "02": "noa", "03": "customs", "04": "invoice", "05": "pod",
          "06": "courier", "99": "issue"},
}
MONTHS = dict(zip("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(), range(1, 13)))
MONTHS.update(ENE=1, ABR=4, AGO=8, SET=9, DIC=12)
REF = re.compile(r"(?<![A-Z0-9])([A-Z]{2,5})[\s_-]?(\d{4,9})(?![A-Z0-9])")
DATE = r"(\d{1,2})[\s./-]*([A-Z]{3}|\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?![0-9])"
DATED = re.compile(r"\b(ETD|ETA|RECOGIDA|PICK[ -]?UP|ENTRADA TERMINAL|ENTREGA|DESPEGUE|ATD|ATA)\s*[:=-]?\s*"+DATE)
FSU = re.compile(r"\b(FOH|RCS|DEP|ARR|RCF|DLV)/(?:[A-Z0-9]{2,8}/)?(\d{2})([A-Z]{3})(\d{2})(\d{2})/([A-Z]{3})\b")
DOC = re.compile(r"RECOGIDA|PICK[ -]?UP|FSU|(?:^|[^A-Z])(FOH|RCS|DEP|ARR|RCF|DLV)(?:[^A-Z]|$)")
MAX_FILE = 8 * 1024 * 1024


def clean(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.upper()) if not unicodedata.combining(c))


def date_of(day, month, year, anchor):
    month = MONTHS.get(month, int(month) if month.isdigit() else 0)
    years = [2000 + int(year) if len(year) == 2 else int(year)] if year else range(anchor.year-1, anchor.year+2)
    choices = []
    for y in years:
        try:
            choices.append(dt.date(y, month, int(day)))
        except ValueError:
            pass
    if not choices:
        return None
    nearest = min(choices, key=lambda x: abs((x-anchor).days))
    if not year and abs((nearest-anchor).days) > 183:
        return None
    return nearest.isoformat()


def stage_of(name, branch):
    text = clean(name).replace("_", " ")
    for pattern, stage in [(r"INCIDENC", "issue"), (r"RECOG|PICK.?UP", "pickup"), (r"TRANSITO", "transit"),
                           (r"EN TERMINAL", "terminal"), (r"ENTREGAD", "delivered"),
                           (r"REPARTO", "delivery"), (r"DESPACH", "customs"), (r"TRACKING", "tracking"),
                           (r"PREPARACION", "prep"), (r"FSU", "fsu"), (r"NOA", "noa"), (r"POD", "pod"),
                           (r"PRE.?ALERT", "prealert"), (r"DRAFT", "draft"), (r"FACTURA", "invoice")]:
        if re.search(pattern, text):
            return stage
    return STAGES[branch].get(name[:2], "pending")


def named_events(name, anchor):
    types = {"ETD":"S", "ETA":"L", "ENTRADA TERMINAL":"FOH", "ENTREGA":"DELIVERY",
             "DESPEGUE":"DEP", "ATD":"DEP", "ATA":"ARR"}
    return [{"k":types.get(label, "PICK"), "d":date, "source":"folder"}
            for label, day, month, year in DATED.findall(clean(name).replace("_", " "))
            if (date := date_of(day, month, year, anchor))]


def document_events(content, suffix, anchor):
    if suffix == ".pdf":
        text = clean(PdfReader(io.BytesIO(content)).pages[0].extract_text() or "")
        pickup = re.search(r"(?:FECHA (?:DE )?RECOGIDA|PICK[ -]?UP DATE)\s*:?\s*"+DATE+
                           r"(?:[ \t]+([01]\d|2[0-3]):([0-5]\d))?", text)
        if pickup:
            day, month, year, hour, minute = pickup.groups()
            date = date_of(day, month, year, anchor)
            if date:
                return [{"k":"PICK", "d":date, "t":f"{hour}:{minute}" if hour else "", "source":"order"}]
        return []
    if suffix == ".eml":
        msg = email.message_from_bytes(content, policy=policy.default)
        text = "\n".join(p.get_content() for p in msg.walk() if p.get_content_type() in ("text/plain", "text/html"))
    else:
        # Mensajes de Outlook. Buscar exclusivamente las líneas estructuradas Cargo-IMP.
        text = content.decode("utf-16-le", "ignore") + "\n" + content.decode("latin1")
    events = []
    for kind, day, month, hour, minute, airport in FSU.findall(text.upper()):
        date = date_of(day, month, None, anchor)
        if date and int(hour) < 24 and int(minute) < 60:
            events.append({"k":kind, "d":date, "t":hour+":"+minute, "airport":airport, "source":"fsu"})
    return events


class Documents:
    def __init__(self):
        self.cache = {}

    def parse(self, reader, path, version, suffix, anchor):
        cached = self.cache.get(path)
        if cached and cached[0] == version:
            return cached[1]
        data = reader.read(path)
        if len(data) > MAX_FILE:
            raise ValueError("Documento demasiado grande")
        events = document_events(data, suffix, anchor)
        if len(self.cache) >= 1024:
            self.cache.clear()
        self.cache[path] = (version, events)
        return events


class Local:
    def __init__(self, path):
        self.root = Path(path).resolve(strict=True)

    def children(self, parent):
        result = []
        for path in sorted(parent.iterdir()):
            if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
                continue
            stat = path.stat()
            result.append((path, path.name, path.is_dir(), dt.date.fromtimestamp(stat.st_mtime),
                           stat.st_mtime_ns, stat.st_size))
        return result

    @staticmethod
    def read(path):
        with path.open("rb") as f:
            return f.read(MAX_FILE+1)


def request(url, data=None, headers=None, limit=16*1024*1024):
    req = urllib.request.Request(url, data=data, headers=headers or {})
    with urllib.request.urlopen(req, timeout=30) as res:
        result = res.read(limit+1)
        if len(result) > limit:
            raise ValueError("Respuesta demasiado grande")
        return result


class Graph:
    """Aplicación de Entra con lectura del sitio de GSM Aéreo."""
    def __init__(self):
        tenant = os.environ["GSM_TENANT_ID"]
        if not re.fullmatch(r"[a-zA-Z0-9.-]+", tenant):
            raise ValueError("Tenant no válido")
        body = urllib.parse.urlencode(dict(client_id=os.environ["GSM_CLIENT_ID"],
            client_secret=os.environ["GSM_CLIENT_SECRET"], grant_type="client_credentials",
            scope="https://graph.microsoft.com/.default")).encode()
        token = json.loads(request(f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token", body))
        self.headers = {"Authorization":"Bearer "+token["access_token"]}
        self.base = "https://graph.microsoft.com/v1.0/drives/"+urllib.parse.quote(os.environ["GSM_DRIVE_ID"],safe="!")
        self.root = self.base+"/root:/ENVIOS%20EN%20CURSO:"

    def children(self, parent):
        url = parent+"/children?$select=id,name,folder,file,lastModifiedDateTime,eTag,size&$top=200"
        result = []
        while url:
            if not url.startswith("https://graph.microsoft.com/"):
                raise ValueError("Origen de paginación incorrecto")
            page = json.loads(request(url, headers=self.headers))
            for item in page["value"]:
                result.append((self.base+"/items/"+item["id"], item["name"], "folder" in item,
                    dt.date.fromisoformat(item["lastModifiedDateTime"][:10]), item["eTag"], item["size"]))
            url = page.get("@odata.nextLink")
        return result

    def read(self, path):
        # La URL de descarga temporal ya lleva autorización. No reenviar el token Graph.
        meta = json.loads(request(path+"?$select=@microsoft.graph.downloadUrl", headers=self.headers))
        url = meta["@microsoft.graph.downloadUrl"]
        if not url.startswith("https://") or not (urllib.parse.urlparse(url).hostname or "").endswith(".sharepoint.com"):
            raise ValueError("Origen de descarga inesperado")
        return request(url, limit=MAX_FILE)


def scan(reader, documents=None):
    documents = documents or Documents()
    branches = {name: key for key, name, folder, *_ in reader.children(reader.root) if name in BRANCHES and folder}
    if set(branches) != set(BRANCHES):
        raise ValueError("Falta una rama de SharePoint")
    rows = []
    def walk(parent, branch, stage, depth):
        if depth > 12:
            raise ValueError("Revisar niveles de subcarpetas")
        for key, name, folder, anchor, *_ in reader.children(parent):
            if not folder:
                continue
            upper = clean(name)
            match = REF.search(upper)
            if not match:
                walk(key, branch, name if depth == 0 else stage, depth+1)
                continue
            ref = "".join(match.groups())
            route = re.search(r"\b([A-Z]{3})\s*[-–→]\s*([A-Z]{3})(?![A-Z])(?:\s*[-–→]\s*([A-Z]{3})\b)?", upper)
            events = named_events(name, anchor)
            warnings = 0
            for file, label, directory, modified, version, size in reader.children(key):
                suffix = Path(label).suffix.lower()
                if directory or suffix not in (".pdf",".msg",".eml") or not DOC.search(clean(label)):
                    continue
                try:
                    if size > MAX_FILE:
                        raise ValueError("Tamaño")
                    events.extend(documents.parse(reader, file, version, suffix, modified))
                except OSError:
                    raise
                except Exception:
                    warnings += 1
            unique = {(ev["k"],ev["d"],ev.get("t",""),ev.get("airport","")):ev for ev in events}
            rows.append(dict(e=ref, t=branch, stage=stage_of(stage, branch), folder=stage[:80],
                o=route[1] if route else "", d=(route[3] or route[2]) if route else "",
                events=[unique[k] for k in sorted(unique)], warnings=warnings))
    for name, branch in BRANCHES.items():
        walk(branches[name], branch, "", 0)
    return sorted(rows, key=lambda row: (row["e"],row["t"],row["folder"],row["d"]))


def publish(rows, collected, mode):
    config = (Path(__file__).resolve().parents[1]/"config.js").read_text(encoding="utf-8")
    url = re.search(r'supabaseUrl:\s*"(https://[a-z0-9]+\.supabase\.co)"',config)[1]
    key = re.search(r'supabaseKey:\s*"(sb_publishable_[^"]+)"',config)[1]
    payload = dict(p_token=os.environ["GSM_SYNC_TOKEN"],p_rows=rows,p_seen=collected,p_mode=mode)
    return json.loads(request(url+"/rest/v1/rpc/gsm_receive", json.dumps(payload).encode(),
                              {"Content-Type":"application/json","apikey":key}))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path.home()/"GSM"/"GSM Aereo - Documentos"/"ENVIOS EN CURSO")
    parser.add_argument("--graph", action="store_true")
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--watch", action="store_true")
    args = parser.parse_args()
    documents = Documents()
    while True:
        try:
            stamp = dt.datetime.now(dt.timezone.utc).isoformat()
            rows = scan(Graph() if args.graph else Local(args.root), documents)
            if args.publish:
                status = publish(rows, stamp, "graph" if args.graph else "onedrive")
                if status not in ("ok", "confirm", "old"):
                    raise ValueError("Respuesta de sincronización inesperada")
                print("Supabase",status,flush=True)
            print(stamp, len(rows), "carpetas,",len(set(x["e"] for x in rows)), "referencias,",
                  sum(len(x["events"]) for x in rows),"hitos,",sum(x["warnings"] for x in rows),"avisos",flush=True)
        except Exception as exc:
            print("Lectura incompleta. Se conserva el último lote.", type(exc).__name__, getattr(exc,"code",""),file=sys.stderr,flush=True)
            if not args.watch:
                return 1
        if not args.watch:
            return 0
        time.sleep(60)


if __name__ == "__main__":
    sys.exit(main())
