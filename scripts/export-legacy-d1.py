"""Export application data from a consistent legacy SQLite backup for D1."""

import argparse
from pathlib import Path
import sqlite3

TABLES = (
    "usuarios_administrativos", "locales", "campanas", "imagenes_objetivo",
    "contenidos", "sesiones", "eventos",
)
PROJECT = Path(__file__).resolve().parent.parent


def open_backup(path):
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)


def export(source, output, upsert):
    with open_backup(source) as connection, output.open("w", encoding="utf-8", newline="\n") as sql:
        if connection.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise SystemExit("SQLite integrity check failed.")
        if connection.execute("PRAGMA foreign_key_check").fetchone():
            raise SystemExit("SQLite has invalid foreign keys.")
        for table in TABLES:
            fields = connection.execute(f"PRAGMA table_info({table})").fetchall()
            columns = [field[1] for field in fields]
            key = next(field[1] for field in fields if field[5])
            literal = ", ".join(
                f"CASE WHEN typeof({col}) = 'text' AND instr({col}, char(0)) > 0 "
                f"THEN 'CAST(X' || quote(hex({col})) || ' AS TEXT)' ELSE quote({col}) END"
                for col in columns
            )
            suffix = ""
            if upsert:
                assignments = ", ".join(f"{col} = excluded.{col}" for col in columns if col != key)
                suffix = f" ON CONFLICT({key}) DO UPDATE SET {assignments}"
            for values in connection.execute(f"SELECT {literal} FROM {table} ORDER BY {key}"):
                sql.write(f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({', '.join(values)}){suffix};\n")
            print(f"{table}: {connection.execute(f'SELECT count(*) FROM {table}').fetchone()[0]}")


def verify(source, exported):
    with open_backup(source) as legacy, sqlite3.connect(":memory:") as cloud:
        cloud.execute("PRAGMA foreign_keys = ON")
        for migration in sorted((PROJECT / "migrations").glob("*.sql")):
            cloud.executescript(migration.read_text(encoding="utf-8"))
        cloud.executescript(exported.read_text(encoding="utf-8"))
        for table in TABLES:
            columns = legacy.execute(f"PRAGMA table_info({table})").fetchall()
            names = ", ".join(col[1] for col in columns)
            key = next(col[1] for col in columns if col[5])
            query = f"SELECT {names} FROM {table} ORDER BY {key}"
            original = legacy.execute(query).fetchall()
            if original != cloud.execute(query).fetchall():
                raise SystemExit(f"{table}: differs from the source snapshot.")
            print(f"{table}: {len(original)} identical rows")
        if cloud.execute("PRAGMA foreign_key_check").fetchone():
            raise SystemExit("The imported data has invalid foreign keys.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("sql", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--verify", action="store_true")
    mode.add_argument("--upsert", action="store_true")
    args = parser.parse_args()
    if args.verify:
        verify(args.source, args.sql)
    else:
        export(args.source, args.sql, args.upsert)


if __name__ == "__main__":
    main()
