#!/usr/bin/env python3
"""Convierte la parte DDL de implementation/01_schema.sql (PostgreSQL) a T-SQL (SQL Server 2019+).

Uso:  python database/tools/pg2tsql.py [esquema_pg.sql] [carpeta_salida]

Genera:
  01_schema.sql        tablas, índices (filtrados) y llaves foráneas
  03_triggers_gen.sql  triggers updated_at (tablas sin trigger propio)
  05_rls.sql           políticas de seguridad por fila (SESSION_CONTEXT 'tenant_id')

Las funciones, triggers de negocio, procedimientos y vistas están escritos a mano
(02_functions.sql, 03_triggers.sql, 04_procs.sql, 04b_views.sql) porque plpgsql no se traduce en forma mecánica.

Decisiones de traducción (ver database/README.md):
  uuid -> uniqueidentifier DEFAULT NEWSEQUENTIALID() | timestamptz -> datetimeoffset(3)
  jsonb / text[] -> nvarchar(max) + CHECK (ISJSON(col)=1)  (los arreglos son JSON: '[]')
  citext -> nvarchar(320) (la collation de la BD es case-insensitive)
  UNIQUE con columnas NULL -> índice único filtrado (semántica PostgreSQL: NULL no choca)
  UNIQUE NULLS NOT DISTINCT -> índice único normal (SQL Server trata NULL = NULL)
  CREATE INDEX ... WHERE -> índice filtrado | gin / brin / tsvector -> omitidos
  ON DELETE CASCADE hacia tenants -> NO ACTION; el resto de cascadas se valida contra el
  grafo (SQL Server rechaza ciclos y rutas múltiples) y las que sobran bajan a NO ACTION.
"""
import re
import sys
from collections import OrderedDict, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "implementation" / "01_schema.sql"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "database"

# ----------------------------------------------------------------------------
# 1. Lectura: quitar comentarios (conservando los que preceden a cada CREATE TABLE)
# ----------------------------------------------------------------------------
text = SRC.read_text(encoding="utf-8")

# Tablas propias de la plataforma que el plan original no trae (se agregan al plan antes de analizarlo).
EXTRA_DDL = """
-- [EXT custom_blocks] Bloques del page builder definidos por el comerciante
CREATE TABLE custom_blocks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  block_key   varchar(60) NOT NULL,
  kind        varchar(10) NOT NULL DEFAULT 'custom' CHECK (kind IN ('custom','override')),
  label       varchar(120) NOT NULL,
  description varchar(300),
  category    varchar(40),
  definition  jsonb NOT NULL DEFAULT '{}',
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, block_key)
);
"""
start = text.index("-- 1. PLATAFORMA SaaS")
end = text.index("-- 12. TRIGGERS Y FUNCIONES DE NEGOCIO")
region = text[start:end] + EXTRA_DDL

comment_blocks = []
code_lines = []
buf = []


def strip_inline_comment(line):
    in_q = False
    i = 0
    while i < len(line):
        c = line[i]
        if c == "'":
            in_q = not in_q
        elif not in_q and line.startswith("--", i):
            return line[:i]
        i += 1
    return line


for raw in region.splitlines():
    s = raw.strip()
    if s.startswith("--"):
        txt = s.lstrip("-").strip()
        if txt and not set(txt) <= {"=", "-"}:
            buf.append(txt)
        continue
    line = strip_inline_comment(raw)
    if buf and line.strip():
        comment_blocks.append(buf)
        code_lines.append("\x01%d\x02" % (len(comment_blocks) - 1))
        buf = []
    code_lines.append(line)
code = "\n".join(code_lines)


def split_top(s, sep):
    """Divide s por `sep` fuera de paréntesis y comillas."""
    parts, depth, cur, in_q = [], 0, [], False
    i = 0
    while i < len(s):
        c = s[i]
        if c == "'":
            in_q = not in_q
        elif not in_q:
            if c == "(":
                depth += 1
            elif c == ")":
                depth -= 1
            elif c == sep and depth == 0:
                parts.append("".join(cur))
                cur = []
                i += 1
                continue
        cur.append(c)
        i += 1
    if "".join(cur).strip():
        parts.append("".join(cur))
    return parts


def balanced(s, i):
    """s[i] == '(' -> índice del ')' que cierra."""
    depth, in_q = 0, False
    while i < len(s):
        c = s[i]
        if c == "'":
            in_q = not in_q
        elif not in_q:
            if c == "(":
                depth += 1
            elif c == ")":
                depth -= 1
                if depth == 0:
                    return i
        i += 1
    raise ValueError("paréntesis sin cerrar: " + s[:80])


# Ajustes puntuales (T-SQL no tiene BEFORE INSERT: el correlativo se asigna en un trigger AFTER)
DEFAULT_OVERRIDES = {("orders", "number"): "0"}           # 0 = "asignar al insertar"
UNIQUE_WHERE = {("orders", ("tenant_id", "number")): "[number] > 0"}

# ----------------------------------------------------------------------------
# 2. Modelo
# ----------------------------------------------------------------------------
class Col:
    def __init__(self, name, pgtype):
        self.name = name
        self.pgtype = pgtype
        self.nullable = True
        self.default = None
        self.pk = False
        self.unique = False
        self.ref = None          # (tabla, columna, accion)
        self.checks = []
        self.identity = False
        self.generated = None    # expresión
        self.skip = pgtype.lower() == "tsvector"
        self.is_json = False
        self.is_array = False


class Table:
    def __init__(self, name, comment):
        self.name = name
        self.comment = comment
        self.cols = OrderedDict()
        self.pk = []
        self.uniques = []        # (cols, nulls_not_distinct)
        self.checks = []         # (nombre, expr)
        self.fks = []            # (cols, rtable, rcols, action, nombre)
        self.indexes = []        # (nombre, unique, cols, where)


tables = OrderedDict()


def map_type(c):
    t = c.pgtype.strip().lower()
    if t == "uuid":
        return "uniqueidentifier"
    if t == "timestamptz":
        return "datetimeoffset(3)"
    if t in ("jsonb", "json"):
        c.is_json = True
        return "nvarchar(max)"
    if t == "text[]":
        c.is_array = True
        return "nvarchar(max)"
    if t == "text":
        return "nvarchar(max)"
    if t == "citext":
        return "nvarchar(320)"
    if t == "boolean":
        return "bit"
    if t == "inet":
        return "varchar(45)"
    if t == "tsvector":
        c.skip = True
        return "nvarchar(max)"
    m = re.match(r"varchar\((\d+)\)$", t)
    if m:
        return "nvarchar(%s)" % m.group(1)
    m = re.match(r"numeric\((\d+),(\d+)\)$", t)
    if m:
        return "decimal(%s,%s)" % m.groups()
    if re.match(r"(char\(\d+\)|int|bigint|smallint|date|real)$", t):
        return t
    raise ValueError("tipo sin mapear: " + t)


def tx_default(c, expr):
    e = expr.strip()
    e = re.sub(r"::(jsonb|text|text\[\])$", "", e) if "gen_random_uuid" not in e else e
    if e == "gen_random_uuid()":
        return "NEWSEQUENTIALID()"
    if e == "gen_random_uuid()::text":
        return "CONVERT(nvarchar(36), NEWID())"
    if e == "now()":
        return "SYSDATETIMEOFFSET()"
    if e.lower() == "true":
        return "1"
    if e.lower() == "false":
        return "0"
    m = re.match(r"DATE '(.+)'$", e)
    if m:
        return "'%s'" % m.group(1)
    if c.is_array and e == "'{}'":
        return "'[]'"
    return e


def tx_check(expr, table):
    e = expr.strip()
    # rif: ^[VEJGPC]-?[0-9]{6,9}-?[0-9]?$
    m = re.match(r"(\w+) IS NULL OR \1 ~ '(.+)'$", e)
    if m and "VEJGPC" in m.group(2):
        return "%s IS NULL OR dbo.fn_valid_rif(%s) = 1" % (m.group(1), m.group(1))
    # capabilities <@ ARRAY['a','b']::text[]
    m = re.match(r"(\w+) <@ ARRAY\[(.+)\]::text\[\]$", e, re.S)
    if m:
        items = re.findall(r"'([^']+)'", m.group(2))
        js = "[" + ",".join('"%s"' % i for i in items) + "]"
        return "dbo.fn_json_subset(%s, N'%s') = 1" % (m.group(1), js)

    # num_nonnulls(a, b)
    def nn(mm):
        args = [a.strip() for a in split_top(mm.group(1), ",")]
        return "(" + " + ".join("CASE WHEN %s IS NOT NULL THEN 1 ELSE 0 END" % a for a in args) + ")"
    e = re.sub(r"num_nonnulls\(([^()]*)\)", nn, e)
    # (A) = (B)   -> comparación de booleanos
    m = re.match(r"^\((.+)\) = \((.+)\)$", e, re.S)
    if m and not m.group(1).startswith("(") and "(" not in m.group(1).replace("IS NOT NULL", ""):
        e = "(CASE WHEN %s THEN 1 ELSE 0 END) = (CASE WHEN %s THEN 1 ELSE 0 END)" % (m.group(1), m.group(2))
    e = re.sub(r"::(text|varchar|jsonb)\b", "", e)
    return e


def quote_cols(expr, table):
    """Encierra entre [] los nombres de columna (palabras como rule/value/key son reservadas en T-SQL)."""
    names = sorted(table.cols, key=len, reverse=True)
    parts = re.split(r"('(?:[^']|'')*')", expr)
    for i in range(0, len(parts), 2):
        for n in names:
            parts[i] = re.sub(r"(?<![\w\[.])%s(?![\w\]\(])" % re.escape(n), "[%s]" % n, parts[i])
    return "".join(parts)


def tx_where(w):
    w = re.sub(r"\s+", " ", w.strip())
    out = []
    for term in re.split(r"\s+AND\s+", w):
        m = re.match(r"(\w+) NOT IN \((.+)\)$", term)
        if m:
            vals = re.findall(r"'[^']*'", m.group(2))
            out.append(" AND ".join("%s <> %s" % (m.group(1), v) for v in vals))
            continue
        m = re.match(r"^(\w+)$", term)
        if m:  # columna booleana
            out.append("%s = 1" % m.group(1))
            continue
        out.append(term)
    return " AND ".join(out)


# ----------------------------------------------------------------------------
# 3. Parseo de sentencias
# ----------------------------------------------------------------------------
KEYWORDS = r"(NOT NULL|NULL|PRIMARY KEY|UNIQUE|REFERENCES|CHECK|GENERATED|CONSTRAINT|DEFAULT)\b"


def parse_column(item, table):
    item = re.sub(r"\x01\d+\x02", "", item).strip()
    m = re.match(r"(\w+)\s+((?:double precision|\w+)(?:\s*\([^)]*\))?(?:\[\])?)\s*(.*)$", item, re.S)
    name, typ, rest = m.group(1), m.group(2), m.group(3)
    c = Col(name, typ)
    i = 0
    rest = rest.strip()
    while i < len(rest):
        mm = re.match(r"\s*", rest[i:])
        i += mm.end()
        if i >= len(rest):
            break
        sub = rest[i:]
        if sub.upper().startswith("NOT NULL"):
            c.nullable = False
            i += 8
        elif re.match(r"NULL\b", sub, re.I):
            i += 4
        elif sub.upper().startswith("PRIMARY KEY"):
            c.pk = True
            c.nullable = False
            i += 11
        elif re.match(r"UNIQUE\b", sub, re.I):
            c.unique = True
            i += 6
        elif re.match(r"DEFAULT\b", sub, re.I):
            j = i + 7
            # expresión hasta la siguiente palabra clave de nivel superior
            k, depth, in_q = j, 0, False
            while k < len(rest):
                ch = rest[k]
                if ch == "'":
                    in_q = not in_q
                elif not in_q:
                    if ch == "(":
                        depth += 1
                    elif ch == ")":
                        depth -= 1
                    elif depth == 0 and (k == j or rest[k - 1] == " ") and re.match(KEYWORDS, rest[k:], re.I):
                        break
                k += 1
            c.default = rest[j:k].strip()
            i = k
        elif re.match(r"REFERENCES\b", sub, re.I):
            mr = re.match(r"REFERENCES\s+(\w+)\s*\((\w+)\)(?:\s+ON DELETE (CASCADE|SET NULL))?", sub, re.I)
            c.ref = (mr.group(1), mr.group(2), (mr.group(3) or "").upper())
            i += mr.end()
        elif re.match(r"CHECK\b", sub, re.I):
            p = sub.index("(")
            q = balanced(sub, p)
            c.checks.append(sub[p + 1:q])
            i += q + 1
        elif re.match(r"GENERATED ALWAYS AS IDENTITY", sub, re.I):
            c.identity = True
            i += len("GENERATED ALWAYS AS IDENTITY")
        elif re.match(r"GENERATED ALWAYS AS\b", sub, re.I):
            p = sub.index("(")
            q = balanced(sub, p)
            c.generated = sub[p + 1:q]
            i += q + 1
            mm2 = re.match(r"\s*STORED", rest[i:], re.I)
            if mm2:
                i += mm2.end()
        else:
            raise ValueError("no entiendo '%s' en %s.%s" % (sub[:40], table.name, name))
    return c


def parse_table(name, body, comment):
    t = Table(name, comment)
    for item in split_top(body, ","):
        raw = re.sub(r"\x01\d+\x02", "", item).strip()
        if not raw:
            continue
        mc = re.match(r"CONSTRAINT\s+(\w+)\s+(.*)$", raw, re.S | re.I)
        cname = None
        if mc:
            cname, raw = mc.group(1), mc.group(2).strip()
        up = raw.upper()
        if up.startswith("PRIMARY KEY"):
            t.pk = [x.strip() for x in raw[raw.index("(") + 1:raw.rindex(")")].split(",")]
        elif up.startswith("UNIQUE"):
            nnd = "NULLS NOT DISTINCT" in up
            cols = raw[raw.index("(") + 1:raw.rindex(")")]
            t.uniques.append(([x.strip() for x in cols.split(",")], nnd))
        elif up.startswith("CHECK"):
            p = raw.index("(")
            q = balanced(raw, p)
            t.checks.append((cname, raw[p + 1:q]))
        else:
            c = parse_column(raw, t)
            t.cols[c.name] = c
    for c in t.cols.values():
        if c.pk:
            t.pk.append(c.name)
        if c.unique:
            t.uniques.append(([c.name], False))
        if c.ref:
            t.fks.append(([c.name], c.ref[0], [c.ref[1]], c.ref[2], None))
        for ck in c.checks:
            t.checks.append((None, ck))
    for k in t.pk:
        t.cols[k].nullable = False
    return t


stmts = split_top(code, ";")
for st in stmts:
    comment = None
    mm = re.match(r"\s*\x01(\d+)\x02", st)
    if mm:
        comment = comment_blocks[int(mm.group(1))]
    s = re.sub(r"\x01\d+\x02", "", st).strip()
    if not s:
        continue
    m = re.match(r"CREATE TABLE (\w+) \((.*)\)\s*$", s, re.S)
    if m:
        tables[m.group(1)] = parse_table(m.group(1), m.group(2), comment)
        continue
    m = re.match(r"CREATE (UNIQUE )?INDEX (\w+)\s+ON (\w+)\s*(?:USING (\w+))?\s*\((.*?)\)(?:\s+WHERE (.*))?$", s, re.S)
    if m:
        uniq, iname, tname, method, cols, where = m.groups()
        if method and method.lower() in ("gin", "brin", "gist"):
            if iname == "ix_products_name_trgm":   # sustituto B-tree del índice trigram
                tables[tname].indexes.append(("ix_products_name", False, ["tenant_id", "name"], None))
            continue
        tables[tname].indexes.append((iname, bool(uniq), [c.strip() for c in cols.split(",")], where))
        continue
    m = re.match(r"ALTER TABLE (\w+)\s+ADD CONSTRAINT (\w+)\s+FOREIGN KEY \((\w+)\) REFERENCES (\w+)\((\w+)\)", s, re.S)
    if m:
        t, n, col, rt, rc = m.groups()
        tables[t].fks.append(([col], rt, [rc], "", n))
        continue
    m = re.match(r"ALTER TABLE (\w+)\s+ADD CONSTRAINT (\w+)\s+CHECK \((.*)\)\s*$", s, re.S)
    if m:
        t, n, expr = m.groups()
        tables[t].checks.append((n, expr))
        continue
    m = re.match(r"ALTER TABLE (\w+)\s+ADD COLUMN (.*)$", s, re.S)
    if m:
        t = tables[m.group(1)]
        c = parse_column(m.group(2), t)
        t.cols[c.name] = c
        if c.ref:
            t.fks.append(([c.name], c.ref[0], [c.ref[1]], c.ref[2], None))
        continue
    raise ValueError("sentencia no reconocida: " + s[:120])

# ----------------------------------------------------------------------------
# 3b. Extensiones sobre el plan (columnas/índices que la plataforma necesita y el plan original no trae)
# ----------------------------------------------------------------------------
EXTRA_COLUMNS = {
    # Dominios personalizados (Cloudflare for SaaS): misma máquina de estados que el sistema de menús
    # (backend/utils/customDomains.js). ssl_status del plan queda como resumen: pending | active | failed.
    "tenant_domains": [
        "status varchar(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','error','disabled'))",
        "cf_id varchar(100)",
        "cf_ssl_status varchar(40)",
        "ownership_txt_name varchar(255)",
        "ownership_txt_value varchar(255)",
        "failed_checks int NOT NULL DEFAULT 0",
        "last_error varchar(255)",
        "last_checked_at timestamptz",
        "notified_status varchar(20)",
    ],
    # Idempotencia de las ventas del POS (reintentos y sincronización offline): UUID generado en el dispositivo.
    "orders": ["client_ref varchar(100)"],
}
EXTRA_INDEXES = [
    ("orders", "ux_orders_client_ref", True, ["tenant_id", "client_ref"], "client_ref IS NOT NULL"),
    ("tenant_domains", "ix_tenant_domains_due", False, ["status", "last_checked_at"], None),
]
for tname, cols in EXTRA_COLUMNS.items():
    for decl in cols:
        col = parse_column(decl, tables[tname])
        tables[tname].cols[col.name] = col
        for ck in col.checks:
            tables[tname].checks.append((None, ck))
for tname, iname, uniq, icols, where in EXTRA_INDEXES:
    tables[tname].indexes.append((iname, uniq, icols, where))

# ----------------------------------------------------------------------------
# 4. Grafo de cascadas
# ----------------------------------------------------------------------------
cascade_edges = []           # (padre, hijo)


def path_counts_ok(edges):
    g = defaultdict(list)
    for p, c in edges:
        g[p].append(c)
    nodes = set(g) | {c for p, c in edges}
    # ciclo o rutas múltiples
    state = {}

    def topo(n, stack):
        if state.get(n) == 1:
            raise RecursionError
        if state.get(n) == 2:
            return
        state[n] = 1
        for ch in g[n]:
            topo(ch, stack)
        state[n] = 2
        stack.append(n)
    order = []
    try:
        for n in nodes:
            topo(n, order)
    except RecursionError:
        return False
    order.reverse()
    for src in nodes:
        cnt = defaultdict(int)
        cnt[src] = 1
        for n in order:
            if cnt[n]:
                for ch in g[n]:
                    cnt[ch] += cnt[n]
        if any(v > 1 for v in cnt.values()):
            return False
    return True


demoted = []
resolved_fks = []            # (tabla, cols, rtable, rcols, accion_final, nombre)
for t in tables.values():
    for cols, rt, rcols, action, name in t.fks:
        final = action
        if rt == "tenants" or (t.name == "payments" and rt == "returns" and False):
            final = ""
        elif action in ("CASCADE", "SET NULL"):
            if rt == t.name or not path_counts_ok(cascade_edges + [(rt, t.name)]):
                demoted.append((t.name, cols[0], rt, action))
                final = ""
            else:
                cascade_edges.append((rt, t.name))
        fk_name = name or ("fk_%s_%s" % (t.name, "_".join(cols)))
        resolved_fks.append((t.name, cols, rt, rcols, final, fk_name))

# ----------------------------------------------------------------------------
# 5. Emisión
# ----------------------------------------------------------------------------
def nullable_in(t, cols):
    return [c for c in cols if t.cols[c].nullable]


def q(n):
    return "[%s]" % n


out = []
w = out.append
w("-- =====================================================================")
w("--  ESQUEMA T-SQL (SQL Server 2019+) — GENERADO por database/tools/pg2tsql.py")
w("--  Origen: implementation/01_schema.sql (PostgreSQL). No editar a mano:")
w("--  cambie el origen y regenere. Requiere BD con collation case-insensitive.")
w("-- =====================================================================")
w("SET ANSI_NULLS ON;\nSET QUOTED_IDENTIFIER ON;\nSET ANSI_PADDING ON;\nSET ANSI_WARNINGS ON;\nSET ARITHABORT ON;\nSET CONCAT_NULL_YIELDS_NULL ON;\nSET NUMERIC_ROUNDABORT OFF;\nGO\n")
w("-- Funciones auxiliares usadas por CHECK (deben existir antes de las tablas)")
w("""CREATE OR ALTER FUNCTION dbo.fn_valid_rif(@rif nvarchar(30)) RETURNS bit
AS
BEGIN
  -- ^[VEJGPC]-?[0-9]{6,9}-?[0-9]?$  => letra + 6..10 dígitos (el último puede ser el verificador)
  DECLARE @s nvarchar(30) = REPLACE(@rif, N'-', N'');
  IF @s IS NULL OR LEN(@s) < 7 RETURN 0;
  IF LEFT(@s, 1) NOT IN (N'V', N'E', N'J', N'G', N'P', N'C') RETURN 0;
  DECLARE @d nvarchar(30) = SUBSTRING(@s, 2, 30);
  IF LEN(@d) NOT BETWEEN 6 AND 10 OR @d LIKE N'%[^0-9]%' RETURN 0;
  RETURN 1;
END""")
w("GO")
w("""CREATE OR ALTER FUNCTION dbo.fn_json_subset(@arr nvarchar(max), @allowed nvarchar(max)) RETURNS bit
AS
BEGIN
  -- 1 si todos los elementos del arreglo JSON @arr están en el arreglo JSON @allowed
  IF @arr IS NULL RETURN 1;
  IF ISJSON(@arr) = 0 RETURN 0;
  IF EXISTS (SELECT 1 FROM OPENJSON(@arr) a
             WHERE a.[value] NOT IN (SELECT [value] FROM OPENJSON(@allowed))) RETURN 0;
  RETURN 1;
END""")
w("GO\n")

for t in tables.values():
    if t.comment:
        for line in t.comment:
            w("-- " + line)
    w("CREATE TABLE dbo.%s (" % q(t.name))
    lines = []
    for c in t.cols.values():
        if c.skip:
            continue
        if c.generated:
            expr = c.generated.replace("\n", " ")
            lines.append("  %s AS (CAST(%s AS decimal(14,3))) PERSISTED" % (q(c.name), re.sub(r"\s+", " ", expr)))
            continue
        sqltype = map_type(c)
        parts = ["  %s %s" % (q(c.name), sqltype)]
        if c.identity:
            parts.append("IDENTITY(1,1)")
        parts.append("NOT NULL" if not c.nullable else "NULL")
        if (t.name, c.name) in DEFAULT_OVERRIDES:
            parts.append("DEFAULT (%s)" % DEFAULT_OVERRIDES[(t.name, c.name)])
        elif c.default is not None:
            parts.append("DEFAULT (%s)" % tx_default(c, c.default))
        elif c.pgtype.lower() == "uuid" and c.pk and len(t.pk) == 1:
            parts.append("DEFAULT (NEWSEQUENTIALID())")
        lines.append(" ".join(parts))
    if t.pk:
        lines.append("  CONSTRAINT pk_%s PRIMARY KEY CLUSTERED (%s)" % (t.name, ", ".join(q(c) for c in t.pk)))
    for c in t.cols.values():
        if c.skip:
            continue
        if c.is_json or c.is_array:
            lines.append("  CONSTRAINT ck_%s_%s_json CHECK (ISJSON(%s) = 1)" % (t.name, c.name, q(c.name)))
    seen = set()
    for i, (cname, expr) in enumerate(t.checks):
        n = cname or ("ck_%s_%d" % (t.name, i + 1))
        e = quote_cols(tx_check(expr, t), t)
        lines.append("  CONSTRAINT %s CHECK (%s)" % (n, e))
    w(",\n".join(lines))
    w(");\nGO")

    # índices únicos (de UNIQUE) y declarados
    for cols, nnd in t.uniques:
        iname = "ux_%s_%s" % (t.name, "_".join(cols))
        nul = [] if nnd else nullable_in(t, cols)
        where = (" WHERE " + " AND ".join("%s IS NOT NULL" % q(c) for c in nul)) if nul else ""
        if (t.name, tuple(cols)) in UNIQUE_WHERE:
            where = " WHERE " + UNIQUE_WHERE[(t.name, tuple(cols))]
        w("CREATE UNIQUE NONCLUSTERED INDEX %s ON dbo.%s (%s)%s;" % (iname[:120], q(t.name), ", ".join(q(c) for c in cols), where))
    for iname, uniq, cols, where in t.indexes:
        colsql = []
        for c in cols:
            m = re.match(r"(\w+)\s+(DESC|ASC)$", c, re.I)
            colsql.append(("%s %s" % (q(m.group(1)), m.group(2).upper())) if m else q(c))
        wh = (" WHERE " + quote_cols(tx_where(where), t)) if where else ""
        w("CREATE %sNONCLUSTERED INDEX %s ON dbo.%s (%s)%s;" % ("UNIQUE " if uniq else "", iname, q(t.name), ", ".join(colsql), wh))
    w("GO\n")

w("-- =====================================================================")
w("--  LLAVES FORÁNEAS (al final para evitar el orden de creación)")
w("--  Hacia tenants: NO ACTION (los comercios se dan de baja con status='cancelled').")
w("-- =====================================================================")
for tname, cols, rt, rcols, action, name in resolved_fks:
    act = {"CASCADE": " ON DELETE CASCADE", "SET NULL": " ON DELETE SET NULL"}.get(action, "")
    w("ALTER TABLE dbo.%s ADD CONSTRAINT %s FOREIGN KEY (%s) REFERENCES dbo.%s (%s)%s;" % (
        q(tname), name, ", ".join(q(c) for c in cols), q(rt), ", ".join(q(c) for c in rcols), act))
w("GO\n")
if demoted:
    w("-- Cascadas degradadas a NO ACTION por restricción de SQL Server (rutas múltiples/ciclos):")
    for d in demoted:
        w("--   %s.%s -> %s (%s)" % d)
(OUT / "01_schema.sql").write_text("\n".join(out) + "\n", encoding="utf-8")

# ---- triggers updated_at (las tablas con trigger de negocio propio lo hacen allí)
CUSTOM_UPDATED = {"orders", "inventory_levels"}
tr = ["-- GENERADO por pg2tsql.py: updated_at automático (equivale a trg_*_updated de PostgreSQL)",
      "-- orders e inventory_levels lo estampan dentro de su trigger de negocio (03_triggers.sql).", "GO"]
for t in tables.values():
    if "updated_at" in t.cols and t.name not in CUSTOM_UPDATED:
        pk = t.pk
        join = " AND ".join("t.%s = i.%s" % (q(c), q(c)) for c in pk)
        tr.append("""CREATE OR ALTER TRIGGER dbo.trg_%(t)s_updated ON dbo.%(qt)s AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF UPDATE(updated_at) RETURN;
  UPDATE t SET updated_at = SYSDATETIMEOFFSET() FROM dbo.%(qt)s t JOIN inserted i ON %(join)s;
END
GO""" % {"t": t.name, "qt": q(t.name), "join": join})
(OUT / "03_triggers_gen.sql").write_text("\n".join(tr) + "\n", encoding="utf-8")

# ---- RLS
GLOBAL_READ = {"roles", "tax_rates", "exchange_rates", "builder_components", "reports"}
rls = ["-- GENERADO por pg2tsql.py: aislamiento entre comercios (equivale a las políticas RLS de PostgreSQL).",
       "-- La app abre cada conexión con:  EXEC sp_set_session_context N'tenant_id', '<uuid>';",
       "-- y NO debe ser db_owner ni miembro de rls_bypass (esos roles ven todo: migraciones, workers, superadmin).",
       "GO",
       "IF DATABASE_PRINCIPAL_ID('rls_bypass') IS NULL CREATE ROLE rls_bypass;",
       "GO",
       "IF SCHEMA_ID('rls') IS NULL EXEC('CREATE SCHEMA rls');",
       "GO",
       """CREATE OR ALTER FUNCTION rls.fn_tenant_strict(@tenant_id uniqueidentifier)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS ok
WHERE @tenant_id = TRY_CAST(SESSION_CONTEXT(N'tenant_id') AS uniqueidentifier)
   OR IS_MEMBER('db_owner') = 1 OR IS_MEMBER('rls_bypass') = 1;
GO
CREATE OR ALTER FUNCTION rls.fn_tenant_or_global(@tenant_id uniqueidentifier)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS ok
WHERE @tenant_id IS NULL OR @tenant_id = TRY_CAST(SESSION_CONTEXT(N'tenant_id') AS uniqueidentifier)
   OR IS_MEMBER('db_owner') = 1 OR IS_MEMBER('rls_bypass') = 1;
GO
-- Filas globales (tenant_id NULL): visibles para todos, pero solo se escriben desde roles de plataforma
CREATE OR ALTER FUNCTION rls.fn_tenant_write_global(@tenant_id uniqueidentifier)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS ok
WHERE @tenant_id = TRY_CAST(SESSION_CONTEXT(N'tenant_id') AS uniqueidentifier)
   OR IS_MEMBER('db_owner') = 1 OR IS_MEMBER('rls_bypass') = 1;
GO
-- Tablas hijas sin tenant_id: heredan el aislamiento de su padre (reports)
CREATE OR ALTER FUNCTION rls.fn_report_child(@report_id uniqueidentifier)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS ok FROM dbo.reports r WHERE r.id = @report_id;
GO"""]
policy = []
for t in tables.values():
    if "tenant_id" not in t.cols:
        continue
    tn = t.name
    nullable = t.cols["tenant_id"].nullable
    if nullable and tn in GLOBAL_READ:
        policy.append("  ADD FILTER PREDICATE rls.fn_tenant_or_global(tenant_id) ON dbo.%s," % tn)
        policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_write_global(tenant_id) ON dbo.%s AFTER INSERT," % tn)
        policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_write_global(tenant_id) ON dbo.%s AFTER UPDATE," % tn)
        policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_write_global(tenant_id) ON dbo.%s BEFORE UPDATE," % tn)
        policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_write_global(tenant_id) ON dbo.%s BEFORE DELETE," % tn)
    else:
        policy.append("  ADD FILTER PREDICATE rls.fn_tenant_strict(tenant_id) ON dbo.%s," % tn)
        policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_strict(tenant_id) ON dbo.%s AFTER INSERT," % tn)
        policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_strict(tenant_id) ON dbo.%s BEFORE UPDATE," % tn)
        policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_strict(tenant_id) ON dbo.%s AFTER UPDATE," % tn)
policy.append("  ADD FILTER PREDICATE rls.fn_tenant_strict(id) ON dbo.tenants,")
policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_strict(id) ON dbo.tenants AFTER INSERT,")
policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_strict(id) ON dbo.tenants BEFORE UPDATE,")
policy.append("  ADD BLOCK PREDICATE rls.fn_tenant_strict(id) ON dbo.tenants AFTER UPDATE,")
policy.append("  ADD FILTER PREDICATE rls.fn_report_child(report_id) ON dbo.report_queries,")
policy.append("  ADD FILTER PREDICATE rls.fn_report_child(report_id) ON dbo.report_variables")
rls.append("IF EXISTS (SELECT 1 FROM sys.security_policies WHERE name = 'p_tenant_isolation') DROP SECURITY POLICY rls.p_tenant_isolation;")
rls.append("GO")
rls.append("CREATE SECURITY POLICY rls.p_tenant_isolation\n" + "\n".join(policy).rstrip(",") + "\n  WITH (STATE = ON);")
rls.append("GO")
(OUT / "05_rls.sql").write_text("\n".join(rls) + "\n", encoding="utf-8")

print("tablas: %d | índices: %d | FKs: %d | cascadas degradadas: %d" % (
    len(tables), sum(len(t.indexes) + len(t.uniques) for t in tables.values()), len(resolved_fks), len(demoted)))
for d in demoted:
    print("  demotada:", d)
