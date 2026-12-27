"""Copy the frozen pre-auth Workbench database into an empty, prepared PG16 database."""

import argparse
import re
import subprocess


def run(container, *command, data=None):
    return subprocess.run(
        ["docker", "exec", "-i", container, *command],
        input=data,
        stdout=subprocess.PIPE,
        check=True,
    ).stdout


def query(server, sql):
    container, database = server
    return (
        run(
            container,
            "psql",
            "-XAtq",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            database,
            "-c",
            sql,
        )
        .decode()
        .splitlines()
    )


def tables(server):
    names = query(
        server,
        """SELECT tablename FROM pg_tables WHERE schemaname='public'
        AND tablename NOT IN ('flyway_schema_history','flyway_extension_history')
        ORDER BY tablename""",
    )
    if not names or not all(re.fullmatch("[a-z_]+", name) for name in names):
        raise ValueError("Unsupported table set")
    return names


def fingerprints(server, names):
    return query(
        server,
        " UNION ALL ".join(
            f"""SELECT '{name}', count(*), md5(string_agg(digest, '' ORDER BY digest))
            FROM (SELECT md5(to_jsonb(t)::text) AS digest FROM public.{name} t) hashes"""
            for name in names
        )
        + " ORDER BY 1",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_container")
    parser.add_argument("target_container")
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    source = args.source_container, "ai_workbench"
    target = args.target_container, "interview_guide"
    names = tables(source)
    if names != tables(target):
        raise ValueError("Schema mismatch. Check migration versions.")
    expected = fingerprints(source, names)
    if not args.verify_only:
        version = query(
            source,
            "SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1",
        )
        if version != ["20261218.2"]:
            raise ValueError("Expected the pre-auth Workbench baseline at 20261218.2")
        if any(int(row.split("|")[1]) for row in fingerprints(target, names)):
            raise ValueError("Destination contains business data")
        dump = run(
            source[0],
            "pg_dump",
            "-U",
            "postgres",
            "-d",
            source[1],
            "--data-only",
            "--no-owner",
            "--no-privileges",
            "--schema=public",
            "--exclude-table=public.flyway_schema_history",
        )
        # Restore frozen historical vectors across profile versions. Keep FK checks enabled.
        dump = (
            b"ALTER TABLE public.vector_store DISABLE TRIGGER USER;\n"
            + dump
            + b"\nALTER TABLE public.vector_store ENABLE TRIGGER USER;\n"
        )
        run(
            target[0],
            "psql",
            "-Xq",
            "-U",
            "postgres",
            "-d",
            target[1],
            "-v",
            "ON_ERROR_STOP=1",
            "--single-transaction",
            data=dump,
        )
    actual = fingerprints(target, names)
    if expected != actual:
        raise ValueError("Content mismatch. Keep source offline and inspect the copy.")
    sequences = "SELECT sequencename,last_value FROM pg_sequences WHERE schemaname='public' ORDER BY 1"
    if query(source, sequences) != query(target, sequences):
        raise ValueError("Sequence mismatch")
    print("Verified rows and sequences")
    print(*[row.rsplit("|", 1)[0] for row in actual], sep="\n")


if __name__ == "__main__":
    main()
