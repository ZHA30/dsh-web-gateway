# DSH Web Gateway

Access DeepSeek Harness Desktop or Web through a local HTTP listener or Cloudflare Tunnel.

> [!NOTE]
> On DSH `0.3.0-rc.1` or `0.3.0-rc.2`, run `dsh plugin --profile <profile> add dsh-web-gateway`, restart DSH, and open **Settings → Web Gateway**.

> [!WARNING]
> Both entries grant full DSH owner access, require no sign-in when Basic Auth is off, and should use HTTPS or a trusted network because the local listener uses plain HTTP.

## Install from GitHub

Run `dsh plugin --profile <profile> add github:ZHA30/dsh-web-gateway#<commit-sha>` with a trusted commit from v0.3.1 or later. If pnpm requests build approval, add the exact key it prints to `allowBuilds` in the profile’s `pnpm-workspace.yaml` and retry.

## Features

Configure local access, remote access, and Basic Auth independently.

- **Local listener** — Choose an IP address and port for direct browser access.
- **Cloudflare Tunnel** — Manage `cloudflared` and connect through a temporary address or a hostname configured in Cloudflare.
- **Basic Auth** — Require the same plugin username and password on both entries.
- **Workspace directories** — Browse and create directories on the DSH host from either gateway entry.
- **Access links** — Open, copy, or scan the active address.

## References

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)
