#!/usr/bin/env bash
# GitHub-hosted Ubuntu 24.04 x86-64 runner. Run the tests as the runner
# user so a blocked user namespace cannot hide behind container privileges.
set -euo pipefail
sudo apt-get update
sudo apt-get install -y --no-install-recommends bubblewrap util-linux g++ make cmake perl python3-venv ngspice iverilog
# Noble ships Verilator 5.020. Install only the pinned Debian runtime files
# in the paths visible inside the native sandbox, after verifying the package.
work=$(mktemp -d)
curl -fLSs --retry 3 https://deb.debian.org/debian/pool/main/v/verilator/verilator_5.032-1+b2_amd64.deb -o "$work/verilator.deb"
echo "238ab4ca84cddd371f113cd549f16f2d65c43e7b4962a763bea1d259158dd3b2  $work/verilator.deb" | sha256sum --check
dpkg-deb -x "$work/verilator.deb" "$work/files"
sudo install "$work/files/usr/bin/"{verilator,verilator_bin} /usr/bin/
sudo cp -R "$work/files/usr/share/verilator" /usr/share/
verilator --version
bwrap --version
# Noble restricts unprivileged user namespaces with AppArmor. On disposable
# hosted runners without a packaged bwrap profile, grant userns to the
# system launcher only. Keep the host-wide restriction and every sandbox
# assertion in place. Never replace a site profile.
if [[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ! -e /etc/apparmor.d/bwrap &&
      $(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || true) == 1 ]]; then
  sudo apparmor_parser --add <<'PROFILE'
abi <abi/4.0>,
include <tunables/global>
profile fluxbench-ci-bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
PROFILE
fi
# Retain the launcher diagnostic for this synthetic, fixed command only.
bwrap --unshare-all --unshare-user --disable-userns --cap-drop ALL \
  --clearenv --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
  --proc /proc --dev /dev -- /usr/bin/true
node --input-type=module -e '
  import {fpgaStatus} from "./native/fpga/simulate.mjs";
  const result = await fpgaStatus();
  if (!result.available || result.toolVersion !== "5.032") {
    console.error(result);
    process.exitCode = 1;
  }
'
