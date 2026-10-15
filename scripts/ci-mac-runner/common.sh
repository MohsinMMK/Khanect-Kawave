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
