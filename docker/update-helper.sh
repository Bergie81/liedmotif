#!/usr/bin/env bash
# Liedmotif update helper.
#
# Runs on the host, as root, once a minute from its systemd timer
# (liedmotif-update-helper.timer, written by docker/install.sh with the
# service that runs this file from the install folder it sits in). Web and
# worker have no access to Docker, on purpose, so the app cannot update the
# install itself: it can only leave a request in the database, which the
# helper acts on.
#
# The helper reaches the app only through the database, inside the Compose
# Postgres container: `docker compose exec` runs psql there as the
# container's own user over its local socket, so the helper needs no port,
# no password and no mount of its own.
#
# One run:
#   1. Report that the helper is alive (`updateHelperSeenAt`, a bare UTC
#      `YYYY-MM-DDTHH:MM:SSZ` string). Settings → Updates reads it to say
#      whether the helper is present.
#
# Its output goes to the host's journal: `journalctl -u liedmotif-update-helper`.
#
# Everything sits in functions and `main` runs inside the braces on the last
# line, which end in `exit`: an installer run replaces this file, and bash
# reads a script as it goes, so a run in progress must never read further.

set -uo pipefail

DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

log() { printf '[update-helper] %s\n' "$*"; }

# Compose reads the install's `.env` (its project name and Compose files) from
# the folder it runs in.
compose() { (cd "$DIR" && docker compose "$@"); }

# Runs the SQL on stdin in the app's database, as the Postgres container's own
# user. Single quotes: the variables are the container's, not the host's.
run_sql() {
  compose exec -T postgres sh -c 'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
}

report_alive() {
  run_sql <<'SQL'
insert into app_settings (key, value)
values (
  'updateHelperSeenAt',
  to_jsonb(to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
)
on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
SQL
}

main() {
  report_alive || {
    log "could not report to the database in the postgres container of $DIR (is the stack running?)"
    exit 1
  }
}

{ main "$@"; exit; }
