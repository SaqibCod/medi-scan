#!/usr/bin/env bash
#
# Prepares a fresh Ubuntu LTS (arm64) box to run Medi-Scan. Run once, as root:
#
#   sudo ./setup-server.sh
#
# It is idempotent: running it again installs nothing twice, does not recreate the
# swap file, and will not touch an existing .env. Re-run it freely after a reboot or
# a half-finished first attempt.
#
# It never asks for, writes, or prints a secret. The last thing it does is tell you
# to write /opt/medi-scan/.env by hand from .env.production.example.
#
# What it does NOT do: open firewall ports (that is the cloud provider's security
# group, see docs/deploy.md), fetch an image, or start anything. Deploying is
# deploy.sh, separately and deliberately.

set -euo pipefail

readonly APP_DIR=/opt/medi-scan
readonly SWAP_FILE=/swapfile
readonly SWAP_SIZE_MB=2048

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
readonly SCRIPT_DIR

say() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }

require_root() {
	if [ "$(id -u)" -ne 0 ]; then
		echo "This script installs packages and writes to ${APP_DIR}; run it with sudo." >&2
		exit 1
	fi
}

# Docker Engine from Docker's own repository, not Ubuntu's `docker.io`: the compose
# plugin, the current engine and the arm64 builds all come from here, and this is the
# set of packages the compose file is tested against.
install_docker() {
	if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
		say "Docker and the compose plugin are already installed"
		note "$(docker --version)"
		note "$(docker compose version)"
		return
	fi

	say "Installing Docker Engine and the compose plugin"

	apt-get update
	apt-get install -y --no-install-recommends ca-certificates curl gnupg

	install -m 0755 -d /etc/apt/keyrings
	if [ ! -s /etc/apt/keyrings/docker.asc ]; then
		curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
			-o /etc/apt/keyrings/docker.asc
		chmod a+r /etc/apt/keyrings/docker.asc
	fi

	local codename
	# /etc/os-release only exists on the server, so shellcheck cannot follow it here.
	# shellcheck disable=SC1091
	codename=$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")

	cat >/etc/apt/sources.list.d/docker.list <<-EOF
		deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${codename} stable
	EOF

	apt-get update
	apt-get install -y --no-install-recommends \
		docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

	systemctl enable --now docker
}

# 2 GB of swap on a 2 GB box (P5). The JVM heap is capped at 60% of the container
# limit, but Tesseract allocates outside the heap and an OCR spike that swaps for a
# few seconds is far better than one that gets the process killed.
create_swap() {
	if swapon --show=NAME --noheadings | grep -qx "${SWAP_FILE}"; then
		say "Swap is already active on ${SWAP_FILE}"
		note "$(swapon --show=NAME,SIZE --noheadings | tr '\n' ' ')"
		return
	fi

	say "Creating a ${SWAP_SIZE_MB} MB swap file at ${SWAP_FILE}"

	if [ ! -f "${SWAP_FILE}" ]; then
		# fallocate is instant on ext4; dd is the fallback for filesystems where a
		# sparse swap file is rejected.
		fallocate -l "${SWAP_SIZE_MB}M" "${SWAP_FILE}" ||
			dd if=/dev/zero of="${SWAP_FILE}" bs=1M count="${SWAP_SIZE_MB}" status=none
	fi

	chmod 600 "${SWAP_FILE}"
	mkswap "${SWAP_FILE}" >/dev/null
	swapon "${SWAP_FILE}"

	# Survive a reboot. Appended only if it is not already there, so a second run
	# does not duplicate the line.
	if ! grep -qs "^${SWAP_FILE} " /etc/fstab; then
		printf '%s none swap sw 0 0\n' "${SWAP_FILE}" >>/etc/fstab
	fi

	# A small box serving occasional traffic should prefer keeping the page cache
	# over swapping aggressively, but must still be willing to swap under an OCR
	# spike rather than invoke the OOM killer.
	sysctl -w vm.swappiness=10 >/dev/null
	if ! grep -qs '^vm.swappiness' /etc/sysctl.d/99-mediscan.conf 2>/dev/null; then
		echo 'vm.swappiness=10' >/etc/sysctl.d/99-mediscan.conf
	fi
}

# Security updates applied without anyone remembering to. This box is going to be
# left running, which is the whole reason this matters.
enable_unattended_upgrades() {
	say "Enabling unattended security upgrades"

	apt-get install -y --no-install-recommends unattended-upgrades

	# The stock configuration already applies the security pocket; this only makes
	# sure the periodic jobs are on, which a minimal cloud image sometimes leaves off.
	cat >/etc/apt/apt.conf.d/20auto-upgrades <<-'EOF'
		APT::Periodic::Update-Package-Lists "1";
		APT::Periodic::Unattended-Upgrade "1";
	EOF

	systemctl enable --now unattended-upgrades 2>/dev/null || true
}

# The compose file and the Caddyfile, copied next to where the .env will live. Both
# are configuration, not secrets, and both come from the repository.
install_app_files() {
	say "Setting up ${APP_DIR}"

	mkdir -p "${APP_DIR}"
	chmod 750 "${APP_DIR}"

	local file
	for file in docker-compose.prod.yml Caddyfile deploy.sh smoke-test.sh; do
		if [ ! -f "${SCRIPT_DIR}/${file}" ]; then
			echo "Missing ${SCRIPT_DIR}/${file}: copy the whole deploy/ directory to the server." >&2
			exit 1
		fi
		# Running the script from inside APP_DIR is a legitimate way to re-run it,
		# and cp would refuse to copy a file onto itself.
		if [ "${SCRIPT_DIR}/${file}" != "${APP_DIR}/${file}" ]; then
			cp "${SCRIPT_DIR}/${file}" "${APP_DIR}/${file}"
		fi
	done

	chmod 644 "${APP_DIR}/docker-compose.prod.yml" "${APP_DIR}/Caddyfile"
	chmod 750 "${APP_DIR}/deploy.sh" "${APP_DIR}/smoke-test.sh"
}

next_steps() {
	say "Done. Three things left, and the first one is yours to type."
	cat <<-EOF

	1. Write the environment file. It is not in this repository and this script
	   will not create it:

	       cp .env.production.example ${APP_DIR}/.env
	       chmod 600 ${APP_DIR}/.env
	       \${EDITOR:-nano} ${APP_DIR}/.env

	   Every entry is marked SECRET or public in that file. Generate the signing
	   keys fresh for this box:

	       openssl rand -base64 32

	2. Point your DNS name at this box's public address, and check it resolves
	   before deploying - Caddy asks Let's Encrypt for a certificate on startup,
	   and a name that does not resolve yet burns an issuance attempt.

	3. Deploy a specific image tag, which the GitHub Actions run printed:

	       ${APP_DIR}/deploy.sh <git-sha>

	   The first deployment has nothing to roll back to, so run it with
	   --no-smoke and check the smoke test separately once TLS is up:

	       ${APP_DIR}/deploy.sh --no-smoke <git-sha>
	       ${APP_DIR}/smoke-test.sh https://<your-domain> https://<your-site>

	Ports: this script opens nothing. Allow 80 and 443 from anywhere and 22 from
	your own address in the cloud provider's security group (docs/deploy.md).

	EOF
}

main() {
	require_root
	install_docker
	create_swap
	enable_unattended_upgrades
	install_app_files
	next_steps
}

main "$@"
