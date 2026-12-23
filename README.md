# DSH Web Gateway

Access DeepSeek Harness Desktop or Web through a local HTTP listener or Cloudflare Tunnel.

> [!NOTE]
> On DSH `0.3.0-rc.4`, run `dsh plugin --profile <profile> add dsh-web-gateway`, restart DSH, and open **Settings → Web Gateway**.

> [!WARNING]
> Both entries grant full DSH owner access, require no sign-in when access control is off, and should use HTTPS or a trusted network because the local listener uses plain HTTP. The login page submits the password over the same plain-HTTP listener, so terminate TLS in front of it.

## Install from GitHub

Run `dsh plugin --profile <profile> add github:ZHA30/dsh-web-gateway#<commit-sha>` with a trusted commit from v0.3.1 or later. If pnpm requests build approval, add the exact key it prints to `allowBuilds` in the profile’s `pnpm-workspace.yaml` and retry.

## Features

Configure local access, remote access, and access control independently.

- **Local listener** — Choose an IP address and port for direct browser access.
- **Cloudflare Tunnel** — Manage `cloudflared` and connect through a temporary address or a hostname configured in Cloudflare.
- **Access control** — Require the same plugin username and password on both entries, with two sign-in styles:
  - **Basic Auth** — the browser's own credential dialog (default).
  - **Login page** — the gateway serves a sign-in form at `/__gw/login` and keeps visitors signed in with a signed `dsh-web-gateway-session` cookie; sign out at `/__gw/logout`. Useful behind a reverse proxy where a browser dialog is awkward on mobile or when you want an explicit sign-out.
  Sessions are signed with a key derived from the account and password, so rotating the password invalidates every session, while reloading the plugin does not.
- **Workspace directories** — Browse and create directories on the DSH host from either gateway entry.
- **Access links** — Open, copy, or scan the active address.

## References

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)
