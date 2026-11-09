# Shared names for install.sh and uninstall.sh. The VPS side lives in docs/operations.md.
repository=MohsinMMK/khanect-kawave
account=kawave-runner
runner_name=khanect-mac-kawave
runner_label=kawave-mac
service=com.khanect.kawave-runner
home_dir=/Users/$account
runner_dir=$home_dir/actions-runner
plist=/Library/LaunchDaemons/$service.plist
# Homebrew first: CI scripts need bash 5, not macOS bash 3.2.
runner_path=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
export PATH=$runner_path

fail() {
  echo "${0##*/}: $*" >&2
  exit 1
}
# Second runner under the owner's own macOS account (install-owner.sh): it can use the owner's
# Docker Desktop, so it also takes the integration tests and the Rust jobs that need no Linux.
owner_runner_name=khanect-mac-kawave-2
owner_runner_labels=kawave-mac,kawave-docker
owner_service=com.khanect.kawave-runner-2
