#!/usr/bin/env python3
"""Genera el XML de WWW SQL Designer (sql.toad.cz) a partir del esquema cargado en PostgreSQL.

Uso:  python3 gen_sqldesigner_xml.py <dbname> <schema.sql> <salida.xml>
Lee columnas, PK, UNIQUE, índices únicos y FKs del catálogo, y toma el comentario
que precede a cada CREATE TABLE en el .sql como descripción de la tabla.
"""
import json, re, subprocess, sys
from xml.sax.saxutils import escape

db, schema_file, out = sys.argv[1:4]

MODULES = [
    ("Plataforma SaaS", ["currencies", "plans", "plan_prices", "tenants", "tenant_domains", "subscriptions",
                         "subscription_payments", "subscription_reminders"]),
    ("Identidad y acceso", ["users", "auth_tokens", "roles", "tenant_members", "member_locations", "audit_logs"]),
    ("Configuración / sedes", ["tenant_settings", "exchange_rates", "tax_rates", "media", "locations", "sales_channels"]),
    ("Catálogo", ["brands", "categories", "products", "product_publications", "product_variants", "product_categories",
                  "product_media", "modifier_groups", "modifier_options", "product_modifier_groups", "price_lists",
                  "price_list_items", "promotions", "promotion_targets"]),
    ("Inventario", ["inventory_levels", "inventory_lots", "inventory_movements", "inventory_commitments",
                    "stock_transfers", "stock_transfer_lines", "inventory_counts", "inventory_count_lines",
                    "suppliers", "purchase_orders", "purchase_order_lines", "purchase_receipts", "purchase_receipt_lines"]),
    ("Clientes y vendedores", ["customers", "customer_addresses", "wallet_transactions", "gift_cards",
                               "gift_card_transactions", "sales_zones", "sales_agents", "sales_commissions", "delivery_zones"]),
    ("Pedidos / POS", ["orders", "order_items", "order_item_modifiers", "order_status_history", "carts", "cart_items",
                       "registers", "register_sessions", "register_session_counts", "cash_movements", "dining_tables",
                       "order_note_presets"]),
    ("Fulfillment y devoluciones", ["order_routing_rules", "fulfillment_orders", "fulfillment_order_lines", "fulfillments",
                                    "fulfillment_lines", "returns", "return_lines"]),
    ("Pagos y bancos", ["payment_methods", "payments", "payment_intents", "banks", "payment_providers",
                        "tenant_bank_accounts", "bank_connections", "bank_transactions", "bank_webhook_events",
                        "bank_api_calls"]),
    ("Facturación SENIAT", ["fiscal_settings", "document_sequences", "fiscal_documents", "fiscal_document_lines",
                            "fiscal_document_taxes", "fiscal_provider_logs", "withholding_receipts"]),
    ("Tienda / page builder / SEO", ["storefront_settings", "themes", "pages", "page_versions", "builder_components",
                                     "data_sources", "navigation_menus", "url_redirects"]),
    ("API, eventos, analítica", ["api_clients", "event_outbox", "webhook_subscriptions", "webhook_deliveries",
                                 "page_views", "product_views", "reports", "report_queries", "report_variables",
                                 "report_access"]),
]


def q(sql):
    r = subprocess.run(["su", "postgres", "-c", f"psql -d {db} -AtX -c \"{sql}\""],
                       capture_output=True, text=True, check=True)
    return r.stdout


cols = json.loads(q("""
SELECT json_agg(x ORDER BY x.t, x.n) FROM (
  SELECT c.relname t, a.attnum n, a.attname col, format_type(a.atttypid, a.atttypmod) typ,
         NOT a.attnotnull AS nullable, a.attidentity <> '' AS ident,
         pg_get_expr(d.adbin, d.adrelid) AS def, a.attgenerated <> '' AS gen
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped) x
""".replace('"', '\\"')))

fks = json.loads(q("""
SELECT json_agg(json_build_object('t', c.conrelid::regclass::text, 'col', a.attname,
       'rt', c.confrelid::regclass::text, 'rc', ra.attname))
FROM pg_constraint c
JOIN pg_attribute a  ON a.attrelid = c.conrelid  AND a.attnum = c.conkey[1]
JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = c.confkey[1]
WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace
""".replace('"', '\\"')))

keys = json.loads(q("""
SELECT json_agg(json_build_object('t', t, 'type', typ, 'name', name, 'cols', cols)) FROM (
  SELECT ct.relname t, CASE WHEN i.indisprimary THEN 'PRIMARY' WHEN i.indisunique THEN 'UNIQUE' ELSE 'INDEX' END typ,
         ic.relname name,
         (SELECT json_agg(a.attname ORDER BY k.ord) FROM unnest(i.indkey) WITH ORDINALITY k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum) cols
  FROM pg_index i JOIN pg_class ct ON ct.oid = i.indrelid JOIN pg_class ic ON ic.oid = i.indexrelid
  WHERE ct.relnamespace = 'public'::regnamespace AND ct.relkind = 'r' AND i.indkey[0] <> 0
    AND (i.indisunique OR i.indisprimary)) s
""".replace('"', '\\"')))

# Comentarios: líneas "--" inmediatamente antes de CREATE TABLE
comments, buf = {}, []
for line in open(schema_file, encoding="utf-8"):
    s = line.strip()
    m = re.match(r"CREATE TABLE (\w+)", s)
    if m:
        comments[m.group(1)] = " ".join(buf)
        buf = []
    elif s.startswith("--") and not s.startswith("-- ==") and not s.startswith("-- --"):
        buf.append(s.lstrip("- ").strip())
    elif s == "" or not s.startswith("--"):
        buf = []

by_table = {}
for c in cols:
    by_table.setdefault(c["t"], []).append(c)
fk_map = {(f["t"], f["col"]): f for f in fks}
key_map = {}
for k in keys:
    key_map.setdefault(k["t"], []).append(k)

placed = [t for _, ts in MODULES for t in ts]
missing = sorted(set(by_table) - set(placed))
if missing:
    MODULES.append(("Otros", missing))

DATATYPES = """<datatypes db="postgresql">
  <group label="Numeric" color="rgb(238,238,170)">
    <type label="Integer" length="0" sql="INTEGER" quote=""/>
    <type label="Smallint" length="0" sql="SMALLINT" quote=""/>
    <type label="Bigint" length="0" sql="BIGINT" quote=""/>
    <type label="Numeric" length="1" sql="NUMERIC" quote=""/>
  </group>
  <group label="Character" color="rgb(255,200,200)">
    <type label="Varchar" length="1" sql="VARCHAR" quote="'"/>
    <type label="Char" length="1" sql="CHAR" quote="'"/>
    <type label="Text" length="0" sql="TEXT" quote="'"/>
    <type label="Citext" length="0" sql="CITEXT" quote="'"/>
  </group>
  <group label="Date &amp; Time" color="rgb(200,255,200)">
    <type label="Date" length="0" sql="DATE" quote="'"/>
    <type label="Timestamp w/ TZ" length="0" sql="TIMESTAMP WITH TIME ZONE" quote="'"/>
  </group>
  <group label="Miscellaneous" color="rgb(200,200,255)">
    <type label="UUID" length="0" sql="UUID" quote="'"/>
    <type label="Boolean" length="0" sql="BOOLEAN" quote=""/>
    <type label="JSONB" length="0" sql="JSONB" quote="'"/>
    <type label="Inet" length="0" sql="INET" quote="'"/>
    <type label="Tsvector" length="0" sql="TSVECTOR" quote="'"/>
    <type label="Text array" length="0" sql="TEXT[]" quote="'"/>
  </group>
</datatypes>"""


def norm_type(t):
    t = t.replace("character varying", "varchar").replace("timestamp with time zone", "timestamp with time zone")
    t = t.replace("character(", "char(")
    return t.upper()


xml = ['<?xml version="1.0" encoding="utf-8" ?>',
       '<!-- SQL XML para WWW SQL Designer (https://sql.toad.cz/) — generado desde 01_schema.sql -->',
       "<sql>", DATATYPES]
COL_W, X0, Y0 = 290, 40, 40
for mi, (label, tables) in enumerate(MODULES):
    x, y = X0 + mi * COL_W, Y0
    for t in tables:
        if t not in by_table:
            continue
        xml.append(f'<table x="{x}" y="{y}" name="{t}">')
        for c in by_table[t]:
            null = "1" if c["nullable"] else "0"
            auto = "1" if c["ident"] else "0"
            xml.append(f'<row name="{c["col"]}" null="{null}" autoincrement="{auto}">')
            xml.append(f"<datatype>{escape(norm_type(c['typ']))}</datatype>")
            if c["def"] and not c["gen"]:
                xml.append(f"<default>{escape(c['def'])}</default>")
            elif c["nullable"]:
                xml.append("<default>NULL</default>")
            f = fk_map.get((t, c["col"]))
            if f:
                xml.append(f'<relation table="{f["rt"]}" row="{f["rc"]}" />')
            if c["gen"]:
                xml.append("<comment>Columna generada (búsqueda full-text)</comment>")
            xml.append("</row>")
        for k in sorted(key_map.get(t, []), key=lambda k: k["type"] != "PRIMARY"):
            name = "" if k["type"] == "PRIMARY" else k["name"]
            xml.append(f'<key type="{k["type"]}" name="{name}">')
            xml += [f"<part>{p}</part>" for p in k["cols"]]
            xml.append("</key>")
        cm = comments.get(t, "")
        xml.append(f"<comment>{escape(('[' + label + '] ' + cm).strip())}</comment>")
        xml.append("</table>")
        y += 60 + 19 * len(by_table[t])
xml.append("</sql>")
open(out, "w", encoding="utf-8").write("\n".join(xml) + "\n")
print(f"{out}: {sum(1 for _ in by_table)} tablas, {len(fks)} relaciones")
