#!/usr/bin/env bash
#
# Deploys one published image tag, and puts the previous one back if anything goes
# wrong.
#
#   ./deploy.sh <git-sha>          deploy that tag
#   ./deploy.sh --rollback         go back to the tag that was running before
#   ./deploy.sh --status           what is running, and what rollback would use
#
#   --no-smoke                     skip the smoke test (use on the first deployment,
#                                  before TLS has been issued)
#   --timeout <seconds>            how long to wait for health (default 180)
#
# How it avoids leaving a half-deployed box behind:
#
#   1. It pulls the new image BEFORE touching the running stack. A typo'd tag, an
#      expired login or a network failure stops here, with the old version still
#      serving and nothing changed.
#   2. It only records the new tag as current AFTER the stack is healthy and the
#      smoke test has passed. The state file therefore always names a version that
#      actually worked.
#   3. On any failure after the switch, it puts the previous tag back and waits for
#      that to be healthy too, then exits non-zero. A failed deployment ends with the
#      last good version running.
#   4. It is safe to re-run. Deploying the tag that is already running is a no-op
#      restart, not an error.
#
# It never prints the contents of .env. It reads exactly two public values out of it
# (the domain and the allowed origin) so the smoke test knows what to call.

set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
readonly SCRIPT_DIR
readonly COMPOSE_FILE="${SCRIPT_DIR}/docker-compose.prod.yml"
readonly ENV_FILE="${SCRIPT_DIR}/.env"
readonly STATE_FILE="${SCRIPT_DIR}/.deploy-state"
readonly SMOKE_SCRIPT="${SCRIPT_DIR}/smoke-test.sh"

HEALTH_TIMEOUT=180
RUN_SMOKE=1

say() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
fail() { printf '\nFAILED: %s\n' "$*" >&2; }

compose() { docker compose -f "${COMPOSE_FILE}" "$@"; }

# Prints this file's own header comment: everything after the shebang up to the
# first line that is not a comment. Not a fixed line range - that silently starts
# printing code as soon as someone adds a paragraph.
usage() {
	awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"
	exit "${1:-0}"
}

# --- state -------------------------------------------------------------------
#
# Two lines: the tag running now, and the one before it. Parsed with grep rather
# than sourced - this file is written by a script, but a config file that gets
# executed is a habit worth not having.

read_state() {
	local key=$1
	[ -f "${STATE_FILE}" ] || return 0
	grep -E "^${key}=" "${STATE_FILE}" 2>/dev/null | tail -n 1 | cut -d= -f2- || true
}

write_state() {
	local current=$1 previous=$2
	local tmp="${STATE_FILE}.tmp.$$"
	{
		echo "# Written by deploy.sh. The tags below are known to have passed a health check."
		echo "current=${current}"
		echo "previous=${previous}"
		echo "deployed_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
	} >"${tmp}"
	mv "${tmp}" "${STATE_FILE}"
}

# --- preflight ---------------------------------------------------------------

preflight() {
	local missing=0

	command -v docker >/dev/null 2>&1 || { fail "docker is not installed; run setup-server.sh"; missing=1; }
	if command -v docker >/dev/null 2>&1 && ! docker compose version >/dev/null 2>&1; then
		fail "the docker compose plugin is missing; run setup-server.sh"
		missing=1
	fi
	[ -f "${COMPOSE_FILE}" ] || { fail "no compose file at ${COMPOSE_FILE}"; missing=1; }
	[ -f "${SCRIPT_DIR}/Caddyfile" ] || { fail "no Caddyfile next to the compose file"; missing=1; }

	if [ ! -f "${ENV_FILE}" ]; then
		fail "no ${ENV_FILE}. Copy .env.production.example there, fill it in, chmod 600."
		missing=1
	else
		# The file holds the database password and the signing keys. World-readable
		# is a finding, not a warning, but it is also a one-command fix - so say it
		# loudly and carry on rather than refusing to deploy.
		local mode
		mode=$(stat -c '%a' "${ENV_FILE}" 2>/dev/null || echo "")
		case "${mode}" in
			600 | 400) ;;
			"") note "could not check the permissions on .env" ;;
			*) note "WARNING: .env is mode ${mode}; it holds secrets. Fix with: chmod 600 ${ENV_FILE}" ;;
		esac
	fi

	[ "${missing}" -eq 0 ] || exit 1
}

# One public value at a time, by name. Never the whole file, never echoed wholesale.
env_value() {
	local key=$1
	grep -E "^${key}=" "${ENV_FILE}" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true
}

# --- health ------------------------------------------------------------------

backend_health() {
	local cid
	cid=$(compose ps -q backend 2>/dev/null | tail -n 1)
	[ -n "${cid}" ] || { echo "missing"; return; }
	docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' \
		"${cid}" 2>/dev/null || echo "missing"
}

wait_for_health() {
	local deadline=$(($(date +%s) + HEALTH_TIMEOUT))
	local status

	while [ "$(date +%s)" -lt "${deadline}" ]; do
		status=$(backend_health)
		case "${status}" in
			healthy)
				note "backend is healthy"
				return 0
				;;
			missing | none)
				# `none` means the image carries no HEALTHCHECK, which would make this
				# whole script blind. Treat it as a failure rather than assume success.
				fail "backend container is ${status}"
				return 1
				;;
		esac
		sleep 5
	done

	fail "backend did not become healthy within ${HEALTH_TIMEOUT}s (last status: ${status:-unknown})"
	return 1
}

# --- start and stop ----------------------------------------------------------

start_tag() {
	local tag=$1
	# --remove-orphans cleans up a container left by an older version of the compose
	# file; without it a renamed service lingers and keeps its port.
	TAG="${tag}" compose up -d --remove-orphans
}

pull_tag() {
	local tag=$1
	say "Pulling ${tag}"
	# Before anything is switched. This is what makes a bad tag harmless.
	TAG="${tag}" compose pull backend
}

# --- smoke test --------------------------------------------------------------

run_smoke() {
	local domain origin api_url
	domain=$(env_value DOMAIN)
	origin=$(env_value ALLOWED_ORIGIN)

	if [ ! -x "${SMOKE_SCRIPT}" ] && [ ! -f "${SMOKE_SCRIPT}" ]; then
		note "no smoke-test.sh next to this script; skipping"
		return 0
	fi
	if [ -z "${domain}" ]; then
		note "DOMAIN is not set in .env; skipping the smoke test"
		return 0
	fi

	api_url="https://${domain}"
	say "Smoke test against ${api_url}"

	# --skip-ai on purpose: a deployment should not spend two model calls out of the
	# daily cap every time it runs. docs/deploy.md says to run the full test by hand
	# after the first deployment and after a pipeline change.
	bash "${SMOKE_SCRIPT}" --skip-ai "${api_url}" "${origin}"
}

# --- the three commands ------------------------------------------------------

cmd_status() {
	local current previous
	current=$(read_state current)
	previous=$(read_state previous)

	say "Status"
	note "running tag:  ${current:-unknown (no state file yet)}"
	note "rollback tag: ${previous:-none recorded}"
	note "backend:      $(backend_health)"
	compose ps 2>/dev/null || true
}

cmd_deploy() {
	local tag=$1
	local current previous
	current=$(read_state current)

	preflight

	if [ "${tag}" = "${current}" ]; then
		note "${tag} is already the recorded current tag; re-running is a restart, not an upgrade"
	fi

	pull_tag "${tag}"

	say "Starting ${tag}"
	if ! start_tag "${tag}" || ! wait_for_health; then
		if [ -n "${current}" ] && [ "${current}" != "${tag}" ]; then
			rollback_to "${current}" "deployment of ${tag} failed"
		else
			fail "deployment of ${tag} failed and there is no previous tag to go back to."
			note "The stack has been left as it is so you can read the logs:"
			note "  docker compose -f ${COMPOSE_FILE} logs --tail 100 backend"
		fi
		exit 1
	fi

	if [ "${RUN_SMOKE}" -eq 1 ]; then
		if ! run_smoke; then
			if [ -n "${current}" ] && [ "${current}" != "${tag}" ]; then
				rollback_to "${current}" "smoke test failed against ${tag}"
			else
				fail "the smoke test failed and there is no previous tag to go back to."
				note "${tag} is still running. Check it, then roll forward or stop the stack."
			fi
			exit 1
		fi
	else
		note "smoke test skipped (--no-smoke)"
	fi

	# Only now is the new tag recorded as good, and only now does the old one become
	# the rollback target.
	previous="${current}"
	write_state "${tag}" "${previous}"

	# Dangling images only - never `-a`. The previous tag is the rollback target and
	# must survive the prune that follows its own replacement.
	say "Removing untagged images"
	docker image prune -f >/dev/null 2>&1 || true

	say "Deployed ${tag}"
	note "rollback target is now ${previous:-none}"
}

rollback_to() {
	local tag=$1 reason=$2

	say "Rolling back to ${tag}: ${reason}"

	if ! TAG="${tag}" compose up -d --remove-orphans || ! wait_for_health; then
		fail "the rollback to ${tag} did not come up healthy either. The box needs a person."
		note "  docker compose -f ${COMPOSE_FILE} logs --tail 100 backend"
		return 1
	fi

	note "rolled back to ${tag}; it is healthy"
	note "the state file still names ${tag} as current, because it is"
}

cmd_rollback() {
	local current previous
	current=$(read_state current)
	previous=$(read_state previous)

	preflight

	if [ -z "${previous}" ]; then
		fail "no previous tag recorded in ${STATE_FILE}; nothing to roll back to."
		note "Deploy a specific known-good tag instead: ./deploy.sh <git-sha>"
		exit 1
	fi

	say "Rolling back from ${current:-unknown} to ${previous}"

	# Pull first here too: the rollback target is normally still on the box, but it
	# may have been pruned by hand, and finding that out before stopping the current
	# version is the whole point.
	pull_tag "${previous}"

	if ! start_tag "${previous}" || ! wait_for_health; then
		fail "the rollback to ${previous} did not come up healthy."
		note "  docker compose -f ${COMPOSE_FILE} logs --tail 100 backend"
		exit 1
	fi

	# The tag we just left becomes the thing to roll back to, so a rollback can be
	# undone by another rollback.
	write_state "${previous}" "${current}"

	say "Rolled back to ${previous}"
	note "rollback target is now ${current:-none}"
}

# --- arguments ---------------------------------------------------------------

main() {
	local action="" tag=""

	while [ $# -gt 0 ]; do
		case "$1" in
			--rollback) action=rollback ;;
			--status) action=status ;;
			--no-smoke) RUN_SMOKE=0 ;;
			--timeout)
				shift
				[ $# -gt 0 ] || { fail "--timeout needs a value in seconds"; exit 2; }
				HEALTH_TIMEOUT=$1
				;;
			-h | --help) usage 0 ;;
			-*)
				fail "unknown option: $1"
				usage 2
				;;
			*)
				if [ -n "${tag}" ]; then
					fail "more than one tag given: ${tag} and $1"
					exit 2
				fi
				tag=$1
				action=${action:-deploy}
				;;
		esac
		shift
	done

	case "${action}" in
		status) cmd_status ;;
		rollback) cmd_rollback ;;
		deploy) cmd_deploy "${tag}" ;;
		*)
			fail "nothing to do: give an image tag, --rollback, or --status"
			usage 2
			;;
	esac
}

main "$@"
