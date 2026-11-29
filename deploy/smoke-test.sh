#!/usr/bin/env bash
#
# Says whether a deployment is actually working, one line per check.
#
#   ./smoke-test.sh <api-url> [site-url]
#
#   --skip-ai        skip the end-to-end report check (it spends 2 model calls)
#   --skip-chat      skip the chat streaming check (it spends 2 more)
#   --insecure       accept an untrusted certificate, for a local prod-like run
#                    where Caddy issues its own
#
# Exits non-zero if any check fails, so deploy.sh can roll back on it.
#
# Reads nothing from .env and writes nothing anywhere. The one thing it creates is a
# guest report, which it deletes again.

set -uo pipefail

SKIP_AI=0
SKIP_CHAT=0
CURL_OPTS=(--silent --show-error --max-time 30)
API_URL=""
SITE_URL=""

PASSED=0
FAILED=0

pass() {
	printf '  PASS  %s\n' "$*"
	PASSED=$((PASSED + 1))
}

failure() {
	printf '  FAIL  %s\n' "$*"
	FAILED=$((FAILED + 1))
}

skipped() { printf '  SKIP  %s\n' "$*"; }
heading() { printf '\n%s\n' "$*"; }

# Status code only, body discarded.
status_of() {
	curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' "$@" 2>/dev/null || echo "000"
}

body_of() {
	curl "${CURL_OPTS[@]}" "$@" 2>/dev/null || true
}

headers_of() {
	curl "${CURL_OPTS[@]}" -o /dev/null -D - "$@" 2>/dev/null || true
}

# --- 1. health ---------------------------------------------------------------

check_health() {
	local body
	body=$(body_of "${API_URL}/actuator/health")

	if printf '%s' "${body}" | grep -q '"status":"UP"'; then
		pass "GET /actuator/health reports UP"
	else
		failure "GET /actuator/health did not report UP"
	fi
}

# --- 2. nothing else under /actuator ----------------------------------------

check_actuator_is_closed() {
	local path code all_closed=1

	# /actuator/health/liveness is in this list deliberately. It exists and the
	# application permits it without a credential, because the container's own
	# healthcheck calls it - but it is internal, and the proxy must not serve it
	# (api-contract.md 7).
	for path in /actuator /actuator/env /actuator/beans /actuator/metrics \
		/actuator/loggers /actuator/heapdump /actuator/health/liveness \
		/actuator/health/readiness; do
		code=$(status_of "${API_URL}${path}")
		if [ "${code}" = "404" ]; then
			continue
		fi
		failure "${path} returned ${code}, expected 404"
		all_closed=0
	done

	[ "${all_closed}" -eq 1 ] && pass "every actuator path but /actuator/health returns 404"
}

# --- 3. samples --------------------------------------------------------------

check_samples() {
	local body count
	body=$(body_of "${API_URL}/api/samples")
	# Three bundled samples (api-contract.md 3). Counting ids avoids needing jq.
	count=$(printf '%s' "${body}" | grep -o '"id"' | wc -l | tr -d ' ')

	if [ "${count}" = "3" ]; then
		pass "GET /api/samples returns 3 samples"
	else
		failure "GET /api/samples returned ${count} samples, expected 3"
	fi
}

# --- 4. a report, end to end (2 model calls) --------------------------------

check_report_pipeline() {
	local token report_id status body flags

	token=$(body_of -X POST "${API_URL}/api/sessions" |
		grep -o '"token":"[^"]*"' | cut -d'"' -f4)
	if [ -z "${token}" ]; then
		failure "could not create a guest session"
		return
	fi
	pass "POST /api/sessions issued a guest token"

	report_id=$(body_of -X POST "${API_URL}/api/reports" \
		-H 'Content-Type: application/json' \
		-H "X-Session-Token: ${token}" \
		-d '{"sampleId":"lipid-panel","consent":true}' |
		grep -o '"id":"[^"]*"' | head -n 1 | cut -d'"' -f4)
	if [ -z "${report_id}" ]; then
		failure "could not create a report from the lipid-panel sample"
		return
	fi

	# The client polls every 1.5s for up to 2 minutes (api-contract.md 4.2); the
	# model is the slow part and a cold Neon adds to it.
	status=""
	for _ in $(seq 1 60); do
		body=$(body_of -H "X-Session-Token: ${token}" "${API_URL}/api/reports/${report_id}")
		status=$(printf '%s' "${body}" | grep -o '"status":"[^"]*"' | head -n 1 | cut -d'"' -f4)
		case "${status}" in
			DONE | FAILED) break ;;
		esac
		sleep 2
	done

	if [ "${status}" != "DONE" ]; then
		failure "report did not reach DONE (last status: ${status:-none})"
	else
		pass "a sample report processed to DONE"

		# The lipid panel is the sample with a high LDL, so a correct run has at
		# least one HIGH among its flags. This is the one check here that says the
		# pipeline computed something rather than merely finished.
		flags=$(printf '%s' "${body}" | grep -o '"flag":"[A-Z]*"' | cut -d'"' -f4 | sort -u | tr '\n' ' ')
		if printf '%s' "${flags}" | grep -q 'HIGH'; then
			pass "flags were computed (saw: ${flags})"
		else
			failure "no HIGH flag on the lipid-panel sample (saw: ${flags:-none})"
		fi

		if [ "${SKIP_CHAT}" -eq 0 ]; then
			check_chat "${token}" "${report_id}"
		else
			skipped "chat streaming (--skip-chat)"
		fi
	fi

	local code
	code=$(status_of -X DELETE -H "X-Session-Token: ${token}" "${API_URL}/api/reports/${report_id}")
	if [ "${code}" = "204" ]; then
		pass "DELETE /api/reports/{id} removed the report"
	else
		failure "DELETE /api/reports/{id} returned ${code}, expected 204"
	fi
}

# --- 8. chat streams --------------------------------------------------------

check_chat() {
	local token=$1 report_id=$2 events

	# A POST that streams, so this is `curl` reading until the server closes - not
	# EventSource. The `done` event is the one that proves the stream completed
	# rather than merely opened.
	events=$(curl --silent --show-error --max-time 60 \
		-X POST "${API_URL}/api/reports/${report_id}/chat" \
		-H 'Content-Type: application/json' \
		-H "X-Session-Token: ${token}" \
		-H 'Accept: text/event-stream' \
		-d '{"question":"What does my LDL result mean?","history":[]}' 2>/dev/null |
		grep -o '^event: *[a-z]*' | sed 's/event: *//' | sort -u | tr '\n' ' ')

	if printf '%s' "${events}" | grep -q 'done'; then
		pass "chat streamed to a done event (saw: ${events})"
	else
		failure "chat did not reach a done event (saw: ${events:-nothing})"
	fi
}

# --- 5. CORS ----------------------------------------------------------------

check_cors() {
	if [ -z "${SITE_URL}" ]; then
		skipped "CORS (no site URL given)"
		return
	fi

	local allowed denied
	allowed=$(headers_of -X OPTIONS "${API_URL}/api/samples" \
		-H "Origin: ${SITE_URL}" \
		-H 'Access-Control-Request-Method: GET' |
		grep -i '^access-control-allow-origin:' | tr -d '\r')

	if printf '%s' "${allowed}" | grep -qF "${SITE_URL}"; then
		pass "a preflight from the site origin is allowed"
	else
		failure "a preflight from ${SITE_URL} was not allowed (got: ${allowed:-no header})"
	fi

	denied=$(headers_of -X OPTIONS "${API_URL}/api/samples" \
		-H 'Origin: https://evil.example.com' \
		-H 'Access-Control-Request-Method: GET' |
		grep -i '^access-control-allow-origin:' | tr -d '\r')

	if [ -z "${denied}" ]; then
		pass "a preflight from another origin is refused"
	else
		failure "another origin was allowed by CORS (got: ${denied})"
	fi
}

# --- 6. security headers ----------------------------------------------------

check_security_headers() {
	local api_headers site_headers

	api_headers=$(headers_of "${API_URL}/actuator/health")

	if printf '%s' "${api_headers}" | grep -qi '^strict-transport-security:'; then
		pass "the API sends HSTS"
	else
		failure "the API did not send Strict-Transport-Security"
	fi

	if printf '%s' "${api_headers}" | grep -qi '^server: *caddy'; then
		failure "the API still advertises its server software"
	else
		pass "the API does not advertise its server software"
	fi

	if [ -z "${SITE_URL}" ]; then
		skipped "the site's CSP (no site URL given)"
		return
	fi

	site_headers=$(headers_of "${SITE_URL}")
	if printf '%s' "${site_headers}" | grep -qi '^content-security-policy:'; then
		pass "the site sends a Content-Security-Policy"
	else
		failure "the site did not send a Content-Security-Policy"
	fi
}

# --- 7. the backend port is not published -----------------------------------

check_backend_port_closed() {
	local host code
	host=$(printf '%s' "${API_URL}" | sed -E 's#^https?://##; s#/.*$##; s#:.*$##')

	# 8080 must not answer from outside. Caddy reaches the backend over the compose
	# network; publishing 8080 would put the API on the internet with no TLS and
	# none of the proxy's path rules (P3).
	code=$(curl --silent --show-error --max-time 5 -o /dev/null \
		-w '%{http_code}' "http://${host}:8080/actuator/health" 2>/dev/null || echo "000")

	if [ "${code}" = "000" ]; then
		pass "port 8080 is not reachable from outside"
	else
		failure "port 8080 answered with ${code} - the backend is exposed"
	fi
}

# --- arguments and main -----------------------------------------------------

# This file's own header comment, up to the first non-comment line. See the note in
# deploy.sh: a fixed line range goes wrong the moment the comment changes length.
usage() {
	awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"
	exit "${1:-0}"
}

main() {
	while [ $# -gt 0 ]; do
		case "$1" in
			--skip-ai) SKIP_AI=1 ;;
			--skip-chat) SKIP_CHAT=1 ;;
			--insecure) CURL_OPTS+=(--insecure) ;;
			-h | --help) usage 0 ;;
			-*)
				printf 'unknown option: %s\n' "$1" >&2
				usage 2
				;;
			*)
				if [ -z "${API_URL}" ]; then
					API_URL=${1%/}
				elif [ -z "${SITE_URL}" ]; then
					SITE_URL=${1%/}
				else
					printf 'too many arguments: %s\n' "$1" >&2
					usage 2
				fi
				;;
		esac
		shift
	done

	if [ -z "${API_URL}" ]; then
		printf 'an API URL is required\n' >&2
		usage 2
	fi

	heading "Medi-Scan smoke test"
	printf '  api:  %s\n' "${API_URL}"
	printf '  site: %s\n' "${SITE_URL:-(not given)}"

	heading "The API answers"
	check_health
	check_actuator_is_closed
	check_samples

	heading "The surface is what it should be"
	check_security_headers
	check_cors
	check_backend_port_closed

	heading "The pipeline works"
	if [ "${SKIP_AI}" -eq 1 ]; then
		skipped "the end-to-end report check (--skip-ai)"
	else
		check_report_pipeline
	fi

	heading "${PASSED} passed, ${FAILED} failed"

	[ "${FAILED}" -eq 0 ] || exit 1
}

main "$@"
