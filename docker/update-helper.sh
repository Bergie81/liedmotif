#!/usr/bin/env bash
# Liedmotif update helper.
#
#   update-helper.sh <install folder>
#
# Runs on the host, as root, once a minute from its systemd timer
# (liedmotif-update-helper.timer). docker/install.sh writes root's own copy of
# this file beside the units and a service that runs it for the install folder.
# Web and worker have no access to Docker, on purpose, so the app cannot update
# the install itself: it can only leave a request in the database, which the
# helper acts on.
#
# The helper reaches the app only through the database, inside the Compose
# Postgres container: `docker compose exec` runs psql there as the
# container's own user over its local socket, so the helper needs no port,
# no password and no mount of its own.
#
# One tick:
#   1. Report that the helper is alive (`updateHelperSeenAt`, a bare UTC
#      `YYYY-MM-DDTHH:MM:SSZ` string). Settings → Updates reads it to say
#      whether the helper is present.
#   2. Close an attempt that never finished (the helper was stopped during
#      it, by a reboot for example) as `update-failed`, so the app never shows
#      it as running for good.
#   3. When the update request (`updateRequest`) is newer than the last attempt
#      (`updateAttempt`: its end, or its start while it has none), run one
#      update:
#      a. record the attempt as started, with the installed version;
#      b. look up the newest release (`update-failed` when GitHub cannot be
#         reached), and stop at `up-to-date` unless it is newer than the
#         installed version and that is a plain `X.Y.Z`;
#      c. ask the backup sidecar for a Backup (`backupRequest`, as Back up now
#         does) and wait for a complete one newer than the attempt, else stop
#         at `backup-failed` with the app still running;
#      d. run that release's installer, unattended, for this install folder;
#      e. record the result: `updated` or `update-failed`.
#
# The request holds only the time it was made: nothing in it, or anywhere else
# in the app, picks a version, a flag or a command. The attempt records fixed
# words and versions, never tool output. All output goes to the host's
# journal: `journalctl -u liedmotif-update-helper`.
#
# An update holds a lock on the install folder (`flock`, file descriptor 9)
# from the attempt to the result, and the installer it starts inherits it.
# An installer run by hand takes the same lock, so the two never overlap: while
# one runs, the request waits for the next tick.
#
# Everything sits in functions and `main` runs inside the braces on the last
# line, which end in `exit`: an installer run replaces this file, and bash
# reads a script as it goes, so a run in progress must never read further.

set -uo pipefail

REPO=bergie81/liedmotif
DIR=''
# How often the backup sidecar's status is read while the helper waits, and
# how long the sidecar may make no progress before the Backup counts as failed:
# it takes a request within a minute, and rewrites its status at least once a
# minute while a Backup runs.
BACKUP_POLL=${LIEDMOTIF_BACKUP_POLL:-10}
BACKUP_PATIENCE=${LIEDMOTIF_BACKUP_PATIENCE:-300}
WORK=''

log() { printf '[update-helper] %s\n' "$*"; }

# Compose reads the install's `.env` (its project name and Compose files) from
# the folder it runs in.
compose() { (cd "$DIR" && docker compose "$@"); }

# A timestamp of the database's clock, in the format `updateAttempt` holds.
NOW_SQL="to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')"

# Runs the SQL on stdin in the app's database, as the Postgres container's own
# user, and prints what it selects, one row per line. Arguments are psql's
# (`-v name=value`, read in the SQL as :'name'). Single quotes: the variables
# are the container's, not the host's.
run_sql() {
  compose exec -T postgres sh -c \
    'exec psql -X -q -A -t -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"
}

# Reports that the helper is alive (`updateHelperSeenAt`).
REPORT_ALIVE_SQL="insert into app_settings (key, value)
values (
  'updateHelperSeenAt',
  to_jsonb(to_char(now() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'))
)
on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;"

# Reports that the helper is alive, then prints two lines: `t` when an update
# is due, and `t` when the last attempt never finished.
report_alive_and_read_state() {
  run_sql <<SQL
$REPORT_ALIVE_SQL

select coalesce(
  (select (value ->> 'requestedAt')::timestamptz from app_settings where key = 'updateRequest')
    > coalesce(
      (select coalesce(value ->> 'finishedAt', value ->> 'startedAt')::timestamptz
        from app_settings where key = 'updateAttempt'),
      '-infinity'
    ),
  false
);

select coalesce(
  (select value ->> 'finishedAt' is null from app_settings where key = 'updateAttempt'),
  false
);
SQL
}

# Records the unfinished attempt as `update-failed`, keeping what it found.
close_unfinished_attempt() {
  log 'the last update attempt never finished (the helper was stopped during it): result: update-failed'
  run_sql <<SQL
update app_settings
set value = value || jsonb_build_object('finishedAt', $NOW_SQL, 'result', 'update-failed'),
  updated_at = now()
where key = 'updateAttempt' and value ->> 'finishedAt' is null;
SQL
}

# Records a new attempt from version `$1` and prints its start.
record_start() {
  run_sql -v from="$1" <<SQL
insert into app_settings (key, value)
values (
  'updateAttempt',
  jsonb_build_object(
    'startedAt', $NOW_SQL, 'finishedAt', null, 'result', null,
    'fromVersion', nullif(:'from', ''), 'toVersion', null
  )
)
on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

select value ->> 'startedAt' from app_settings where key = 'updateAttempt';
SQL
}

# Records the attempt's result `$1`, with the newest release `$2` it found,
# and reports alive: no tick reports while an update runs, so after one longer
# than the app waits for a report the helper would look silent until its next
# tick.
record_result() {
  log "result: $1"
  run_sql -v result="$1" -v to="$2" <<SQL
$REPORT_ALIVE_SQL

update app_settings
set value = value || jsonb_build_object(
    'finishedAt', $NOW_SQL, 'result', :'result', 'toVersion', nullif(:'to', '')
  ),
  updated_at = now()
where key = 'updateAttempt';
SQL
}

request_backup() {
  run_sql <<SQL
insert into app_settings (key, value)
values ('backupRequest', jsonb_build_object('requestedAt', $NOW_SQL))
on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
SQL
}

# The last value `.env` sets for a key, read the way Compose reads it (as
# docker/install.sh reads it).
env_value() {
  sed -n "s/^$1=//p" "$DIR/.env" 2>/dev/null | tail -n 1 | tr -d '\r' |
    sed -e "s/^'\([^']*\)'.*/\1/" -e t -e 's/^"\([^"]*\)".*/\1/' -e t \
      -e 's/[[:space:]][[:space:]]*#.*//' -e 's/[[:space:]]*$//'
}

is_release() { [[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; }

# Whether release `$1` is newer than release `$2`, both plain `X.Y.Z`.
is_newer() {
  local a b i
  IFS=. read -r -a a <<<"$1"
  IFS=. read -r -a b <<<"$2"
  for i in 0 1 2; do
    ((10#${a[i]} > 10#${b[i]})) && return 0
    ((10#${a[i]} < 10#${b[i]})) && return 1
  done
  return 1
}

# The newest finished release (`X.Y.Z`), from where GitHub's `releases/latest`
# redirects, as the installer looks it up: never a prerelease.
newest_release() {
  local url tag
  url=$(curl -fsSL --max-time 30 -o /dev/null -w '%{url_effective}' \
    "https://github.com/$REPO/releases/latest") || return 1
  case $url in */releases/tag/*) tag=${url##*/} ;; *) return 1 ;; esac
  tag=${tag#v}
  is_release "$tag" || return 1
  printf '%s' "$tag"
}

# One field of the backup sidecar's `status.json` `$1` (docker/backup.sh writes
# it one key per line): `$3` of the object `$2`, or the top-level `$3` when `$2`
# is empty.
status_field() {
  if [ -n "$2" ]; then
    sed -n "s/^ *\"$2\": {.*\"$3\": \"*\([^\",} ]*\)\"*.*/\1/p" <<<"$1" | head -n 1
  else
    sed -n "s/^ *\"$3\": \"*\([^\",} ]*\)\"*.*/\1/p" <<<"$1" | head -n 1
  fi
}

# Waits for a complete Backup that started at or after `$1` (UTC, whole
# seconds, as the sidecar writes times). Succeeds when it is good. Gives up
# after BACKUP_PATIENCE without one, counted again each time the sidecar shows
# a running Backup (its own, or a scheduled one it finishes first) making
# progress: a first media snapshot can take far longer.
wait_for_backup() {
  local since=$1 deadline=$((SECONDS + BACKUP_PATIENCE)) status started running checked seen=''
  while :; do
    if status=$(compose exec -T backup cat /backups/status.json); then
      started=$(status_field "$status" lastAttempt startedAt)
      if [ -n "$started" ] && ! [[ $started < $since ]]; then
        [ "$(status_field "$status" lastAttempt ok)" = true ] && return 0
        log "the backup failed: $(status_field "$status" lastAttempt error)"
        return 1
      fi
      running=$(status_field "$status" running startedAt)
      checked=$(status_field "$status" '' checkedAt)
      if [ -n "$running" ] && [ "$checked" != "$seen" ]; then
        seen=$checked
        deadline=$((SECONDS + BACKUP_PATIENCE))
      fi
    fi
    if [ "$SECONDS" -ge "$deadline" ]; then
      log "no backup newer than $since came from the backup sidecar (docker compose logs backup)"
      return 1
    fi
    sleep "$BACKUP_POLL"
  done
}

# Runs release `$1`'s own installer, unattended, for this install folder. Its
# output goes to the journal.
run_installer() {
  local tag=v$1
  curl -fsSL --max-time 60 -o "$WORK/install.sh" \
    "https://github.com/$REPO/releases/download/$tag/install.sh" || {
    log "could not download the $tag installer"
    return 1
  }
  log "running the $tag installer for $DIR"
  bash "$WORK/install.sh" --dir "$DIR" --version "$tag" --unattended </dev/null
}

# Locks the install folder on file descriptor 9, which the installer inherits.
# Without `flock` nothing is locked.
take_lock() {
  command -v flock >/dev/null 2>&1 || return 0
  exec 9<"$DIR"
  flock -n 9
}

run_update() {
  local from to started
  from=$(env_value LIEDMOTIF_VERSION)
  started=$(record_start "$from") && [ -n "$started" ] || {
    log 'could not record the update attempt in the database'
    return 1
  }
  log "update requested; Liedmotif ${from:-of unknown version} is installed in $DIR"
  if ! to=$(newest_release); then
    log "could not look up the newest Liedmotif release on github.com"
    record_result update-failed ''
    return
  fi
  if ! is_release "$from" || ! is_newer "$to" "$from"; then
    log "the newest release is $to: nothing to update"
    record_result up-to-date "$to"
    return
  fi
  log "asking the backup sidecar for a backup before the update to $to"
  if ! request_backup || ! wait_for_backup "${started%.*}Z"; then
    record_result backup-failed "$to"
    return
  fi
  if run_installer "$to"; then
    record_result updated "$to"
  else
    log "the $to installer failed (its output is above)"
    record_result update-failed "$to"
  fi
}

main() {
  DIR=${1:-}
  [ -n "$DIR" ] && [ -f "$DIR/.env" ] || {
    log "usage: update-helper.sh <install folder>; ${DIR:-none} holds no Liedmotif install"
    exit 2
  }
  local state due unfinished
  state=$(report_alive_and_read_state) || {
    log "could not report to the database in the postgres container of $DIR (is the stack running?)"
    exit 1
  }
  { read -r due && read -r unfinished; } <<<"$state"
  [ "$due" = t ] || [ "$unfinished" = t ] || exit 0
  if ! take_lock; then
    log "an install or update is running in $DIR; the update request waits for it"
    exit 0
  fi
  # A run of the helper holds the lock from its attempt to the result, and
  # helper runs never overlap, so an unfinished attempt seen here has no run.
  if [ "$unfinished" = t ]; then
    close_unfinished_attempt || exit 1
  fi
  [ "$due" = t ] || exit 0
  WORK=$(mktemp -d) || {
    log 'could not make a temporary folder for the installer'
    exit 1
  }
  trap 'rm -rf "$WORK"' EXIT
  run_update
}

{ main "$@"; exit; }
